"""Vincent 選股（2026-12；DECISIONS #477、METHODOLOGY §4.20）：全市場普通股的經濟性、持續性、治理與市場預期指標。

輸出：
- vincent/screen.json：每檔一列的指標（小數；沒有數字是空值，why 欄寫缺哪一項）。條件的門檻在前端判定（config/vincent.yml），
  這裡只算數字，改門檻不用重跑資料。
- vincent/{代號}.json：年度的淨利、EPS、ROE、股利（金融業也有）與內部人申報轉讓紀錄（公司頁用）。

口徑：ROIC、投入資本、NOPAT 一律用研究流程的標準化算法（derive/research.py）；年度科目只看已過法定申報期限的期別（沒有前視）。
缺任何一項 → 沒有數字，不補估計值、不用別的指標頂替。
"""

from __future__ import annotations

import logging
import math
from collections.abc import Mapping, Sequence
from itertools import pairwise
from pathlib import Path
from statistics import median
from typing import Any

import numpy as np
import pandas as pd

from pipeline.core import config
from pipeline.derive import research as R

log = logging.getLogger(__name__)

N = float | None

#: screen.json 的欄位順序（前端用 columns 找位置）
COLUMNS = (
    "code",
    "fin",
    "fy",
    "period",
    "roic3",
    "roic_last",
    "roic_min5",
    "peer_roic3",
    "roe3",
    "margin",
    "turnover",
    "cash_conv5",
    "fcf_conv5",
    "nd_ebitda",
    "rev_cagr5",
    "incr_roic3",
    "reinvest5",
    "intrinsic",
    "trough_up",
    "gm_sd",
    "capital_cagr5",
    "payout5",
    "div_cover5",
    "rec_gap3",
    "inv_gap3",
    "pledge_pct",
    "insider_pct",
    "transfer_pct",
    "mcap",
    "liq",
    "pe",
    "pb",
    "fcf_yield",
    "implied_g",
    "norm_margin",
    "why",
    "na",
)
METRICS = tuple(c for c in COLUMNS if c not in ("code", "fin", "fy", "period", "why", "na"))

WHY_DETAIL = R.WHY_NO_DETAIL
WHY_FIN = R.WHY_FIN
#: 要解析版本 2 的完整財報才有的科目（股本、應收、存貨、股利）；舊版本抓的年度會自動重抓
WHY_REFETCH = "資料累積中：這個科目要重抓完整財報，排程補齊中"
MARKET_METHODS = ("一般交易", "鉅額逐筆", "盤後定價", "洽特定人")


def settings() -> dict[str, Any]:
    return dict(config.load("vincent")["params"])


def _ok(v: Any) -> bool:
    return R.ok(v)


def _div(a: N, b: N) -> N:
    return a / b if a is not None and b is not None and b != 0 else None


def cagr(first: N, last: N, years: int) -> N:
    """年化成長；起訖任一個不是正數 → None（不能開根號）。"""
    if first is None or last is None or first <= 0 or last <= 0 or years <= 0:
        return None
    return float((last / first) ** (1 / years) - 1)


def _tail(years: Sequence[R.FinYear], n: int) -> list[R.FinYear] | None:
    """最後 n 個連續會計年度；不足或不連續 → None。"""
    tail = list(years[-n:])
    if len(tail) < n or any(b["y"] != a["y"] + 1 for a, b in pairwise(tail)):
        return None
    return tail


def _sum(rows: Sequence[R.FinYear], key: str) -> N:
    vals = [r.get(key) for r in rows]
    if any(v is None for v in vals):
        return None
    return float(sum(vals))  # type: ignore[arg-type]


def _missing_reason(years: Sequence[R.FinYear], key: str, n: int, label: str) -> str:
    """某個年度科目缺的原因：新科目（解析版本 2）寫重抓中，其他寫缺哪一項。"""
    if _tail(years, n) is None:
        return f"連續的會計年度不足 {n} 年"
    if key in R.EXTRA_YEAR_KEYS and key not in ("ni", "eps", "eqp"):
        return WHY_REFETCH
    return f"缺科目：{label}（近 {n} 年要齊全）"


def annual_metrics(
    years: Sequence[R.FinYear], fin: bool, rule: R.RoicRule
) -> tuple[dict[str, N], dict[str, str], set[str]]:
    """由年度科目算出指標。回傳（數值, 缺的原因, 不適用的指標）。"""
    v: dict[str, N] = {}
    why: dict[str, str] = {}
    na: set[str] = set()

    def put(name: str, value: N, reason: str) -> None:
        v[name] = value
        if value is None:
            why[name] = reason

    # ---- ROE（金融業也算）：歸屬母公司淨利 ÷ 年初年末平均的母公司權益
    roes: list[float] = []
    tail = _tail(years, 4)
    if tail:
        for before, after in pairwise(tail):
            ni, e0, e1 = after.get("ni"), before.get("eqp"), after.get("eqp")
            if ni is not None and e0 is not None and e1 is not None and e0 + e1 > 0:
                roes.append(ni / ((e0 + e1) / 2))
    put("roe3", sum(roes) / 3 if len(roes) == 3 else None, "淨利或權益不足連續 4 年")
    if fin:
        for name in METRICS:
            if name not in ("roe3", "mcap", "liq", "pe", "pb", "pledge_pct", "insider_pct", "transfer_pct", "payout5"):
                why[name] = WHY_FIN
                v[name] = None
        return v, why, na

    series = R.roic_series(years, rule)
    last = series[-1] if series else None
    put("roic_last", last["roic"] if last else None, "最新年度算不出 ROIC（缺科目）")
    put("roic3", R.mean_last(series, 3), "近 3 個會計年度的 ROIC 不齊")
    five = series[-5:]
    put(
        "roic_min5",
        min(p["roic"] for p in five) if len(five) == 5 and all(p["roic"] is not None for p in five) else None,
        "近 5 個會計年度的 ROIC 不齊",
    )
    put("margin", last["margin"] if last else None, "缺營業利益或稅率")
    put("turnover", last["turnover"] if last else None, "缺投入資本或營收")

    five_y = _tail(years, 5)
    ocf = _sum(five_y, "ocf") if five_y else None
    ni = _sum(five_y, "ni") if five_y else None
    capex = _sum(five_y, "capex") if five_y else None
    put(
        "cash_conv5",
        ocf / ni if ocf is not None and ni is not None and ni > 0 else None,
        "近 5 年淨利合計不是正數" if ni is not None and ni <= 0 else "近 5 年營業現金流或淨利不齊",
    )
    fcf = ocf - capex if ocf is not None and capex is not None else None
    put("fcf_conv5", fcf / ni if fcf is not None and ni is not None and ni > 0 else None, "近 5 年現金流或淨利不齊")

    six = _tail(years, 6)
    g = cagr(six[0].get("rev"), six[-1].get("rev"), 5) if six else None
    put("rev_cagr5", g, "連續 6 個會計年度的營收不齊")

    # ---- 增量 ROIC（和 3 年前比）與再投資率（近 5 年）
    nopat = [p["nopat"] for p in series]
    ic = [p["ic"] for p in series]
    four = _tail(years, 4)
    if four and nopat[-1] is not None and nopat[-4] is not None and ic[-1] is not None and ic[-4] is not None:
        grow = ic[-1] - ic[-4]
        if grow <= abs(ic[-4]) * float(config.load("quality")["incremental"]["min_capital_growth_pct"]) / 100:
            v["incr_roic3"] = None
            na.add("incr_roic3")
            why["incr_roic3"] = "投入資本和 3 年前比沒有明顯增加，不適用"
        else:
            put("incr_roic3", R.incremental_of(nopat[-4], nopat[-1], ic[-4], ic[-1]), "缺投入資本")
    else:
        put("incr_roic3", None, "近 4 個會計年度的 NOPAT 或投入資本不齊")
    if (
        len(series) >= 6
        and six
        and ic[-1] is not None
        and ic[-6] is not None
        and all(x is not None for x in nopat[-5:])
    ):
        total = float(sum(nopat[-5:]))  # type: ignore[arg-type]
        put("reinvest5", (ic[-1] - ic[-6]) / total if total > 0 else None, "近 5 年 NOPAT 合計不是正數")
    else:
        put("reinvest5", None, "連續 6 個會計年度的投入資本不齊")
    rr, inc = v.get("reinvest5"), v.get("incr_roic3")
    put("intrinsic", rr * inc if rr is not None and inc is not None and rr > 0 else None, "缺再投資率或增量 ROIC")

    # ---- 營業利益率谷底：近 4 年最低 − 再前 4 年最低
    eight = _tail(years, 8)
    oms = [_div(y.get("oi"), y.get("rev")) for y in eight] if eight else []
    put(
        "trough_up",
        min(oms[4:]) - min(oms[:4]) if len(oms) == 8 and all(m is not None for m in oms) else None,  # type: ignore[type-var,operator]
        "營業利益率不足連續 8 年",
    )

    # ---- 治理：股本、股利、應收、存貨
    cap_g = cagr(six[0].get("capital"), six[-1].get("capital"), 5) if six else None
    put("capital_cagr5", cap_g, _missing_reason(years, "capital", 6, "普通股股本"))
    paid = _sum(five_y, "div_paid") if five_y else None
    if paid is not None and paid <= 0:
        v["div_cover5"] = None
        na.add("div_cover5")
        why["div_cover5"] = "近 5 年沒有發放現金股利，不適用"
    else:
        put(
            "div_cover5",
            fcf / paid if fcf is not None and paid else None,
            _missing_reason(years, "div_paid", 5, "發放現金股利"),
        )
    four_cap = _tail(years, 4)
    rev_g3 = cagr(four_cap[0].get("rev"), four_cap[-1].get("rev"), 3) if four_cap else None
    for name, key, label in (("rec_gap3", "rec", "應收帳款"), ("inv_gap3", "inv", "存貨")):
        a = four_cap[0].get(key) if four_cap else None
        b = four_cap[-1].get(key) if four_cap else None
        rev_now = four_cap[-1].get("rev") if four_cap else None
        if a is not None and b is not None and rev_now and (a <= 0 or b <= 0) and b / rev_now < 0.01:
            v[name] = None
            na.add(name)
            why[name] = f"沒有{label}或金額很小，不適用"
            continue
        ga = cagr(a, b, 3)
        put(
            name,
            ga - rev_g3 if ga is not None and rev_g3 is not None else None,
            _missing_reason(years, key, 4, label),
        )
    return v, why, na


def implied_metrics(
    years: Sequence[R.FinYear],
    ttm: Mapping[str, Any] | None,
    mcap_m: N,
    cfg: Mapping[str, Any],
    rule: R.RoicRule,
) -> tuple[N, N, str | None]:
    """（隱含長期成長率, 常態 NOPAT 利潤率, 缺的原因）。

    常態 NOPAT＝近 N 年 NOPAT 利潤率中位數 × 近四季營收；企業價值＝市值＋有息負債＋租賃 − 現金。
    市場要求超出模型上限（成長率到折現率仍不夠貴）→ 隱含值取上限之上的哨兵 None，原因寫明。
    """
    n = int(cfg["margin_years"])
    series = R.roic_series(years, rule)
    margins = [p["margin"] for p in series[-n:]]
    if len(margins) < n or any(m is None for m in margins):
        return None, None, f"近 {n} 年的 NOPAT 利潤率不齊"
    norm = float(median(margins))  # type: ignore[type-var]
    if norm <= 0:
        return None, norm, "常態利潤率不是正數，反推不出成長率"
    if not ttm:
        return None, norm, "缺近四季財報"
    rev = ttm.get("rev")
    ev = R.enterprise_value(mcap_m, ttm.get("debt"), ttm.get("lease"), ttm.get("cash"))
    if rev is None or ev is None:
        return None, norm, "缺市值、近四季營收、負債或現金"
    r, ronic = float(cfg["r"]), float(cfg["ronic"])
    g = R.implied_growth(ev, norm * rev, r, ronic)
    if g is None:
        if ev <= 0:
            return None, norm, "企業價值不是正數（現金比市值加負債多）"
        return None, norm, "超出模型範圍（價格要求的成長高過折現率或低過 −50%）"
    return g, norm, None


def payout5(rows: R.Rows, dividends: Sequence[Mapping[str, Any]], last_date: str) -> N:
    """近 5 個完整年度：當年除息的現金股利合計 ÷ 前一年度 EPS 合計（至少 3 年有 EPS 且合計為正）。"""
    cash: dict[int, float] = {}
    for d in dividends:
        c = d.get("cash")
        if _ok(c) and c > 0:  # type: ignore[operator]
            y = int(str(d["date"])[:4])
            cash[y] = cash.get(y, 0.0) + float(c)  # type: ignore[arg-type]
    this_year = int(last_date[:4])
    paid = eps = 0.0
    n = 0
    for y in range(this_year - 5, this_year):
        prev = rows.get((y - 1, 4))
        e = prev.get("eps") if prev else None
        if e is None:
            continue
        n += 1
        eps += float(e)
        paid += cash.get(y, 0.0)
    return paid / eps if n >= 3 and eps > 0 else None


def transfer_share(rows: pd.DataFrame | None, code: str, issued: N, last_date: str, window_days: int) -> N:
    """近 window_days 天以市場方式申報轉讓的股數 ÷ 發行股數（同一筆重複申報只算一次）。"""
    if rows is None or issued is None or issued <= 0:
        return None
    mine = rows[rows["code"] == code] if not rows.empty else rows
    if mine.empty:
        return 0.0
    start = str((pd.Timestamp(last_date) - pd.Timedelta(days=window_days)).date())
    total = 0.0
    seen: set[tuple[str, str, str, float]] = set()
    for r in mine.to_dict("records"):
        method, shares = str(r.get("method") or ""), r.get("shares")
        if str(r.get("report_date") or "") < start or not any(m in method for m in MARKET_METHODS):
            continue
        try:
            n = float(shares)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            continue
        key = (str(r.get("holder")), str(r.get("start")), method, n)
        if not math.isfinite(n) or key in seen:
            continue
        seen.add(key)
        total += n
    return total / issued


def transfer_list(rows: pd.DataFrame | None, code: str) -> list[dict[str, Any]]:
    """公司頁：這家公司申報轉讓紀錄（新的在前，最多 30 筆）。"""
    if rows is None or rows.empty:
        return []
    mine = rows[rows["code"] == code]
    if mine.empty:
        return []
    mine = mine.drop_duplicates(["holder", "start", "method", "shares"]).sort_values("report_date", ascending=False)
    out = []
    for r in mine.head(30).to_dict("records"):
        shares = r.get("shares")
        try:
            n: float | None = float(shares)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            n = None
        out.append(
            {
                "date": str(r.get("report_date") or ""),
                "role": str(r.get("holder_type") or ""),
                "method": str(r.get("method") or ""),
                "shares": n if n is None or math.isfinite(n) else None,
            }
        )
    return out


def annual_rows(
    years: Sequence[R.FinYear], dividends: Sequence[Mapping[str, Any]], last_date: str
) -> list[dict[str, Any]]:
    """公司頁的年度表：淨利、EPS、ROE、該盈餘年度隔年除息的現金股利與配發率（金融業也有）。"""
    cash: dict[int, float] = {}
    for d in dividends:
        c = d.get("cash")
        if _ok(c) and c > 0:  # type: ignore[operator]
            y = int(str(d["date"])[:4])
            cash[y] = cash.get(y, 0.0) + float(c)  # type: ignore[arg-type]
    this_year = int(last_date[:4])
    out = []
    prev: R.FinYear | None = None
    for fy in years:
        roe = None
        ni, eqp = fy.get("ni"), fy.get("eqp")
        if prev is not None and prev["y"] == fy["y"] - 1 and ni is not None and eqp is not None:
            e0 = prev.get("eqp")
            if e0 is not None and e0 + eqp > 0:
                roe = ni / ((e0 + eqp) / 2)
        paid_year = fy["y"] + 1
        dps = cash.get(paid_year, 0.0) if paid_year < this_year else None
        eps = fy.get("eps")
        out.append(
            {
                "y": fy["y"],
                "rev": _round(fy.get("rev"), 1),
                "ni": _round(ni, 1),
                "eps": _round(eps, 2),
                "roe": _round(roe, 4),
                "dps": _round(dps, 3),
                "payout": _round(dps / eps, 4) if dps is not None and eps is not None and eps > 0 else None,
            }
        )
        prev = fy
    return out


def _round(v: Any, nd: int) -> float | None:
    return None if v is None or not _ok(v) else round(float(v), nd)


_DIGITS = {"mcap": 1, "liq": 0, "pe": 2, "pb": 2, "gm_sd": 2, "nd_ebitda": 2, "div_cover5": 2}


def build(
    *,
    p: Any,
    funds: R.FundCache,
    dividends: Mapping[str, Sequence[Mapping[str, Any]]],
    directors: Mapping[str, Mapping[str, Any]],
    transfers: pd.DataFrame | None,
    out: Path | None,
    codes: Sequence[str] | None = None,
    keep: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """寫出 vincent/screen.json 與 vincent/{代號}.json，回傳覆蓋率統計。keep：把每檔的指標帶回給公司研究的警訊用。"""
    from pipeline.core.normalize import is_common_stock
    from pipeline.derive.export import Reasons, write_json, write_json_split

    cfg = settings()
    rule = funds.rule
    last_date = p.dates[-1]
    e = len(p.dates) - 1
    key = R.visible_key(last_date)
    commons = [c for c in p.codes if is_common_stock(c)]
    liq = p.value[commons].rolling(int(cfg["liquidity_days"]), min_periods=20).mean().iloc[e]
    close = p.close[commons].ffill(limit=5).iloc[e]
    since = None
    if transfers is not None and not transfers.empty and "report_date" in transfers.columns:
        since = str(transfers["report_date"].dropna().min())
    rows: list[dict[str, Any]] = []
    industries: dict[str, list[float]] = {}
    keep_codes = set(codes) if codes is not None else None
    per_code: dict[str, dict[str, Any]] = {}
    for code in commons:
        industry = str(p.industries.get(code) or "")
        fin = industry.startswith(R.FIN_INDUSTRY)
        acc = funds.accounts.get(code)
        acc = acc.upto(key) if acc else None
        years = R.annual_years(acc, 11) if acc else []
        fund = funds.at(code, key)
        v, why, na = annual_metrics(years, fin, rule)
        v["gm_sd"] = None if fin else fund["values"]["gmSd"]
        v["nd_ebitda"] = None if fin else fund["values"]["ndEbitda"]
        for name, src in (("gm_sd", "gmSd"), ("nd_ebitda", "ndEbitda")):
            if v[name] is None:
                why[name] = WHY_FIN if fin else fund["why"].get(src, WHY_DETAIL)
        shares = p.shares.get(code)
        issued = float(shares) if shares is not None and shares == shares and shares > 0 else None
        price = close.get(code)
        mcap = float(price) * issued / 1e6 if issued and price == price and price is not None else None
        v["mcap"] = mcap
        lq = liq.get(code)
        v["liq"] = float(lq) if lq is not None and lq == lq else None
        for name, panel in (("pe", p.pe), ("pb", p.pb)):
            x = panel[code].iloc[e] if code in panel.columns else np.nan
            v[name] = float(x) if np.isfinite(x) and x > 0 else None
            if v[name] is None:
                why[name] = "近四季虧損或官方沒有公布" if name == "pe" else "官方沒有公布股價淨值比"
        if not fin:
            fcf = fund["fcf"]
            v["fcf_yield"] = fcf / 1000 / mcap if fcf is not None and mcap else None
            if v["fcf_yield"] is None:
                why["fcf_yield"] = fund["why"].get("fcfYield", "缺市值或近四季現金流")
            g, norm, reason = implied_metrics(years, fund["ttm"], mcap, cfg, rule)
            v["implied_g"], v["norm_margin"] = g, norm
            if g is None:
                why["implied_g"] = reason or "資料不足"
            if norm is None:
                why["norm_margin"] = reason or "資料不足"
        div = dividends.get(code, [])
        v["payout5"] = payout5(acc.rows, div, last_date) if acc else None
        if v["payout5"] is None:
            why["payout5"] = "近 5 年的 EPS 不足或合計不是正數"
        rec = directors.get(code)
        hold = rec.get("shares") if rec else None
        pledge = rec.get("pledge_pct") if rec else None
        v["pledge_pct"] = float(pledge) / 100 if _ok(pledge) else None  # type: ignore[arg-type]
        v["insider_pct"] = float(hold) / issued if _ok(hold) and issued else None  # type: ignore[arg-type]
        v["transfer_pct"] = transfer_share(transfers, code, issued, last_date, int(cfg["transfer_window_days"]))
        for name, reason in (
            ("pledge_pct", "沒有董監持股設質資料"),
            ("insider_pct", "沒有董監持股資料"),
            ("transfer_pct", "沒有申報轉讓資料或發行股數"),
        ):
            if v[name] is None:
                why[name] = reason
        if not fin and v.get("roic3") is not None:
            industries.setdefault(industry, []).append(float(v["roic3"]))  # type: ignore[arg-type]
        rows.append(
            {
                "code": code,
                "fin": fin,
                "industry": industry,
                "fy": years[-1]["y"] if years else None,
                "period": fund["period"],
                "v": v,
                "why": why,
                "na": sorted(na),
            }
        )
        if keep_codes is None or code in keep_codes:
            per_code[code] = {"annual": annual_rows(years, div, last_date), "transfers": transfer_list(transfers, code)}

    # ---- 同業中位數：同一個官方產業、有近 3 年 ROIC 的公司（至少 5 家）
    peer = {k: float(median(x)) for k, x in industries.items() if len(x) >= 5}
    for r in rows:
        v, why = r["v"], r["why"]
        v["peer_roic3"] = None if r["fin"] else peer.get(r["industry"])
        if v["peer_roic3"] is None:
            why["peer_roic3"] = WHY_FIN if r["fin"] else "同業有 ROIC 的不到 5 家"

    if keep is not None:
        keep["vincent"] = {r["code"]: {"v": r["v"], "why": r["why"]} for r in rows}
    reasons = Reasons()
    rid = reasons.id
    table = []
    coverage = dict.fromkeys(METRICS, 0)
    for r in rows:
        v = r["v"]
        for name in METRICS:
            if v.get(name) is not None:
                coverage[name] += 1
        why_map = {name: rid(text) for name, text in r["why"].items() if v.get(name) is None and name in METRICS}
        base = {"code": r["code"], "fin": r["fin"], "fy": r["fy"], "period": r["period"]}
        table.append(
            [
                base[c]
                if c in base
                else why_map
                if c == "why"
                else r["na"]
                if c == "na"
                else _round(v.get(c), _DIGITS.get(c, 4))
                for c in COLUMNS
            ]
        )
    screen = {
        "date": last_date,
        "columns": list(COLUMNS),
        "rows": table,
        "reasons": reasons.texts,
        "coverage": coverage,
        "total": len(commons),
        "params": {k: cfg[k] for k in ("r", "ronic", "margin_years", "transfer_window_days")},
        "transfers_since": since,
    }
    report = {"total": len(commons), "coverage": coverage, "stocks": len(per_code), "date": last_date}
    if out is None:
        return report
    base_dir = out / "vincent"
    if base_dir.exists():
        for old in base_dir.glob("*.json"):
            old.unlink()
    write_json_split(base_dir / "screen.json", screen, ["rows"])
    for code, data in per_code.items():
        write_json(base_dir / f"{code}.json", {"code": code, **data})
    log.info("Vincent 選股：%d 檔指標、%d 個公司檔", len(table), len(per_code))
    return report
