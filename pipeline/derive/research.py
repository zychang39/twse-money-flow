"""研究流程第一階段（2026-12）：標準化 ROIC、QMV 原始數字、特徵籃子、同業籃子，輸出 research/*.json。

資料契約：web/src/lib/research/types.ts。公式與前端 web/src/lib/research/{score,roic}.ts 是同一套，
兩邊共用驗收數字 tests/fixtures/golden/research_m1.json（tests/pipeline/test_research_core.py）。

標準化口徑（全站唯一；參數在 config/quality.yml 的 standard）：
- NOPAT＝營業利益 ×（1 − 有效稅率）；有效稅率＝所得稅費用 ÷ 稅前淨利。稅前淨利 ≤ 0 或稅率不在 0–40% 時，
  改用到當年為止近 5 個會計年度合理稅率的中位數，並註記。
- 年底投入資本＝權益總計（含非控制權益）＋有息負債（短期借款＋應付短期票券＋一年內到期長期負債＋應付公司債＋長期借款；
  不含租賃負債）− 超額現金；超額現金＝max(0, 現金及約當現金＋流動金融資產 − 營收 × 2%)。
- ROIC＝NOPAT ÷（年初與年底投入資本的平均）。需要的科目缺任何一項 → 沒有數字（None），不補估計值。

資料來源：個別公司完整財報 fin_detail（pipeline/sources/fin_detail.py；千元）。損益與營業現金流這幾個在彙總表
financials 也有的科目，同一期別 fin_detail 沒有時用彙總表的同一個數字（同一份財報）；資產負債表明細、折舊攤銷、
資本支出只有 fin_detail 有，沒有就是缺。季別的損益與現金流量是年初至該季的累計值。

沒有前視偏差：一個期別從法定申報期限起才算看得到（fundamentals.effective_date）；特徵籃子每月第一個交易日換一次，
當月報酬用的是月初就決定好的成員。

這些數字只用來排研究的順序與替報酬定位，不是策略訊號，不進選股組合、效度評估與回測。
"""

from __future__ import annotations

import logging
import math
from collections.abc import Sequence
from dataclasses import dataclass, field
from itertools import pairwise
from pathlib import Path
from statistics import median
from typing import Any, TypeGuard

import numpy as np
import pandas as pd

from pipeline.core import config

log = logging.getLogger(__name__)

N = float | None
FinYear = dict[str, Any]
Row = dict[str, float | None]
Key = tuple[int, int]
Rows = dict[Key, Row]


def ok(v: Any) -> TypeGuard[float]:
    """是有限的數字（None、NaN、無限大都不算）。"""
    return isinstance(v, int | float) and not isinstance(v, bool) and math.isfinite(v)


# ------------------------------------------------------------------ QMV：名單內排名分數（score.ts）
def score_of_rank(rank: float, n: int) -> float | None:
    """名次（第一名＝1）→ 分數 10 ×（N − r）÷（N − 1）；只有一家有數字時排不出分數。"""
    return 10 * (n - rank) / (n - 1) if n >= 2 else None


def rank_scores(values: Sequence[N], direction: str) -> tuple[int, list[tuple[float | None, float | None]]]:
    """名單內排名：direction＝high 時數值大的在前，low 相反；同值取平均名次；沒有數字的不排也不算進 N。

    回傳（N, 與輸入同順序的（名次, 分數））。
    """
    idx = [(float(v), i) for i, v in enumerate(values) if ok(v)]
    idx.sort(key=lambda t: -t[0] if direction == "high" else t[0])
    n = len(idx)
    rows: list[tuple[float | None, float | None]] = [(None, None)] * len(values)
    p = 0
    while p < n:
        q = p
        while q + 1 < n and idx[q + 1][0] == idx[p][0]:
            q += 1
        rank = (p + 1 + q + 1) / 2
        for k in range(p, q + 1):
            rows[idx[k][1]] = (rank, score_of_rank(rank, n))
        p = q + 1
    return n, rows


def composite(q: N, m: N, v: N, weights: Sequence[float] = (40, 30, 30)) -> float | None:
    """綜合分數＝wQ×Q＋wM×M＋wV×V（除以權重合計）；任一個分數沒有 → None。"""
    if not (ok(q) and ok(m) and ok(v)):
        return None
    s = sum(weights)
    return (weights[0] * q + weights[1] * m + weights[2] * v) / s if s > 0 else None


def pe_rel(pe: N, med: N) -> float | None:
    """本益比 ÷ 自身 5 年中位數；任一個沒有或不是正數 → None。"""
    return pe / med if ok(pe) and ok(med) and pe > 0 and med > 0 else None


def pe_discount(pe: N, med: N) -> float | None:
    r = pe_rel(pe, med)
    return None if r is None else r - 1


def momentum_net(stock_rel: N, sector_rel: N) -> float | None:
    """扣掉類股的動能＝個股相對報酬 − 所屬類股同期相對報酬（刻意做粗的減法）。"""
    return stock_rel - sector_rel if ok(stock_rel) and ok(sector_rel) else None


# ------------------------------------------------------------------ 標準化 ROIC（roic.ts）
@dataclass(frozen=True)
class RoicRule:
    op_cash_pct: float = 0.02  # 營運所需現金＝營收的這個比例，其餘算超額現金
    tax_min: float = 0.0
    tax_max: float = 0.4
    tax_years: int = 5  # 稅率不合理時取近幾年的中位數


def standard_cfg() -> dict[str, Any]:
    return dict(config.load("quality")["standard"])


def roic_rule(cfg: dict[str, Any] | None = None) -> RoicRule:
    c = cfg or standard_cfg()
    return RoicRule(float(c["op_cash_pct"]), float(c["tax_min"]), float(c["tax_max"]), int(c["tax_years"]))


DEFAULT_RULE = RoicRule()


def _med(xs: list[float]) -> float | None:
    return float(median(xs)) if xs else None


def raw_tax_rate(y: FinYear, rule: RoicRule = DEFAULT_RULE) -> float | None:
    """單一年度的有效稅率；稅前淨利 ≤ 0 或稅率不在合理範圍 → None。"""
    pretax, tax = y.get("pretax"), y.get("tax")
    if not ok(pretax) or not ok(tax) or pretax <= 0:
        return None
    r = tax / pretax
    return r if rule.tax_min <= r <= rule.tax_max else None


def tax_rate_of(years: Sequence[FinYear], i: int, rule: RoicRule = DEFAULT_RULE) -> tuple[float | None, bool]:
    """算 NOPAT 用的稅率：（稅率, 是否改用中位數）。當年不合理 → 到當年為止近 5 年（含當年）合理稅率的中位數。"""
    own = raw_tax_rate(years[i], rule)
    if own is not None:
        return own, False
    pool = [r for r in (raw_tax_rate(y, rule) for y in years[max(0, i - rule.tax_years + 1) : i + 1]) if r is not None]
    return _med(pool), True


def excess_cash(y: FinYear, rule: RoicRule = DEFAULT_RULE) -> float | None:
    """超額現金＝max(0, 現金及約當現金＋流動金融資產 − 營收 × 2%)；三個數字缺一個 → None。"""
    cash, fin_cur, rev = y.get("cash"), y.get("fin_cur"), y.get("rev")
    if not (ok(cash) and ok(fin_cur) and ok(rev)):
        return None
    return max(0.0, cash + fin_cur - rev * rule.op_cash_pct)


def invested_capital(y: FinYear, rule: RoicRule = DEFAULT_RULE) -> float | None:
    """年底投入資本＝權益（含非控制權益）＋有息負債 − 超額現金；需要的科目缺 → None。"""
    equity, debt = y.get("equity"), y.get("debt")
    ex = excess_cash(y, rule)
    if not (ok(equity) and ok(debt)) or ex is None:
        return None
    return equity + debt - ex


def nopat_of(
    years: Sequence[FinYear], i: int, rule: RoicRule = DEFAULT_RULE
) -> tuple[float | None, float | None, bool]:
    """（NOPAT, 稅率, 是否改用中位數）。"""
    rate, fallback = tax_rate_of(years, i, rule)
    oi = years[i].get("oi")
    if not ok(oi) or rate is None:
        return None, rate, fallback
    return oi * (1 - rate), rate, fallback


def roic_of(nopat: N, ic_begin: N, ic_end: N) -> float | None:
    """NOPAT ÷（年初與年底投入資本的平均）；平均 ≤ 0 → None。"""
    if not (ok(nopat) and ok(ic_begin) and ok(ic_end)):
        return None
    avg = (ic_begin + ic_end) / 2
    return nopat / avg if avg > 0 else None


def roic_series(years: Sequence[FinYear], rule: RoicRule = DEFAULT_RULE) -> list[dict[str, Any]]:
    """逐年的標準化 ROIC（第一年、或前一年不是連續年度 → 沒有年初投入資本，roic 為 None）。"""
    ics = [invested_capital(y, rule) for y in years]
    out = []
    for i, y in enumerate(years):
        nopat, rate, fallback = nopat_of(years, i, rule)
        ic = ics[i]
        prev = ics[i - 1] if i > 0 and years[i - 1]["y"] == y["y"] - 1 else None
        avg = (ic + prev) / 2 if ic is not None and prev is not None else None
        good = avg is not None and avg > 0
        rev = y.get("rev") if ok(y.get("rev")) else None
        out.append(
            {
                "y": y["y"],
                "nopat": nopat,
                "taxRate": rate,
                "taxFallback": fallback,
                "ic": ic,
                "icAvg": avg,
                "roic": nopat / avg if nopat is not None and avg is not None and good else None,
                "margin": nopat / rev if nopat is not None and rev is not None and rev > 0 else None,
                "turnover": rev / avg if rev is not None and avg is not None and good else None,
                "rev": rev,
            }
        )
    return out


def latest_point(series: Sequence[dict[str, Any]]) -> dict[str, Any] | None:
    """最新一年有 ROIC 的那一點。"""
    return next((p for p in reversed(series) if p["roic"] is not None), None)


def mean_last(series: Sequence[dict[str, Any]], n: int) -> float | None:
    """近 n 個會計年度的平均（最後 n 年都要有；不足 → None）。"""
    tail = list(series[-n:])
    if len(tail) < n or any(p["roic"] is None for p in tail):
        return None
    return sum(float(p["roic"]) for p in tail) / n


def incremental_of(nopat_from: N, nopat_to: N, ic_from: N, ic_to: N) -> float | None:
    """增量 ROIC 的單一計算：ΔNOPAT ÷ Δ投入資本；投入資本沒有增加 → None。"""
    if not (ok(nopat_from) and ok(nopat_to) and ok(ic_from) and ok(ic_to)):
        return None
    d = ic_to - ic_from
    return (nopat_to - nopat_from) / d if d > 0 else None


def reverse_threshold(ic: N, threshold: N, tax_rate: N, op_margin: N, rev: N) -> dict[str, float | None] | None:
    """門檻反推：需要的 NOPAT＝門檻 × 投入資本；÷（1 − 稅率）＝需要的營業利益；再換算成營收或營業利益率。"""
    if not (ok(ic) and ok(threshold) and ok(tax_rate)) or tax_rate >= 1:
        return None
    nopat = threshold * ic
    oi = nopat / (1 - tax_rate)
    return {
        "nopat": nopat,
        "oi": oi,
        "rev": oi / op_margin if ok(op_margin) and op_margin > 0 else None,
        "opMargin": oi / rev if ok(rev) and rev > 0 else None,
    }


def implied_growth(ev: N, nopat: N, r: N, ronic: N) -> float | None:
    """隱含長期成長率 g：EV＝NOPAT ×（1＋g）×（1 − g ÷ RONIC）÷（r − g），二分法求解；解不存在 → None。"""
    if not (ok(ev) and ok(nopat) and ok(r) and ok(ronic)):
        return None
    if ev <= 0 or nopat <= 0 or ronic <= 0 or r <= 0:
        return None

    def f(g: float) -> float:
        return (nopat * (1 + g) * (1 - g / ronic)) / (r - g) - ev

    lo, hi = -0.5, min(r, ronic) - 1e-9
    if not (f(lo) < 0 and f(hi) > 0):
        return None
    for _ in range(200):
        mid = (lo + hi) / 2
        if f(mid) > 0:
            hi = mid
        else:
            lo = mid
    return (lo + hi) / 2


def enterprise_value(mcap: N, debt: N, lease: N, cash: N) -> float | None:
    """企業價值＝市值＋有息負債＋租賃負債 − 現金及約當現金（租賃負債沒有數字時當 0，與前端相同）。"""
    if not (ok(mcap) and ok(debt) and ok(cash)):
        return None
    return mcap + debt + (lease if ok(lease) else 0.0) - cash


# ------------------------------------------------------------------ 科目：fin_detail ＋ 彙總表
#: 損益與現金流量（年初至該季的累計值）；其餘是期末值
FLOW_FIELDS = frozenset(
    {
        "revenue",
        "gross_profit",
        "op_income",
        "pretax",
        "tax",
        "cfo",
        "rd",
        "selling",
        "dep",
        "amort",
        "capex",
        "eps",
        "ni_parent",
    }
)
#: 彙總表（financials）也有的科目：同一期別 fin_detail 沒有時用彙總表的同一個數字
SHARED_FIELDS = ("revenue", "gross_profit", "op_income", "pretax", "tax", "cfo", "equity_total")
#: 只有彙總表有的欄位
SUMMARY_FIELDS = ("eps", "ni_parent", "equity_parent", "total_assets")
#: FinYear 的欄位 → 科目名稱（缺科目的說明用）
YEAR_LABELS: dict[str, str] = {
    "rev": "營業收入",
    "gp": "營業毛利",
    "oi": "營業利益",
    "pretax": "稅前淨利",
    "tax": "所得稅費用",
    "da": "折舊與攤銷",
    "rd": "研究發展費用",
    "sell": "推銷費用",
    "cash": "現金及約當現金",
    "fin_cur": "流動金融資產",
    "debt": "有息負債",
    "lease": "租賃負債",
    "goodwill": "商譽",
    "intang": "無形資產",
    "ppe": "不動產、廠房及設備",
    "ppe_gross": "固定資產毛額",
    "acc_dep": "累計折舊",
    "cip": "未完工程及待驗設備",
    "equity": "權益總計",
    "ocf": "營業現金流",
    "capex": "資本支出",
}
YEAR_KEYS = tuple(YEAR_LABELS)
#: Vincent 選股另外用的年度科目（2026-12）：欄位 → 科目表的名稱。淨利與 EPS 彙總表就有；其餘要解析版本 2 的完整財報，
#: 舊版本抓的年度是空值（畫面寫「資料累積中」）。不列入診斷卡的「缺科目」清單。
EXTRA_YEAR_KEYS: dict[str, str] = {
    "ni": "ni_parent",
    "eqp": "equity_parent",
    "eps": "eps",
    "rec": "receivables",
    "inv": "inventory",
    "rel_recv": "rel_recv",
    "capital": "share_capital",
    "div_paid": "div_paid",
    "buyback": "buyback",
    "issue": "stock_issue",
    "acq": "acquisitions",
}
FIN_INDUSTRY = "金融保險"


def _f(v: Any) -> float | None:
    if v is None:
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


@dataclass
class Accounts:
    """一家公司各期別的科目（千元）。rows：{(年, 季): {科目: 值}}；detail：fin_detail 有的期別；fetched：最近一次抓取日。"""

    rows: Rows = field(default_factory=dict)
    detail: set[Key] = field(default_factory=set)
    fetched: str | None = None

    def upto(self, key: Key | None) -> Accounts:
        """只看到 key 這一期為止（沒有前視：呼叫端傳入當天已過法定申報期限的最新期別）。"""
        if key is None:
            return self
        return Accounts(
            {k: v for k, v in self.rows.items() if k <= key}, {k for k in self.detail if k <= key}, self.fetched
        )


def accounts_by_code(detail: pd.DataFrame | None, fin: pd.DataFrame | None) -> dict[str, Accounts]:
    """fin_detail 與彙總表合成每家公司的科目表。彙總表先放、fin_detail 有數字的科目蓋上去。"""
    from pipeline.sources.fin_detail import ACCOUNTS

    out: dict[str, Accounts] = {}
    if fin is not None and not fin.empty:
        f = fin.sort_values(["code", "year", "quarter"]).drop_duplicates(["code", "year", "quarter"], keep="last")
        cols = [c for c in (*SHARED_FIELDS, *SUMMARY_FIELDS) if c in f.columns]
        for rec in f[["code", "year", "quarter", *cols]].to_dict("records"):
            acc = out.setdefault(str(rec["code"]), Accounts())
            acc.rows[(int(rec["year"]), int(rec["quarter"]))] = {c: _f(rec.get(c)) for c in cols}
    if detail is not None and not detail.empty:
        d = detail.sort_values(["code", "year", "quarter"]).drop_duplicates(["code", "year", "quarter"], keep="last")
        cols = [c for c in ACCOUNTS if c in d.columns]
        has_fetched = "fetched" in d.columns
        for rec in d.to_dict("records"):
            acc = out.setdefault(str(rec["code"]), Accounts())
            key = (int(rec["year"]), int(rec["quarter"]))
            row = acc.rows.setdefault(key, {})
            for c in cols:
                v = _f(rec.get(c))
                if v is not None or c not in row:
                    row[c] = v
            acc.detail.add(key)
            if (
                has_fetched
                and isinstance(rec.get("fetched"), str)
                and (acc.fetched is None or rec["fetched"] > acc.fetched)
            ):
                acc.fetched = rec["fetched"]
    return out


_EFFECTIVE: dict[Key, str] = {}


def effective(key: Key) -> str:
    """這一期財報的生效日（法定申報期限；fundamentals.effective_date）。"""
    if key not in _EFFECTIVE:
        from pipeline.derive.fundamentals import effective_date

        _EFFECTIVE[key] = effective_date(*key)
    return _EFFECTIVE[key]


def visible_key(asof: str) -> Key:
    """asof 這一天（含）已過法定申報期限的最新期別。"""
    y = int(asof[:4])
    cands = [(yy, q) for yy in (y - 2, y - 1, y) for q in (1, 2, 3, 4)]
    return max(k for k in cands if effective(k) <= asof)


def ttm(rows: Rows, key: Key, name: str) -> float | None:
    """近四季（累計科目）＝本季累計＋去年全年 − 去年同季累計；第 4 季就是全年。缺任何一期 → None。"""
    y, q = key
    cur = rows.get(key)
    if cur is None or cur.get(name) is None:
        return None
    if q == 4:
        return cur[name]
    full, same = rows.get((y - 1, 4)), rows.get((y - 1, q))
    if full is None or same is None or full.get(name) is None or same.get(name) is None:
        return None
    return float(cur[name]) + float(full[name]) - float(same[name])  # type: ignore[arg-type]


def _total(row: Row, parts: Sequence[str]) -> float | None:
    vals = [row.get(p) for p in parts]
    return None if any(v is None for v in vals) else float(sum(v for v in vals if v is not None))


def fin_year(row: Row, y: int, unit: float = 1000.0) -> FinYear:
    """一個會計年度的科目（預設換成百萬元）。debt、lease、da 是合計：組成的科目缺一個就沒有數字。"""
    from pipeline.sources.fin_detail import DEBT_PARTS, LEASE_PARTS

    def m(v: float | None) -> float | None:
        return None if v is None else v / unit

    return {
        "y": y,
        "rev": m(row.get("revenue")),
        "gp": m(row.get("gross_profit")),
        "oi": m(row.get("op_income")),
        "pretax": m(row.get("pretax")),
        "tax": m(row.get("tax")),
        "da": m(_total(row, ("dep", "amort"))),
        "rd": m(row.get("rd")),
        "sell": m(row.get("selling")),
        "cash": m(row.get("cash")),
        "fin_cur": m(row.get("fin_cur")),
        "debt": m(_total(row, DEBT_PARTS)),
        "lease": m(_total(row, LEASE_PARTS)),
        "goodwill": m(row.get("goodwill")),
        "intang": m(row.get("intangibles")),
        "ppe": m(row.get("ppe")),
        "ppe_gross": m(row.get("ppe_gross")),
        "acc_dep": m(row.get("acc_dep")),
        "cip": m(row.get("cip")),
        "equity": m(row.get("equity_total")),
        "ocf": m(row.get("cfo")),
        "capex": m(row.get("capex")),
        **{k: (row.get(src_name) if k == "eps" else m(row.get(src_name))) for k, src_name in EXTRA_YEAR_KEYS.items()},
    }


def annual_years(acc: Accounts, max_years: int = 11) -> list[FinYear]:
    """年度科目（第 4 季＝全年），由舊到新、最多 max_years 年（百萬元）。"""
    keys = sorted(k for k in acc.rows if k[1] == 4)[-max_years:]
    return [fin_year(acc.rows[k], k[0]) for k in keys]


def ttm_point(acc: Accounts, key: Key, rule: RoicRule = DEFAULT_RULE) -> dict[str, Any]:
    """某一季的近四季標準化 ROIC（千元）。第 4 季的結果與年度算法相同。

    - NOPAT＝近四季營業利益 ×（1 − 稅率）；稅率＝近四季所得稅 ÷ 近四季稅前淨利，不合理時把這四季當成一個年度、
      接在之前的會計年度後面取近 5 年中位數（與年度同一條規則）。
    - 期末投入資本＝當季的權益＋有息負債 − 超額現金（營運所需現金用近四季營收的 2%）；期初＝一年前同一季的同一個算法。
    - 回傳的 missing 列出缺哪些項目（rev、oi、tax、cash、fin_cur、debt、equity、ic_begin）；有缺就沒有 roic。
    """
    y, q = key
    rows = acc.rows

    def cap(k: Key) -> tuple[float | None, list[str]]:
        row = rows.get(k) or {}
        fy = fin_year({**row, "revenue": ttm(rows, k, "revenue")}, k[0], 1.0)
        miss = [n for n in ("rev", "cash", "fin_cur", "debt", "equity") if fy[n] is None]
        return invested_capital(fy, rule), miss

    oi, rev = ttm(rows, key, "op_income"), ttm(rows, key, "revenue")
    hist = [fin_year(rows[k], k[0], 1.0) for k in sorted(rows) if k[1] == 4 and k[0] < y]
    pseudo = {"y": y, "pretax": ttm(rows, key, "pretax"), "tax": ttm(rows, key, "tax")}
    rate, fallback = tax_rate_of([*hist, pseudo], len(hist), rule)
    ic, missing = cap(key)
    ic0, _ = cap((y - 1, q))
    if oi is None:
        missing.append("oi")
    if rate is None:
        missing.append("tax")
    if ic0 is None:
        missing.append("ic_begin")
    nopat = oi * (1 - rate) if oi is not None and rate is not None else None
    avg = (ic + ic0) / 2 if ic is not None and ic0 is not None else None
    good = avg is not None and avg > 0
    if avg is not None and not good:
        missing.append("ic_avg")  # 平均投入資本 ≤ 0：算不出有意義的比率
    return {
        "y": y,
        "q": q,
        "roic": nopat / avg if nopat is not None and avg is not None and good else None,
        "nopat": nopat,
        "rate": rate,
        "fallback": fallback,
        "ic": ic,
        "ic_avg": avg,
        "rev": rev,
        "oi": oi,
        "margin": nopat / rev if nopat is not None and rev is not None and rev > 0 else None,
        "turnover": rev / avg if rev is not None and avg is not None and good else None,
        "missing": list(dict.fromkeys(missing)),
    }


# ------------------------------------------------------------------ QMV 原始數字（財報的部分）
WHY_NO_DETAIL = "還沒有這家公司的完整財報（fin_detail）"
WHY_FIN = "金融保險業不適用"


def _sd(xs: list[float]) -> float:
    """樣本標準差（除以 n − 1）。"""
    mean = sum(xs) / len(xs)
    return math.sqrt(sum((x - mean) ** 2 for x in xs) / (len(xs) - 1))


def _consecutive(years: Sequence[FinYear]) -> bool:
    return all(b["y"] == a["y"] + 1 for a, b in pairwise(years))


def _lack(fy: FinYear, keys: Sequence[str]) -> str:
    return "缺科目：" + "、".join(YEAR_LABELS[k] for k in keys if fy.get(k) is None)


def fundamentals(
    acc: Accounts | None, rule: RoicRule = DEFAULT_RULE, cfg: dict[str, Any] | None = None
) -> dict[str, Any]:
    """一家公司由財報算出的 QMV 原始數字與診斷卡要的近四季數字。acc 要先用 upto 截到看得到的最新期別。

    回傳 values（roic3、roicLast、gmSd、ndEbitda、capexRev、capexRevMed5）、why（沒有數字的原因）、
    fcf（近四季營業現金流 − 資本支出；千元）、eps_ttm、period（最新一季）、fy（最新會計年度）、no_lease、years、series、ttm。
    """
    c = cfg or standard_cfg()
    n_roic, n_gm, n_capex = int(c["roic_mean_years"]), int(c["gm_sd_years"]), int(c["capex_med_years"])
    vals: dict[str, float | None] = dict.fromkeys(("roic3", "roicLast", "gmSd", "ndEbitda", "capexRev", "capexRevMed5"))
    why: dict[str, str] = {}
    out: dict[str, Any] = {
        "values": vals,
        "why": why,
        "fcf": None,
        "eps_ttm": None,
        "period": None,
        "fy": None,
        "no_lease": False,
        "years": [],
        "series": [],
        "ttm": None,
        "status": "none",
    }
    if acc is None or not acc.rows:
        why.update(dict.fromkeys((*vals, "fcfYield"), "沒有財報資料"))
        return out
    years = annual_years(acc, int(c["max_years"]))
    series = roic_series(years, rule)
    out.update(years=years, series=series, fy=years[-1]["y"] if years else None)
    has_detail = any(k[1] == 4 for k in acc.detail)
    out["status"] = "ok" if has_detail else "none"
    # ---- 標準化 ROIC：最新一年、近三年平均
    if series and series[-1]["roic"] is not None:
        vals["roicLast"] = series[-1]["roic"]
    vals["roic3"] = mean_last(series, n_roic)
    for name, n in (("roicLast", 1), ("roic3", n_roic)):
        if vals[name] is not None:
            continue
        if not has_detail:
            why[name] = WHY_NO_DETAIL
        elif len(years) < n + 1 or not _consecutive(years[-(n + 1) :]):
            why[name] = f"連續的會計年度不足（要 {n + 1} 年的資產負債表）"
        else:
            bad = next(
                (
                    fy
                    for fy in years[-(n + 1) :]
                    if any(fy.get(k) is None for k in ("cash", "fin_cur", "debt", "equity", "rev"))
                ),
                None,
            )
            if bad is not None and (bad["y"], 4) not in acc.detail:
                why[name] = f"需要的 {n + 1} 個會計年度裡，有的年度還沒有完整財報"
            elif bad is not None:
                why[name] = _lack(bad, ("cash", "fin_cur", "debt", "equity", "rev"))
            elif any(p["nopat"] is None for p in series[-n:]):
                why[name] = "缺營業利益或算不出稅率"
            else:
                why[name] = "平均投入資本不是正數"
    # ---- 毛利率標準差（百分點；樣本標準差）
    tail = years[-n_gm:]
    gms = [
        fy["gp"] / fy["rev"] * 100 for fy in tail if fy["gp"] is not None and fy["rev"] is not None and fy["rev"] > 0
    ]
    if len(tail) == n_gm and len(gms) == n_gm and _consecutive(tail):
        vals["gmSd"] = _sd(gms)
    else:
        why["gmSd"] = f"年度毛利率不足連續 {n_gm} 年"
    # ---- 資本支出 ÷ 營收：自身近 5 年中位數
    tail = years[-n_capex:]
    ratios = [
        fy["capex"] / fy["rev"] for fy in tail if fy["capex"] is not None and fy["rev"] is not None and fy["rev"] > 0
    ]
    if len(tail) == n_capex and len(ratios) == n_capex:
        vals["capexRevMed5"] = _med(ratios)
    else:
        why["capexRevMed5"] = WHY_NO_DETAIL if not has_detail else f"年度資本支出不足 {n_capex} 年"
    # ---- 近四季：最新一季的資產負債表與近四季的損益、現金流量
    last_any = max(acc.rows)
    out["eps_ttm"] = ttm(acc.rows, last_any, "eps")
    if not acc.detail:
        why.update(dict.fromkeys(("ndEbitda", "capexRev", "fcfYield"), WHY_NO_DETAIL))
        return out
    # 最新一季；那一季湊不出近四季（缺去年同季的完整財報，例如只有比較欄帶來的單獨一季）時，往前找最近一個湊得出來的期別
    keys = sorted(acc.detail, reverse=True)
    key = next((k for k in keys if ttm(acc.rows, k, "dep") is not None), keys[0])
    row = acc.rows[key]
    out["period"] = f"{key[0]}Q{key[1]}"
    t = {n: ttm(acc.rows, key, n) for n in ("revenue", "op_income", "dep", "amort", "cfo", "capex")}
    bs = fin_year(row, key[0], 1.0)
    ebitda = _total(t, ("op_income", "dep", "amort"))
    quarter_gap = "缺去年同季或去年全年的累計數字" if key[1] != 4 else "缺科目"
    if ebitda is None:
        why["ndEbitda"] = f"近四季營業利益、折舊或攤銷算不出來（{quarter_gap}）"
    elif ebitda <= 0:
        why["ndEbitda"] = "近四季 EBITDA 不是正數"
    elif bs["debt"] is None or bs["cash"] is None:
        why["ndEbitda"] = _lack(bs, ("debt", "cash"))
    else:
        # 租賃負債主表沒有單獨列示時當 0（與前端 enterpriseValue 同一口徑），另外標記 no_lease
        out["no_lease"] = bs["lease"] is None
        vals["ndEbitda"] = (bs["debt"] + (bs["lease"] or 0.0) - bs["cash"]) / ebitda
    if t["capex"] is None or t["revenue"] is None or t["revenue"] <= 0:
        why["capexRev"] = f"近四季資本支出或營收算不出來（{quarter_gap}）"
    else:
        vals["capexRev"] = t["capex"] / t["revenue"]
    if t["cfo"] is None or t["capex"] is None:
        why["fcfYield"] = f"近四季營業現金流或資本支出算不出來（{quarter_gap}）"
    else:
        out["fcf"] = t["cfo"] - t["capex"]

    def mm(v: float | None) -> float | None:
        return None if v is None else v / 1000.0

    out["ttm"] = {
        "period": out["period"],
        "rev": mm(t["revenue"]),
        "oi": mm(t["op_income"]),
        "ebitda": mm(ebitda),
        "ocf": mm(t["cfo"]),
        "capex": mm(t["capex"]),
        "eps": ttm(acc.rows, key, "eps"),
        "cash": mm(bs["cash"]),
        "fin_cur": mm(bs["fin_cur"]),
        "debt": mm(bs["debt"]),
        "lease": mm(bs["lease"]),
        "equity": mm(bs["equity"]),
    }
    return out


# ------------------------------------------------------------------ 價格：期間報酬
def window_returns(adj_ff: pd.DataFrame, idx: pd.DatetimeIndex, e: int, far: int, near: int) -> pd.Series:
    """到第 e 個交易日為止，far 個月前 → near 個月前的報酬（還原價＝含息；near＝0 就是到當天）。

    adj_ff＝還原價往前補最多 price_stale_days 個交易日；端點那一天（或之前幾天內）沒有價格、或資料起點太晚 → NaN。
    """
    a = int(idx.searchsorted(idx[e] - pd.DateOffset(months=far), side="right")) - 1
    b = int(idx.searchsorted(idx[e] - pd.DateOffset(months=near), side="right")) - 1 if near else e
    if a < 0 or b <= a:
        return pd.Series(np.nan, index=adj_ff.columns)
    base = adj_ff.iloc[a]
    return adj_ff.iloc[b] / base.where(base > 0) - 1


def _one(s: pd.Series | None, idx: pd.DatetimeIndex, e: int, far: int, near: int, stale: int) -> float | None:
    if s is None:
        return None
    v = window_returns(s.ffill(limit=stale).to_frame("x"), idx, e, far, near)["x"]
    return float(v) if np.isfinite(v) else None


# ------------------------------------------------------------------ 特徵籃子（風格的第二個溫度計；延伸做法）
STYLES = ("value", "quality", "momentum", "size", "lowvol")


@dataclass
class Baskets:
    """每個快照日（每月第一個交易日）的特徵籃子。monthly：{風格: {快照日: 持有到下一個快照日的等權報酬}}。"""

    snap_dates: list[str] = field(default_factory=list)
    monthly: dict[str, dict[str, float | None]] = field(default_factory=dict)
    counts: dict[str, dict[str, int]] = field(default_factory=dict)
    members: dict[str, list[str]] = field(default_factory=dict)  # 最新快照日的成員
    pct: dict[str, dict[str, float]] = field(default_factory=dict)  # 最新快照日：風格 → 代號 → 特徵百分位
    date: str | None = None
    universe: int = 0

    def for_tailwind(self, rules: dict[str, str]) -> dict[str, dict[str, Any]]:
        return {
            k: {"monthly": self.monthly.get(k, {}), "n": self.counts.get(k, {}), "rule": rules.get(k)} for k in STYLES
        }


def _rank01(s: pd.Series) -> pd.Series:
    """名次換成 0–1（越大越好；同值取平均名次）。"""
    return s.rank(method="average") / len(s)


def _top(score: pd.Series, top_pct: float) -> list[str]:
    """分數最高的前 top_pct%（無條件進位；同分照代號）。"""
    n = math.ceil(len(score) * top_pct / 100)
    order = sorted(score.index, key=lambda c: (-float(score[c]), str(c)))
    return [str(c) for c in order[:n]]


class FundCache:
    """各檔在「看得到的最新期別」之下的財報衍生數字（同一個期別只算一次）。"""

    def __init__(self, accounts: dict[str, Accounts], rule: RoicRule, cfg: dict[str, Any]) -> None:
        self.accounts, self.rule, self.cfg = accounts, rule, cfg
        self._cache: dict[tuple[str, Key], dict[str, Any]] = {}

    def at(self, code: str, key: Key) -> dict[str, Any]:
        k = (code, key)
        if k not in self._cache:
            acc = self.accounts.get(code)
            self._cache[k] = fundamentals(acc.upto(key) if acc else None, self.rule, self.cfg)
        return self._cache[k]


def build_baskets(
    p: Any,
    funds: FundCache,
    listing: dict[str, str],
    cfg: dict[str, Any],
    n_snap: int = 13,
    stale: int = 5,
) -> Baskets:
    """每月快照日依特徵組籃子（等權），算出持有到下一個快照日的報酬。p：build.Panels。

    - 樣本：普通股，排除 cfg.exclude_industry（金融保險）、掛牌未滿 listed_months 個月、平均日成交值最低的 liquidity_drop_pct%。
    - 價值＝盈餘殖利率（官方本益比的倒數；近四季虧損排最後）與淨值股價比（淨值比的倒數）的名次平均；
      品質＝標準化 ROIC 近 3 年均值、毛利率 5 年標準差（低為佳）、淨負債 ÷ EBITDA（低為佳）的名次平均（三項都要有）；
      動能＝12 個月前到 1 個月前的含息報酬；規模＝市值小；低波動＝近一年日報酬標準差小。各取前 top_pct%。
    - 沒有前視：成員只用快照日當天收盤以前的價格，以及當天已過法定申報期限的財報；報酬從快照日收盤算到下一個快照日收盤。
    - 某個月有特徵值的不到 min_names 檔（例：財報或價格的歷史太短）→ 那個月沒有籃子（None），不縮短期間。
    """
    from pipeline.core.normalize import is_common_stock
    from pipeline.derive import tailwind

    dates = p.dates
    out = Baskets(monthly={k: {} for k in STYLES}, counts={k: {} for k in STYLES})
    snaps = tailwind.snapshot_positions(dates)
    if not snaps:
        return out
    excl = set(cfg.get("exclude_industry") or [])
    cand = [c for c in p.codes if is_common_stock(c) and p.industries.get(c) not in excl]
    if not cand:
        return out
    idx = pd.DatetimeIndex(dates)
    close = p.close[cand]
    adj = p.adj_close[cand]
    adj_ff = adj.ffill(limit=stale)
    liq = p.value[cand].rolling(int(cfg["liquidity_days"]), min_periods=int(cfg["liquidity_min_days"])).mean()
    vol = adj.pct_change(fill_method=None).rolling(int(cfg["vol_days"]), min_periods=int(cfg["vol_min_days"])).std()
    shares = pd.Series({c: p.shares.get(c, np.nan) for c in cand}, dtype=float)
    pe, pb = p.pe[cand], p.pb[cand]
    first = {c: adj[c].first_valid_index() for c in cand}
    top_pct, min_names = float(cfg["top_pct"]), int(cfg["min_names"])
    need = snaps[-(n_snap + 12) :]
    out.snap_dates = [dates[i] for i in snaps]
    members_at: dict[int, dict[str, list[str] | None]] = {}
    for t in need:
        day = dates[t]
        cutoff = str((idx[t] - pd.DateOffset(months=int(cfg["listed_months"]))).date())
        listed = [c for c in cand if (listing.get(c) or first[c] or "9999") <= cutoff and np.isfinite(close[c].iloc[t])]
        lq = liq.iloc[t].reindex(listed).dropna()
        if lq.empty:
            members_at[t] = dict.fromkeys(STYLES)
            continue
        uni = list(lq[lq >= lq.quantile(float(cfg["liquidity_drop_pct"]) / 100)].index)
        key = visible_key(day)
        f = {c: funds.at(c, key) for c in uni}
        pe_t, pb_t = pe.iloc[t].reindex(uni), pb.iloc[t].reindex(uni)
        ey = (1 / pe_t).where(pe_t > 0)
        # 近四季虧損（官方沒有本益比、近四季 EPS ≤ 0）排最後
        loss = [c for c in uni if not np.isfinite(ey[c]) and f[c]["eps_ttm"] is not None and f[c]["eps_ttm"] <= 0]
        ey.loc[loss] = -np.inf
        bp = (1 / pb_t).where(pb_t > 0)
        both = ey.notna() & bp.notna()
        q = pd.DataFrame({n: {c: f[c]["values"][n] for c in uni} for n in ("roic3", "gmSd", "ndEbitda")}, dtype=float)
        q = q.dropna()
        feats: dict[str, pd.Series] = {
            "value": (_rank01(ey[both]) + _rank01(bp[both])) / 2,
            "quality": (_rank01(q["roic3"]) + _rank01(-q["gmSd"]) + _rank01(-q["ndEbitda"])) / 3
            if len(q)
            else pd.Series(dtype=float),
            "momentum": window_returns(adj_ff[uni], idx, t, 12, 1).dropna(),
            "size": (-(close.iloc[t].reindex(uni) * shares.reindex(uni))).dropna(),
            "lowvol": (-vol.iloc[t].reindex(uni)).dropna(),
        }
        members_at[t] = {k: (_top(s, top_pct) if len(s) >= min_names else None) for k, s in feats.items()}
        if t == need[-1]:
            out.date, out.universe = day, len(uni)
            for k, s in feats.items():
                if len(s) >= min_names:
                    r = (s.rank(method="average") - 0.5) / len(s) * 100
                    out.pct[k] = {str(c): round(float(v), 1) for c, v in r.items()}
                    out.members[k] = members_at[t][k] or []
    for a, b in pairwise(need):
        for k in STYLES:
            mem = members_at[a][k]
            if not mem:
                out.monthly[k][dates[a]] = None
                continue
            r = (adj_ff.iloc[b].reindex(mem) / adj.iloc[a].reindex(mem) - 1).dropna()
            out.monthly[k][dates[a]] = float(r.mean()) if len(r) else None
            out.counts[k][dates[a]] = len(mem)
    for k in STYLES:
        last = members_at[need[-1]][k]
        if last:
            out.counts[k][dates[need[-1]]] = len(last)
    return out


# ------------------------------------------------------------------ 同業籃子
def _r(v: float | None, nd: int = 4) -> float | None:
    return None if v is None or not math.isfinite(v) else round(float(v), nd)


def peer_row(code: str, name: str, fund: dict[str, Any]) -> dict[str, Any]:
    """同業的一列：各年度的標準化 ROIC、三年投入資本成長率、設備老舊程度、最新會計年度的 NOPAT 率與資本週轉率。"""
    series, years = fund["series"], fund["years"]
    b = latest_point(series)
    a = next((p for p in series if b is not None and p["y"] == b["y"] - 3), None)
    grow = b["ic"] / a["ic"] - 1 if a and b and a["ic"] is not None and b["ic"] is not None and a["ic"] > 0 else None
    last = years[-1] if years else {}
    gross, dep = last.get("ppe_gross"), last.get("acc_dep")
    return {
        "code": code,
        "name": name,
        "roic": {str(p["y"]): _r(p["roic"]) for p in series[-10:]},
        "ic3g": _r(grow),
        "age": _r(dep / gross) if gross is not None and dep is not None and gross > 0 else None,
        "margin": _r(series[-1]["margin"]) if series else None,
        "turnover": _r(series[-1]["turnover"]) if series else None,
    }


def peers_for(
    code: str,
    layers: Any,
    rows: dict[str, dict[str, Any]],
    fy: int | None,
    min_n: int = 5,
) -> dict[str, Any] | None:
    """這一檔的同業籃子（含自己）：主要細族群；最新會計年度有標準化 ROIC 的不足 min_n 家 → 改用官方產業並註明。

    layers：sectors.Layers；rows：代號 → peer_row（只有非金融、有年度科目的普通股）。fy：這一檔最新的會計年度。
    """

    def pick(gid: str | None) -> tuple[str | None, str | None, list[dict[str, Any]], int]:
        g = layers.groups.get(gid) if gid else None
        if g is None:
            return None, None, [], 0
        got = [rows[c] for c in g.members if c in rows]
        have = sum(1 for r in got if fy is not None and r["roic"].get(str(fy)) is not None)
        return gid, g.name, got, have

    fine = pick(next(iter(layers.fine_of.get(code) or []), None))
    official = pick(layers.official_of.get(code))
    if fine[3] >= min_n:
        return {"gid": fine[0], "name": fine[1], "level": "fine", "note": None, "rows": fine[2]}
    year = f"{fy} 年" if fy else "最新年度"
    if official[2] and (official[3] >= min_n or official[3] > fine[3]):
        why = f"細族群「{fine[1]}」{year}有標準化 ROIC 的只有 {fine[3]} 家" if fine[0] else "沒有細族群"
        note = f"{why}，改用官方產業「{official[1]}」（{official[3]} 家；籃子裡混了不同生意）"
        if official[3] < min_n:
            note += f"，仍不足 {min_n} 家"
        return {"gid": official[0], "name": official[1], "level": "official", "note": note, "rows": official[2]}
    if fine[2]:
        note = f"細族群「{fine[1]}」{year}有標準化 ROIC 的只有 {fine[3]} 家（不足 {min_n} 家），官方產業也沒有更多"
        return {"gid": fine[0], "name": fine[1], "level": "fine", "note": note, "rows": fine[2]}
    return {
        "gid": None,
        "name": None,
        "level": "none",
        "note": "沒有可以比較的同業（同族群的公司都還沒有完整財報）",
        "rows": [],
    }


# ------------------------------------------------------------------ 輸出：research/metrics.json、research/{code}.json
METRIC_KEYS = (
    "roic3",
    "roicLast",
    "gmSd",
    "ndEbitda",
    "rel12",
    "abs12",
    "rel6",
    "pe",
    "peMed5",
    "fcfYield",
    "capexRev",
    "capexRevMed5",
    "sectorRel12",
)
#: metrics.json 的欄位順序（前端用 columns 找位置）。peYears＝近 5 年有本益比的交易日折合幾年；ndNoLease＝淨負債沒有算到租賃負債
COLUMNS = ("code", "sector", "fin", "period", "fy", *METRIC_KEYS, "baskets", "basket_pct", "peYears", "ndNoLease")
_DIGITS = {"gmSd": 2, "ndEbitda": 2, "pe": 2, "peMed5": 2}
SOURCE_NAME = "公開資訊觀測站・個別公司財務報表（合併）"


def sector_relative(
    wind: dict[str, Any] | None,
    p: Any,
    adj_ff: pd.DataFrame,
    idx: pd.DatetimeIndex,
    e: int,
    months: int,
    skip: int,
    stale: int,
    basket_min: int = 5,
) -> tuple[dict[str, float | None], set[str]]:
    """各類股 months 個月前到 skip 個月前的相對報酬（類股報酬指數 − 大盤）；權值股帶動的類股改用排除最大權值股的等權籃子。

    wind：attribution.build 帶回的 {thermos, tailwind}。回傳（類股 → 相對報酬, 用籃子算的類股）。
    """
    from pipeline.derive import tailwind

    if not wind or wind.get("thermos") is None or not wind.get("tailwind"):
        return {}, set()
    th = wind["thermos"]
    rm = _one(th.col("mkt"), idx, e, months, skip, stale)
    out: dict[str, float | None] = {}
    by_basket: set[str] = set()
    for item in wind["tailwind"].get("sectors") or []:
        key = str(item["key"])
        if rm is None:
            out[key] = None
        elif item.get("led"):
            # 權值股帶動：上市同類股的普通股，排除快照日市值最大的那一檔，等權
            top = (item.get("top") or {}).get("code")
            mem = [
                c
                for c in adj_ff.columns
                if c != top and p.markets.get(c) == "twse" and tailwind.sector_key(p.industries.get(c)) == key
            ]
            r = window_returns(adj_ff[mem], idx, e, months, skip).dropna() if mem else pd.Series(dtype=float)
            out[key] = float(r.mean()) - rm if len(r) >= basket_min else None
            by_basket.add(key)
        else:
            rs = _one(th.col(f"sector:{key}"), idx, e, months, skip, stale)
            out[key] = rs - rm if rs is not None else None
    return out, by_basket


def garp_input(
    code: str, info: dict[str, Any], mcap: pd.Series, layers: Any, peer_rows: dict[str, dict[str, Any]], min_n: int
) -> dict[str, Any]:
    """garp.table 的一列輸入：年度科目、最新一季的資產負債、市值（百萬元）、同業（不含自己）的三年資本成長。"""
    f = info["fund"]
    good = f["status"] == "ok" and not info["fin"]
    cap = mcap.get(code)
    peers = peers_for(code, layers, peer_rows, f["fy"], min_n) if good else None
    return {
        "code": code,
        "fin": info["fin"],
        "years": f["years"] if good else [],
        "bs": f["ttm"] if good else None,
        "mcap": float(cap) / 1e6 if cap is not None and np.isfinite(cap) else None,
        "peers": [r["ic3g"] for r in (peers or {}).get("rows", []) if r["code"] != code and r["ic3g"] is not None],
    }


def build(
    *,
    p: Any,
    detail: pd.DataFrame | None,
    fin: pd.DataFrame | None,
    market: pd.Series | None,
    layers: Any,
    out: Path | None,
    codes: list[str] | None = None,
    listing: dict[str, str] | None = None,
    pe_full: pd.DataFrame | None = None,
    wind: dict[str, Any] | None = None,
    baskets: Baskets | None = None,
    funds: FundCache | None = None,
    cfg: dict[str, Any] | None = None,
    keep: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """寫出 research/metrics.json 與 research/{代號}.json（普通股），回傳覆蓋率與缺資料的原因統計。

    p：build.Panels；detail／fin：fin_detail 與彙總表；market：發行量加權股價報酬指數（與 p.dates 對齊）；layers：sectors.Layers；
    codes：要寫個股檔的代號（預設全部普通股）；pe_full：完整歷史的每日本益比（交易日 × 代號；沒有就用 p.pe）；
    wind：attribution.build 帶回的溫度計與順風檢查（沒有 → 類股相對報酬是空值）；out＝None 只算不寫（research-coverage）。
    keep：把算好的原始數字帶回給後面的模組（公司研究的警訊用）：metrics（代號 → 指標）、peer_rows（代號 → 同業一列）。
    """
    from pipeline.core.normalize import is_common_stock
    from pipeline.derive import tailwind
    from pipeline.derive.export import write_json

    c = cfg or standard_cfg()
    rule = roic_rule(c)
    stale, skip = int(c["price_stale_days"]), int(c["momentum_skip"])
    m_long, m_mid = (int(x) for x in c["momentum_months"])
    dates = p.dates
    e = len(dates) - 1
    idx = pd.DatetimeIndex(dates)
    commons = [x for x in p.codes if is_common_stock(x)]
    funds = funds or FundCache(accounts_by_code(detail, fin), rule, c)
    key_now = visible_key(dates[-1])
    adj = p.adj_close[commons]
    adj_ff = adj.ffill(limit=stale)
    # ---- 動能：12-1、6-1 個月的含息報酬，減同一段期間的大盤
    mk = market.reindex(dates).astype(float) if market is not None else None
    stock_r = {m: window_returns(adj_ff, idx, e, m, skip) for m in (m_long, m_mid)}
    mkt_r = {m: _one(mk, idx, e, m, skip, stale) for m in (m_long, m_mid)}
    # ---- 本益比：官方本益比（虧損沒有）；自身近 5 年每日本益比的中位數
    pe_hist = pe_full if pe_full is not None and not pe_full.empty else p.pe
    pe_hist = pe_hist.where(pe_hist > 0)
    start = str((idx[e] - pd.DateOffset(years=int(c["pe_years"]))).date())
    window = pe_hist.loc[(pe_hist.index > start) & (pe_hist.index <= dates[-1])]
    # 一年的交易日數：用這段期間實際的交易日曆（資料起點比 5 年前晚時用已有的部分估），大約 243 天
    span_days = max((idx[e] - pd.Timestamp(max(start, str(pe_hist.index[0])))).days, 1) if len(pe_hist) else 1
    per_year = len(window) / (span_days / 365.25) if len(window) else 243.0
    pe_count = window.notna().sum()
    pe_med = window.median()
    sec_rel, sec_basket = sector_relative(wind, p, adj_ff, idx, e, m_long, skip, stale)
    thermos = (wind or {}).get("thermos")
    sectors_known = set(thermos.sectors) if thermos is not None else None
    mcap = (
        p.close[commons].ffill(limit=stale).iloc[e] * pd.Series({x: p.shares.get(x, np.nan) for x in commons})
    ).astype(float)
    last_price = {x: p.close[x].last_valid_index() for x in commons}
    rows: list[list[Any]] = []
    gaps: dict[str, dict[str, int]] = {k: {} for k in METRIC_KEYS}
    coverage = dict.fromkeys(METRIC_KEYS, 0)
    per_code: dict[str, dict[str, Any]] = {}
    peer_rows: dict[str, dict[str, Any]] = {}
    for code in commons:
        fin_sector = str(p.industries.get(code) or "").startswith(FIN_INDUSTRY)
        f = funds.at(code, key_now)
        v: dict[str, float | None] = dict.fromkeys(METRIC_KEYS)
        why: dict[str, str] = {}
        if fin_sector:
            why.update(
                dict.fromkeys(
                    ("roic3", "roicLast", "gmSd", "ndEbitda", "fcfYield", "capexRev", "capexRevMed5"), WHY_FIN
                )
            )
        else:
            v.update(f["values"])
            why.update(f["why"])
            cap = mcap.get(code)
            if f["fcf"] is not None:
                if cap is not None and np.isfinite(cap) and cap > 0:
                    v["fcfYield"] = f["fcf"] * 1000 / float(cap)
                else:
                    why["fcfYield"] = "沒有市值（缺收盤價或發行股數）"
        for m, rel, absn in ((m_long, "rel12", "abs12"), (m_mid, "rel6", None)):
            r = stock_r[m].get(code)
            if r is None or not np.isfinite(r):
                why[rel] = f"價格資料不足 {m} 個月（或期間端點沒有成交）"
                if absn:
                    why[absn] = why[rel]
                continue
            if absn:
                v[absn] = float(r)
            if mkt_r[m] is None:
                why[rel] = "沒有大盤含息報酬指數"
            else:
                v[rel] = float(r) - float(mkt_r[m])  # type: ignore[arg-type]
        pe_now = p.pe[code].iloc[e] if code in p.pe.columns else np.nan
        if np.isfinite(pe_now) and pe_now > 0:
            v["pe"] = float(pe_now)
        else:
            eps = f["eps_ttm"]
            why["pe"] = "近四季虧損，沒有本益比" if eps is not None and eps <= 0 else "官方沒有公布本益比"
        years_pe = float(pe_count.get(code, 0)) / per_year if code in pe_count.index else 0.0
        if years_pe >= float(c["pe_min_years"]) and np.isfinite(pe_med.get(code, np.nan)):
            v["peMed5"] = float(pe_med[code])
        else:
            why["peMed5"] = (
                f"近 {c['pe_years']} 年有本益比的交易日折合不到 {c['pe_min_years']} 年（每日本益比的歷史不夠長，或期間內有虧損）"
            )
        sector = tailwind.sector_key(p.industries.get(code))
        if sectors_known is not None and sector not in sectors_known:
            sector = None
        if sector is not None and sec_rel.get(sector) is not None:
            v["sectorRel12"] = sec_rel[sector]
        else:
            why["sectorRel12"] = (
                "沒有對應的類股報酬指數" if sector is None or sector not in sec_rel else "類股報酬資料不足"
            )
        for k in METRIC_KEYS:
            if v[k] is not None:
                coverage[k] += 1
            else:
                reason = why.get(k, "資料不足")
                gaps[k][reason] = gaps[k].get(reason, 0) + 1
        in_baskets = [k for k in STYLES if baskets and code in set(baskets.members.get(k, []))]
        pct = {k: baskets.pct[k].get(code) for k in STYLES if baskets and k in baskets.pct} if baskets else {}
        rows.append(
            [
                code,
                sector,
                fin_sector,
                None if fin_sector else f["period"],
                None if fin_sector else f["fy"],
                *[_r(v[k], _DIGITS.get(k, 4)) for k in METRIC_KEYS],
                in_baskets,
                pct,
                round(years_pe, 1),
                bool(f["no_lease"]) and not fin_sector,
            ]
        )
        per_code[code] = {"fund": f, "fin": fin_sector, "why": why, "v": v}
        if not fin_sector and f["status"] == "ok":
            peer_rows[code] = peer_row(code, p.names.get(code, code), f)
    if keep is not None:
        keep["metrics"] = {c: {"v": i["v"], "why": i["why"]} for c, i in per_code.items()}
        keep["peer_rows"] = peer_rows
    periods = sorted({r[3] for r in rows if r[3]})
    basket_note = "、".join(
        f"{k} {sorted(by_basket)}" for k, by_basket in (("改用排除最大權值股的等權籃子", sec_basket),) if by_basket
    )
    metrics = {
        "date": dates[-1],
        "columns": list(COLUMNS),
        "rows": rows,
        "coverage": coverage,
        "total": len(commons),
        "sources": {
            "roic3": f"{SOURCE_NAME}；標準化口徑，近 {c['roic_mean_years']} 個會計年度平均",
            "roicLast": f"{SOURCE_NAME}；最新會計年度",
            "gmSd": f"年度毛利率近 {c['gm_sd_years']} 個會計年度的樣本標準差（百分點）；完整財報或財報彙總表",
            "ndEbitda": f"{SOURCE_NAME}；最新一季的資產負債表與近四季的營業利益、折舊、攤銷",
            "rel12": f"還原收盤價（含息）{m_long} 個月前到 {skip} 個月前的報酬，減發行量加權股價報酬指數同一段期間的報酬",
            "abs12": f"還原收盤價（含息）{m_long} 個月前到 {skip} 個月前的報酬",
            "rel6": f"還原收盤價（含息）{m_mid} 個月前到 {skip} 個月前的報酬，減大盤同一段期間的報酬",
            "pe": "證交所、櫃買中心每日公布的本益比（近四季虧損時沒有）",
            "peMed5": f"官方每日本益比近 {c['pe_years']} 年的中位數（有本益比的交易日折合不到 {c['pe_min_years']} 年不算）",
            "fcfYield": f"{SOURCE_NAME}；近四季（營業現金流 − 取得不動產、廠房及設備）÷ 市值",
            "capexRev": f"{SOURCE_NAME}；近四季資本支出 ÷ 營收",
            "capexRevMed5": f"{SOURCE_NAME}；年度資本支出 ÷ 營收近 {c['capex_med_years']} 個會計年度的中位數",
            "sectorRel12": "證交所類股報酬指數（含息）同一段期間的報酬減大盤"
            + (f"；{basket_note}" if basket_note else ""),
            "baskets": f"特徵籃子（延伸做法）：{baskets.date} 快照日的成員與特徵百分位"
            if baskets and baskets.date
            else "特徵籃子：資料不足",
            "period": f"財報期別 {periods[0]}～{periods[-1]}（依法定申報期限生效）" if periods else "還沒有完整財報",
        },
    }
    report = {
        "stocks": 0,
        "date": dates[-1],
        "total": len(commons),
        "coverage": coverage,
        "gaps": {k: sorted(g.items(), key=lambda t: -t[1])[:3] for k, g in gaps.items()},
        "basket_date": baskets.date if baskets else None,
    }
    if out is None:
        return report
    base = out / "research"
    if base.exists():
        for old in base.glob("*.json"):
            old.unlink()
    write_json(base / "metrics.json", metrics)
    # ---- 第 6 則：成長對不對得起價格（全市場一份；單檔頁由前端用同一套公式即時算）
    from pipeline.derive import garp

    n_peers = int(c["peers_min"])
    gt = garp.table([garp_input(x, per_code[x], mcap, layers, peer_rows, n_peers) for x in commons], dates[-1])
    write_json(base / "garp.json", gt)
    report["garp"] = gt["coverage"]
    # ---- 個股檔
    wk = (
        pd.Series(range(len(idx)), index=idx).groupby(idx.to_period("W-FRI")).max().to_numpy()[-int(c["price_weeks"]) :]
    )
    n = 0
    for code in codes if codes is not None else commons:
        info = per_code.get(code)
        if info is None:
            continue
        f = info["fund"]
        status = "fin" if info["fin"] else f["status"]
        years = f["years"] if status == "ok" else []
        last = years[-1] if years else {}
        missing = (
            [k for k in YEAR_KEYS if last.get(k) is None]
            if status == "ok"
            else ([] if status == "fin" else list(YEAR_KEYS))
        )
        cap = mcap.get(code)
        peers = peers_for(code, layers, peer_rows, f["fy"], int(c["peers_min"])) if status == "ok" else None
        acc = funds.accounts.get(code)
        write_json(
            base / f"{code}.json",
            {
                "code": code,
                "status": status,
                "unit": "百萬元",
                "years": [{k: (v if k == "y" else _r(v, 3)) for k, v in fy.items()} for fy in years],
                "ttm": None
                if status != "ok" or f["ttm"] is None
                else {k: (v if k == "period" else _r(v, 3)) for k, v in f["ttm"].items()},
                "mcap": _r(float(cap) / 1e6, 1) if cap is not None and np.isfinite(cap) else None,
                "price_date": last_price.get(code),
                "price_1y": [_r(float(x), 2) for x in adj[code].iloc[wk].to_numpy(dtype=float)],
                "peers": peers,
                "missing": missing,
                "source": {
                    "name": SOURCE_NAME,
                    "period": f["period"] if status == "ok" else None,
                    "fetched": acc.fetched if acc and status == "ok" else None,
                },
            },
        )
        n += 1
    report["stocks"] = n
    log.info("研究流程：%d 檔個股檔；標準化 ROIC 近三年均值 %d／%d 檔", n, coverage["roic3"], len(commons))
    return report


# ------------------------------------------------------------------ 覆蓋率（python -m pipeline research-coverage）
def coverage_report(store: Any) -> dict[str, Any]:
    """用 data 分支的資料算一次研究流程的數字（不寫檔）：每個指標有數字的檔數、缺資料的前三個原因、fin_detail 的入庫狀況。"""
    import tempfile

    from pipeline.derive import build as buildmod
    from pipeline.derive import dataset as dsmod
    from pipeline.derive import history
    from pipeline.derive import sectors as sectormod
    from pipeline.derive.extras import TAIEX_TR, index_series

    ds = dsmod.load(store)
    if not ds.dates:
        return {"error": "沒有收盤行情資料"}
    history.trim_window(ds)
    p = buildmod.build_panels(ds)
    active = [c for c in p.codes if pd.notna(p.close[c].iloc[-20:]).any()]
    layers = sectormod.build_layers(active, p.names, p.industries)
    ctx = buildmod.prepare_research(ds, p)
    with tempfile.TemporaryDirectory() as tmp:
        # 順風檢查（類股是不是權值股帶動）要先算；逐檔的報酬拆解不需要
        ctx["attribution"] = buildmod.build_attribution(ds, p, layers.fine_of, Path(tmp), ctx, stocks=False)
    funds: FundCache | None = ctx.get("funds")
    report = build(
        p=p,
        detail=ds.table("fin_detail"),
        fin=ds.table("financials"),
        market=index_series(ds, TAIEX_TR, p.dates),
        layers=layers,
        out=None,
        listing=ctx.get("listing"),
        pe_full=buildmod.full_pe(ds, p),
        wind=ctx.get("wind"),
        baskets=ctx.get("baskets"),
        funds=funds,
    )
    detail = ds.table("fin_detail")
    report["fin_detail"] = {
        "companies": int(detail["code"].nunique()) if not detail.empty else 0,
        "rows": len(detail),
        "years": sorted({int(y) for y in detail["year"].unique()}) if not detail.empty else [],
        "named_rows": int((detail["fmt"] == "named").sum()) if not detail.empty and "fmt" in detail.columns else 0,
        "pending": (ds.manifest.get("fin_detail") or {}).get("remaining"),
    }
    if ctx.get("error"):
        report["prepare_error"] = ctx["error"]
    if isinstance(ctx.get("attribution"), dict) and ctx["attribution"].get("error"):
        report["wind_error"] = ctx["attribution"]["error"]
    return report


def coverage_text(report: dict[str, Any]) -> str:
    """覆蓋率的 Markdown 表格（貼在 PR 說明）。"""
    if report.get("error"):
        return f"研究流程覆蓋率：{report['error']}\n"
    total = int(report["total"])
    fd = report.get("fin_detail") or {}
    lines = [
        f"## 研究流程第一階段：指標覆蓋率（資料日 {report['date']}；普通股 {total} 檔）",
        "",
        f"個別公司完整財報（fin_detail）：{fd.get('companies', 0)} 家、{fd.get('rows', 0)} 列"
        f"（其中舊格式 {fd.get('named_rows', 0)} 列）；還沒抓的報表 {fd.get('pending') if fd.get('pending') is not None else '—'} 份；"
        f"特徵籃子快照日 {report.get('basket_date') or '—'}",
        "",
        "| 指標 | 有數字 | 比例 | 沒有數字的主要原因（檔數） |",
        "|---|---|---|---|",
    ]
    for k in METRIC_KEYS:
        n = int(report["coverage"].get(k, 0))
        why = "；".join(f"{reason}（{cnt}）" for reason, cnt in report["gaps"].get(k, [])) or "—"
        lines.append(f"| {k} | {n} | {n / total * 100 if total else 0:.0f}% | {why} |")
    for key, label in (("prepare_error", "科目表或特徵籃子失敗"), ("wind_error", "順風檢查失敗")):
        if report.get(key):
            lines.append(f"\n{label}：{report[key]}")
    return "\n".join(lines) + "\n"
