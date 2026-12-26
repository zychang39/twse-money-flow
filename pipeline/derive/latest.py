"""今日流程的新事件（2026-12-27，M8；METHODOLOGY §4.22）：每檔最新的月營收與季報 → company/latest.json。

前端只需要「自選、持股、研究中的公司最近公布了什麼」，不必為此下載每一檔的完整資料（一檔 200 KB）。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from pipeline.derive.export import write_json

FILE = "company/latest.json"
#: ym、yoy：最新月營收與年增（%）；yoy_prev：前一個月的年增；period、eps、eps_ly：最新一季、單季 EPS 與去年同季
COLUMNS = ["code", "ym", "yoy", "yoy_prev", "period", "eps", "eps_ly"]


def _prev_year(ym: str) -> str:
    return f"{int(ym[:4]) - 1:04d}{ym[4:]}"


def _num(v: Any, nd: int = 2) -> float | None:
    return round(float(v), nd) if v is not None and np.isfinite(v) else None


def revenue_latest(revenue: pd.DataFrame) -> dict[str, tuple[str, float | None, float | None]]:
    """每檔最新一個月的營收年增與前一個月的年增（去年同月沒有資料時用公告裡的去年同月營收）。"""
    if revenue.empty:
        return {}
    df = revenue.dropna(subset=["revenue"]).drop_duplicates(["code", "ym"], keep="last")
    months = sorted(df["ym"].unique())[-15:]
    df = df[df["ym"].isin(months)]
    table = df.pivot(index="ym", columns="code", values="revenue")
    ly = (
        df.pivot(index="ym", columns="code", values="revenue_last_year")
        if "revenue_last_year" in df.columns
        else pd.DataFrame(index=table.index, columns=table.columns, dtype=float)
    )
    out = {}
    for code in table.columns:
        s = table[code].dropna()

        def yoy(ym: str, s: pd.Series = s, code: str = code) -> float | None:
            base = s.get(_prev_year(ym), ly.at[ym, code])
            return _num((s[ym] / base - 1) * 100) if base and base == base else None

        last = str(s.index[-1])
        out[str(code)] = (last, yoy(last), yoy(str(s.index[-2])) if len(s) > 1 else None)
    return out


def eps_latest(quarterly: pd.DataFrame) -> dict[str, tuple[str, float | None, float | None]]:
    """每檔最新一季的單季 EPS 與去年同季。"""
    if quarterly.empty:
        return {}
    q = quarterly[["code", "year", "quarter", "eps_q"]].astype({"code": str, "year": int, "quarter": int})
    eps = {(c, y, k): v for c, y, k, v in q.itertuples(index=False)}
    last = q.sort_values(["year", "quarter"]).drop_duplicates("code", keep="last")
    return {c: (f"{y}Q{k}", _num(v), _num(eps.get((c, y - 1, k)))) for c, y, k, v in last.itertuples(index=False)}


def build(
    *, revenue: pd.DataFrame, quarterly: pd.DataFrame, codes: list[str], date: str, out: Path | None
) -> dict[str, Any]:
    """寫出 company/latest.json。quarterly：fundamentals.quarterly 的單季表。"""
    rev, eps = revenue_latest(revenue), eps_latest(quarterly)
    none = (None, None, None)
    rows = [[c, *rev.get(c, none), *eps.get(c, none)] for c in codes if c in rev or c in eps]
    if out is not None:
        write_json(out / FILE, {"date": date, "columns": COLUMNS, "rows": rows})
    return {"codes": len(rows), "ym": max((r[1] for r in rows if r[1]), default=None)}
