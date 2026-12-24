"""個別公司完整財報（fin_detail；2026-12）：真實樣本的解析（新舊兩種格式、年報與季報）、要抓哪些報表、合併規則、接力與冒煙測試。"""

from __future__ import annotations

from datetime import date, datetime

import pandas as pd
import pytest

from pipeline import fin_detail, smoke, tasks
from pipeline.core.dates import TPE
from pipeline.core.http import FetchError
from pipeline.sources import fin_detail as src
from pipeline.sources.base import ParseError, collect_format_warnings
from tests.pipeline.conftest import sample
from tests.pipeline.test_tasks import make_ctx


def _row(df: pd.DataFrame, year: int, quarter: int) -> pd.Series:
    return df[(df["year"] == year) & (df["quarter"] == quarter)].iloc[0]


def test_parse_coded_annual_report_real_sample():
    """台積電 2024 年報（有代號的新格式）：當期與比較期各一列；科目數字與報表一致（千元）。"""
    with collect_format_warnings() as warnings:
        df = src.parse(sample("mops_t164sb01_2330.html"), "2330", 2024, 4).df
    assert warnings == [] and list(df.columns) == src.COLS[:-1]
    assert [(int(r.year), int(r.quarter), int(r.cmp)) for r in df.itertuples()] == [(2024, 4, 0), (2023, 4, 1)]
    cur = _row(df, 2024, 4)
    assert cur["cash"] == 2127627043 and cur["equity_total"] == 4323575865 and cur["nci"] == 35030698
    assert cur["fin_cur"] == 207700 + 192202657 + 101971322  # 三類流動金融資產合計（避險、其他金融資產不算）
    # 借款：沒有短期借款與短期票券（沒有那一列＝0）；一年內到期長期負債是「其他流動負債」底下的細項
    assert cur["st_debt"] == 0 and cur["st_notes"] == 0
    assert cur["cur_ltd"] == 59857879 and cur["bonds"] == 926604506 and cur["lt_debt"] == 31824386
    # 租賃負債只有非流動那一列 → 流動的那一列是空值（併在其他負債，不能當 0）
    assert cur["lease_noncur"] == 28755342 and pd.isna(cur["lease_cur"])
    # 主表沒有單獨列示的科目：空值
    assert all(pd.isna(cur[c]) for c in ("goodwill", "ppe_gross", "acc_dep", "cip"))
    assert cur["intangibles"] == 26282520 and cur["ppe"] == 3234980070
    assert cur["revenue"] == 2894307699 and cur["gross_profit"] == 1624353564 and cur["op_income"] == 1322053050
    assert cur["pretax"] == 1405838635 and cur["tax"] == 233406876
    assert cur["rd"] == 204181823 and cur["selling"] == 13143524
    assert cur["cfo"] == 1826177068 and cur["dep"] == 653610486 and cur["amort"] == 9186149
    assert cur["capex"] == 956006536  # 報表上是括號（現金流出），存成正數
    prev = _row(df, 2023, 4)
    assert prev["revenue"] == 2161735841 and prev["cur_ltd"] == 9293266 and prev["fmt"] == "coded"


def test_parse_quarterly_report_uses_ytd_columns():
    """2025 年第 3 季季報：損益取「年初至該季」的累計兩欄（不是單季）；資產負債表取本季與去年同季（上年底那一欄不取）。"""
    df = src.parse(sample("mops_t164sb01_2330_q3.html"), "2330", 2025, 3).df
    assert [(int(r.year), int(r.quarter)) for r in df.itertuples()] == [(2025, 3), (2024, 3)]
    cur, prev = _row(df, 2025, 3), _row(df, 2024, 3)
    assert cur["revenue"] == 2762963851 and prev["revenue"] == 2025846521  # 累計，不是單季的 989,918,318
    assert cur["cash"] == 2470759384 and prev["cash"] == 1886780555  # 2024-09-30，不是 2024-12-31
    assert cur["dep"] == 519704707 and cur["capex"] == 915504525 and cur["cfo"] == 1549466838


def test_parse_lease_short_debt_and_negative_values():
    retail = _row(src.parse(sample("mops_t164sb01_2912.html"), "2912", 2024, 4).df, 2024, 4)
    assert retail["lease_cur"] == 15340071 and retail["lease_noncur"] == 80316561
    assert retail["st_debt"] == 6492532 and retail["st_notes"] == 2098141 and retail["bonds"] == 0
    assert retail["rd"] == 0 and retail["selling"] == 88839517  # 營業費用有拆、沒有研發那一列 → 0
    wafer = _row(src.parse(sample("mops_t164sb01_6488.html"), "6488", 2024, 4).df, 2024, 4)
    assert wafer["nci"] == -3125  # 括號＝負數
    assert wafer["cur_ltd"] == 2020751  # 只取 2320 那一列，不把底下的 2321、2322 再加一次
    # 帳上有使用權資產但主表沒有租賃負債那兩列 → 空值（不是 0）
    assert pd.isna(wafer["lease_cur"]) and pd.isna(wafer["lease_noncur"])


def test_parse_named_format_before_2019():
    """2016 年報（舊格式，只有名稱）：看不到一年內到期長期負債 → 空值；租賃負債的準則還沒適用 → 0。"""
    df = src.parse(sample("mops_t164sb01_2317_2016.html"), "2317", 2016, 4).df
    cur = _row(df, 2016, 4)
    assert cur["fmt"] == "named" and cur["cash"] == 633155301 and cur["equity_total"] == 1133788598
    assert cur["st_debt"] == 171472143 and cur["st_notes"] == 15990844 and cur["bonds"] == 153302845
    assert pd.isna(cur["cur_ltd"]) and cur["lease_cur"] == 0 and cur["lease_noncur"] == 0
    assert cur["fin_cur"] == 13652363 + 462334  # 舊準則：透過損益按公允價值衡量＋備供出售的流動部分
    assert cur["revenue"] == 4358733357 and cur["op_income"] == 174939501 and cur["tax"] == 46592581
    assert cur["rd"] == 51140259 and cur["dep"] == 62407931 and cur["capex"] == 53204353  # 舊格式的負數是 -53,204,353
    assert _row(df, 2015, 4)["revenue"] == 4482145967


def test_parse_rejects_wrong_period_other_formats_and_no_data():
    with pytest.raises(ParseError, match="期別不符"):
        src.parse(sample("mops_t164sb01_2330.html"), "2330", 2022, 4)
    # 查無報表（只有查詢表單）→ no_data；別的頁面（例：安全性阻擋頁以外的錯誤頁）→ 格式不符
    form = "<html><form id='t164form'><input name='CO_ID'></form>查無資料</html>"
    assert src.parse(form, "9999", 2024, 4).no_data
    with pytest.raises(ParseError):
        src.parse("<html><body>maintenance</body></html>", "2330", 2024, 4)
    # 不是一般行業的格式（沒有營業利益那一列）→ 整份不用
    text = (
        src.decode(sample("mops_t164sb01_2330.html")).replace(">6900<", ">69ZZ<").replace("營業利益（損失）", "淨收益")
    )
    with pytest.raises(ParseError, match="一般行業"):
        src.parse(text, "2330", 2024, 4)


def test_plan_pairs_annual_reports_and_upgrades_2018():
    today = date(2026, 12, 10)
    # 什麼都沒有：最新一季 → 年報隔一年一份（比較欄帶來前一年）→ 2019 年報剛好帶來有代號的 2018 年度
    got = fin_detail.plan({}, {}, (2026, 3), 2015, 2019, today)
    assert got == [(2026, 3), (2025, 4), (2023, 4), (2021, 4), (2019, 4), (2017, 4), (2015, 4)]
    # 最新年度是偶數年：2018 年報是舊格式 → 另外補一份 2019 年報
    got = fin_detail.plan({}, {}, (2025, 2), 2015, 2019, date(2025, 9, 1))
    assert got == [(2025, 2), (2024, 4), (2022, 4), (2020, 4), (2018, 4), (2016, 4), (2019, 4)]
    # 已入庫的不再請求；2018 年度已經是有代號的就不補
    have = {(y, 4): ("coded", 0) for y in range(2018, 2026)} | {(2026, 3): ("coded", 0)}
    assert fin_detail.plan(have, {}, (2026, 3), 2015, 2019, today) == [(2017, 4), (2015, 4)]
    have[(2018, 4)] = ("named", 0)
    assert fin_detail.plan(have, {}, (2026, 3), 2018, 2019, today) == [(2019, 4)]
    # 最新一季只有比較欄帶來的列（去年同季）不算有：還是要抓當季的季報
    assert fin_detail.plan({(2026, 3): ("coded", 1)}, {}, (2026, 3), 2026, 2019, today)[0] == (2026, 3)
    # 查無報表：較早的年度查無 → 不再往更早找；最新一期 7 天內不重試、之後再試
    full = {(y, 4): ("coded", 0) for y in range(2021, 2026)} | {(2026, 3): ("coded", 0)}
    assert fin_detail.plan(full, {"2020Q4": "2026-12-01"}, (2026, 3), 2015, 2019, today) == []
    late = {(y, 4): ("coded", 0) for y in range(2015, 2025)} | {(2026, 3): ("coded", 0)}
    assert fin_detail.plan(late, {"2025Q4": "2026-12-08"}, (2026, 3), 2015, 2019, today) == []
    assert fin_detail.plan(late, {"2025Q4": "2026-11-20"}, (2026, 3), 2015, 2019, today) == [(2025, 4)]


def test_merge_precedence():
    def frame(fmt: str, cmp_: int, cash: float) -> pd.DataFrame:
        return pd.DataFrame([{"code": "2330", "year": 2018, "quarter": 4, "cash": cash, "fmt": fmt, "cmp": cmp_}])

    old = frame("named", 0, 1.0)
    assert fin_detail.merge(None, old).equals(old)
    assert fin_detail.merge(old, frame("coded", 1, 2.0))["cash"].tolist() == [2.0]  # 有代號的比較欄取代舊格式
    assert fin_detail.merge(frame("coded", 0, 1.0), frame("coded", 1, 2.0))["cash"].tolist() == [1.0]  # 比較欄不蓋當期
    assert fin_detail.merge(frame("coded", 1, 1.0), frame("coded", 0, 3.0))["cash"].tolist() == [3.0]  # 當期一律覆蓋
    other = frame("coded", 0, 9.0).assign(code="2317")
    assert fin_detail.merge(old, other)["code"].tolist() == ["2317", "2330"]


def _seed_universe(ctx) -> None:
    comp = pd.DataFrame(
        [
            {"code": "2330", "name": "台積電", "market": "twse", "industry_code": "24", "shares": 2.59e10},
            {"code": "2912", "name": "統一超", "market": "twse", "industry_code": "18", "shares": 1.04e9},
            {"code": "2882", "name": "國泰金", "market": "twse", "industry_code": "17", "shares": 1.47e10},
            {"code": "0050", "name": "元大台灣50", "market": "twse", "industry_code": "", "shares": 1e9},
        ]
    )
    ctx.store.write("twse_company", date(2026, 12, 9), comp)
    quotes = pd.DataFrame(
        {"date": "2026-12-09", "code": ["2330", "2912", "2882", "0050"], "close": [1000.0, 270.0, 60.0, 180.0]}
    )
    ctx.store.write("twse_quotes", date(2026, 12, 9), quotes)


def test_run_fetches_by_market_cap_with_budget_and_resumes(tmp_path):
    routes = {
        "CO_ID=2330&SYEAR=2025&SSEASON=3": sample("mops_t164sb01_2330_q3.html"),
        "CO_ID=2330&SYEAR=2024&SSEASON=4": sample("mops_t164sb01_2330.html"),
        "CO_ID=2912&SYEAR=2024&SSEASON=4": sample("mops_t164sb01_2912.html"),
        "CO_ID=": b"<html><form id='t164form'></form></html>",  # 其他期別：查無報表
    }
    ctx = make_ctx(tmp_path, routes, now=datetime(2025, 12, 10, 10, 0, tzinfo=TPE))
    _seed_universe(ctx)
    assert fin_detail.universe(ctx.store, {"17"}) == ["2330", "2912"]  # 市值大的先；金融保險與 ETF 不抓
    # 請求上限 2：台積電的最新一季與最新年報；其餘留到下一次
    left = fin_detail.run(ctx, date(2023, 1, 1), max_requests=2)
    assert left > 0 and len(ctx.client.urls) == 2 and "REPORT_ID=C" in ctx.client.urls[0]
    q3 = ctx.store.read("fin_detail", date(2025, 9, 1))
    assert q3 is not None and q3["code"].tolist() == ["2330"] and q3["fetched"].tolist() == ["2025-12-10"]
    fy = ctx.store.read("fin_detail", date(2024, 12, 1))
    assert fy is not None and fy.loc[0, "revenue"] == 2894307699
    assert ctx.store.exists("fin_detail", date(2023, 12, 1)) and ctx.store.exists("fin_detail", date(2024, 9, 1))
    assert ctx.manifest["fin_detail"]["remaining"] == left and not ctx.failures
    # 接續：已入庫的不再請求；統一超 2025Q3 查無合併報表 → 改查個別報表也沒有 → 記下來
    ctx.client.urls.clear()
    assert fin_detail.run(ctx, date(2023, 1, 1)) == 0
    assert not any("CO_ID=2330" in u for u in ctx.client.urls)
    assert any("CO_ID=2912&SYEAR=2025&SSEASON=3&REPORT_ID=A" in u for u in ctx.client.urls)
    assert ctx.manifest["fin_detail"]["nodata"]["2912"]["2025Q3"] == "2025-12-10"
    both = ctx.store.read("fin_detail", date(2024, 12, 1))
    assert both is not None and both["code"].tolist() == ["2330", "2912"]
    # 第三次：沒有新的事可做（最新一季 7 天內不重試）
    ctx.client.urls.clear()
    assert fin_detail.run(ctx, date(2023, 1, 1)) == 0 and ctx.client.urls == []


def test_run_records_bad_format_once_and_blocked_site_as_failure(tmp_path):
    ctx = make_ctx(tmp_path, {"CO_ID=": b"<html>unexpected</html>"}, now=datetime(2025, 12, 10, 10, 0, tzinfo=TPE))
    _seed_universe(ctx)
    fin_detail.run(ctx, date(2024, 1, 1))
    assert set(ctx.manifest["fin_detail"]["skip"]) == {"2330", "2912"} and len(ctx.client.urls) == 2  # 每家只試一次
    assert [f["source"] for f in ctx.failures] == ["fin_detail"]
    ctx.client.urls.clear()
    fin_detail.run(ctx, date(2024, 1, 1))
    assert ctx.client.urls == []  # 30 天內不重試格式不符的公司
    blocked = make_ctx(
        tmp_path / "b", {"CO_ID=": FetchError("被網站安全機制阻擋")}, now=datetime(2025, 12, 10, tzinfo=TPE)
    )
    _seed_universe(blocked)
    fin_detail.run(blocked, date(2024, 1, 1))
    assert blocked.failures and not blocked.manifest["fin_detail"].get("skip")


def test_backfill_and_periodic_wiring(tmp_path, monkeypatch):
    calls: list[tuple] = []
    monkeypatch.setattr(
        fin_detail, "run", lambda ctx, start=None, end=None, max_requests=None: calls.append((start, end)) or 7
    )
    ctx = make_ctx(tmp_path, {}, now=datetime(2026, 12, 10, 10, 0, tzinfo=TPE))
    res = tasks.task_backfill(ctx, ["fin_detail"], date(2015, 1, 1), date(2026, 12, 10))
    assert calls == [(date(2015, 1, 1), date(2026, 12, 10))] and res["by_source"] == {"fin_detail": 7}
    assert tasks.default_backfill_start(["fin_detail"], date(2026, 12, 10)) == date(2015, 1, 1)
    # 定期任務：指定來源、季報期限後（11/16）、週末都會補；平日不會
    for now, sources, want in (
        (datetime(2026, 12, 10, tzinfo=TPE), ["fin_detail"], 1),
        (datetime(2026, 11, 16, tzinfo=TPE), None, 1),
        (datetime(2026, 12, 12, tzinfo=TPE), None, 1),
        (datetime(2026, 12, 10, tzinfo=TPE), ["mops_revenue"], 0),
    ):
        calls.clear()
        c = make_ctx(tmp_path / now.strftime("%m%d") / str(bool(sources)), {}, now=now)
        monkeypatch.setattr(tasks, "run_mops_revenue", lambda *_a, **_k: "ok")
        from pipeline import financials, tasks_advanced

        for mod, names in (
            (
                tasks_advanced,
                ("run_tdcc", "run_cbc_money", "run_cbc_rates", "run_directors", "run_tpex_delisted", "run_conference"),
            ),
            (financials, ("run_latest",)),
        ):
            for name in names:
                monkeypatch.setattr(mod, name, lambda *_a, **_k: None)
        tasks.task_periodic(c, sources)
        assert len(calls) == want


def test_smoke_checks_required_accounts():
    class Client:
        def __init__(self, payload: bytes) -> None:
            self.payload, self.urls = payload, []

        def get_bytes(self, url: str) -> bytes:
            self.urls.append(url)
            return self.payload

    ok = Client(sample("mops_t164sb01_2330.html"))
    res = smoke.smoke_fin_detail(ok, date(2025, 12, 10))  # type: ignore[arg-type]
    assert res.status == "ok" and res.rows == 2 and "SYEAR=2024&SSEASON=4" in ok.urls[0]
    bad = smoke.smoke_fin_detail(Client(b"<html>changed</html>"), date(2025, 12, 10))  # type: ignore[arg-type]
    assert bad.status == "format_error" and bad.is_format_problem
    rates = smoke.smoke_cbc_rates(Client(sample("cbc_EG41M01.csv")))  # type: ignore[arg-type]
    assert rates.status == "ok" and "2026-10" in rates.message
    assert smoke.smoke_cbc_rates(Client(b"a,b\n1,2\n")).status == "format_error"  # type: ignore[arg-type]


def test_parse_capital_allocation_accounts():
    """2026-12：應收、存貨、關係人其他應收款、股本，以及股利、庫藏股、現金增資、併購（現金流出一律存正數）。"""
    cur = _row(src.parse(sample("mops_t164sb01_2330.html"), "2330", 2024, 4).df, 2024, 4)
    assert cur["receivables"] == 270683235 + 1404473 and cur["inventory"] == 287868810 and cur["rel_recv"] == 251
    assert cur["share_capital"] == 259327332
    assert cur["div_paid"] == 363055226 and cur["buyback"] == 3089177 and cur["stock_issue"] == 0
    assert cur["acquisitions"] == 3738753 and cur["ver"] == src.PARSE_VERSION
    wafer = _row(src.parse(sample("mops_t164sb01_6488.html"), "6488", 2024, 4).df, 2024, 4)
    assert wafer["stock_issue"] == 21891434
    old = _row(src.parse(sample("mops_t164sb01_2317_2016.html"), "2317", 2016, 4).df, 2016, 4)
    assert old["acquisitions"] == 63030417 + 5482763 and old["div_paid"] == 62553153
    assert old["share_capital"] == 173287383


def test_merge_fills_old_version_rows_from_comparative_column():
    old = pd.DataFrame([{"code": "2330", "year": 2023, "quarter": 4, "cash": 1.0, "fmt": "coded", "cmp": 0}])
    new = pd.DataFrame(
        [{"code": "2330", "year": 2023, "quarter": 4, "cash": 9.0, "div_paid": 5.0, "fmt": "coded", "cmp": 1, "ver": 2}]
    )
    got = fin_detail.merge(old, new).iloc[0]
    # 原本報表上的數字保留（不用比較欄的重編數字），新科目補上、版本升級
    assert got["cash"] == 1.0 and got["div_paid"] == 5.0 and got["ver"] == 2 and got["cmp"] == 0
    # 已經是新版本的當期列：比較欄不動它
    again = fin_detail.merge(fin_detail.merge(old, new), new.assign(div_paid=7.0)).iloc[0]
    assert again["div_paid"] == 5.0


def test_run_refetches_old_version_reports_after_missing_ones(tmp_path):
    routes = {
        "CO_ID=2330&SYEAR=2025&SSEASON=3": sample("mops_t164sb01_2330_q3.html"),
        "CO_ID=2330&SYEAR=2024&SSEASON=4": sample("mops_t164sb01_2330.html"),
        "CO_ID=": b"<html><form id='t164form'></form></html>",
    }
    ctx = make_ctx(tmp_path, routes, now=datetime(2025, 12, 10, 10, 0, tzinfo=TPE))
    _seed_universe(ctx)
    fin_detail.run(ctx, date(2023, 1, 1))
    # 把台積電 2024 年報改回舊版本（沒有 ver 與新科目）
    old = ctx.store.read("fin_detail", date(2024, 12, 1))
    assert old is not None
    ctx.store.write("fin_detail", date(2024, 12, 1), old.drop(columns=["ver", "div_paid", "buyback"]))
    ctx.client.urls.clear()
    assert fin_detail.run(ctx, date(2023, 1, 1)) == 0
    assert any("CO_ID=2330&SYEAR=2024&SSEASON=4" in u for u in ctx.client.urls)
    got = ctx.store.read("fin_detail", date(2024, 12, 1))
    assert got is not None and got.loc[got["code"].astype(str) == "2330", "ver"].tolist() == [2]
    assert got.loc[got["code"].astype(str) == "2330", "div_paid"].tolist() == [363055226]
    ctx.client.urls.clear()
    fin_detail.run(ctx, date(2023, 1, 1))
    assert ctx.client.urls == []  # 補完就不再抓
