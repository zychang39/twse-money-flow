"""生意體質（2026-11；2026-12 改用標準化 ROIC）：ROIC、拆解、年度走勢、新增投入的報酬、現金與配發。

ROIC 一律用全站唯一的標準化口徑（pipeline/derive/research.py；參數在 config/quality.yml 的 standard）：
- 稅後營業利益 NOPAT ＝ 營業利益 ×（1 − 有效稅率）；有效稅率＝所得稅 ÷ 稅前淨利，稅前淨利 ≤ 0 或稅率不在 0–40% 時
  改用近 5 個會計年度合理稅率的中位數（tax_fallback＝true）。
- 投入資本 ＝ 權益總計（含非控制權益）＋有息負債（不含租賃負債）− 超額現金；超額現金＝max(0, 現金及約當現金＋流動金融資產 − 營收 × 2%)。
- ROIC ＝ 近四季 NOPAT ÷ 期初（一年前同一季）與期末投入資本的平均；第 4 季就是年度 ROIC。
- 近四季（TTM）＝ 本季累計 ＋ 去年全年 − 去年同季累計（季財報是年初至該季的累計值）。
- 需要個別公司完整財報（fin_detail）的現金、流動金融資產、借款科目；沒有就不算（status＝none，missing 列出缺哪些），
  不再用「資產總計 − 流動負債」的簡式算法頂替。金融業的報表沒有營業利益 → 不計算（status＝fin）。
- 不再和固定的資金成本門檻比較，也不再分類型（2026-12 拿掉 hurdle、band、type、biz_type）；高低請看同業籃子（research/{代號}.json）。
- 面板（選股、回測用）依法定申報期限生效，沒有前視偏差；個股頁的明細用已入庫的最新一季。
"""

from __future__ import annotations

from statistics import median
from typing import Any

import numpy as np
import pandas as pd

from pipeline.core import config
from pipeline.derive import research
from pipeline.derive.fundamentals import effective_date
from pipeline.derive.metrics import as_of_panel
from pipeline.derive.research import Accounts, Key, Rows

# 選股欄位（config/screener.yml）＝逐日面板
PANEL_FIELDS = ("roic", "roic_min5", "roic_chg3", "op_margin", "roe_roic_gap", "revenue_chg_3y")
#: 算標準化 ROIC 需要的項目（missing 用的鍵；與研究流程年度科目的欄位名稱相同，ic_begin＝一年前的投入資本）
REQUIRED = ("rev", "oi", "tax", "cash", "fin_cur", "debt", "equity", "ic_begin")
PCT_NOTE = "跨產業的百分位只供參考，判斷請看同業籃子"


def cfg() -> dict[str, Any]:
    return config.load("quality")


def _f(v: Any) -> float | None:
    if v is None:
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if x == x else None


def rows_by_code(fin: pd.DataFrame, detail: pd.DataFrame | None = None) -> dict[str, Accounts]:
    """季財報彙總表（累計值）＋個別公司完整財報 → {代號: 科目表}。舊檔沒有的欄位視為空值。"""
    return research.accounts_by_code(detail, fin)


def ttm(rows: Rows, y: int, q: int, field: str) -> float | None:
    return research.ttm(rows, (y, q), field)


class Points:
    """一家公司各季的標準化 ROIC 與拆解（有快取）。金額單位：千元；比率單位：%。"""

    def __init__(self, acc: Accounts) -> None:
        self.acc = acc
        self.rows = acc.rows
        self.rule = research.roic_rule()
        self._cache: dict[Key, dict[str, Any] | None] = {}

    def at(self, y: int, q: int) -> dict[str, Any] | None:
        key = (y, q)
        if key not in self._cache:
            self._cache[key] = self._compute(y, q)
        return self._cache[key]

    def _compute(self, y: int, q: int) -> dict[str, Any] | None:
        rows = self.rows
        if (y, q) not in self.acc.detail or (y - 1, q) not in rows:
            return None  # 沒有這一季的資產負債表明細，或沒有一年前的同一季
        pt = research.ttm_point(self.acc, (y, q), self.rule)
        if pt["roic"] is None:
            return None
        rev, op, nopat, avg = pt["rev"], pt["oi"], pt["nopat"], pt["ic_avg"]
        ni, eq = ttm(rows, y, q, "ni_parent"), rows[(y, q)].get("equity_parent")
        roe = ni / eq * 100 if ni is not None and eq is not None and eq > 0 else None
        has_rev = rev is not None and rev > 0
        roic = pt["roic"] * 100
        # 現金跟得上獲利嗎：近四季營業現金流 ÷ 歸屬母公司淨利（淨利 ≤ 0 不計算）
        cfo = ttm(rows, y, q, "cfo")
        cash_conv = cfo / ni * 100 if cfo is not None and ni is not None and ni > 0 else None
        return {
            "y": y,
            "q": q,
            "roic": roic,
            "nopat": nopat,
            "ic": pt["ic"],
            "rev": rev,
            "tax_fallback": bool(pt["fallback"]),
            "op_margin": op / rev * 100 if has_rev else None,
            "nopat_margin": nopat / rev * 100 if has_rev else None,
            "turnover": rev / avg if has_rev else None,
            "roe": roe,
            "gap": roe - roic if roe is not None else None,
            "cash_conv": cash_conv,
            "has_cash": cfo is not None,
        }

    def quarters(self) -> list[Key]:
        return sorted(k for k in self.acc.detail if self.at(*k) is not None)

    def annual(self, upto: Key | None = None) -> list[dict[str, Any]]:
        """年度（第 4 季＝全年）ROIC，由舊到新；upto＝只看到這一季為止（面板用，避免前視）。

        某一年的數字只用到那一年與之前的財報（稅率的中位數也是），所以整段算一次再截斷不會有前視。
        """
        out = []
        for y, q in sorted(self.acc.detail):
            if q != 4 or (upto is not None and (y, q) > upto):
                continue
            p = self.at(y, 4)
            if p is not None:
                out.append(p)
        return out


def status_of(acc: Accounts, pts: Points | None = None) -> str:
    """ok（算得出標準化 ROIC）｜fin（金融業格式：有資產總計、沒有營業利益）｜none（缺需要的科目）。"""
    rows = acc.rows
    latest = [rows[k] for k in sorted(rows, reverse=True)[:4]]
    if any(r.get("total_assets") is not None for r in latest) and not any(
        r.get("op_income") is not None for r in latest
    ):
        return "fin"
    return "ok" if (pts or Points(acc)).quarters() else "none"


def missing_of(acc: Accounts) -> list[str]:
    """最新一季算不出標準化 ROIC 的原因：缺哪些項目（REQUIRED 的鍵）。"""
    if not acc.rows:
        return list(REQUIRED)
    got = research.ttm_point(acc, max(acc.rows))["missing"]
    return [k for k in REQUIRED if k in got] or [k for k in got if k not in REQUIRED] or ["ic_begin"]


def down_streak(vals: list[float]) -> int:
    n = 0
    for a, b in zip(reversed(vals[:-1]), reversed(vals[1:]), strict=True):
        if b < a:
            n += 1
        else:
            break
    return n


def growth_pct(new: float | None, old: float | None) -> float | None:
    if new is None or old is None or old <= 0:
        return None
    return (new / old - 1) * 100


def _r(v: float | None, nd: int = 1) -> float | None:
    return None if v is None or v != v else round(float(v), nd)


def detail(acc: Accounts) -> dict[str, Any]:
    """個股檔的 quality 區塊（已入庫的最新一季）。金額單位：億元。"""
    rows = acc.rows
    pts = Points(acc)
    st = status_of(acc, pts)
    if st == "fin":
        # 金融業不算 ROIC；附上近四季 ROE（歸屬母公司淨利 ÷ 母公司權益）讓畫面有數字可看
        for y, q in sorted(rows, reverse=True):
            ni, eq = ttm(rows, y, q, "ni_parent"), rows[(y, q)].get("equity_parent")
            if ni is not None and eq is not None and eq > 0:
                return {"status": "fin", "period": f"{y}Q{q}", "roe": _r(ni / eq * 100)}
        return {"status": "fin"}
    if st != "ok":
        return {"status": "none", "missing": missing_of(acc)}
    c = cfg()
    y, q = pts.quarters()[-1]
    cur = pts.at(y, q)
    assert cur is not None
    max_years = int(c["history"]["max_years"])
    annual = pts.annual()[-max_years:]
    vals = [float(p["roic"]) for p in annual]
    enough = len(vals) >= int(c["history"]["min_years"])
    span = int(c["span_years"])
    rev_growth = growth_pct(annual[-1]["rev"], annual[-span]["rev"]) if len(annual) >= span else None
    inc = c["incremental"]
    old = pts.at(y - int(inc["years"]), q)
    incr = None
    if old is not None and cur["ic"] - old["ic"] > old["ic"] * float(inc["min_capital_growth_pct"]) / 100:
        incr = (cur["nopat"] - old["nopat"]) / (cur["ic"] - old["ic"]) * 100
    roic = float(cur["roic"])
    return {
        "status": "ok",
        "method": "standard",  # 標準化口徑（2026-12 起）；舊的簡式算法不再輸出
        "period": f"{y}Q{q}",
        "roic": _r(roic),
        "tax_fallback": cur["tax_fallback"],
        "op_margin": _r(cur["op_margin"]),
        "nopat_margin": _r(cur["nopat_margin"]),
        "turnover": _r(cur["turnover"], 2),
        "roe": _r(cur["roe"]),
        "gap": _r(cur["gap"]),
        # 現金流量表有資料才有 has_cash；淨利 ≤ 0 時 cash_conv 為空值（不是資料缺漏）
        "has_cash": bool(cur["has_cash"]),
        "cash_conv": _r(cur["cash_conv"], 0),
        # [年度, ROIC %, 營收（億）, 營業利益率 %]
        "years": [
            [p["y"], _r(p["roic"]), _r(p["rev"] / 1e5 if p["rev"] else None), _r(p["op_margin"])] for p in annual
        ],
        # 最新一季不是第 4 季時，近四季另列（圖上的最後一點）
        "ttm": None
        if q == 4
        else [f"{y}Q{q}", _r(roic), _r(cur["rev"] / 1e5 if cur["rev"] else None), _r(cur["op_margin"])],
        "n_years": len(vals),
        "first_year": annual[0]["y"] if annual else None,
        "median": _r(median(vals)) if enough else None,
        "min": _r(min(vals)) if vals else None,
        "max": _r(max(vals)) if vals else None,
        "down_years": down_streak(vals),
        "rev_growth5": _r(rev_growth),
        "incr_roic": _r(incr),
    }


def records(fin: pd.DataFrame, detail_table: pd.DataFrame | None = None) -> pd.DataFrame:
    """各季的選股欄位（依法定期限生效）：code, effective, roic, roic_min5, roic_chg3, op_margin, roe_roic_gap, revenue_chg_3y。

    只有算得出標準化 ROIC 的期別才有一列（需要那一季與一年前同一季的資產負債表明細）。
    """
    c = cfg()
    span = int(c["span_years"])
    back = int(c["change_years"])
    out = []
    for code, acc in rows_by_code(fin, detail_table).items():
        pts = Points(acc)
        for y, q in pts.quarters():
            cur = pts.at(y, q)
            assert cur is not None
            old = pts.at(y - back, q)
            hist = pts.annual(upto=(y, q))[-span:]
            annual = [float(p["roic"]) for p in hist]
            full = len(annual) == span and hist[-1]["y"] - hist[0]["y"] == span - 1
            out.append(
                {
                    "code": code,
                    "effective": effective_date(y, q),
                    "roic": cur["roic"],
                    "roic_min5": min(annual) if full else None,
                    "roic_chg3": cur["roic"] - old["roic"] if old is not None else None,
                    "op_margin": cur["op_margin"],
                    "roe_roic_gap": cur["gap"],
                    "revenue_chg_3y": growth_pct(cur["rev"], old["rev"]) if old is not None else None,
                }
            )
    return pd.DataFrame(out, columns=["code", "effective", *PANEL_FIELDS])


def panels(
    fin: pd.DataFrame, dates: list[str], codes: list[str], detail_table: pd.DataFrame | None = None
) -> dict[str, pd.DataFrame]:
    rec = records(fin, detail_table)
    if rec.empty:
        return {}
    out: dict[str, pd.DataFrame] = {}
    for col in PANEL_FIELDS:
        part = rec[["code", "effective", col]].rename(columns={col: "v"}).copy()
        part["v"] = pd.to_numeric(part["v"], errors="coerce")
        out[col] = as_of_panel(part, "v", dates, codes)
    return out


def build(
    fin: pd.DataFrame,
    codes: list[str],
    by: dict[str, Accounts] | None = None,
    detail_table: pd.DataFrame | None = None,
) -> dict[str, dict[str, Any]]:
    """每檔的 quality 區塊，加上 ROIC 在全市場（可計算者）的百分位 pct（0–100，越高越好；跨產業，只供參考）。"""
    by = rows_by_code(fin, detail_table) if by is None else by
    out: dict[str, dict[str, Any]] = {
        code: detail(by[code]) if code in by else {"status": "none", "missing": list(REQUIRED)} for code in codes
    }
    have = [(code, d["roic"]) for code, d in out.items() if d.get("roic") is not None]
    if have:
        vals = np.array([v for _, v in have], dtype=float)
        order = vals.argsort().argsort()
        for (code, _), rank in zip(have, order, strict=True):
            out[code]["pct"] = round(float(rank) / max(len(have) - 1, 1) * 100)
            out[code]["pct_note"] = PCT_NOTE
    return out


def payout_rows(rows: Rows, dividends: list[dict[str, Any]], last_date: str, years: int = 5) -> list[list[Any]]:
    """盈餘配發率（賺的錢去哪）：[發放年度, 當年除息的每股現金股利合計, 配發率 %]，由舊到新、最多近 years 個完整年度。

    配發率＝當年除息的現金股利合計 ÷ 前一年度每股盈餘（第 4 季累計 EPS）。只用已有的除權息紀錄與季財報，不增加資料源。
    今年還沒過完（季配、半年配的公司還會再配）不列；前一年度 EPS ≤ 0 或缺值時配發率為空值。
    """
    cash: dict[int, float] = {}
    for d in dividends:
        c = _f(d.get("cash"))
        if c and c > 0:
            y = int(str(d["date"])[:4])
            cash[y] = cash.get(y, 0.0) + c
    this_year = int(last_date[:4])
    out = []
    for y in range(this_year - years, this_year):
        prev = rows.get((y - 1, 4))
        eps = prev.get("eps") if prev else None
        if eps is None and y not in cash:
            continue  # 沒有財報、也沒有配息紀錄的年度不列
        paid = cash.get(y, 0.0)
        out.append([y, _r(paid, 2), _r(paid / eps * 100) if eps is not None and eps > 0 else None])
    return out


def attach_payout(
    q: dict[str, Any] | None, rows: Rows | Accounts | None, dividends: list[dict[str, Any]], last_date: str
) -> None:
    if isinstance(rows, Accounts):
        rows = rows.rows
    if q is not None and q.get("status") == "ok" and rows:
        q["payout"] = payout_rows(rows, dividends, last_date)


def directors_by_code(directors: pd.DataFrame) -> dict[str, dict[str, Any]]:
    """董監持股（每家公司一列）→ {代號: {ym, shares, pledge_pct}}。"""
    if directors.empty or "code" not in directors.columns:
        return {}
    return {str(r["code"]): r for r in directors.to_dict("records")}


def attach_insiders(q: dict[str, Any] | None, rec: dict[str, Any] | None, issued: float | None) -> None:
    """quality 區塊加上 insiders：{ym, hold_pct（董監持股 ÷ 發行股數）, pledge_pct（設質股數 ÷ 董監持股）}。"""
    if q is None or q.get("status") != "ok" or not rec:
        return
    shares = _f(rec.get("shares"))
    hold = shares / issued * 100 if shares is not None and issued and issued == issued and issued > 0 else None
    q["insiders"] = {"ym": rec.get("ym"), "hold_pct": _r(hold), "pledge_pct": _r(_f(rec.get("pledge_pct")))}
