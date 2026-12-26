"""財報附註（fin_notes）：用 Actions 抓回的真實原始檔驗證數字，以及跟主要報表共用同一次請求。"""

from __future__ import annotations

from datetime import date, datetime
from pathlib import Path

import pandas as pd

from pipeline import fin_detail
from pipeline.sources import fin_notes as N
from tests.pipeline.test_fin_detail import TPE, _seed_universe, make_ctx

RAW = Path(__file__).parents[1] / "fixtures" / "raw"


def raw(name: str) -> bytes:
    return (RAW / name).read_bytes()


def rows(name: str, code: str, year: int, season: int) -> tuple[dict, dict]:
    df = N.parse_notes(raw(name), code, year, season)
    assert df["cmp"].tolist() == [0, 1]
    a, b = df.to_dict("records")
    assert (a["year"], b["year"]) == (year, year - 1) and a["quarter"] == b["quarter"] == season
    return a, b


def test_parse_real_annual_notes():
    cur, prev = rows("mops_t164sb01_2912.html", "2912", 2024, 4)
    assert (cur["rp_sales"], prev["rp_sales"]) == (2081382, 1565041)
    assert (cur["rp_purchases"], prev["rp_purchases"]) == (34367843, 31105823)
    assert cur["rp_recv"] == 814925 and cur["rp_payable"] == 3997619 and cur["rp_loans_in"] == 502119
    # 括號（負數）用 sign 屬性標示；「其他利益及損失」有列示而沒有匯兌那一項 → 0
    assert cur["inv_gain"] == 292954 and cur["ppe_gain"] == -42594 and prev["ip_gain"] == -365 and cur["fx_gain"] == 0
    assert cur["recv_total"] == 7695523 and cur["recv_not_due"] == 7503915
    assert cur["cpa1"] == "梁益彰" and cur["opinion"] == "無保留（有強調或其他事項）"
    # 沒有背書保證（無此情形／免揭露）→ 空值，不能當 0
    assert pd.isna(cur["guarantees"]) and cur["loans_out"] > 0


def test_parse_quarterly_and_spaced_names():
    cur, prev = rows("mops_t164sb01_2330_q3.html", "2330", 2025, 3)
    assert cur["fx_gain"] == 5516800 and prev["fx_gain"] == 5584628 and cur["opinion"] == "無保留"
    wafer, _ = rows("mops_t164sb01_6488.html", "6488", 2024, 4)
    assert wafer["cpa1"] == "黃泳華" and wafer["fv_gain"] == -4661634


def test_old_format_has_no_notes():
    assert N.parse_notes(raw("mops_t164sb01_2317_2016.html"), "2317", 2016, 4).empty


def test_run_saves_notes_from_the_same_request(tmp_path):
    routes = {
        "CO_ID=2330&SYEAR=2025&SSEASON=3": raw("mops_t164sb01_2330_q3.html"),
        "CO_ID=2330&SYEAR=2024&SSEASON=4": raw("mops_t164sb01_2330.html"),
        "CO_ID=": b"<html><form id='t164form'></form></html>",
    }
    ctx = make_ctx(tmp_path, routes, now=datetime(2025, 12, 10, 10, 0, tzinfo=TPE))
    _seed_universe(ctx)
    fin_detail.run(ctx, date(2023, 1, 1))
    n = [u for u in ctx.client.urls if "CO_ID=2330" in u]
    assert len(n) == len(set(n))  # 附註沒有多發請求
    q3 = ctx.store.read("fin_notes", date(2025, 9, 1))
    fy = ctx.store.read("fin_notes", date(2024, 12, 1))
    assert q3 is not None and fy is not None and fy["auditor"].tolist() == ["勤業眾信聯合會計師事務所"]
    # 主要報表已經有、但附註是新加的：只補最新一季與最近一年，不重抓更早的
    for d in (date(2025, 9, 1), date(2024, 12, 1)):
        ctx.store.path("fin_notes", d).unlink()
    ctx.client.urls.clear()
    assert fin_detail.run(ctx, date(2023, 1, 1)) == 0
    assert sorted(u.split("CO_ID=")[1][:24] for u in ctx.client.urls if "CO_ID=2330" in u) == [
        "2330&SYEAR=2024&SSEASON=",
        "2330&SYEAR=2025&SSEASON=",
    ]
    ctx.client.urls.clear()
    fin_detail.run(ctx, date(2023, 1, 1))
    assert not [u for u in ctx.client.urls if "CO_ID=2330" in u]


def test_reports_without_tags_are_not_retried():
    latest = (2025, 3)
    stated = {(2025, 3), (2024, 4), (2023, 4)}
    assert fin_detail.notes_wanted(set(), {}, stated, latest) == [(2025, 3), (2024, 4)]
    assert fin_detail.notes_wanted({(2025, 3)}, {"2024Q4": "2025-12-10"}, stated, latest) == []
    assert fin_detail.notes_wanted(set(), {}, {(2025, 4)}, (2025, 4)) == [(2025, 4)]
