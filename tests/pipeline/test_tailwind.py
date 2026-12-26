"""順風檢查（pipeline/derive/tailwind.py）：兩個數字三種狀態、溫度計序列、類股超配與個股風格；
2026-12：沒有誤差帶、月快照、穩健性檢查、權值股帶動、同一陣風的分組。"""

from __future__ import annotations

import numpy as np
import pandas as pd

from pipeline.derive import tailwind as T


def test_state_of_two_numbers_three_states():
    # 順風＝自己賺錢且贏大盤；中性＝自己賺錢但輸大盤；逆風＝自己賠錢
    assert T.state_of(0.24, 0.20, 1.0) == "tail"
    assert T.state_of(0.15, 0.20, 1.0) == "neutral"
    assert T.state_of(-0.02, 0.20, 1.0) == "head"
    # 邊界：跟大盤幾乎一樣（差不到 1 個百分點）→ 中性；大盤為負時規則不變（贏大盤但賠錢仍是逆風）
    assert T.state_of(0.205, 0.20, 1.0) == "neutral"
    assert T.state_of(-0.05, -0.10, 1.0) == "head"
    assert T.state_of(0.03, -0.10, 1.0) == "tail"
    assert T.state_of(None, 0.2, 1.0) is None and T.state_of(0.1, None, 1.0) is None
    # 2026-12：設定值沒有誤差帶（near_pp＝0）；領先一點點就是順風，跟大盤一樣是中性（交給穩健性檢查）
    near = float(T.settings()["near_pp"])
    assert near == 0 and T.state_of(0.205, 0.20, near) == "tail" and T.state_of(0.20, 0.20, near) == "neutral"
    assert T.settings()["same_wind_corr"] == 0.7 and T.settings()["overlap_weak_share"] == 0.8


def test_sector_key_and_trailing():
    assert T.sector_key("半導體業") == "半導體"
    assert T.sector_key("水泥工業") == "水泥"
    assert T.sector_key("建材營造") == "建材營造"
    assert T.sector_key("ETF") is None and T.sector_key(None) is None
    dates = [d.strftime("%Y-%m-%d") for d in pd.bdate_range("2025-01-01", "2026-03-31")]
    s = pd.Series(np.linspace(100, 160, len(dates)), index=dates)
    r12 = T.trailing(s, 12)
    assert r12 is not None and abs(r12 - (160 / s[s.index <= "2025-03-31"].iloc[-1] - 1)) < 1e-9
    assert T.trailing(s, 24) is None  # 資料不到 24 個月
    stale = s.copy()
    stale.iloc[-5:] = np.nan
    assert T.trailing(stale, 3) is None  # 期末沒有值：不拿舊值頂替


def test_thermo_series_uses_etf_only_and_stale_index():
    dates = [d.strftime("%Y-%m-%d") for d in pd.bdate_range("2026-01-01", periods=100)]
    idx = pd.Series(np.linspace(1000, 1200, 100), index=dates)
    etf = pd.Series([np.nan] * 40 + list(np.linspace(20, 23, 60)), index=dates)
    s, first, source = T.thermo_series(etf, idx)
    assert s is not None and source == "etf" and first == dates[40]
    assert s.iloc[:40].isna().all() and s.iloc[-1] == etf.iloc[-1]  # 掛牌前不拿追蹤的指數接上
    assert T.thermo_series(None, idx) == (None, None, None)  # 行情裡沒有這檔 ETF：沒有溫度計
    demo = T.thermo_series(None, idx, index_fallback=True)  # 只有示範資料會整段改用指數
    assert demo[2] == "index" and demo[1] is None and demo[0] is not None
    # 指數停止公布（最後一筆早於最新交易日 7 天以上）→ 不當成類股
    stale = idx.copy()
    stale.iloc[-10:] = np.nan
    table = pd.DataFrame(
        [
            {"date": d, "name": n, "kind": "return", "close": v}
            for n, ser in (("甲類報酬指數", idx), ("乙類報酬指數", stale))
            for d, v in ser.dropna().items()
        ]
        + [{"date": d, "name": "發行量加權股價報酬指數", "kind": "return", "close": v} for d, v in idx.items()]
    )
    th = T.build_thermos(pd.DataFrame(index=dates), table, dates, {}, {**T.settings(), "styles": []})
    assert th.sectors == {"甲": "甲類報酬指數"} and "mkt" in th.daily.columns


def test_weights_allocation_and_styles():
    industries = {"1": "半導體業", "2": "半導體業", "3": "金融保險業", "4": "金融保險業", "9": "ETF"}
    markets = {"1": "twse", "2": "twse", "3": "twse", "4": "tpex"}
    mcap = pd.Series({"1": 600.0, "2": 100.0, "3": 300.0, "4": 500.0})
    wm = T.market_weights(mcap, industries, markets)  # 大盤只算上市
    assert wm == {"半導體": 70.0, "金融保險": 30.0}
    hold = pd.DataFrame(
        {
            "date": ["2026-11-06"] * 2 + ["2026-11-13"] * 3,
            "etf": ["00938"] * 5,
            "code": ["1", "3", "1", "3", "4"],
            "weight": [50.0, 50.0, 30.0, 50.0, 20.0],
        }
    )
    w, day = T.etf_weights(hold, "00938", industries)
    assert day == "2026-11-13" and w == {"半導體": 30.0, "金融保險": 70.0}  # 只用最新一份
    assert T.etf_weights(hold, "0050", industries) == ({}, None)
    # 粗略的拆法：Σ（ETF 權重 − 大盤權重）×（類股報酬 − 大盤報酬）
    a = T.allocation(w, wm, {"半導體": 0.34, "金融保險": 0.10}, 0.20)
    assert a is not None and abs(a - ((-0.40) * 0.14 + 0.40 * (-0.10))) < 1e-12
    assert T.holdings_by_code(hold, [{"key": "quality", "etf": "00938"}]) == {
        "1": {"quality": 30.0},
        "3": {"quality": 50.0},
        "4": {"quality": 20.0},
    }
    pct = T.style_percentiles({"value": pd.Series({"a": 1.0, "b": 2.0, "c": 3.0, "d": np.nan})})
    assert list(pct["value"].round(1).fillna(-1)) == [16.7, 50.0, 83.3, -1.0]
    order = ["value", "quality", "momentum", "size", "lowvol"]
    assert T.main_style({"value": 82, "quality": 91, "momentum": 40}, {}, order, 70) == "quality"
    assert T.main_style({"value": 30, "quality": 50}, {}, order, 70) is None  # 五種特徵都不突出
    assert T.main_style({"value": 30, "size": 5}, {"size": 1.4}, order, 70) == "size"  # 在風格 ETF 的持股裡


def test_belongs() -> None:
    """屬於哪幾種風格（百分位過門檻或在 ETF 持股裡）。"""
    order = ["value", "quality", "momentum"]
    assert T.belongs({"value": 80, "quality": 69, "momentum": None}, {"momentum": 1.2}, order, 70) == [
        "value",
        "momentum",
    ]
    assert T.belongs({}, {}, order, 70) == []


def test_robust_state_led_and_corr_groups():
    def mk(key: str, state: str | None) -> dict:
        return {"key": key, "r": 0.1, "m": 0.1, "state": state}

    assert T.robust_state("tail", [mk("a", "tail"), mk("b", "tail"), mk("c", "tail")]) == ("tail", False)
    assert T.robust_state("tail", [mk("a", "tail"), mk("b", "neutral"), mk("c", "tail")]) == ("neutral", True)
    assert (
        T.robust_state("tail", [mk("a", "tail"), mk("b", None), mk("c", "tail")])[0] == "tail"
    )  # 沒有第二個溫度計不列入
    assert T.robust_state("head", [mk("a", "head"), mk("b", "tail"), mk("c", "head")])[0] == "head"  # 逆風不看 b
    assert T.robust_state("head", [mk("a", "neutral"), mk("c", "head")]) == ("neutral", True)
    assert T.robust_state("neutral", [mk("a", "tail")]) == ("neutral", False)
    assert T.led_by_top("tail", "neutral") and not T.led_by_top("tail", "tail") and not T.led_by_top("tail", None)
    a = [v / 100 for v in range(1, 13)]
    b = [v * 2 + 0.001 for v in a]
    c = [v / 100 for v in (3, -2, 5, -4, 1, -6, 2, -1, 4, -3, 6, -5)]
    assert T.corr_groups([("A", a), ("B", b), ("C", c)]) == [["A", "B"]]
    assert T.corr(a, b) == 1.0 or abs(T.corr(a, b) - 1) < 1e-9
    assert T.corr(a[:5], b[:5]) is None  # 不到 6 筆
    assert T.snapshot_positions(["2026-01-30", "2026-02-02", "2026-02-03", "2026-03-02", "2026-03-03"]) == [1, 3]
    assert T.month_end_positions(["2026-01-30", "2026-02-02", "2026-02-27", "2026-03-02"]) == [0, 2, 3]
    assert T.month_end_before([0, 2, 3], 3, 2) == 0 and T.month_end_before([0, 2, 3], 3, 3) is None
    # 特徵籃子的 12 個月報酬：每個月的報酬連乘；中間缺一個月就沒有數字
    snaps = [f"2025-{m:02d}-01" for m in range(1, 13)] + ["2026-01-02"]
    monthly = dict.fromkeys(snaps[:12], 0.01)
    assert abs(T.chained(monthly, snaps, 12, 12) - (1.01**12 - 1)) < 1e-12
    assert T.chained({**monthly, snaps[5]: None}, snaps, 12, 12) is None and T.chained(monthly, snaps, 11, 12) is None


def _wind_case(crash_after_snapshot: bool = False, close_pp: float | None = None):
    """合成資料：大盤每月約 +1%；六個類股與三檔風格 ETF，各自對應一種情況。"""
    dates = [d.strftime("%Y-%m-%d") for d in pd.bdate_range("2024-01-01", "2026-03-13")]
    n = len(dates)
    t = np.arange(n)
    month = np.array([int(d[:4]) * 12 + int(d[5:7]) for d in dates])
    wave = np.sin(month) * 0.02  # 每個月不同的起伏（同一陣風的類股共用）
    other = np.cos(month * 1.7) * 0.02

    def path(daily: float, monthly_wave: np.ndarray | None = None, start: float = 100.0) -> np.ndarray:
        step = np.full(n, daily)
        if monthly_wave is not None:
            step = step + monthly_wave / 21
        return start * np.exp(np.cumsum(step))

    mkt = path(0.0005)
    snap = dates.index("2026-03-02")
    late = path(0.0002)
    late[snap - 15 :] *= 1.4  # 己：一直落後大盤，快照日前三個星期才跳上去
    faded = path(0.0005)
    faded[: snap - 140] *= np.linspace(0.75, 1.0, snap - 140)  # 丙：12 個月贏大盤，但最近 6 個月跟大盤一樣
    index = {
        "發行量加權股價報酬指數": mkt,
        "甲類報酬指數": path(0.0012),
        "乙類報酬指數": path(0.0010, wave),
        "丙類報酬指數": faded,
        "丁類報酬指數": path(0.0011, wave),
        "戊類報酬指數": path(-0.0004),
        "己類報酬指數": late,
        "庚類報酬指數": path(0.0010, other),
    }
    adj = {}
    industries, markets = {}, {}
    shares = {}
    for sec, drift_top, drift_rest in (("甲", 0.0015, -0.0001), ("乙", 0.0010, 0.0010)):
        for i in range(6):
            code = f"{1 if sec == '甲' else 2}{i:03d}"
            adj[code] = path(drift_top if i == 0 else drift_rest, None, 50.0)
            industries[code], markets[code] = f"{sec}業", "twse"
            shares[code] = 1e10 if i == 0 else 1e8
    adj["E1"] = path(0.0011, None, 20.0)
    young = path(0.0011, None, 20.0)
    young[: n - 170] = np.nan  # 掛牌約 8 個月
    adj["E2"] = young
    adj["E3"] = path(0.0011, None, 20.0)
    frame = pd.DataFrame(adj, index=dates)
    if crash_after_snapshot:
        frame.iloc[snap + 1 :] *= 0.5
        for k in index:
            index[k] = index[k].copy()
            index[k][snap + 1 :] *= 0.5
    table = pd.DataFrame(
        [
            {"date": d, "name": name, "kind": "return", "close": float(v)}
            for name, vals in index.items()
            for d, v in zip(dates, vals, strict=True)
        ]
    )
    cfg = {
        **T.settings(),
        "robust": {**T.settings()["robust"], "close_pp": close_pp},  # None＝一律重算
        "styles": [
            {"key": "value", "label": "價值", "etf": "E1", "index": "不存在的指數", "rule": "示範規則", "mix": "示範"},
            {"key": "quality", "label": "品質", "etf": "E2", "index": "甲類報酬指數"},
            {"key": "momentum", "label": "動能", "etf": "E3", "index": None},
        ],
    }
    names = dict.fromkeys(frame.columns, "示範")
    th = T.build_thermos(frame, table, dates, names, cfg)
    snaps = [dates[i] for i in T.snapshot_positions(dates)]
    baskets = {
        "value": {"monthly": dict.fromkeys(snaps, 0.03), "n": dict.fromkeys(snaps, 12), "rule": "價值籃子"},
        "quality": {"monthly": dict.fromkeys(snaps, 0.03), "n": dict.fromkeys(snaps, 12), "rule": "品質籃子"},
        "momentum": {"monthly": dict.fromkeys(snaps, 0.004), "n": dict.fromkeys(snaps, 12), "rule": "動能籃子"},
    }
    commons = [c for c in frame.columns if c[0] in "12"]
    close = frame[commons]
    tw = T.build(
        th=th,
        adj=frame,
        mcap=close.iloc[-1] * pd.Series(shares),
        industries=industries,
        markets=markets,
        names=names,
        commons=commons,
        holdings=None,
        month_pos=T.month_end_positions(dates),
        cfg=cfg,
        mcap_panel=close * pd.Series(shares),
        baskets=baskets,
    )
    return tw, dates, t


def test_only_close_calls_are_rechecked():
    """差距小（close_pp 以內）才重算；差距大的照初判，權值股帶動另外判斷。"""
    assert T.settings()["robust"]["close_pp"] == 5
    assert T.is_close("tail", 0.25, 0.20, 5) and not T.is_close("tail", 0.251, 0.20, 5)
    assert T.is_close("head", -0.05, 0.20, 5) and not T.is_close("head", -0.06, 0.20, 5)
    assert not T.is_close("neutral", 0.1, 0.1, 5) and T.is_close("tail", 0.9, 0.1, None)
    tw, _, _ = _wind_case(close_pp=0.0)
    sec = {x["key"]: x for x in tw["sectors"]}
    assert tw["robust"]["close_pp"] == 0.0
    # 丙、己領先大盤：不重算就照初判；甲仍標權值股帶動，不計入順風數
    for key in ("甲", "丙", "己"):
        assert sec[key]["state"] == "tail" and sec[key]["checks"] == [] and sec[key]["why"] is None
    assert sec["甲"]["led"] and tw["sector_led_count"] == 1
    assert tw["sector_tail_count"] == sum(s["state"] == "tail" and not s["led"] for s in tw["sectors"]) == 5


def test_build_snapshot_robustness_led_and_groups():
    tw, dates, _ = _wind_case()
    # 主要數字以本月快照日（每月第一個交易日）為準；另附最新交易日與上個月的快照日
    assert tw["date"] == tw["snapshot_date"] == "2026-03-02" and tw["live_date"] == dates[-1] == "2026-03-13"
    assert tw["prev_date"] == "2026-02-02" and tw["near_pp"] == 0
    sec = {x["key"]: x for x in tw["sectors"]}
    # 乙、丁、庚：指數與（有的話）排除最大權值股的籃子都順風，三次重算也都順風
    for key in ("乙", "丁", "庚"):
        assert sec[key]["state"] == sec[key]["raw_state"] == "tail" and sec[key]["why"] is None and not sec[key]["led"]
    assert [c["key"] for c in sec["乙"]["checks"]] == ["a", "b", "c"] and sec["乙"]["ex_top"]["state"] == "tail"
    assert sec["丁"]["checks"][1] == {"key": "b", "r": None, "m": None, "state": None}  # 沒有成分股：沒有第二個溫度計
    # 甲：指數順風，但排除最大權值股的等權籃子賠錢 → 權值股帶動，不算順風
    assert sec["甲"]["raw_state"] == "tail" and sec["甲"]["ex_top"]["state"] == "head" and sec["甲"]["led"]
    assert sec["甲"]["state"] == "neutral" and sec["甲"]["why"] == "margin" and sec["甲"]["top"]["code"] == "1000"
    # 丙：12 個月贏大盤，形成期改成 6 個月就沒有贏 → 中性（差距在誤差內）
    c = {x["key"]: x for x in sec["丙"]["checks"]}
    assert sec["丙"]["raw_state"] == "tail" and c["c"]["state"] == "neutral" and sec["丙"]["state"] == "neutral"
    # 己：快照日前才跳上去；期間終點往前挪一個月就不是順風 → 中性
    c = {x["key"]: x for x in sec["己"]["checks"]}
    assert sec["己"]["raw_state"] == "tail" and c["a"]["state"] == "neutral" and c["c"]["state"] == "tail"
    assert sec["己"]["state"] == "neutral" and sec["己"]["why"] == "margin"
    # 戊：賠錢 → 逆風；只做 a、c 兩次重算
    assert sec["戊"]["state"] == "head" and [x["key"] for x in sec["戊"]["checks"]] == ["a", "c"]
    assert tw["sector_tail_count"] == 3 and tw["sector_led_count"] == 1
    # 同一陣風：乙、丁的月報酬起伏相同 → 連成一組；庚的起伏不同
    g = tw["sector_groups"]
    assert [sorted(x) for x in g["groups"]] == [["丁", "乙"]] and g["months"] == ["2025-03", "2026-02"]
    pair = {frozenset((p["a"], p["b"])): p["corr"] for p in g["pairs"]}
    assert pair[frozenset("乙丁")] >= 0.99 and pair[frozenset("乙庚")] < 0.7 and len(pair) == 3
    # 風格
    st = {x["key"]: x for x in tw["styles"]}
    v = st["value"]
    assert v["source"] == "etf" and v["state"] == "tail" and v["basket"]["state"] == "tail" and v["basket"]["n"] == 12
    assert v["basket"]["r"]["12"] == round(1.03**12 - 1, 4) and v["basket"]["rule"] == "價值籃子"
    assert v["etf_info"] == {"index": "不存在的指數", "rule": "示範規則", "listed": dates[0], "mix": "示範"}
    assert v["lead"] == round(v["r"]["12"] - tw["market"]["r"]["12"], 4) and v["alloc_share"] is None  # 沒有持股資料
    # ETF 掛牌不滿 12 個月：沒有狀態（不拿指數接上、不改用較短的期間）；籃子照樣有自己的數字
    q = st["quality"]
    assert (
        q["r"]["12"] is None
        and q["state"] is None
        and q["raw_state"] is None
        and q["checks"] == []
        and "since" not in q
    )
    assert q["listed"] > "2025-03-02" and q["basket"]["state"] == "tail" and q["r"]["6"] is not None
    # ETF 順風、特徵籃子賺錢但輸大盤 → 兩個溫度計不一致 → 中性
    m = st["momentum"]
    assert (
        m["raw_state"] == "tail"
        and m["basket"]["state"] == "neutral"
        and m["state"] == "neutral"
        and m["why"] == "disagree"
    )
    # 月快照：13 個月；最新一筆等於主要輸出；上個月的狀態＝前一筆快照
    snaps = tw["snapshots"]
    assert len(snaps) == 13 and snaps[-1]["date"] == "2026-03-02" and snaps[0]["date"] == "2025-03-03"
    assert snaps[-1]["market"] == tw["market"]["r"]["12"]
    assert snaps[-1]["sectors"]["甲"] == {
        "r": sec["甲"]["r"]["12"],
        "ex": sec["甲"]["ex_top"]["r12"],
        "state": "neutral",
        "led": True,
    }
    assert snaps[-1]["styles"]["momentum"] == {"r": m["r"]["12"], "state": "neutral", "basket": m["basket"]["r"]["12"]}
    assert sec["己"]["prev"] == snaps[-2]["sectors"]["己"]["state"] == "neutral"
    assert snaps[0]["sectors"]["乙"]["state"] == "tail" and snaps[0]["styles"]["value"]["basket"] == round(
        1.03**12 - 1, 4
    )
    assert snaps[0]["styles"]["quality"] == {"r": None, "state": None, "basket": round(1.03**12 - 1, 4)}


def test_build_ignores_prices_after_snapshot_date():
    """沒有前視：快照日之後的價格怎麼變，主要數字、狀態與月快照都不變。"""
    base, _, _ = _wind_case()
    crash, _, _ = _wind_case(crash_after_snapshot=True)
    assert crash["live_date"] == base["live_date"] and crash["snapshot_date"] == base["snapshot_date"]
    for key in ("market", "snapshots", "sector_tail_count", "sector_led_count", "sector_groups"):
        left = {**base[key], "etf": None} if key == "market" else base[key]
        right = {**crash[key], "etf": None} if key == "market" else crash[key]
        assert left == right
    for a, b in zip(base["sectors"] + base["styles"], crash["sectors"] + crash["styles"], strict=True):
        for f in ("r", "state", "raw_state", "checks", "why", "prev", "led", "basket"):
            assert a.get(f) == b.get(f)
