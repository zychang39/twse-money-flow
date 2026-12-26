"""研究流程第一階段的驗收數字（tests/fixtures/golden/research_m1.json；與 vitest web/src/lib/research/core.test.ts 共用）。"""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest

from pipeline.derive import research as R
from pipeline.derive import tailwind as T

G = json.loads((Path(__file__).resolve().parents[1] / "fixtures" / "golden" / "research_m1.json").read_text("utf-8"))


def js_round(v: float, nd: int = 0) -> float:
    """和 JavaScript 的 Math.round 同一種進位（.5 往正無限大），避免 Python 的四捨六入五成雙。"""
    k = 10**nd
    return math.floor(v * k + 0.5) / k


def year(y: int, **kw: float | None) -> dict:
    base = dict.fromkeys(
        (
            "rev",
            "gp",
            "oi",
            "pretax",
            "tax",
            "da",
            "rd",
            "sell",
            "cash",
            "fin_cur",
            "debt",
            "lease",
            "goodwill",
            "intang",
            "ppe",
            "ppe_gross",
            "acc_dep",
            "cip",
            "equity",
            "ocf",
            "capex",
        )
    )
    return {"y": y, **base, **kw}


def test_rank_score_and_rank_list():
    for c in G["rank_score"]:
        assert js_round(R.score_of_rank(c["rank"], c["n"]), 2) == c["score"]
    n, rows = R.rank_scores(G["rank_list"]["values"], G["rank_list"]["dir"])
    assert n == 5 and [s for _, s in rows] == G["rank_list"]["scores"]
    # 低為佳、同值取平均名次、沒有數字的不算進 N、只有一家排不出分數
    assert [r for r, _ in R.rank_scores([1.2, 2.5, 0.8, 9, 3], "low")[1]] == [2, 3, 1, 5, 4]
    n, rows = R.rank_scores([5, 5, 1, None], "high")
    assert n == 3 and [r for r, _ in rows] == [1.5, 1.5, 3, None] and rows[0][1] == 7.5
    assert R.rank_scores([7], "high")[1] == [(1, None)]
    assert R.rank_scores([float("nan"), None], "high") == (0, [(None, None), (None, None)])


def test_composite_and_pe_discount():
    c = G["composite"]
    assert js_round(R.composite(c["q"], c["m"], c["v"], c["weights"]), 2) == c["total"]
    assert R.composite(None, 5, 5) is None
    p = G["pe_discount"]
    assert js_round(R.pe_discount(p["pe"], p["median5"]) * 100) == p["pct"]
    assert R.pe_discount(None, 18.5) is None and R.pe_discount(-3, 18.5) is None  # 虧損沒有本益比


def test_standard_roic_two_cases():
    for c in G["roic"]:
        y = year(
            2025,
            oi=c["oi"],
            pretax=100,
            tax=100 * c["tax_rate"],
            equity=c["equity"],
            debt=c["debt"],
            cash=c["cash"],
            fin_cur=c["fin_cur"],
            rev=c["rev"],
        )
        assert js_round(R.excess_cash(y), 2) == c["excess_cash"]
        ic = R.invested_capital(y)
        assert js_round(ic) == c["ic_end"]
        rate, fallback = R.tax_rate_of([y], 0)
        assert rate == pytest.approx(c["tax_rate"]) and not fallback
        assert js_round(R.roic_of(c["oi"] * (1 - rate), c["ic_begin"], ic) * 100, 1) == c["roic_pct"]


def test_incremental_reverse_and_implied_growth():
    c = G["incremental"]
    assert (
        math.floor(R.incremental_of(c["nopat_from"], c["nopat_to"], c["ic_from"], c["ic_to"]) * 1000) / 10 == c["pct"]
    )
    assert R.incremental_of(80, 120, 500, 500) is None  # 投入資本沒有增加
    c = G["reverse"]
    out = R.reverse_threshold(c["ic"], c["threshold"], c["tax_rate"], c["op_margin"], None)
    assert [js_round(out["nopat"]), js_round(out["oi"]), js_round(out["rev"])] == [c["nopat"], c["oi"], c["rev"]]
    assert out["opMargin"] is None
    for c in G["implied_growth"]:
        assert js_round(R.implied_growth(c["ev"], c["nopat"], c["r"], c["ronic"]) * 100, 1) == c["g_pct"]
    assert R.implied_growth(100, 125.6, 0.09, 0.15) is None  # 價格低到解不出正常範圍的成長率
    assert R.implied_growth(2069, -1, 0.09, 0.15) is None


def test_allocation_term_and_momentum_net():
    a = G["allocation"]
    assert js_round(T.allocation_term(a["overweight_pp"], a["sector_lead_pp"]), 1) == a["contribution_pp"]
    m = G["momentum_net"]
    assert js_round(R.momentum_net(m["stock_rel_pp"] / 100, m["sector_rel_pp"] / 100) * 100) == m["net_pp"]
    assert R.momentum_net(0.4, None) is None


def test_wind_rule_and_rel_strong():
    for c in G["wind"]:
        assert T.wind_rule(c["r"], c["m"]) == c["state"]
        assert T.rel_strong(c["r"], c["m"]) is c["rel_strong"]
    assert T.wind_rule(None, 0.1) is None and T.rel_strong(None, 0.1) is False


def test_tax_fallback_series_and_missing_accounts():
    """稅率不合理 → 近 5 年中位數並註記；第一年沒有年初投入資本；科目缺 → 沒有數字。"""
    ks = [1, 1.05, 1.1, 1.16]
    years = [
        year(
            2015 + i,
            rev=1000 * k,
            oi=200 * k,
            pretax=210 * k,
            tax=42 * k,
            cash=150 * k,
            fin_cur=30 * k,
            debt=200 * k,
            equity=700 * k,
        )
        for i, k in enumerate(ks)
    ]
    odd = [*years[:3], {**years[3], "pretax": -5, "tax": 3}]
    rate, fallback = R.tax_rate_of(odd, 3)
    assert rate == pytest.approx(0.2) and fallback
    s = R.roic_series(years)
    assert s[0]["roic"] is None and s[1]["roic"] is not None
    for p in s[1:]:
        assert p["margin"] * p["turnover"] == pytest.approx(p["roic"])  # NOPAT 率 × 資本週轉率
    assert R.mean_last(s, 3) == pytest.approx(sum(p["roic"] for p in s[1:]) / 3)
    assert R.mean_last(s, 4) is None  # 最早一年沒有 ROIC
    gap = [years[0], years[2], years[3]]  # 中間缺一年：不拿前前年當年初
    assert R.roic_series(gap)[1]["roic"] is None and R.roic_series(gap)[2]["roic"] is not None
    y = year(2025, equity=100, debt=20, rev=500, cash=30)
    assert R.excess_cash(y) is None and R.invested_capital(y) is None  # 流動金融資產沒有數字
    assert R.enterprise_value(1000, 200, None, 50) == 1150 and R.enterprise_value(1000, None, 5, 50) is None


def test_wind_rule_matches_shared_numbers():
    """順風規則的共用驗收數字（2026-12-27 起前端只讀結果，規則只在 pipeline 算一次）。"""
    for c in G["wind"]:
        assert T.state_of(c["r"], c["m"]) == c["state"]
        assert T.rel_strong(c["r"], c["m"]) == c["rel_strong"]
    assert T.state_of(None, 0.1) is None
