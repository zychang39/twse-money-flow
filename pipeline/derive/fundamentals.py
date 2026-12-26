"""季財報衍生：單季毛利率、毛利率年增（百分點）、年化 ROE；依法定期限生效（無前視）。"""

from __future__ import annotations

from datetime import date
from typing import Any

import numpy as np
import pandas as pd

from pipeline.core import config
from pipeline.derive.dataset import FrameMemo, rows_of
from pipeline.derive.metrics import as_of_panel


def effective_date(year: int, quarter: int) -> str:
    deadlines = config.thresholds()["backtest"]["financial_deadlines"]
    m, d = (int(x) for x in str(deadlines[f"Q{quarter}"]).split("-"))
    return date(year + 1 if quarter == 4 else year, m, d).isoformat()


def _single_quarter(cur_row: Any, prev_row: Any, q: int, field: str) -> float | None:
    cur = getattr(cur_row, field)
    if cur is None or cur != cur:
        return None
    if q == 1:
        return float(cur)
    pv = getattr(prev_row, field)
    return float(cur) - float(pv) if pv is not None and pv == pv else None


def quarterly(fin: pd.DataFrame) -> pd.DataFrame:
    """整張季財報表的單季數字（同一張表只算一次；逐檔的季度表也從這裡取）。"""
    return _quarterly(fin)


def _single_quarters(fin: pd.DataFrame) -> pd.DataFrame:
    """YTD → 單季。回傳 code, year, quarter, rev_q, gp_q, ni_q, eps_q, equity, gm_q（EPS 為基本每股盈餘，YTD 相減）。"""
    if fin.empty:
        return pd.DataFrame()
    fin = fin.sort_values(["code", "year", "quarter"]).drop_duplicates(["code", "year", "quarter"], keep="last")
    out = []
    for code, part in fin.groupby("code"):
        by = {(int(r.year), int(r.quarter)): r for r in part.itertuples()}
        for (y, q), r in by.items():
            prev = by.get((y, q - 1)) if q > 1 else None
            if q > 1 and prev is None:
                continue  # 缺上一季 YTD，無法拆出單季

            rev, gp, ni = (_single_quarter(r, prev, q, f) for f in ("revenue", "gross_profit", "ni_parent"))
            eps = _single_quarter(r, prev, q, "eps") if hasattr(r, "eps") else None
            out.append(
                {
                    "code": code,
                    "year": y,
                    "quarter": q,
                    "rev_q": rev,
                    "gp_q": gp,
                    "ni_q": ni,
                    "eps_q": eps,
                    "equity": r.equity_parent,
                    "gm_q": gp / rev * 100 if gp is not None and rev else None,
                }
            )
    return pd.DataFrame(out)


_quarterly = FrameMemo(_single_quarters)


def fundamental_records(fin: pd.DataFrame) -> pd.DataFrame:
    q = quarterly(fin)
    if q.empty:
        return pd.DataFrame(columns=["code", "effective", "gross_margin_change", "roe", "gross_margin"])
    rows = []
    for code, part in q.groupby("code"):
        part = part.sort_values(["year", "quarter"]).reset_index(drop=True)
        years, quarters = part["year"].astype(int).tolist(), part["quarter"].astype(int).tolist()
        gms, nis, eqs = (part[c].tolist() for c in ("gm_q", "ni_q", "equity"))
        margin = dict(zip(zip(years, quarters, strict=True), gms, strict=True))
        for i, (y, qq) in enumerate(zip(years, quarters, strict=True)):
            gm, eq = gms[i], eqs[i]
            prev = (y, qq - 1) if qq > 1 else (y - 1, 4)
            base = margin[(y - 1, qq)] if (y - 1, qq) in margin else margin.get(prev)
            gmc = gm - base if gm is not None and gm == gm and base is not None and base == base else None
            last4 = [v for v in nis[max(0, i - 3) : i + 1] if v is not None and v == v]
            roe = None
            if last4 and eq and eq == eq and eq > 0:
                total = 0.0
                for v in last4:
                    total += float(v)
                roe = total * (4 / len(last4)) / float(eq) * 100
            rows.append(
                {
                    "code": code,
                    "effective": effective_date(y, qq),
                    "gross_margin_change": gmc,
                    "roe": roe,
                    "gross_margin": gm,
                }
            )
    return pd.DataFrame(rows)


def fundamental_panels(fin: pd.DataFrame, dates: list[str], codes: list[str]) -> dict[str, pd.DataFrame]:
    rec = fundamental_records(fin)
    if rec.empty:
        return {}
    out: dict[str, pd.DataFrame] = {}
    for col in ("gross_margin_change", "roe", "gross_margin"):
        part = rec[["code", "effective", col]].rename(columns={col: "v"}).copy()
        part["v"] = pd.to_numeric(part["v"], errors="coerce")
        out[col] = as_of_panel(part, "v", dates, codes)
    return out


def latest_table(fin: pd.DataFrame, code: str, n: int = 8) -> list[dict[str, Any]]:
    q = quarterly(fin) if not fin.empty else pd.DataFrame()
    q = rows_of(q, code) if not q.empty else q
    if q.empty:
        return []
    q = q.sort_values(["year", "quarter"]).reset_index(drop=True)
    out = []
    for i, r in q.iterrows():
        # ROE（近四季，年化）＝近四季單季淨利合計 × 4 ÷ 季數 ÷ 當季歸屬母公司權益 × 100（同 fundamental_records）
        last4 = q.iloc[max(0, i - 3) : i + 1]["ni_q"].dropna()
        eq = r["equity"]
        roe = (
            float(last4.sum()) * (4 / len(last4)) / float(eq) * 100
            if len(last4) and eq and eq == eq and eq > 0
            else None
        )
        eps = r.get("eps_q")
        out.append(
            {
                "period": f"{int(r['year'])}Q{int(r['quarter'])}",
                "revenue": r["rev_q"],
                "gross_margin": None if r["gm_q"] is None or r["gm_q"] != r["gm_q"] else round(r["gm_q"], 2),
                "net_income": r["ni_q"],
                "eps": None if eps is None or eps != eps else round(float(eps), 2),
                "roe": None if roe is None else round(roe, 2),
            }
        )
    return out[-n:]


_ = np
