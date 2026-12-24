"""Vincent 選股的指標（pipeline/derive/vincent.py；METHODOLOGY §4.13）。數字全部是合成的，方便手算。"""

from __future__ import annotations

import pandas as pd
import pytest

from pipeline.core import config
from pipeline.derive import research as R
from pipeline.derive import vincent as V

RULE = R.DEFAULT_RULE


def _year(y: int, k: int, **over) -> R.FinYear:
    """第 k 年（k 從 0）：營收每年 +10%，稅率 20%，沒有超額現金。"""
    rev = 1000.0 * 1.1**k
    base = {
        "y": y,
        "rev": rev,
        "gp": rev * 0.4,
        "oi": rev * 0.25,
        "pretax": rev * 0.25,
        "tax": rev * 0.05,
        "da": 0.0,
        "cash": rev * 0.02,
        "fin_cur": 0.0,
        "debt": 0.0,
        "lease": 0.0,
        "equity": 800.0 * 1.1**k,
        "eqp": 800.0 * 1.1**k,
        "ocf": rev * 0.3,
        "capex": rev * 0.1,
        "ni": rev * 0.2,
        "eps": 2.0 * 1.1**k,
        "capital": 100.0 * 1.02**k,
        "rec": rev * 0.1,
        "inv": rev * 0.05,
        "div_paid": rev * 0.1,
    }
    return {**base, **over}


def _years(n: int = 9, **over) -> list[R.FinYear]:
    return [_year(2017 + k, k, **over) for k in range(n)]


def test_annual_metrics_hand_checked():
    v, why, na = V.annual_metrics(_years(), False, RULE)
    assert v["rev_cagr5"] == pytest.approx(0.1) and v["capital_cagr5"] == pytest.approx(0.02)
    # 現金轉換＝ OCF ÷ 淨利＝0.3 ÷ 0.2；股利覆蓋＝（0.3 − 0.1）÷ 0.1
    assert v["cash_conv5"] == pytest.approx(1.5) and v["fcf_conv5"] == pytest.approx(1.0)
    assert v["div_cover5"] == pytest.approx(2.0)
    assert v["rec_gap3"] == pytest.approx(0.0) and v["inv_gap3"] == pytest.approx(0.0)
    # NOPAT＝營收 × 25% × 80%＝20%；投入資本＝權益（沒有超額現金）＝營收 × 0.8
    assert v["margin"] == pytest.approx(0.2)
    assert v["roic3"] == pytest.approx(0.2 * 1.1 / (0.8 * (1.1 + 1) / 2), rel=1e-6)
    assert v["incr_roic3"] == pytest.approx(0.25)  # Δ NOPAT ÷ Δ 投入資本＝20% ÷ 80%
    # 再投資率＝近 5 年投入資本增加 ÷ 同期 NOPAT 合計
    nopat = [200 * 1.1**k for k in range(9)]
    assert v["reinvest5"] == pytest.approx((800 * 1.1**8 - 800 * 1.1**3) / sum(nopat[4:]))
    assert v["intrinsic"] == pytest.approx(v["reinvest5"] * v["incr_roic3"])
    assert v["trough_up"] == pytest.approx(0.0, abs=1e-12) and not why and not na


def test_annual_metrics_missing_and_not_applicable():
    # 舊解析版本：沒有股本、應收、存貨、股利 → 空值並寫「資料累積中」，不當 0
    old = [{k: v for k, v in y.items() if k not in ("capital", "rec", "inv", "div_paid")} for y in _years()]
    v, why, _ = V.annual_metrics(old, False, RULE)
    for name in ("capital_cagr5", "rec_gap3", "inv_gap3", "div_cover5"):
        assert v[name] is None and why[name] == V.WHY_REFETCH
    # 沒發股利、沒有存貨 → 不適用（不是缺資料，也不是通過）
    v, why, na = V.annual_metrics(_years(div_paid=0.0, inv=0.0), False, RULE)
    assert v["div_cover5"] is None and v["inv_gap3"] is None and {"div_cover5", "inv_gap3"} <= na
    # 投入資本沒有增加 → 增量 ROIC 不適用
    flat = _years(equity=800.0)
    v, why, na = V.annual_metrics(flat, False, RULE)
    assert v["incr_roic3"] is None and "incr_roic3" in na and v["intrinsic"] is None
    # 淨利合計不是正數 → 現金轉換沒有意義
    v, why, _ = V.annual_metrics(_years(ni=-1.0), False, RULE)
    assert v["cash_conv5"] is None and "不是正數" in why["cash_conv5"]
    # 年度中斷 → 不跨年比較
    gap = [y for y in _years() if y["y"] != 2022]
    v, why, _ = V.annual_metrics(gap, False, RULE)
    assert v["rev_cagr5"] is None and v["reinvest5"] is None


def test_financial_companies_only_get_roe():
    v, why, _ = V.annual_metrics(_years(), True, RULE)
    assert v["roe3"] is not None and v["roic3"] is None and why["roic3"] == R.WHY_FIN
    assert why["rev_cagr5"] == R.WHY_FIN


def test_implied_metrics_round_trip():
    cfg = V.settings()
    years = _years()
    rev = 3000.0
    ttm = {"rev": rev, "debt": 0.0, "lease": 0.0, "cash": 0.0}
    g_true = 0.04
    nopat = 0.2 * rev
    ev = nopat * (1 + g_true) * (1 - g_true / cfg["ronic"]) / (cfg["r"] - g_true)
    g, norm, why = V.implied_metrics(years, ttm, ev, cfg, RULE)
    assert g == pytest.approx(g_true, abs=1e-6) and norm == pytest.approx(0.2) and why is None
    # 現金比市值加負債多、缺近四季、利潤率為負：都寫原因，不給數字
    assert V.implied_metrics(years, {**ttm, "cash": ev * 2}, ev, cfg, RULE)[2] is not None
    assert V.implied_metrics(years, None, ev, cfg, RULE)[0] is None
    loss = _years(oi=-10.0)
    assert V.implied_metrics(loss, ttm, ev, cfg, RULE)[0] is None


def test_payout_and_transfers():
    rows = {(y, 4): {"eps": 4.0} for y in range(2020, 2026)}
    divs = [{"date": f"{y}-07-01", "cash": 2.0} for y in range(2021, 2027)]
    assert V.payout5(rows, divs, "2026-12-23") == pytest.approx(0.5)
    assert V.payout5({}, divs, "2026-12-23") is None
    moves = pd.DataFrame(
        [
            {
                "report_date": "2026-11-01",
                "code": "1",
                "holder": "甲",
                "method": "一般交易",
                "shares": 100.0,
                "start": "a",
            },
            # 同一筆重複出現在另一天的快照：只算一次
            {
                "report_date": "2026-11-02",
                "code": "1",
                "holder": "甲",
                "method": "一般交易",
                "shares": 100.0,
                "start": "a",
            },
            {"report_date": "2026-11-01", "code": "1", "holder": "乙", "method": "贈與", "shares": 500.0, "start": "a"},
            {
                "report_date": "2024-01-01",
                "code": "1",
                "holder": "丙",
                "method": "盤後定價交易",
                "shares": 900.0,
                "start": "b",
            },
        ]
    )
    assert V.transfer_share(moves, "1", 10_000.0, "2026-12-23", 365) == pytest.approx(0.01)
    assert V.transfer_share(moves, "2", 10_000.0, "2026-12-23", 365) == 0.0
    assert V.transfer_share(None, "1", 10_000.0, "2026-12-23", 365) is None
    listed = V.transfer_list(moves, "1")
    assert len(listed) == 3 and listed[0]["date"] >= listed[-1]["date"]


def test_annual_rows_payout_uses_next_year_dividend():
    divs = [{"date": "2025-07-01", "cash": 1.0}]
    out = V.annual_rows(_years(), divs, "2026-12-23")
    by = {r["y"]: r for r in out}
    # 2024 年度盈餘在 2025 年配；2025 年度的配息年（2026）還沒過完 → 空值
    assert by[2024]["dps"] == 1.0 and by[2023]["dps"] == 0.0 and by[2025]["dps"] is None
    assert by[2024]["roe"] is not None
    assert by[2017]["roe"] is None


def test_config_checks_reference_exported_metrics():
    cfg = config.load("vincent")
    ids = []
    for dim in cfg["dimensions"]:
        for check in dim["checks"]:
            ids.append(check["id"])
            for cond in check.get("any") or [check]:
                assert cond["metric"] in V.METRICS, cond
                assert cond.get("ref") is None or cond["ref"] in V.METRICS
                assert cond["op"] in (">", ">=", "<", "<=") and cond["kind"] in ("pct", "x", "pp", "dpct")
    assert len(ids) == len(set(ids))
    for preset in cfg["presets"]:
        assert set(preset["checks"]) <= set(ids) and len(preset["label"]) <= 5
