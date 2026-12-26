"""成長對不對得起價格（M1）：課程範例的驗收數字（與前端共用）、判定規則、由財報組成的輸入。"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from pipeline.derive import garp as G

GOLD = json.loads((Path(__file__).parents[1] / "fixtures" / "golden" / "garp_example.json").read_text(encoding="utf-8"))
A, C = G.default_assume(), G.cfg()


def test_default_assumptions_match_golden():
    a = GOLD["assume"]
    assert (A.k, A.years, A.g2, A.r2, A.alt_r1) == (a["k"], a["years"], a["g2"], a["r2"], a["alt_r1"])


def test_example_a():
    a = GOLD["a"]
    x = G.Inputs(
        ev=a["ev"], ic=a["ic"], nopat=a["nopat"], r1=a["r1"], total=a["total"], organic=a["organic"],
        sustain=a["sustain"], flag=a["flag"],
    )  # fmt: skip
    r = G.evaluate(x, A, C)
    assert r.layers is not None and r.lo is not None and r.hi is not None
    assert [round(r.layers[k] * 100) for k in ("asset", "moat", "growth")] == a["layers_pct"]
    assert [round(p["g"] * 100, 1) for p in r.paid] == a["implied_pct"]
    assert [round(r.lo * 100, 1), round(r.hi * 100, 1)] == a["range_pct"]
    at = a["value_at"]
    assert [round(G.two_stage(a["nopat"], at["g"], a["r1"], n, A)) for n in at["years"]] == at["ev"]
    assert list(r.years or ()) == a["hold_years"] and list(r.verdicts) == a["verdicts"]
    rd = G.layers(a["ev"], a["rd"]["ic"], a["rd"]["nopat"], A.k)
    assert rd is not None and [round(rd[k] * 100) for k in ("asset", "moat", "growth")] == a["rd"]["layers_pct"]


def test_example_b():
    b = GOLD["b"]
    sustain = b["incremental"] * b["reinvest"]
    assert abs(sustain * 100 - b["sustain_pct"]) < 0.1
    x = G.Inputs(
        ev=b["ev"], ic=b["ic"], nopat=b["nopat"], r1=b["r1"], total=b["total"], organic=b["organic"], sustain=sustain,
        flag=b["flag"],
    )  # fmt: skip
    r = G.evaluate(x, A, C)
    assert r.layers is not None and round(r.layers["growth"] * 100) == b["growth_pct"]
    assert round(r.paid[0]["g"] * 100, 1) == b["implied_base_pct"] and list(r.verdicts) == b["verdicts"]


def year(y: int, rev: float, oi: float, equity: float, **kw) -> dict:
    return {
        "y": y, "rev": rev, "oi": oi, "pretax": oi, "tax": oi * 0.2, "cash": 0.0, "fin_cur": 0.0, "debt": 0.0, "lease": 0.0,
        "equity": equity, "goodwill": None, "acq": 0.0, **kw,
    }  # fmt: skip


def growing(**last) -> list[dict]:
    ys = [year(2019 + i, 1000 * 1.1**i, 100 * 1.1**i, 500 * 1.05**i) for i in range(7)]
    ys[-1].update(last)
    return ys


def test_inputs_from_statements():
    ys = growing()
    x = G.inputs(ys, None, 2000.0, [0.1, 0.2, 0.3, 0.4], C)
    assert x.ev == 2000.0 and x.organic_kind == "none" and x.organic == x.total
    assert x.total is not None and round(x.total, 4) == 0.1
    # 養得起＝增量 ROIC × 再投資率（資本 2021→2024、獲利 2022→2025、同期 NOPAT 2022–2024）
    ic = {y["y"]: y["equity"] for y in ys}
    n = {y["y"]: y["oi"] * 0.8 for y in ys}
    d = ic[2024] - ic[2021]
    want = (n[2025] - n[2022]) / d * (d / (n[2022] + n[2023] + n[2024]))
    assert x.sustain is not None and abs(x.sustain - want) < 1e-12
    assert x.r1 is not None and abs(x.r1 - n[2025] / ((ic[2024] + ic[2025]) / 2)) < 1e-12  # 沒有商譽 → 標準化 ROIC


def test_acquisitions_are_not_called_organic():
    x = G.inputs(growing(acq=100.0), None, 2000.0, [], C)
    assert (x.organic, x.organic_kind) == (None, "acq") and "併購" in x.why["organic"]
    x = G.inputs(growing(acq=None), None, 2000.0, [], C)
    assert (x.organic, x.organic_kind) == (None, "unknown") and "補抓中" in x.why["organic"]
    x = G.inputs(growing(acq=5.0), None, 2000.0, [], C)  # 金額很小（不到營收 1%）
    assert x.organic_kind == "none"


def test_cyclical_companies_use_average_margin():
    ys = growing()
    for y, m in zip(ys, (0.05, 0.3, 0.08, 0.05, 0.28, 0.1, 0.35), strict=True):
        y["oi"] = y["pretax"] = y["rev"] * m
        y["tax"] = y["oi"] * 0.2
    x = G.inputs(ys, None, 2000.0, [], C)
    assert x.nopat_kind == "cycle" and x.nopat is not None
    assert abs(x.nopat - ys[-1]["rev"] * 0.8 * (0.05 + 0.3 + 0.08 + 0.05 + 0.28 + 0.1 + 0.35) / 7) < 1e-9
    assert not G.is_cyclical([0.1, 0.15, 0.2, 0.25, 0.3], C)  # 一路變好不是循環
    assert not G.is_cyclical([0.3, 0.25, 0.2, 0.15, 0.1], C)


def test_missing_numbers_have_reasons():
    x = G.inputs([], None, 2000.0, [], C)
    assert x.why == {"all": "沒有可以計算 ROIC 的完整年度財報"}
    r = G.evaluate(x, A, C)
    assert r.verdicts == ("na", "na", "na") and r.lo is None and r.years is None
    x = G.inputs(growing()[-3:], None, None, [], C)
    assert set(x.why) == {"ev", "organic", "sustain"}
    x = G.inputs(growing(oi=-50.0, pretax=-50.0, tax=0.0), None, 2000.0, [], C)
    assert "paid" in x.why


def test_expansion_flag_matches_rules():
    peers = [0.1, 0.2, 0.3, 0.4]
    assert G.expansion_flag(0.5, -0.01, peers, 0.3) is True
    assert G.expansion_flag(0.5, 0.01, peers, 0.3) is False
    assert G.expansion_flag(0.15, -0.01, peers, 0.3) is False
    assert G.expansion_flag(0.5, -0.01, peers[:3], 0.3) is None


@pytest.mark.parametrize("ev", [0.5, 5, 12, 20, 40, 400])
def test_implied_growth_solves_the_equation(ev):
    g, over = G.implied_ten(ev, 1.0, 0.25, A)
    if g is not None:
        assert abs(G.two_stage(1.0, g, 0.25, A.years, A) - ev) < 1e-6
    else:
        assert over or ev < 1


def test_table_has_a_reason_for_every_gap():
    t = G.table(
        [
            {"code": "2330", "fin": False, "years": growing(), "bs": None, "mcap": 2000.0, "peers": []},
            {"code": "2881", "fin": True, "years": [], "bs": None, "mcap": None, "peers": []},
            {"code": "9999", "fin": False, "years": [], "bs": None, "mcap": None, "peers": []},
        ],
        "2026-12-24",
    )
    cols = t["columns"]
    rows = [dict(zip(cols, r, strict=True)) for r in t["rows"]]
    assert rows[0]["lo"] is not None and rows[0]["v2"] in ("yes", "no")
    assert t["reasons"][rows[1]["why"]["all"]] == "金融保險業不適用" and t["reasons"][rows[2]["why"]["all"]].startswith(
        "沒有可以"
    )
    assert t["coverage"] == {"implied": 1, "total": 3}
