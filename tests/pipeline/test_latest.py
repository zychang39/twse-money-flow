"""今日流程的新事件（M8）：最新月營收年增、單季 EPS 與去年同季；跟個股頁的營收表同一個算法。"""

from __future__ import annotations

import json

import pandas as pd

from pipeline.derive import latest as L
from pipeline.derive.stockdetail import revenue_table


def rev(code: str, rows: list[tuple[str, float | None, float | None]]) -> pd.DataFrame:
    return pd.DataFrame([{"code": code, "ym": ym, "revenue": r, "revenue_last_year": ly} for ym, r, ly in rows])


def test_revenue_matches_stock_page():
    months = [f"2025-{m:02d}" for m in range(1, 13)] + [f"2026-{m:02d}" for m in range(1, 12)]
    df = pd.concat(
        [
            rev("1", [(m, 100 + i * 3, 90.0) for i, m in enumerate(months)]),
            rev("2", [("2026-10", 50, 40), ("2026-11", 30, None)]),  # 去年同月沒有資料、公告也沒寫 → 沒有年增
            rev("3", [("2026-11", 80, 64), ("2026-11", 88, 64)]),  # 更正公告：用最後一筆
        ],
        ignore_index=True,
    )
    got = L.revenue_latest(df)
    for code in ("1", "2", "3"):
        table = revenue_table(df, code)
        assert got[code][:2] == (table[-1]["ym"], table[-1]["yoy"])
    assert got["1"][2] == revenue_table(df, "1")[-2]["yoy"]
    assert got["2"] == ("2026-11", None, 25.0)
    assert got["3"] == ("2026-11", 37.5, None)


def test_file(tmp_path):
    q = pd.DataFrame(
        [("1", 2025, 3, 2.0), ("1", 2026, 2, 1.0), ("1", 2026, 3, 2.5), ("9", 2026, 3, None)],
        columns=["code", "year", "quarter", "eps_q"],
    )
    got = L.build(
        revenue=rev("1", [("2026-11", 110, 100)]), quarterly=q, codes=["1", "9", "5"], date="2026-12-24", out=tmp_path
    )
    data = json.loads((tmp_path / L.FILE).read_text(encoding="utf-8"))
    assert got == {"codes": 2, "ym": "2026-11"}
    assert [dict(zip(data["columns"], r, strict=True)) for r in data["rows"]] == [
        {"code": "1", "ym": "2026-11", "yoy": 10.0, "yoy_prev": None, "period": "2026Q3", "eps": 2.5, "eps_ly": 2.0},
        {"code": "9", "ym": None, "yoy": None, "yoy_prev": None, "period": "2026Q3", "eps": None, "eps_ly": None},
    ]
    assert L.build(revenue=pd.DataFrame(), quarterly=pd.DataFrame(), codes=["1"], date="d", out=None)["codes"] == 0
