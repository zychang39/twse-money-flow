"""研究流程第一階段（pipeline/derive/research.py；2026-12）：科目表、QMV 原始數字、特徵籃子（沒有前視）、同業籃子與輸出格式。"""

from __future__ import annotations

import json
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from pipeline.derive import research as R

YEARS = (2021, 2022, 2023, 2024, 2025)


def _fin_row(code: str, y: int, q: int = 4, **kw: float | None) -> dict:
    """彙總表（累計值；千元）：全年營收 4,000、毛利 1,200、營業利益 250、稅率 20%。"""
    base = {
        "code": code,
        "year": y,
        "quarter": q,
        "revenue": 1000.0 * q,
        "gross_profit": 300.0 * q,
        "op_income": 62.5 * q,
        "pretax": 62.5 * q,
        "tax": 12.5 * q,
        "cfo": 75.0 * q,
        "equity_total": 800.0,
        "eps": 1.0 * q,
        "ni_parent": 50.0 * q,
        "equity_parent": 800.0,
        "total_assets": 1500.0,
    }
    return {**base, **kw}


def _det_row(code: str, y: int, q: int = 4, **kw: float | None) -> dict:
    """完整財報：權益 800＋短期借款 200、現金 80（沒有超額現金）→ 投入資本 1,000；折舊 30、攤銷 20、資本支出 100（全年）。"""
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
        "goodwill": None,
        "intangibles": 10.0,
        "ppe": 500.0,
        "ppe_gross": None,
        "acc_dep": None,
        "cip": None,
        "equity_total": 800.0,
        "nci": 0.0,
        "rd": 10.0 * q,
        "selling": 5.0 * q,
        "dep": 7.5 * q,
        "amort": 5.0 * q,
        "capex": 25.0 * q,
        "fmt": "coded",
        "cmp": 0,
        "fetched": "2026-12-01",
    }
    return {**base, **kw}


def _tables(codes: tuple[str, ...] = ("1001",), detail_codes: tuple[str, ...] | None = None, **kw):
    fin = pd.DataFrame([_fin_row(c, y, **kw) for c in codes for y in YEARS])
    det = pd.DataFrame([_det_row(c, y) for c in (detail_codes if detail_codes is not None else codes) for y in YEARS])
    return fin, det


def test_accounts_merge_summary_and_detail():
    fin, det = _tables()
    det.loc[det["year"] == 2025, "revenue"] = 4100.0  # fin_detail 有數字的科目蓋掉彙總表
    det.loc[det["year"] == 2024, "revenue"] = np.nan  # 空值不蓋
    extra = pd.DataFrame([_det_row("1001", 2020)])  # 只有 fin_detail 的年度也成一列（沒有彙總表的科目）
    acc = R.accounts_by_code(pd.concat([det, extra]), fin)["1001"]
    assert acc.rows[(2025, 4)]["revenue"] == 4100 and acc.rows[(2024, 4)]["revenue"] == 4000
    assert acc.rows[(2020, 4)].get("revenue") is None and acc.rows[(2020, 4)]["cash"] == 80
    assert acc.detail == {(y, 4) for y in (2020, *YEARS)} and acc.fetched == "2026-12-01"
    assert acc.rows[(2025, 4)]["eps"] == 4 and acc.rows[(2025, 4)]["st_debt"] == 200
    # 年度科目：百萬元；有息負債與租賃是合計，折舊加攤銷
    y = R.annual_years(acc)[-1]
    assert y["y"] == 2025 and y["rev"] == 4.1 and y["debt"] == 0.2 and y["lease"] == 0 and y["da"] == 0.05
    assert y["equity"] == 0.8 and y["capex"] == 0.1 and y["goodwill"] is None and y["intang"] == 0.01
    assert set(y) == {"y", *R.YEAR_KEYS, *R.EXTRA_YEAR_KEYS}
    # 有息負債五個科目缺一個、租賃兩個科目缺一個 → 合計沒有數字（不當 0）
    part = R.fin_year({**acc.rows[(2025, 4)], "cur_ltd": None, "lease_cur": None}, 2025)
    assert part["debt"] is None and part["lease"] is None
    assert R.accounts_by_code(None, None) == {} and R.accounts_by_code(pd.DataFrame(), fin)["1001"].detail == set()


def test_visible_key_and_ttm():
    # 財報從法定申報期限起才看得到：年報 3/31、第 1 季 5/15、第 2 季 8/14、第 3 季 11/14
    assert R.visible_key("2026-03-30") == (2025, 3) and R.visible_key("2026-03-31") == (2025, 4)
    assert R.visible_key("2026-05-14") == (2025, 4) and R.visible_key("2026-05-15") == (2026, 1)
    assert R.visible_key("2026-11-13") == (2026, 2) and R.visible_key("2026-12-10") == (2026, 3)
    rows = {(2024, 2): {"revenue": 1900.0}, (2024, 4): {"revenue": 4000.0}, (2025, 2): {"revenue": 2300.0}}
    assert R.ttm(rows, (2025, 2), "revenue") == 4400 and R.ttm(rows, (2024, 4), "revenue") == 4000
    assert R.ttm(rows, (2024, 2), "revenue") is None and R.ttm(rows, (2025, 3), "revenue") is None


def test_fundamentals_qmv_numbers():
    fin, det = _tables()
    acc = R.accounts_by_code(det, fin)["1001"]
    f = R.fundamentals(acc)
    v = f["values"]
    # NOPAT＝250 × 0.8＝200；投入資本每年 1,000 → ROIC 20%
    assert v["roicLast"] == pytest.approx(0.2) and v["roic3"] == pytest.approx(0.2) and v["gmSd"] == pytest.approx(0)
    # 淨負債 ÷ EBITDA＝（200 − 80）÷（250＋30＋20）
    assert v["ndEbitda"] == pytest.approx(120 / 300) and not f["no_lease"]
    assert v["capexRev"] == pytest.approx(0.025) and v["capexRevMed5"] == pytest.approx(0.025)
    assert f["fcf"] == pytest.approx(300 - 100) and f["period"] == "2025Q4" and f["fy"] == 2025 and f["status"] == "ok"
    assert (
        f["ttm"]["rev"] == 4.0 and f["ttm"]["ebitda"] == pytest.approx(0.3) and f["ttm"]["eps"] == 4 and f["why"] == {}
    )
    # 毛利率標準差：樣本標準差（除以 n − 1），單位百分點
    fin2 = fin.copy()
    fin2["gross_profit"] = [4000 * g for g in (0.30, 0.32, 0.31, 0.35, 0.33)]
    gm = R.fundamentals(R.accounts_by_code(det, fin2)["1001"])["values"]["gmSd"]
    assert gm == pytest.approx(float(np.std([30, 32, 31, 35, 33], ddof=1)))
    # 沒有前視：只看到 2025 年第 3 季為止 → 最新年度是 2024（2025 年報 3/31 才生效）
    upto = R.fundamentals(acc.upto((2025, 3)))
    assert upto["fy"] == 2024 and upto["period"] == "2024Q4"
    # 年度不足、缺科目、EBITDA 不是正數：沒有數字並寫出原因
    short = R.fundamentals(R.accounts_by_code(det[det["year"] >= 2024], fin[fin["year"] >= 2024])["1001"])
    assert short["values"]["roicLast"] == pytest.approx(0.2) and short["values"]["roic3"] is None
    assert "會計年度不足" in short["why"]["roic3"] and short["values"]["gmSd"] is None
    assert short["values"]["capexRevMed5"] is None
    gap = det.copy()
    gap.loc[gap["year"] == 2024, "fin_cur"] = np.nan
    lack = R.fundamentals(R.accounts_by_code(gap, fin)["1001"])
    assert lack["values"]["roic3"] is None and lack["why"]["roic3"] == "缺科目：流動金融資產"
    loss = R.fundamentals(R.accounts_by_code(det, _tables(op_income=-500.0)[0])["1001"])
    assert loss["values"]["ndEbitda"] is None and "EBITDA" in loss["why"]["ndEbitda"]
    # 租賃負債主表沒有列示 → 當 0 並標記（與前端 enterpriseValue 同一口徑）
    nolease = det.assign(lease_cur=np.nan)
    f2 = R.fundamentals(R.accounts_by_code(nolease, fin)["1001"])
    assert f2["no_lease"] and f2["values"]["ndEbitda"] == pytest.approx(0.4) and f2["ttm"]["lease"] is None
    # 只有彙總表：毛利率標準差算得出來，其他寫「還沒有完整財報」
    only = R.fundamentals(R.accounts_by_code(None, fin)["1001"])
    assert only["status"] == "none" and only["values"]["gmSd"] == pytest.approx(0)
    assert only["why"]["roic3"] == only["why"]["ndEbitda"] == R.WHY_NO_DETAIL
    assert R.fundamentals(None)["status"] == "none"


def test_quarterly_ttm_falls_back_to_latest_period_with_four_quarters():
    """最新一季湊不出近四季（缺去年同季的完整財報）→ 往前用最近一個湊得出來的期別，period 寫出是哪一期。"""
    fin, det = _tables()
    q3 = pd.DataFrame([_det_row("1001", 2026, 3, cash=300.0)])
    # 彙總表每一季都有（一年前那一季的近四季營收要用到前年同季）
    finq = pd.concat([fin, pd.DataFrame([_fin_row("1001", y, 3) for y in (2026, 2025, 2024)])])
    alone = R.fundamentals(R.accounts_by_code(pd.concat([det, q3]), finq)["1001"])
    assert alone["period"] == "2025Q4"  # 2025Q3 的折舊、資本支出沒有 → 2026Q3 的近四季算不出來
    both = pd.concat([det, q3, pd.DataFrame([_det_row("1001", 2025, 3, cmp=1)])])
    f = R.fundamentals(R.accounts_by_code(both, finq)["1001"])
    assert f["period"] == "2026Q3" and f["ttm"]["cash"] == 0.3
    # 近四季＝2026 前三季＋2025 全年 − 2025 前三季
    assert f["ttm"]["capex"] == pytest.approx((75 + 100 - 75) / 1000) and f["values"]["ndEbitda"] == pytest.approx(
        (200 - 300) / 300
    )
    pt = R.ttm_point(R.accounts_by_code(both, finq)["1001"], (2026, 3))
    # 超額現金＝300 − 4,000 × 2%＝220 → 期末投入資本 780；期初（2025Q3）1,000
    assert pt["ic"] == pytest.approx(780) and pt["roic"] == pytest.approx(200 / 890) and pt["missing"] == []
    assert R.ttm_point(R.accounts_by_code(det, fin)["1001"], (2021, 4))["missing"] == ["ic_begin"]


def _panel(n_codes: int = 40, start: str = "2023-01-02", end: str = "2026-03-13", seed: int = 5):
    rng = np.random.default_rng(seed)
    dates = [d.strftime("%Y-%m-%d") for d in pd.bdate_range(start, end)]
    codes = [str(1101 + i) for i in range(n_codes)]
    drift = np.linspace(-0.0006, 0.0010, n_codes)  # 代號越大，漲得越多
    close = pd.DataFrame(
        {
            c: 50 * np.exp(np.cumsum(drift[i] + rng.normal(0, 0.004 + 0.0004 * i, len(dates))))
            for i, c in enumerate(codes)
        },
        index=dates,
    )
    value = pd.DataFrame({c: 1e8 * (i + 1) for i, c in enumerate(codes)}, index=dates, dtype=float)
    ones = pd.DataFrame(1.0, index=dates, columns=codes)
    p = SimpleNamespace(
        dates=dates,
        codes=codes,
        names={c: f"公司{c}" for c in codes},
        markets=dict.fromkeys(codes, "twse"),
        industries={c: ("金融保險業" if i < 4 else "半導體業") for i, c in enumerate(codes)},
        shares={c: 1e6 * (n_codes - i) for i, c in enumerate(codes)},
        close=close,
        adj_close=close.copy(),
        value=value,
        pe=ones * 15,
        pb=ones * 2,
    )
    return p


BASKET_CFG = {
    "top_pct": 20,
    "liquidity_drop_pct": 20,
    "liquidity_days": 60,
    "liquidity_min_days": 40,
    "listed_months": 12,
    "vol_days": 252,
    "vol_min_days": 200,
    "min_names": 5,
    "exclude_industry": ["金融保險業"],
}


def test_baskets_rules_and_no_lookahead():
    p = _panel()
    funds = R.FundCache({}, R.DEFAULT_RULE, R.standard_cfg())
    listing = dict.fromkeys(p.codes, "2000-01-01")
    b = R.build_baskets(p, funds, listing, BASKET_CFG, n_snap=13)
    snaps = b.snap_dates
    assert b.date == "2026-03-02" and snaps[-1] == b.date
    # 樣本：40 檔 − 金融保險 4 檔＝36；成交值最低的 20% 不列入（成交值隨代號遞增，所以是代號最小的那幾檔）
    assert b.universe == 29 and not {"1101", "1104", "1105", "1111"} & set(b.pct["momentum"])
    for k in ("momentum", "size", "lowvol"):
        assert len(b.members[k]) == int(np.ceil(len(b.pct[k]) * 0.2))  # 前 20%（無條件進位）
        assert max(b.pct[k].values()) > 95 and min(b.pct[k].values()) < 5
    # 動能：漲得多的（代號大的）；規模：市值小的；低波動：波動小的（代號小的）
    assert np.mean([int(c) for c in b.members["momentum"]]) > np.mean([int(c) for c in b.pct["momentum"]])
    assert np.mean([int(c) for c in b.members["lowvol"]]) < np.mean([int(c) for c in b.pct["lowvol"]])
    # 沒有財報 → 品質籃子每個月都沒有（資料不足）；價值籃子有（本益比、淨值比都有）
    assert "quality" not in b.members and all(v is None for v in b.monthly["quality"].values())
    assert "value" in b.members and b.counts["value"][b.date] == len(b.members["value"])
    tw = b.for_tailwind({"momentum": "規則"})
    assert (
        set(tw) == set(R.STYLES)
        and tw["momentum"]["rule"] == "規則"
        and tw["momentum"]["n"][b.date] == len(b.members["momentum"])
    )
    # 最新快照日還沒有下一個月的報酬；之前每個月都有
    assert b.date not in b.monthly["momentum"] and b.monthly["momentum"][snaps[-2]] is not None
    # 沒有前視：把某個快照日之後的價格全部改掉，那一天（含）以前決定的成員與更早的月報酬都不變
    k = len(snaps) - 4
    cut = p.dates.index(snaps[k])
    q = _panel()
    q.close.iloc[cut + 1 :] = q.close.iloc[cut + 1 :] * np.linspace(0.2, 3.0, len(q.codes))
    q.adj_close = q.close.copy()
    b2 = R.build_baskets(q, funds, listing, BASKET_CFG, n_snap=13)
    for style in ("momentum", "size", "lowvol", "value"):
        for j in range(len(snaps) - 25, k):
            assert b2.monthly[style].get(snaps[j]) == b.monthly[style].get(snaps[j])
        assert b2.monthly[style][snaps[k]] != b.monthly[style][snaps[k]]  # 之後那個月的報酬當然不同
    # 月報酬用的是月初就決定好的成員：直接用那一天的成員與價格驗算
    t0, t1 = p.dates.index(snaps[-2]), p.dates.index(snaps[-1])
    r12 = p.adj_close.iloc[p.dates.index("2026-01-02")] / p.adj_close.iloc[p.dates.index("2025-01-31")] - 1
    uni = [c for c in p.codes if c >= "1112"]  # 排除金融（前 4 檔）與成交值最低的 20%（36 檔去掉最低的 7 檔）
    top = r12[uni].sort_values(ascending=False).index[: int(np.ceil(len(uni) * 0.2))]
    want = float((p.adj_close.iloc[t1][top] / p.adj_close.iloc[t0][top] - 1).mean())
    assert len(b.pct["momentum"]) == len(uni) and b.monthly["momentum"][snaps[-2]] == pytest.approx(want)


def test_baskets_listing_history_and_losses():
    p = _panel(n_codes=20, start="2025-06-02")
    funds = R.FundCache({}, R.DEFAULT_RULE, R.standard_cfg())
    cfg = {**BASKET_CFG, "min_names": 3}
    # 沒有上市日期、價格歷史也不滿 12 個月 → 不列入樣本 → 沒有籃子（不縮短條件）
    none = R.build_baskets(p, funds, {}, cfg, n_snap=3)
    assert none.members == {} and none.universe == 0
    b = R.build_baskets(p, funds, dict.fromkeys(p.codes, "2010-01-01"), cfg, n_snap=3)
    # 價格只有 9 個月：動能（要 12 個月）與低波動（要 200 個交易日）沒有籃子；規模、價值有
    assert "momentum" not in b.members and "lowvol" not in b.members and {"size", "value"} <= set(b.members)
    # 近四季虧損（官方沒有本益比、EPS 為負）在價值籃子排最後；沒有本益比也沒有財報的不排
    p.pe["1120"] = np.nan
    p.pe["1119"] = np.nan
    loss = pd.DataFrame([_fin_row("1120", y, eps=-2.0) for y in YEARS])
    funds = R.FundCache(R.accounts_by_code(None, loss), R.DEFAULT_RULE, R.standard_cfg())
    b = R.build_baskets(p, funds, dict.fromkeys(p.codes, "2010-01-01"), cfg, n_snap=3)
    assert "1119" not in b.pct["value"] and b.pct["value"]["1120"] == min(b.pct["value"].values())


def _layers(fine: list[str], official: list[str]):
    return SimpleNamespace(
        groups={
            "f-x": SimpleNamespace(name="晶圓製造", members=fine),
            "o-24": SimpleNamespace(name="半導體業", members=official),
        },
        fine_of={c: ["f-x"] for c in fine},
        official_of={c: "o-24" for c in official},
    )


def test_peer_rows_and_fallback_to_official_industry():
    codes = ("1001", "1002", "1003", "1004", "1005", "1006")
    fin, det = _tables(codes, detail_codes=codes[:5])
    det.loc[(det["code"] == "1002") & (det["year"] == 2025), ["ppe_gross", "acc_dep", "equity_total"]] = [
        900.0,
        450.0,
        1300.0,
    ]
    funds = R.FundCache(R.accounts_by_code(det, fin), R.DEFAULT_RULE, R.standard_cfg())
    rows = {c: R.peer_row(c, f"公司{c}", funds.at(c, (2025, 4))) for c in codes[:5]}
    one = rows["1001"]
    assert one["roic"] == {"2021": None, "2022": 0.2, "2023": 0.2, "2024": 0.2, "2025": 0.2}
    assert one["ic3g"] == 0 and one["age"] is None and one["margin"] == 0.05 and one["turnover"] == 4
    two = rows["1002"]  # 2025 年底投入資本 1,500 → 三年成長 50%；設備老舊程度＝累計折舊 ÷ 毛額
    assert two["ic3g"] == 0.5 and two["age"] == 0.5 and two["roic"]["2025"] == 0.16 and two["turnover"] == 3.2
    # 細族群有標準化 ROIC 的不足 5 家 → 改用官方產業並註明
    layers = _layers(["1001", "1002", "1003", "1006"], list(codes))
    got = R.peers_for("1001", layers, rows, 2025)
    assert got["level"] == "official" and got["gid"] == "o-24" and len(got["rows"]) == 5
    assert "只有 3 家" in got["note"] and "半導體業" in got["note"] and "混了不同生意" in got["note"]
    enough = R.peers_for("1001", _layers(list(codes[:5]), list(codes)), rows, 2025)
    assert enough["level"] == "fine" and enough["note"] is None and enough["name"] == "晶圓製造"
    assert [r["code"] for r in enough["rows"]] == list(codes[:5])  # 含自己
    # 兩層都不足：照實寫出來；完全沒有 → none
    few = R.peers_for("1001", _layers(["1001", "1002"], ["1001", "1002"]), rows, 2025)
    assert few["level"] == "fine" and "不足 5 家" in few["note"]
    assert R.peers_for("9999", _layers([], []), rows, 2025)["level"] == "none"


def _export_panel():
    p = _panel(n_codes=8, start="2025-01-01", end="2026-12-10")
    codes = ["1001", "1002", "1003", "1004", "1005", "1006", "2801", "0050"]
    ren = dict(zip(p.codes, codes, strict=True))
    for name in ("close", "adj_close", "value", "pe", "pb"):
        setattr(p, name, getattr(p, name).rename(columns=ren))
    p.codes = sorted(codes)
    p.names = {c: f"公司{c}" for c in codes}
    p.markets = dict.fromkeys(codes, "twse")
    p.industries = {c: "半導體業" for c in codes} | {"2801": "金融保險業", "0050": "ETF"}
    p.shares = dict.fromkeys(codes, 1e6)
    p.close = p.close * 0 + 100.0
    p.close["1005"] = np.linspace(100, 150, len(p.dates))
    p.adj_close = p.close.copy()
    p.pe["1004"] = np.nan  # 虧損：沒有本益比
    return p


def test_build_writes_metrics_and_stock_files(tmp_path):
    p = _export_panel()
    codes = ("1001", "1002", "1003", "1004", "1005", "1006", "2801")
    fin, det = _tables(codes, detail_codes=codes[:5])
    fin.loc[fin["code"] == "1004", "eps"] = -1.0
    market = pd.Series(np.linspace(1000, 1100, len(p.dates)), index=p.dates)
    # 完整歷史的每日本益比：1001 有 5 年多；1002 只有最近兩年（不滿 4.75 年 → 不算中位數）
    days = [d.strftime("%Y-%m-%d") for d in pd.bdate_range("2021-06-01", "2026-12-10")]
    pe_full = pd.DataFrame({"1001": 15.0, "1002": [np.nan if d < "2025-01-01" else 12.0 for d in days]}, index=days)
    layers = _layers(["1001", "1002", "1003", "1006"], list(codes[:6]))
    rep = R.build(p=p, detail=det, fin=fin, market=market, layers=layers, out=tmp_path, pe_full=pe_full)
    assert rep["stocks"] == 7 and rep["total"] == 7 and rep["coverage"]["roic3"] == 5 and rep["coverage"]["peMed5"] == 1
    assert rep["gaps"]["roic3"] == [(R.WHY_NO_DETAIL, 1), (R.WHY_FIN, 1)] or rep["gaps"]["roic3"] == [
        (R.WHY_FIN, 1),
        (R.WHY_NO_DETAIL, 1),
    ]
    assert rep["gaps"]["pe"][0][0] == "近四季虧損，沒有本益比" and rep["coverage"]["sectorRel12"] == 0
    m = json.loads((tmp_path / "research" / "metrics.json").read_text("utf-8"))
    assert (
        m["columns"] == list(R.COLUMNS)
        and m["date"] == "2026-12-10"
        and m["total"] == 7
        and set(m["sources"]) >= set(R.METRIC_KEYS)
    )
    rows = {r[0]: dict(zip(m["columns"], r, strict=True)) for r in m["rows"]}
    assert "0050" not in rows and len(rows) == 7
    a = rows["1001"]
    assert a["sector"] == "半導體" and a["fin"] is False and a["period"] == "2025Q4" and a["fy"] == 2025
    assert a["roic3"] == 0.2 and a["roicLast"] == 0.2 and a["gmSd"] == 0 and a["ndEbitda"] == 0.4
    # 自由現金流殖利率＝（300 − 100）千元 ÷ 市值（100 元 × 100 萬股）
    assert (
        a["fcfYield"] == 0.002 and a["capexRev"] == 0.025 and a["pe"] == 15 and a["peMed5"] == 15 and a["peYears"] == 5
    )
    # 價格不動 → 絕對報酬 0；大盤 12 個月前到 1 個月前上漲 → 相對報酬為負
    assert a["abs12"] == 0 and a["rel12"] < 0 and a["rel6"] < 0 and a["sectorRel12"] is None
    assert rows["1005"]["abs12"] > 0.15 and rows["1002"]["peMed5"] is None and 1.5 < rows["1002"]["peYears"] < 2.1
    assert rows["1004"]["pe"] is None and a["baskets"] == [] and a["ndNoLease"] is False
    f = rows["2801"]  # 金融保險：不算財報類的數字；價格類照算
    assert f["fin"] is True and f["roic3"] is None and f["fcfYield"] is None and f["abs12"] == 0 and f["period"] is None
    assert rows["1006"]["roic3"] is None and rows["1006"]["gmSd"] == 0  # 只有彙總表
    s = json.loads((tmp_path / "research" / "1001.json").read_text("utf-8"))
    assert s["status"] == "ok" and s["unit"] == "百萬元" and [y["y"] for y in s["years"]] == list(YEARS)
    assert s["years"][-1]["debt"] == 0.2 and s["ttm"]["period"] == "2025Q4" and s["mcap"] == 100.0
    assert s["price_date"] == "2026-12-10" and len(s["price_1y"]) == 52 and s["price_1y"][-1] == 100
    assert s["missing"] == ["goodwill", "ppe_gross", "acc_dep", "cip"]
    assert s["source"] == {"name": R.SOURCE_NAME, "period": "2025Q4", "fetched": "2026-12-01"}
    assert s["peers"]["level"] == "official" and {r["code"] for r in s["peers"]["rows"]} == set(codes[:5])
    assert set(s["peers"]["rows"][0]) == {"code", "name", "roic", "ic3g", "age", "margin", "turnover"}
    fin_file = json.loads((tmp_path / "research" / "2801.json").read_text("utf-8"))
    assert (
        fin_file["status"] == "fin"
        and fin_file["years"] == []
        and fin_file["peers"] is None
        and fin_file["ttm"] is None
    )
    none = json.loads((tmp_path / "research" / "1006.json").read_text("utf-8"))
    assert none["status"] == "none" and none["years"] == [] and none["missing"] == list(R.YEAR_KEYS)
    assert none["source"]["period"] is None and not (tmp_path / "research" / "0050.json").exists()
    # out＝None：只算覆蓋率不寫檔（research-coverage）；表格列出每個指標與主要原因
    only = R.build(p=p, detail=det, fin=fin, market=market, layers=layers, out=None)
    text = R.coverage_text({**only, "fin_detail": {"companies": 5, "rows": 25, "named_rows": 0, "pending": 3}})
    assert "| roic3 | 5 | 71% |" in text and R.WHY_NO_DETAIL in text and "還沒抓的報表 3 份" in text


def test_sector_relative_uses_ex_top_basket_for_led_sectors():
    p = _export_panel()
    dates = p.dates
    idx = pd.DatetimeIndex(dates)
    e = len(dates) - 1
    p.close["1001"] = np.linspace(100, 300, len(dates))  # 最大權值股大漲
    p.adj_close = p.close.copy()
    mkt = pd.Series(np.linspace(1000, 1100, len(dates)), index=dates)
    sector = pd.Series(np.linspace(500, 900, len(dates)), index=dates)
    th = SimpleNamespace(
        sectors={"半導體": "半導體類報酬指數"},
        col=lambda key: {"mkt": mkt, "sector:半導體": sector}.get(key),
    )
    commons = ["1001", "1002", "1003", "1004", "1005", "1006"]
    adj_ff = p.adj_close[commons].ffill(limit=5)
    item = {"key": "半導體", "led": False, "top": {"code": "1001"}}
    plain, used = R.sector_relative({"thermos": th, "tailwind": {"sectors": [item]}}, p, adj_ff, idx, e, 12, 1, 5)
    rm = R._one(mkt, idx, e, 12, 1, 5)
    assert used == set() and plain["半導體"] == pytest.approx(R._one(sector, idx, e, 12, 1, 5) - rm)
    led, used = R.sector_relative(
        {"thermos": th, "tailwind": {"sectors": [{**item, "led": True}]}}, p, adj_ff, idx, e, 12, 1, 5
    )
    rest = R.window_returns(adj_ff[commons[1:]], idx, e, 12, 1)
    assert (
        used == {"半導體"}
        and led["半導體"] == pytest.approx(float(rest.mean()) - rm)
        and led["半導體"] < plain["半導體"]
    )
    assert R.sector_relative(None, p, adj_ff, idx, e, 12, 1, 5) == ({}, set())
