"""生意體質：財報欄位解析、標準化 ROIC（2026-12）、近四季、風險旗標、舊檔相容（DECISIONS #470）。"""

from __future__ import annotations

from datetime import date
from statistics import median

import pandas as pd
import pytest

from pipeline import financials, tasks_advanced
from pipeline.derive import flags, quality
from pipeline.sources import fin_detail, optional
from tests.pipeline.conftest import sample
from tests.pipeline.test_tasks import make_ctx


def _fin(rows: list[dict]) -> pd.DataFrame:
    return pd.DataFrame(rows)


def _row(code: str, y: int, q: int, **kw: float | None) -> dict:
    """彙總表的一列（累計值）。"""
    base = {
        "code": code,
        "year": y,
        "quarter": q,
        "revenue": 1000.0 * q,
        "gross_profit": 300.0 * q,
        "ni_parent": 80.0 * q,
        "eps": 1.0 * q,
        "equity_parent": 800.0,
        "op_income": 100.0 * q,
        "pretax": 100.0 * q,
        "tax": 20.0 * q,
        "total_assets": 1500.0,
        "cur_liab": 500.0,
        "equity_total": 800.0,
    }
    return {**base, **kw}


def _det(code: str, y: int, q: int, **kw: float | None) -> dict:
    """個別公司完整財報的一列：權益 800、短期借款 200、現金 80（＝近四季營收 4,000 的 2%，沒有超額現金）→ 投入資本 1,000。"""
    base = {
        "code": code,
        "year": y,
        "quarter": q,
        "cash": 80.0,
        "fin_cur": 0.0,
        "st_debt": 200.0,
        "st_notes": 0.0,
        "cur_ltd": 0.0,
        "bonds": 0.0,
        "lt_debt": 0.0,
        "lease_cur": 0.0,
        "lease_noncur": 0.0,
        "equity_total": 800.0,
    }
    return {**base, **kw}


def _acc(rows: list[dict], det: list[dict]) -> quality.Accounts:
    code = rows[0]["code"]
    return quality.rows_by_code(_fin(rows), _fin(det))[code]


def test_parser_keeps_new_columns_across_formats():
    inc = financials.parse_statement(sample("mops_t163sb04_get.html"), "income")
    bal = financials.parse_statement(sample("mops_t163sb05_get.html"), "balance")
    tsmc_i, tsmc_b = inc[inc["code"] == "2330"].iloc[0], bal[bal["code"] == "2330"].iloc[0]
    # 2026 年第 2 季（上半年累計；千元）：營業利益、稅前淨利、所得稅、資產總計、流動負債
    assert tsmc_i["op_income"] > 0 and tsmc_i["pretax"] > tsmc_i["tax"] > 0
    assert tsmc_i["op_income"] / tsmc_i["revenue"] == pytest.approx(0.593, abs=0.001)
    assert tsmc_b["total_assets"] > tsmc_b["cur_liab"] > 0
    assert tsmc_b["total_assets"] == pytest.approx(tsmc_b["total_liab"] + tsmc_b["equity_total"], rel=1e-9)
    # 金融業格式：沒有營業利益與流動負債，但有資產總額與稅前淨利
    bank_i, bank_b = inc[inc["code"] == "2801"].iloc[0], bal[bal["code"] == "2801"].iloc[0]
    assert bank_i["op_income"] is None or bank_i["op_income"] != bank_i["op_income"]
    assert bank_i["pretax"] > 0 and bank_i["tax"] > 0
    assert bank_b["total_assets"] > 0
    assert bank_b["cur_liab"] is None or bank_b["cur_liab"] != bank_b["cur_liab"]
    # 既有欄位不變
    assert inc[inc["code"] == "1101"].iloc[0]["revenue"] == 71289957
    assert bal[bal["code"] == "1101"].iloc[0]["equity_parent"] == 237429168


def test_standard_roic_from_real_statement_matches_hand_calculation():
    """用真實樣本手算（台積電 2024 年度合併報表，千元）：標準化 ROIC ≈ 38.4%。

    NOPAT＝1,322,053,050 ×（1 − 233,406,876 ÷ 1,405,838,635）＝1,102,557 百萬
    2024 年底投入資本＝權益 4,323,575,865＋有息負債（59,857,879＋926,604,506＋31,824,386）
      − 超額現金（2,127,627,043＋294,381,679 − 2,894,307,699 × 2%）＝2,977,740 百萬；2023 年底同樣算法＝2,766,429 百萬
    ROIC＝1,102,557 ÷（（2,977,740＋2,766,429）÷ 2）＝38.4%（租賃負債 28,755,342 不算進去）
    """
    df = fin_detail.parse(sample("mops_t164sb01_2330.html"), "2330", 2024, 4).df
    acc = quality.rows_by_code(pd.DataFrame(), df)["2330"]
    p = quality.Points(acc).at(2024, 4)
    nopat = 1322053050 * (1 - 233406876 / 1405838635)
    ic24 = 4323575865 + (59857879 + 926604506 + 31824386) - (2127627043 + 294381679 - 2894307699 * 0.02)
    ic23 = 3483262847 + (9293266 + 913899843 + 4382965) - (1465427753 + 222216687 - 2161735841 * 0.02)
    assert p is not None and p["nopat"] == pytest.approx(nopat) and p["ic"] == pytest.approx(ic24)
    assert p["roic"] == pytest.approx(nopat / ((ic24 + ic23) / 2) * 100) == pytest.approx(38.4, abs=0.05)
    assert not p["tax_fallback"] and p["turnover"] == pytest.approx(2894307699 / ((ic24 + ic23) / 2))
    d = quality.detail(acc)
    assert d["status"] == "ok" and d["method"] == "standard" and d["roic"] == 38.4 and d["period"] == "2024Q4"
    assert d["years"] == [[2024, 38.4, pytest.approx(28943.1, abs=0.1), 45.7]]
    # 2023 年度只有比較欄（沒有 2022 年底的資產負債表）→ 沒有年初投入資本，不算
    assert quality.Points(acc).at(2023, 4) is None


def test_ttm_average_capital_and_decomposition():
    rows = [_row("A", 2024, q) for q in (1, 2, 3, 4)] + [_row("A", 2025, q) for q in (1, 2)]
    # 2025Q2：權益 1,000 → 投入資本 1,200；一年前同一季 1,000 → 平均 1,100
    det = [_det("A", 2024, 2), _det("A", 2024, 4), _det("A", 2025, 2, equity_total=1000.0)]
    rows[1]["revenue"] = 2000.0  # 2024Q2 的近四季營收要有 2023 年的累計才算得出來 → 補上 2023 年
    rows += [_row("A", 2023, q) for q in (2, 4)]
    pts = quality.Points(_acc(rows, det))
    p = pts.at(2025, 2)
    assert p is not None
    # 近四季＝本季累計 200 ＋ 去年全年 400 − 去年同季累計 200 ＝ 400；稅率 20% → NOPAT 320
    assert p["nopat"] == pytest.approx(320)
    assert p["roic"] == pytest.approx(320 / 1100 * 100)
    assert p["nopat_margin"] == pytest.approx(8.0) and p["turnover"] == pytest.approx(4000 / 1100)
    assert p["nopat_margin"] / 100 * p["turnover"] * 100 == pytest.approx(p["roic"])  # 利潤率 × 周轉 ＝ ROIC
    assert p["roe"] == pytest.approx(320 / 800 * 100) and p["gap"] == pytest.approx(p["roe"] - p["roic"])
    # 沒有一年前同一季的資產負債表明細 → 沒有期初投入資本，不算（不拿期末值頂替）
    assert pts.at(2024, 4) is None and pts.at(2024, 2) is None
    assert pts.quarters() == [(2025, 2)]


def test_excess_cash_and_debt_parts():
    """超額現金從投入資本扣掉；有息負債五個科目缺一個、或沒有流動金融資產 → 不算，missing 寫出缺哪一項。"""
    rows = [_row("E", y, 4) for y in (2023, 2024)]
    det = [_det("E", 2023, 4), _det("E", 2024, 4, cash=500.0, fin_cur=100.0, bonds=300.0)]
    p = quality.Points(_acc(rows, det)).at(2024, 4)
    # 超額現金＝500＋100 − 4,000 × 2%＝520；投入資本＝800＋（200＋300）− 520＝780；平均（1,000＋780）÷ 2
    assert p["ic"] == pytest.approx(780) and p["roic"] == pytest.approx(320 / 890 * 100)
    bad = [_det("E", 2023, 4), _det("E", 2024, 4, cur_ltd=None, fin_cur=None)]
    acc = _acc(rows, bad)
    assert quality.Points(acc).at(2024, 4) is None
    assert quality.detail(acc) == {"status": "none", "missing": ["fin_cur", "debt"]}


def test_tax_rate_fallback_uses_median_of_recent_years():
    """稅前淨利 ≤ 0 或稅率不在 0–40% → 近 5 個會計年度合理稅率的中位數（並註記）；營業虧損也用同一個稅率。"""
    rates = {2020: 0.10, 2021: 0.20, 2022: 0.30, 2023: 0.25}
    rows = [_row("T", y, 4, tax=400.0 * r, pretax=400.0) for y, r in rates.items()]
    rows.append(_row("T", 2024, 4, pretax=-50.0, tax=5.0))  # 稅前虧損
    det = [_det("T", y, 4) for y in (2020, 2021, 2022, 2023, 2024)]
    p = quality.Points(_acc(rows, det)).at(2024, 4)
    assert p["tax_fallback"] and p["nopat"] == pytest.approx(400 * (1 - 0.225))  # 四個合理稅率的中位數 22.5%
    rows[-1].update(pretax=100.0, tax=60.0)  # 單期異常值 60%：不合理，一樣改用中位數
    assert quality.Points(_acc(rows, det)).at(2024, 4)["nopat"] == pytest.approx(400 * (1 - 0.225))
    rows[-1].update(op_income=-100.0, pretax=-120.0, tax=0.0)
    loss = quality.Points(_acc(rows, det)).at(2024, 4)
    assert loss["nopat"] == pytest.approx(-100 * (1 - 0.225)) and loss["roic"] == pytest.approx(-7.75)
    # 沒有任何合理的稅率可以參考 → 不算
    alone = quality.Points(_acc([_row("T", y, 4, pretax=-1.0) for y in (2023, 2024)], det[-2:])).at(2024, 4)
    assert alone is None


def test_status_financial_none_and_old_schema():
    fin_acc = quality.rows_by_code(_fin([_row("B", 2025, 4, op_income=None, cur_liab=None)]))["B"]
    assert quality.status_of(fin_acc) == "fin"
    assert quality.detail(fin_acc) == {"status": "fin", "period": "2025Q4", "roe": 40.0}  # 320 ÷ 800
    # 只有彙總表、沒有個別公司完整財報 → 不用簡式算法頂替：none，並列出缺哪些項目
    only = quality.rows_by_code(_fin([_row("N", y, 4) for y in (2024, 2025)]))["N"]
    assert quality.status_of(only) == "none"
    assert quality.detail(only) == {"status": "none", "missing": ["cash", "fin_cur", "debt", "ic_begin"]}
    # 舊檔（2026-11 以前）沒有新欄位 → none，且不出錯
    old = pd.DataFrame([{k: v for k, v in _row("C", 2025, 4).items() if k in financials.BASE_COLS}])
    by = quality.rows_by_code(old)
    assert quality.status_of(by["C"]) == "none" and quality.detail(by["C"])["status"] == "none"
    assert quality.records(old).empty and quality.panels(old, ["2026-04-01"], ["C"]) == {}
    none = {"status": "none", "missing": list(quality.REQUIRED)}
    assert quality.build(old, ["C", "ZZ"])["ZZ"] == none


def _annual(code: str, roics: list[float], rev_growth: float = 1.05) -> tuple[list[dict], list[dict]]:
    """年度資料（每年只有第 4 季），投入資本固定 1,000、稅率 20%：ROIC＝營業利益 × 0.8 ÷ 1,000。

    多放一個最早的年度（只當年初投入資本）。現金＝營收的 2%，所以沒有超額現金。
    """
    rows, det = [], []
    for i, r in enumerate([roics[0], *roics]):
        op = r / 100 * 1000 / 0.8
        rev = 1000.0 * rev_growth ** (i - 1)
        rows.append(_row(code, 2015 + i, 4, op_income=op, pretax=op, tax=op * 0.2, revenue=rev))
        det.append(_det(code, 2015 + i, 4, cash=rev * 0.02))
    return rows, det


@pytest.mark.parametrize(
    "roics",
    [
        [27, 26, 24, 21, 27, 28, 35, 25, 29, 31],
        [10, 9.5, 9, 9.5, 9, 8.5, 9, 8, 6.5, 5],
        [27, 26, 28],  # 年度不足 5 年 → 沒有中位數
    ],
)
def test_annual_series_and_summary_fields(roics):
    d = quality.detail(_acc(*_annual("T", roics)))
    assert d["status"] == "ok" and d["n_years"] == len(roics) and d["roic"] == pytest.approx(roics[-1], abs=0.05)
    assert d["years"][0][0] == 2016 and d["years"][-1][1] == pytest.approx(roics[-1], abs=0.05)
    assert d["min"] == pytest.approx(min(roics), abs=0.05) and d["max"] == pytest.approx(max(roics), abs=0.05)
    assert d["median"] == (pytest.approx(median(roics), abs=0.06) if len(roics) >= 5 else None)
    assert d["ttm"] is None and d["first_year"] == 2016
    # 2026-12：不再和固定門檻比較、不再分類型
    assert not {"hurdle", "spread", "band", "type"} & set(d)


def test_down_streak():
    assert quality.down_streak([9, 8, 6.5, 5]) == 3 and quality.down_streak([5, 6, 5]) == 1
    assert quality.down_streak([5]) == 0
    assert quality.detail(_acc(*_annual("D", [10, 9, 8, 6.5, 5])))["down_years"] == 4


def test_incremental_return_needs_capital_growth():
    rows, det = _annual("I", [20, 20, 20, 20, 20, 20])
    assert quality.detail(_acc(rows, det))["incr_roic"] is None  # 投入資本沒有增加
    rows[-1].update(op_income=450.0, pretax=450.0, tax=90.0)
    det[-1].update(equity_total=1300.0)  # 投入資本 1,000 → 1,500
    d = quality.detail(_acc(rows, det))
    # 3 年前 NOPAT 200、現在 360；多投入 500 → 新增投入的報酬 32%
    assert d["incr_roic"] == pytest.approx((360 - 200) / 500 * 100)


def test_panels_use_statutory_deadline_no_lookahead():
    rows, det = _annual("P", [10, 12, 14, 16, 18, 20, 22])
    dates = ["2022-03-30", "2022-03-31", "2023-03-30", "2023-03-31"]
    p = quality.panels(_fin(rows), dates, ["P"], _fin(det))
    # 2021 年報 2022-03-31 生效：前一天仍是 2020 年的值
    assert p["roic"]["P"].tolist() == pytest.approx([18, 20, 20, 22])
    # 近 5 年最低：到 2021 年為止是 2017–2021 的最低 12
    assert p["roic_min5"]["P"].loc["2022-03-31"] == pytest.approx(12)
    assert p["roic_chg3"]["P"].loc["2023-03-31"] == pytest.approx(22 - 16)
    assert p["revenue_chg_3y"]["P"].loc["2023-03-31"] == pytest.approx((1.05**3 - 1) * 100)
    assert set(p) == set(quality.PANEL_FIELDS)
    # 沒有個別公司完整財報 → 沒有面板（選股欄位是空值，不用簡式算法頂替）
    assert quality.panels(_fin(rows), dates, ["P"]) == {}


def test_build_percentile_is_cross_industry_reference_only():
    parts = [_annual("A", [30] * 6), _annual("B", [9] * 6), _annual("C", [2] * 6)]
    fin = _fin([r for rows, _ in parts for r in rows] + [_row("F", 2021, 4, op_income=None, cur_liab=None)])
    det = _fin([r for _, d in parts for r in d])
    out = quality.build(fin, ["A", "B", "C", "F", "X"], detail_table=det)
    assert [out[c].get("pct") for c in ("A", "B", "C")] == [100, 50, 0]
    assert out["A"]["pct_note"] == "跨產業的百分位只供參考，判斷請看同業籃子"
    assert "pct" not in out["F"] and out["F"]["status"] == "fin" and out["X"]["status"] == "none"
    assert not hasattr(quality, "chip") and not hasattr(quality, "classify")  # biz_type 不再輸出


def test_quality_flags_only_with_low_valuation():
    fading = {"type": "fading", "down_years": 3, "roic": 4.2, "hurdle": 8.0}
    assert flags.quality_flags(fading, 55.0, 60.0) == []
    got = flags.quality_flags(fading, 12.0, 60.0)
    assert [g[0] for g in got] == ["cheap_but_fading"] and "本益比" in got[0][1] and "連 3 年" in got[0][1]
    assert "淨值比" in flags.quality_flags(fading, None, 20.0)[0][1]
    cyc = {
        "type": "cyclical",
        "op_margin": 30.0,
        "years": [[2016 + i, 10, 100, m] for i, m in enumerate([5, 8, 12, 20, 28, 10, 6])],
    }
    assert [g[0] for g in flags.quality_flags(cyc, 10.0, None)] == ["cyclical_peak"]
    assert flags.quality_flags({**cyc, "op_margin": 9.0}, 10.0, None) == []  # 獲利不在高檔
    assert flags.quality_flags(cyc, 80.0, None) == []  # 本益比不低
    assert flags.quality_flags({"type": "steady"}, 5.0, 5.0) == []


class _Store:
    def __init__(self, frames: dict[date, pd.DataFrame]) -> None:
        self.frames = frames

    def read(self, _source: str, d: date) -> pd.DataFrame | None:
        return self.frames.get(d)

    def exists(self, _source: str, d: date) -> bool:
        return d in self.frames

    def dates(self, _source: str) -> list[date]:
        return sorted(self.frames)

    def write(self, _source: str, d: date, df: pd.DataFrame) -> None:
        self.frames[d] = df


class _Ctx:
    def __init__(self, store: _Store) -> None:
        self.store = store
        self.notes: list[tuple] = []

    def out_of_time(self) -> bool:
        return False

    def note(self, *a, **kw) -> None:
        self.notes.append((a, kw))


def test_stale_files_are_refetched(monkeypatch):
    old = pd.DataFrame([{"code": "A", "year": 2025, "quarter": 4, "revenue": 1.0}])
    new = pd.DataFrame([{"code": "A", "year": 2026, "quarter": 1, "revenue": 1.0, "total_assets": 9.0}])
    ctx = _Ctx(_Store({date(2025, 12, 1): old, date(2025, 9, 1): old.copy(), date(2026, 3, 1): new}))
    assert financials.is_stale(ctx, 2025, 4) and not financials.is_stale(ctx, 2026, 1)
    assert not financials.is_stale(ctx, 2020, 1)  # 不存在的季別不算舊檔
    fetched: list[tuple[int, int]] = []

    def fake_fetch(_ctx, y, q):
        fetched.append((y, q))
        return pd.DataFrame([{"code": "A", "year": y, "quarter": q, "revenue": 1.0, "total_assets": 9.0}])

    monkeypatch.setattr(financials, "fetch_quarter", fake_fetch)
    assert financials.upgrade_stale(ctx, limit=1) == 1 and fetched == [(2025, 4)]  # 由近到遠、每次最多 limit 季
    assert financials.upgrade_stale(ctx) == 1 and fetched[-1] == (2025, 3)
    assert financials.upgrade_stale(ctx) == 0  # 都補齊了
    # 回補：已存在且是新格式的季別略過，舊格式或不存在的才抓
    ctx.store.frames[date(2025, 6, 1)] = old.copy()
    fetched.clear()
    financials.run_history(ctx, date(2025, 4, 1), date(2026, 5, 20))
    assert fetched == [(2025, 2)]


def test_payout_uses_prior_year_eps_and_skips_current_year():
    acc = quality.rows_by_code(_fin([_row("D", y, 4, eps=e) for y, e in ((2022, 10.0), (2023, 8.0), (2024, -1.0))]))[
        "D"
    ]
    rows = acc.rows
    divs = [
        {"date": "2023-07-10", "cash": 6.0, "stock_ratio": 0},
        {"date": "2024-03-14", "cash": 2.0, "stock_ratio": 0},
        {"date": "2024-09-12", "cash": 2.0, "stock_ratio": 0},  # 半年配：同一年合計
        {"date": "2025-07-08", "cash": 1.0, "stock_ratio": 0},
        {"date": "2026-07-08", "cash": 3.0, "stock_ratio": 0},  # 今年還沒過完，不列
    ]
    got = quality.payout_rows(rows, divs, "2026-11-13")
    # 2023 配 6 ÷ 2022 EPS 10 ＝ 60%；2024 配 4 ÷ 2023 EPS 8 ＝ 50%；2025 配 1、前一年虧損 → 配發率空值
    assert got == [[2023, 6.0, 60.0], [2024, 4.0, 50.0], [2025, 1.0, None]]
    q = {"status": "ok"}
    quality.attach_payout(q, acc, divs, "2026-11-13")  # 科目表或 {(年, 季): 欄位} 都可以
    assert q["payout"] == got
    fin_q = {"status": "fin"}
    quality.attach_payout(fin_q, rows, divs, "2026-11-13")
    assert "payout" not in fin_q


def test_cash_flow_summary_real_sample_and_conversion():
    """現金流量表彙總（t163sb20，2026 上半年真實樣本）：台積電營業現金流 ÷ 歸屬母公司淨利 ≈ 116%。"""
    cash = financials.parse_statement(sample("mops_t163sb20_get.html"), "cash")
    inc = financials.parse_statement(sample("mops_t163sb04_get.html"), "income")
    tsmc_c, tsmc_i = cash[cash["code"] == "2330"].iloc[0], inc[inc["code"] == "2330"].iloc[0]
    assert tsmc_c["cfo"] > 0 > tsmc_c["cfi"]
    assert tsmc_c["cfo"] / tsmc_i["ni_parent"] * 100 == pytest.approx(116, abs=1)
    assert cash[cash["code"] == "2801"].iloc[0]["cfo"] < 0  # 金融業同一種表頭
    assert set(financials.CASH_EXTRA) <= set(financials.FIN_COLS)
    # 近四季營業現金流 ÷ 淨利；淨利 ≤ 0 或沒有現金流欄位時不計算
    rows = [_row("A", 2024, q, cfo=60.0 * q) for q in (1, 2, 3, 4)] + [
        _row("A", 2025, q, cfo=100.0 * q) for q in (1, 2)
    ]
    rows += [_row("A", 2023, q) for q in (2, 4)]
    det = [_det("A", 2024, 2), _det("A", 2025, 2)]
    d = quality.detail(_acc(rows, det))
    assert d["cash_conv"] == pytest.approx((200 + 240 - 120) / 320 * 100, abs=0.5) and d["has_cash"]
    two = [_det("B", 2023, 4), _det("B", 2024, 4)]
    assert quality.detail(_acc([_row("B", y, 4) for y in (2023, 2024)], two))["cash_conv"] is None
    loss = quality.detail(_acc([_row("B", y, 4, cfo=50.0, ni_parent=-10.0) for y in (2023, 2024)], two))
    assert loss["cash_conv"] is None and loss["has_cash"]


def test_directors_real_samples_and_weekly_task(tmp_path):
    twse = optional.parse_directors(sample("twse_openapi_t187ap11_L.json")).df.set_index("code")
    # 只算董事與監察人（含獨立董事、法人代表人），經理人與大股東不計；同一人只算一次
    assert list(twse.columns) == ["ym", "name", "directors", "shares", "pledged", "pledge_pct"]
    assert twse.loc["2330", "ym"] == "2026-10" and twse.loc["2330", "directors"] == 11
    assert twse.loc["2330", "pledged"] == 1600000 and twse.loc["2330", "pledge_pct"] == pytest.approx(0.09, abs=0.01)
    assert twse.loc["2454", "pledge_pct"] == 0
    tpex = optional.parse_directors(sample("tpex_openapi_t187ap11_O.json")).df  # 上櫃欄名沒有尾端空白，同一個解析器
    assert len(tpex) == 3 and tpex["pledge_pct"].max() == pytest.approx(23.37, abs=0.01)
    assert optional.parse_directors(b"[]").no_data
    with pytest.raises(optional.ParseError):
        optional.parse_directors(b"<html>maintenance</html>")
    # 每週檢查：該月已存在就不重寫；來源失敗只記錄、不中斷另一個市場
    ctx = make_ctx(tmp_path, {"t187ap11_L": sample("twse_openapi_t187ap11_L.json"), "t187ap11_O": b"<html>busy</html>"})
    tasks_advanced.run_directors(ctx)
    stored = ctx.store.read("twse_directors", date(2026, 10, 1))
    assert stored is not None and len(stored) == 4
    assert [f["source"] for f in ctx.failures] == ["tpex_directors"]
    tasks_advanced.run_directors(ctx)
    assert any(r["source"] == "twse_directors" and r["message"] == "本月已存在" for r in ctx.results)
    # 個股檔：董監持股 ÷ 發行股數、設質比例
    q = {"status": "ok"}
    quality.attach_insiders(q, quality.directors_by_code(stored)["2330"], 25_930_380_458)
    assert q["insiders"] == {"ym": "2026-10", "hold_pct": 6.5, "pledge_pct": 0.1}
    none = {"status": "fin"}
    quality.attach_insiders(none, {"shares": 1.0}, 10.0)
    assert "insiders" not in none
