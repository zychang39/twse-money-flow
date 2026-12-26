"""公司研究的警訊（M2）：每一種情況都有「會亮」與「不會亮」、資料不足不當成沒事、財報附註的讀法。"""

from __future__ import annotations

import pandas as pd
import pytest

from pipeline.derive import company as C
from pipeline.derive import research as R

CFG = C.cfg()
CASES = {x["id"]: x for k in ("warn", "lean") for x in CFG[k]}
#: 全部訊號都是平常的數字：什麼都不該亮
CALM = {
    "cash": 1.1, "oneoff": 0.05, "rec_gap": 0.0, "inv_gap": 0.0, "swing": 0.03, "om_rank": 0.5, "gm_drop": 0.0,
    "roic_peer": 0.0, "pledge": 0.0, "transfer": 0.0, "lend": 0.1, "related": 0.05, "opinion": 0.0, "auditor": 0.0,
    "rel_rank": 0.5, "turnover": 1.0, "pe_rel": 1.0, "margin_use": 0.05, "liq": 1e9, "mcap": 50000.0,
    "loss_before": 0.1, "om_up": 0.0, "capex_rel": 1.0, "fcf_neg": 0.05, "rel_3m": 0.0, "om_hold": 0.0, "rd_rev": 0.02,
    "rd_gap": 0.0,
}  # fmt: skip


def test_every_signal_has_a_calm_value():
    assert {s["id"] for x in CASES.values() for s in x["signals"]} == set(CALM)
    assert all(abs(sum(s["weight"] for s in x["signals"])) >= 1 for x in CASES.values())


@pytest.mark.parametrize(
    ("case", "change"),
    [
        ("earnings", {"cash": 0.6}),
        ("earnings", {"oneoff": 0.45}),
        ("earnings", {"rec_gap": 0.1, "inv_gap": 0.1}),
        ("cycle", {"swing": 0.3, "om_rank": 0.9}),
        ("moat", {"gm_drop": -0.05}),
        ("moat", {"roic_peer": -0.1}),
        ("governance", {"pledge": 0.3}),
        ("governance", {"transfer": 0.02}),
        ("governance", {"lend": 1.5, "related": 0.4}),
        ("governance", {"opinion": 1.0}),
        ("governance", {"auditor": 1.0}),
        ("crowd", {"rel_rank": 0.95, "turnover": 2.5}),
        ("crowd", {"pe_rel": 1.8, "margin_use": 0.5}),
        ("liquidity", {"liq": 1e7}),
        ("turnaround", {"loss_before": -0.05, "om_up": 0.06}),
        ("capex", {"capex_rel": 2.0, "fcf_neg": -0.02}),
        ("shock", {"rel_3m": -0.3, "om_hold": 0.01}),
        ("blur", {"rd_rev": 0.15, "rd_gap": -0.08}),
    ],
)
def test_case_lights_up(case, change):
    assert C.judge(CASES[case], CALM) is False
    assert C.judge(CASES[case], {**CALM, **change}) is True
    # 只動到一種情況，其他不受影響（共用的訊號除外）
    others = [k for k, x in CASES.items() if k != case and not {s["id"] for s in x["signals"]} & set(change)]
    assert not any(C.judge(CASES[k], {**CALM, **change}) for k in others)


def test_half_signals_do_not_light_up_alone():
    for case, change in (
        ("earnings", {"rec_gap": 0.1}),
        ("cycle", {"om_rank": 1.0}),
        ("crowd", {"rel_rank": 0.99}),
        ("liquidity", {"mcap": 1000.0}),
        ("turnaround", {"loss_before": -0.1}),
        ("shock", {"rel_3m": -0.4, "om_hold": -0.1}),
    ):
        assert C.judge(CASES[case], {**CALM, **change}) is False


def test_missing_is_not_calm():
    """缺的訊號可能改變結論 → 資料不足；已經夠亮、或缺的補上也不會亮 → 照判定；不適用不算缺。"""
    x = CASES["earnings"]
    assert C.judge(x, {**CALM, "oneoff": None}) is None
    assert C.judge(x, {**CALM, "oneoff": None, "cash": 0.5}) is True
    assert C.judge(x, {**CALM, "rec_gap": None}) is False
    assert C.judge(x, {**CALM, "rec_gap": None, "inv_gap": 0.1}) is None
    assert C.judge(x, {**CALM, "rec_gap": None, "inv_gap": 0.1}, na={"rec_gap"}) is False


def note(y: int, q: int, **kw) -> dict:
    base = dict.fromkeys(C.ONE_OFF, 0.0)
    return {"code": "2330", "year": y, "quarter": q, "cmp": 0, **base, "loans_out": None, "guarantees": None,
            "rp_sales": None, "auditor": "甲", "opinion": "無保留", **kw}  # fmt: skip


def test_note_facts():
    acc = R.Accounts({(2026, 3): {"pretax": 1000.0, "equity_total": 5000.0, "revenue": 8000.0}})
    rows = [note(2024, 4), note(2025, 4, auditor="乙", opinion="保留"), note(2026, 3, fx_gain=300.0, inv_gain=200.0, guarantees=2500.0, rp_sales=800.0, opinion="保留")]  # fmt: skip
    f = C.Facts()
    C.note_facts(f, rows, acc)
    assert (f.v["oneoff"], f.v["lend"], f.v["related"]) == (0.5, 0.5, 0.1)
    assert f.asof["oneoff"] == "2026Q3"
    # 會計師意見看年報，不看每季核閱（子公司未核閱時常見保留結論）
    assert (f.v["opinion"], f.v["auditor"]) == (1.0, 1.0) and f.asof["opinion"] == "2025 年報"
    f = C.Facts()
    C.note_facts(f, [note(2025, 4, opinion="無保留（有強調或其他事項）"), note(2026, 3, rp_sales=1.0)], acc)
    assert f.v["opinion"] == 0.0 and f.v["auditor"] is None and f.why["auditor"] == C.WHY_ONE_YEAR and "auditor" in f.na
    assert f.v["lend"] is None and "lend" in f.na  # 沒有列出：不是資料不足
    f = C.Facts()
    C.note_facts(f, [], acc)
    assert set(f.why.values()) == {C.WHY_NOTES} and not f.na
    f = C.Facts()
    C.note_facts(f, [note(2026, 3)], R.Accounts({(2026, 3): {"pretax": -5.0}}))
    assert f.v["oneoff"] is None and "不是正數" in f.why["oneoff"]


def year(y: int, rev: float, oi: float, rd: float = 0.0, gp: float = 300.0) -> dict:
    return {"y": y, "rev": rev, "oi": oi, "pretax": oi, "tax": oi * 0.2, "cash": 0.0, "fin_cur": 0.0, "debt": 0.0, "equity": 1000.0, "rd": rd, "gp": gp}  # fmt: skip


def test_fundamental_facts():
    ys = [year(2018 + i, 1000.0, oi) for i, oi in enumerate((50, 300, 80, 280, 100, 260, 150, 120))]
    f = C.Facts()
    C.fundamentals_facts(f, {"years": ys, "ttm": {"oi": 290.0, "rev": 1000.0}, "period": "2026Q3"})
    assert f.v["swing"] == pytest.approx(0.22) and f.v["om_rank"] == pytest.approx(7 / 8)
    assert f.v["loss_before"] == pytest.approx(0.12) and f.v["om_up"] == pytest.approx(0.17)
    assert f.asof["om_rank"] == "2026Q3" and f.asof["gm_drop"] == "2025 年報"
    f = C.Facts()
    C.fundamentals_facts(f, {"years": [], "ttm": None, "period": None})
    assert all(v is None for v in f.v.values()) and set(f.why) == set(f.v)


def test_rd_capital_gap():
    ys = [year(2018 + i, 1000.0, 200.0, rd=100.0) for i in range(8)]
    # 固定研發 100、5 年攤：餘額 300、當年攤銷 100 → NOPAT 不變、投入資本多 300
    assert C.rd_capital_gap(ys) == pytest.approx(160 / 1300 - 160 / 1000)
    assert C.rd_capital_gap(ys[-4:]) is None


def test_roic_vs_peers():
    series = [{"y": 2022, "roic": 0.2}, {"y": 2025, "roic": 0.1}]
    peers = [{"code": str(i), "roic": {"2022": 0.1, "2025": 0.1 + i / 100}} for i in range(5)]
    assert C.roic_vs_peers(series, peers, "9") == pytest.approx(-0.1 - 0.02)
    assert C.roic_vs_peers(series, peers[:3], "9") is None


def test_relative_return():
    adj = pd.DataFrame({"a": [100.0, 110.0, 121.0]}, index=["d1", "d2", "d3"])
    mk = pd.Series([100.0, 100.0, 110.0], index=["d1", "d2", "d3"])
    assert C.relative_return(adj, mk, 2)["a"] == pytest.approx(0.21 - 0.10)
    assert C.relative_return(adj, mk, 5).isna().all() and C.relative_return(adj, None, 1).isna().all()
