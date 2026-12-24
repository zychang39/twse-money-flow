"""示範資料：以固定亂數種子產生合成的 data 分支內容，再走與正式資料相同的 build-web 流程。

用途：本機開發與 CI 的 Playwright 冒煙測試（不依賴 data 分支）。App 會顯示「示範資料」標示。
"""

from __future__ import annotations

import tempfile
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

from pipeline.core.calendar import TradingCalendar
from pipeline.core.store import DataStore

DEMO_STOCKS = [
    ("2330", "台積電", "twse", "24", 1000.0),
    ("2317", "鴻海", "twse", "31", 180.0),
    ("2454", "聯發科", "twse", "24", 1300.0),
    ("2412", "中華電", "twse", "27", 125.0),
    ("1101", "台泥", "twse", "01", 32.0),
    ("2882", "國泰金", "twse", "17", 60.0),
    ("0050", "元大台灣50", "twse", "", 180.0),
    ("6488", "環球晶", "tpex", "24", 450.0),
    ("5347", "世界", "tpex", "24", 95.0),
    ("8069", "元太", "tpex", "26", 260.0),
    ("3105", "穩懋", "tpex", "24", 120.0),
    ("6182", "合晶", "tpex", "24", 40.0),
]


def _gross(volume: int, net: int, share: float) -> tuple[int, int]:
    """示範用買進、賣出股數：以成交量的固定比例為雙邊基本量，再加上買賣超（不額外抽亂數，其他示範數值不變）。"""
    base = int(volume * share)
    return base + max(net, 0), base + max(-net, 0)


# 示範用集保分級：分級 1–14 的相對比例與人數（分級 15 為千張大戶，比例由 whale 決定）
_TDCC_SHAPE = [1.5, 12, 5, 2.5, 2, 2, 1.8, 1.5, 4.5, 4.5, 5.5, 4, 3, 2.5]
_TDCC_HOLDERS = [20000, 12000, 900, 250, 130, 90, 60, 40, 70, 40, 25, 12, 6, 3]


def _tdcc_rows(iso: str, code: str, whale: float) -> list[dict[str, object]]:
    """一週的 15 個分級＋差異數調整＋合計（總股數 10 億股）；大戶比例下降時散戶人數增加（不額外抽亂數）。"""
    total = 1_000_000_000
    rest = 100 - whale
    scale = rest / sum(_TDCC_SHAPE)
    retail = 1 + (50 - whale) / 100
    rows: list[dict[str, object]] = []
    pcts = [p * scale for p in _TDCC_SHAPE] + [whale]
    holders = [int(h * (retail if i < 3 else 1)) for i, h in enumerate(_TDCC_HOLDERS)] + [max(3, int(whale / 4))]
    for level, (pct, n) in enumerate(zip(pcts, holders, strict=True), start=1):
        rows.append(
            {
                "date": iso,
                "code": code,
                "level": level,
                "holders": n,
                "shares": round(total * pct / 100),
                "pct": round(pct, 2),
            }
        )
    rows.append({"date": iso, "code": code, "level": 16, "holders": 0, "shares": 0, "pct": 0.0})
    rows.append({"date": iso, "code": code, "level": 17, "holders": sum(holders), "shares": total, "pct": 100.0})
    return rows


def _demo_conferences(store: DataStore, end: date) -> None:
    """示範用法說會（依月份存檔，與 conference 來源相同）：自辦、受券商邀請各幾場。"""
    items = [
        (end - timedelta(days=200), "2330", "受邀參加元大證券舉辦之法人說明會，說明本公司營運概況。"),
        (end - timedelta(days=120), "2330", "本公司召開 2026 年第一季法人說明會。"),
        (end - timedelta(days=60), "2330", "受BofA邀請參加投資人會議，說明本公司營運概況。"),
        (end - timedelta(days=20), "2330", "本公司召開 2026 年第二季法人說明會。"),
        (end - timedelta(days=40), "2317", "應凱基證券之邀參加法人說明會。"),
    ]
    by_month: dict[date, list[dict[str, object]]] = {}
    for d, code, text in items:
        name = next(n for c, n, *_ in DEMO_STOCKS if c == code)
        by_month.setdefault(d.replace(day=1), []).append(
            {"date": d.isoformat(), "code": code, "name": name, "time": "14:00", "place": "台北", "text": text}
        )
    for m, rows in by_month.items():
        store.write("conference", m, pd.DataFrame(rows))


# 2026 年證交所休市日曆（tests/fixtures/raw/twse_holidaySchedule.json，官方 OpenAPI）：示範資料也依同一份日曆
DEMO_HOLIDAYS_2026: list[tuple[str, str]] = [
    ("2026-01-01", "中華民國開國紀念日"),
    ("2026-01-02", "國曆新年開始交易日"),
    ("2026-02-11", "農曆春節前最後交易日"),
    ("2026-02-12", "市場無交易，僅辦理結算交割作業"),
    ("2026-02-13", "市場無交易，僅辦理結算交割作業"),
    ("2026-02-15", "農曆除夕及春節"),
    ("2026-02-16", "農曆除夕及春節"),
    ("2026-02-17", "農曆除夕及春節"),
    ("2026-02-18", "農曆除夕及春節"),
    ("2026-02-19", "農曆除夕及春節"),
    ("2026-02-20", "農曆除夕及春節"),
    ("2026-02-23", "農曆春節後開始交易日"),
    ("2026-02-27", "和平紀念日"),
    ("2026-02-28", "和平紀念日"),
    ("2026-04-03", "兒童節及民族掃墓節"),
    ("2026-04-04", "兒童節及民族掃墓節"),
    ("2026-04-05", "兒童節及民族掃墓節"),
    ("2026-04-06", "兒童節及民族掃墓節"),
    ("2026-05-01", "勞動節"),
    ("2026-06-19", "端午節"),
    ("2026-09-25", "中秋節"),
    ("2026-09-28", "孔子誕辰紀念日/ 教師節"),
    ("2026-10-09", "國慶日"),
    ("2026-10-10", "國慶日"),
    ("2026-10-25", "臺灣光復暨金門古寧頭大捷紀念日"),
    ("2026-10-26", "臺灣光復暨金門古寧頭大捷紀念日"),
    ("2026-12-25", "行憲紀念日"),
]


def _demo_calendar() -> TradingCalendar:
    df = pd.DataFrame([{"date": d, "name": n, "description": ""} for d, n in DEMO_HOLIDAYS_2026])
    return TradingCalendar.from_frames([df])


def _trading_days(end: date, n: int) -> list[date]:
    cal = _demo_calendar()
    out: list[date] = []
    d = end
    while len(out) < n:
        if cal.is_trading_day(d):
            out.append(d)
        d -= timedelta(days=1)
    return list(reversed(out))


#: 2026-11-13 順風檢查的示範指數：（名稱, 每日相對大盤的漂移, 從第幾個交易日開始有資料）。
#: 示範用：各種狀態都看得到（順風、中性、逆風、未滿 12 個月）；數字沒有意義。
DEMO_TAILWIND_INDEX: list[tuple[str, float, int]] = [
    ("半導體類報酬指數", 0.0016, 0),
    ("其他電子類報酬指數", -0.0003, 0),
    ("通信網路類報酬指數", -0.0030, 0),
    ("水泥類報酬指數", -0.0035, 0),
    ("金融保險類報酬指數", 0.0012, 0),
    ("光電類報酬指數", -0.0002, 0),
    ("臺灣價值高息報酬指數", -0.0003, 0),
    ("臺灣優選多因子30報酬指數", 0.0012, 0),
    ("特選臺灣TOP 50報酬指數", 0.0010, 150),
    ("臺灣中型100報酬指數", -0.0001, 0),
    ("特選高息低波報酬指數", -0.0032, 0),
]
#: 2026-11-14 興櫃示範：（代號, 名稱, 起始均價, 最後一天沒有成交）
DEMO_ESB: list[tuple[str, str, float, bool]] = [("6930", "盛新", 45.0, False), ("7777", "示範興櫃", 120.0, True)]
DEMO_STYLE_HOLDINGS: dict[str, list[tuple[str, str, float]]] = {
    "00938": [("2330", "台積電", 30.0), ("2882", "國泰金", 50.0), ("2412", "中華電", 20.0)],
    "00940": [("2317", "鴻海", 40.0), ("1101", "台泥", 30.0), ("2882", "國泰金", 30.0)],
    "0051": [("2454", "聯發科", 60.0), ("2317", "鴻海", 40.0)],
}


#: 2026-11 生意體質示範：年度 ROIC（%），由 10 年前到今年共 11 個值；每一種類型至少一檔。
#: 沒列出的代號＝沒有這些欄位（ETF）；"fin"＝金融業格式（沒有營業利益、流動負債）；("short", …)＝只有近 3 年有新欄位
DEMO_FIN_YEARS = 10
DEMO_ROIC: dict[str, list[float] | str] = {
    "2330": [27, 26, 24, 21, 27, 28, 35, 25, 29, 31, 31],  # 報酬高且穩
    "2317": [9, 8.5, 9, 8, 9.5, 9, 8.5, 9, 8, 8.5, 9],  # 接近門檻
    "2454": [10, 18, 22, 12, 9, 16, 24, 13, 10, 17, 20],  # 跟著景氣走
    "2412": [12, 11.5, 12, 11, 12, 11.5, 12, 11, 11.5, 12, 11.5],  # 高於門檻
    "1101": [10, 9.5, 9, 9.5, 9, 8.5, 9, 8, 6.5, 5, 3.5],  # 報酬連年降
    "2882": "fin",
    "6488": [6, 14, 20, 11, 5, 12, 21, 15, 7, 13, 19],  # 跟著景氣走
    "5347": [4, 5, 4.5, 5, 4, 4.5, 5, 4, 4.5, 4, 4.5],  # 低於門檻（營收衰退）
    "8069": [18, 19, 20, 19, 21, 22, 21, 23, 22, 24, 24],  # 報酬高且穩
    "3105": [14, 13, 12, 12.5, 11, 10, 10.5, 9, 7.5, 6, 5],  # 報酬連年降
    "6182": [0, 0, 0, 0, 0, 0, 0, 0, 9, 10, 11],  # 資料累積中（只有近 3 年）
}
DEMO_SHORT_HISTORY = {"6182": 2}
DEMO_REV_GROWTH = {"5347": 0.97}


def _demo_quality_cols(code: str, k: int, q: int, base: float) -> dict[str, float | None]:
    """k＝年度 − 最新年度（≤ 0）。年底 ROIC 剛好等於 DEMO_ROIC 的值（投入資本每年成長 5%、稅率 20%）。"""
    empty: dict[str, float | None] = dict.fromkeys(
        (
            "op_income",
            "pretax",
            "tax",
            "total_assets",
            "cur_liab",
            "noncur_liab",
            "total_liab",
            "equity_total",
            "treasury",
            "cfo",
            "cfi",
        )
    )
    prof = DEMO_ROIC.get(code)
    if prof is None or k < -DEMO_SHORT_HISTORY.get(code, DEMO_FIN_YEARS):
        return empty
    if prof == "fin":
        return {**empty, "total_assets": base * 4e6, "total_liab": base * 3.7e6, "equity_total": base * 3e5}
    assert isinstance(prof, list)

    def capital(kk: float) -> float:
        return base * 6e4 * 1.05**kk

    ic = capital(k - 1 + q / 4)
    nopat_year = prof[k - 1] / 100 * (capital(k) + capital(k - 1)) / 2
    op = nopat_year / 0.8 * q / 4
    return {
        "op_income": op,
        "pretax": op,
        "tax": op * 0.2,
        "total_assets": ic / 0.7,
        "cur_liab": ic / 0.7 - ic,
        "noncur_liab": ic * 0.25,
        "total_liab": ic / 0.7 - ic * 0.75,
        "equity_total": ic * 0.75,
        "treasury": 0.0,
        # 營業現金流：多數公司是淨利（示範：每季 base × 3,000）的 115%；「報酬連年降」的兩檔只有 45%
        "cfo": base * 3e3 * q * (0.45 if code in ("1101", "3105") else 1.15),
        "cfi": -base * 3e3 * q * 0.6,
    }


#: 2026-12 研究流程示範：近四季虧損的一檔（官方沒有本益比、EPS 為負）
DEMO_LOSS = "5347"
#: 主表有單獨列商譽的示範股；有固定資產毛額、累計折舊、未完工程（附註類）的示範股（其餘是空值，畫面寫資料不足）
DEMO_GOODWILL = {"2317", "2454"}
DEMO_NOTES = {"2330": 2.2, "2454": 2.0, "1101": 3.0}  # 固定資產毛額 ÷ 淨額
#: Vincent 選股示範：應收與存貨長得比營收快的一檔、股本逐年膨脹的一檔
DEMO_RECEIVABLE_BLOAT = {"3105"}
DEMO_DILUTION = {"3105": 1.08, "8069": 1.05}
#: 租賃負債沒有在主表單獨列示的示範股（淨負債標 ndNoLease）
DEMO_NO_LEASE = {"6488"}
DEMO_RD = {"2330": 0.08, "2454": 0.2, "6488": 0.04, "8069": 0.09, "3105": 0.1, "5347": 0.05}
DEMO_CODED_FROM = 2018  # 這一年起的示範資料當成「有代號的新格式」（實際上 2018 年度由 2019 年報的比較欄取得）


def _demo_detail_row(
    code: str, y: int, q: int, k: int, base: float, fin: dict[str, object]
) -> dict[str, object] | None:
    """示範用的個別公司完整財報（fin_detail；千元），與示範的彙總表同一組數字。

    設計成年底的標準化投入資本剛好等於 _demo_quality_cols 的投入資本：權益 0.75、有息負債 0.32、超額現金 0.07（都是投入資本的倍數）。
    比照真實資料的限制：舊格式（2017 年度以前）看不到一年內到期長期負債 → 空值；附註類科目多數公司是空值；金融業與 ETF 沒有這份資料。
    """
    prof = DEMO_ROIC.get(code)
    if not isinstance(prof, list) or k < -DEMO_SHORT_HISTORY.get(code, DEMO_FIN_YEARS + 1):
        return None
    ic = base * 6e4 * 1.05 ** (k - 1 + q / 4)
    rev_ytd = float(str(fin["revenue"]))
    rev_year = rev_ytd / q * 4
    coded = y >= DEMO_CODED_FROM
    lease = y >= 2019
    no_lease = code in DEMO_NO_LEASE and lease
    ppe = ic * 0.5
    gross = DEMO_NOTES.get(code)
    part = q / 4
    return {
        "code": code,
        "year": y,
        "quarter": q,
        "cash": ic * 0.05 + rev_year * 0.02,
        "fin_cur": ic * 0.02,
        "st_debt": ic * 0.10,
        "st_notes": 0.0,
        "cur_ltd": ic * 0.02 if coded else None,
        "bonds": ic * 0.10 if code == "2330" else 0.0,
        "lt_debt": ic * (0.10 if code == "2330" else 0.20),
        "lease_cur": None if no_lease else (ic * 0.005 if lease else 0.0),
        "lease_noncur": None if no_lease else (ic * 0.02 if lease else 0.0),
        "goodwill": ic * 0.05 if code in DEMO_GOODWILL else None,
        "intangibles": ic * 0.08,
        "ppe": ppe,
        "ppe_gross": ppe * gross if gross else None,
        "acc_dep": ppe * (gross - 1) if gross else None,
        "cip": ic * 0.06 if gross else None,
        "equity_total": ic * 0.75,
        "nci": ic * 0.02,
        "revenue": rev_ytd,
        "gross_profit": fin.get("gross_profit"),
        "op_income": fin.get("op_income"),
        "pretax": fin.get("pretax"),
        "tax": fin.get("tax"),
        "rd": rev_ytd * DEMO_RD.get(code, 0.01),
        "selling": rev_ytd * 0.03,
        "cfo": fin.get("cfo"),
        "dep": ic * 0.08 * part,
        "amort": ic * 0.005 * part,
        "capex": ic * (0.3 if code == "2330" else 0.12) * part,
        # Vincent 選股：應收、存貨、股本、股利與籌資（DEMO_RECEIVABLE_BLOAT 的應收與存貨長得比營收快）
        "receivables": rev_year * (0.12 if code not in DEMO_RECEIVABLE_BLOAT else 0.12 * 1.2 ** (k + 4)),
        "inventory": rev_year * (0.08 if code not in DEMO_RECEIVABLE_BLOAT else 0.08 * 1.25 ** (k + 4)),
        "rel_recv": rev_year * 0.0005,
        "share_capital": base * 1e4 * (DEMO_DILUTION.get(code, 1.0) ** (k + 8)),
        "div_paid": float(str(fin.get("ni_parent") or 0)) * 0.6,
        "buyback": rev_ytd * 0.002 if code == "2330" else 0.0,
        "stock_issue": ic * 0.05 * part if code in DEMO_DILUTION else 0.0,
        "acquisitions": ic * 0.01 * part if code == "2317" else 0.0,
        "report": "C",
        "fmt": "coded" if coded else "named",
        "cmp": 0,
        "ver": 2,
    }


def build_store(root: Path, *, days: int = 320, end: date | None = None, seed: int = 7) -> DataStore:
    rng = np.random.default_rng(seed)
    end = end or date(2026, 9, 24)
    dates = _trading_days(end, days)
    store = DataStore(root)
    paths: dict[str, np.ndarray] = {}
    for code, _, _, _, base in DEMO_STOCKS:
        drift = rng.normal(0.0004, 0.0003)
        rets = rng.normal(drift, 0.018, len(dates))
        paths[code] = base * np.exp(np.cumsum(rets))
    rows: dict[str, dict[str, list[dict[str, object]]]] = {}
    index_level = 20000.0
    ret_index = 40000.0
    market_tr: list[float] = []
    for i, d in enumerate(dates):
        iso = d.isoformat()
        idx_ret = rng.normal(0.0004, 0.01)
        index_level *= 1 + idx_ret
        ret_index *= 1 + idx_ret + 0.0001
        market_tr.append(ret_index)
        for code, name, market, _, _ in DEMO_STOCKS:
            close = float(round(paths[code][i], 2))
            prev = float(paths[code][i - 1]) if i else close
            o = round(prev * (1 + rng.normal(0, 0.005)), 2)
            h = round(max(o, close) * (1 + abs(rng.normal(0, 0.006))), 2)
            low = round(min(o, close) * (1 - abs(rng.normal(0, 0.006))), 2)
            vol = int(abs(rng.normal(8e6, 3e6)))
            rows.setdefault(f"{market}_quotes", {}).setdefault(iso, []).append(
                {
                    "date": iso,
                    "code": code,
                    "name": name,
                    "open": o,
                    "high": h,
                    "low": low,
                    "close": close,
                    "volume": vol,
                    "value": round(vol * (o + close) / 2),
                    "trades": vol // 1000,
                    "change": round(close - round(prev, 2), 2),
                }
            )
            fnet = int(rng.normal(0, 2e6))
            tnet = int(rng.normal(3e5, 5e5))
            dnet = int(rng.normal(0, 3e5))
            dself = int(dnet * 0.6)

            fb, fs = _gross(vol, fnet, 0.08)
            tb, ts = _gross(vol, tnet, 0.01)
            sb_, ss_ = _gross(vol, dself, 0.02)
            hb, hs = _gross(vol, dnet - dself, 0.015)
            rows.setdefault(f"{market}_insti", {}).setdefault(iso, []).append(
                {
                    "date": iso,
                    "code": code,
                    "name": name,
                    "foreign_buy": fb,
                    "foreign_sell": fs,
                    "foreign_net": fnet,
                    "trust_buy": tb,
                    "trust_sell": ts,
                    "trust_net": tnet,
                    "dealer_net": dnet,
                    "dealer_self_buy": sb_,
                    "dealer_self_sell": ss_,
                    "dealer_self_net": dself,
                    "dealer_hedge_buy": hb,
                    "dealer_hedge_sell": hs,
                    "dealer_hedge_net": dnet - dself,
                    "foreign_dealer_buy": 0,
                    "foreign_dealer_sell": 0,
                    "foreign_dealer_net": 0,
                    "total_net": fnet + tnet + dnet,
                }
            )
            mb = int(20000 + 5000 * np.sin(i / 20) + rng.normal(0, 300))
            rows.setdefault(f"{market}_margin", {}).setdefault(iso, []).append(
                {
                    "date": iso,
                    "code": code,
                    "name": name,
                    "margin_balance": mb,
                    "margin_limit": 500000,
                    "short_balance": int(abs(rng.normal(800, 200))),
                }
            )
            eps = max(close / 18, 0.5)
            pe = round(close / eps * (1 + rng.normal(0, 0.1)), 2)
            rows.setdefault(f"{market}_valuation", {}).setdefault(iso, []).append(
                {
                    "date": iso,
                    "code": code,
                    "name": name,
                    # 虧損的示範股沒有本益比（亂數照抽，其他示範數字不變）
                    "pe": None if code == DEMO_LOSS else pe,
                    "pb": round(2 + rng.normal(0, 0.2), 2),
                    "dividend_yield": round(3 + rng.normal(0, 0.3), 2),
                }
            )
        rows.setdefault("twse_index", {}).setdefault(iso, []).extend(
            [
                {
                    "date": iso,
                    "name": "發行量加權股價指數",
                    "kind": "price",
                    "close": round(index_level, 2),
                    "change": 0,
                    "change_pct": round(idx_ret * 100, 2),
                },
                {
                    "date": iso,
                    "name": "發行量加權股價報酬指數",
                    "kind": "return",
                    "close": round(ret_index, 2),
                    "change": 0,
                    "change_pct": round(idx_ret * 100, 2),
                },
            ]
        )
    # 2026-11-13 順風檢查：類股與風格 ETF 追蹤的報酬指數＝大盤 × 自己的漂移（另一個亂數序列，不動原本的示範數字）
    rng_tw = np.random.default_rng(seed + 1000)
    for name, drift, start in DEMO_TAILWIND_INDEX:
        rel = np.exp(np.cumsum(rng_tw.normal(drift, 0.006, len(dates))))
        for i, d in enumerate(dates):
            if i < start:
                continue
            rows["twse_index"][d.isoformat()].append(
                {
                    "date": d.isoformat(),
                    "name": name,
                    "kind": "return",
                    "close": round(market_tr[i] / 4 * float(rel[i]), 2),
                    "change": 0,
                    "change_pct": 0,
                }
            )
    # 2026-10-20：融資總計（融資金額，仟元）＝示範股票融資張數 × 收盤 × 15（放大到接近真實市場的量級）
    for market in ("twse", "tpex"):
        prev_amt: float | None = None
        for iso in sorted(rows.get(f"{market}_margin", {})):
            px = {r["code"]: float(str(r["close"])) for r in rows[f"{market}_quotes"][iso]}
            amt = sum(
                float(str(r["margin_balance"])) * px.get(str(r["code"]), 0.0) for r in rows[f"{market}_margin"][iso]
            )
            amt = round(amt * 15)
            item = "融資金額(仟元)" if market == "twse" else "融資金(仟元)"
            rows.setdefault(f"{market}_margin_total", {})[iso] = [
                {"date": iso, "item": item, "prev": prev_amt if prev_amt is not None else amt, "balance": amt}
            ]
            prev_amt = amt
    for source, by_date in rows.items():
        for iso, recs in by_date.items():
            store.write(source, date.fromisoformat(iso), pd.DataFrame(recs))
    store.write(
        "twse_holidays",
        date(2026, 1, 1),
        pd.DataFrame([{"date": d, "name": n, "description": ""} for d, n in DEMO_HOLIDAYS_2026]),
    )
    # 除息事件（台泥）
    ex_day = dates[-60].isoformat()
    store.write(
        "twse_exright",
        date.fromisoformat(ex_day[:8] + "01"),
        pd.DataFrame(
            [
                {
                    "date": ex_day,
                    "code": "1101",
                    "name": "台泥",
                    "pre_close": 33.0,
                    "ref_price": 32.0,
                    "rights_dividend": 1.0,
                    "cash_dividend": 1.0,
                    "stock_dividend_value": None,
                    "kind": "息",
                    "factor": 32.0 / 33.0,
                }
            ]
        ),
    )
    # 月營收 24 個月
    for k in range(24):
        ym_date = (end.replace(day=1) - pd.DateOffset(months=k + 1)).date()
        recs = []
        for code, name, market, _, base in DEMO_STOCKS:
            rev = base * 1e4 * (1 + 0.01 * (24 - k)) * (1 + rng.normal(0, 0.05))
            recs.append(
                {
                    "ym": ym_date.strftime("%Y-%m"),
                    "code": code,
                    "name": name,
                    "market": market,
                    "industry": "",
                    "revenue": round(rev),
                    "first_seen": None,
                }
            )
        store.write("revenue", ym_date, pd.DataFrame(recs))
    _advanced(store, dates, rng, paths)
    # 2026-11-13 順風檢查：風格 ETF（示範資料沒有這幾檔的行情，溫度計直接用追蹤的報酬指數）的持股示範
    store.write(
        "style_etf_holdings",
        end.replace(day=1),
        pd.DataFrame(
            [
                {"date": end.isoformat(), "etf": etf, "code": code, "name": name, "weight": w, "foreign": False}
                for etf, rows_ in DEMO_STYLE_HOLDINGS.items()
                for code, name, w in rows_
            ]
        ),
    )
    # 2026-11-14 興櫃：兩檔示範（均價、最高、最低、成交量；其中一檔最後一天沒有成交）
    rng_esb = np.random.default_rng(seed + 2000)
    for code, name, base, skip_last in DEMO_ESB:
        path = base * np.exp(np.cumsum(rng_esb.normal(0.0005, 0.03, len(dates))))
        for i, d in enumerate(dates[-120:]):
            j = len(dates) - 120 + i
            if skip_last and i == 119:
                continue
            avg = float(round(path[j], 2))
            vol = int(rng_esb.integers(20_000, 400_000))
            store.upsert(
                "tpex_esb_quotes",
                d,
                pd.DataFrame(
                    [
                        {
                            "date": d.isoformat(),
                            "code": code,
                            "name": name,
                            "high": round(avg * 1.03, 2),
                            "low": round(avg * 0.97, 2),
                            "close": avg,
                            "volume": vol,
                            "value": round(avg * vol),
                            "trades": 50,
                            "last": avg,
                        }
                    ]
                ),
                ["date", "code"],
            )
    comp = pd.DataFrame(
        [
            {
                "code": c,
                "name": n,
                "market": m,
                "industry_code": ic,
                "capital": 1e10,
                "shares": 1e9,
                "listing_date": "2000-01-01",
            }
            for c, n, m, ic, _ in DEMO_STOCKS
        ]
    )
    store.write("twse_company", end, comp[comp["market"] == "twse"])
    store.write("tpex_company", end, comp[comp["market"] == "tpex"])
    _demo_conferences(store, end)
    store.save_manifest(
        {
            "version": 1,
            "demo": True,  # 衍生計算依此放寬樣本門檻（例：報酬拆解；attribution.demo_settings）
            "sources": {"twse_quotes": {"last_success": end.isoformat(), "last_status": "ok", "rows": 7}},
            "runs": [],
            "closed_days": [],
        }
    )
    return store


def build_demo(out: Path) -> dict[str, object]:
    from pipeline.derive.export import build_web

    with tempfile.TemporaryDirectory() as tmp:
        build_store(Path(tmp))
        return build_web(Path(tmp), out, demo=True)


def _advanced(store: DataStore, dates: list[date], rng: np.random.Generator, paths: dict[str, np.ndarray]) -> None:
    """示範用進階資料：借券、外資持股、當沖、集保、期貨、匯率、美債、季財報、停券、內部人、注意／處置。"""
    fx, y10 = 31.5, 4.2
    whale = {c: 50 + rng.normal(0, 5) for c, *_ in DEMO_STOCKS}
    fut: list[dict[str, object]] = []
    oi: list[dict[str, object]] = []
    fxs: list[dict[str, object]] = []
    ust: list[dict[str, object]] = []
    for i, d in enumerate(dates):
        iso = d.isoformat()
        for market in ("twse", "tpex"):
            recs = [(c, n) for c, n, m, _, _ in DEMO_STOCKS if m == market]
            store.write(
                f"{market}_sbl",
                d,
                pd.DataFrame(
                    [
                        {
                            "date": iso,
                            "code": c,
                            "name": n,
                            "sbl_balance": int(5e6 + 1e6 * np.sin(i / 15 + k)),
                            "sbl_sell": int(abs(2e5 * np.sin(i / 7 + k))),
                        }
                        for k, (c, n) in enumerate(recs)
                    ]
                ),
            )
            store.write(
                f"{market}_qfii",
                d,
                pd.DataFrame(
                    [
                        {"date": iso, "code": c, "name": n, "foreign_pct": round(40 + 10 * np.sin(i / 40 + k), 2)}
                        for k, (c, n) in enumerate(recs)
                    ]
                ),
            )
            store.write(
                f"{market}_daytrade",
                d,
                pd.DataFrame(
                    [{"date": iso, "code": c, "name": n, "dt_volume": int(abs(rng.normal(2e6, 1e6)))} for c, n in recs]
                ),
            )
        if d.weekday() == 4:
            rows = []
            for c, *_ in DEMO_STOCKS:
                whale[c] += rng.normal(0, 0.4)
                rows.extend(_tdcc_rows(iso, c, whale[c]))
            store.write("tdcc_holders", d, pd.DataFrame(rows))
        for contract, scale in (("TXF", 1), ("MXF", 4), ("TMF", 20)):
            for party in ("自營商", "投信", "外資及陸資"):
                long_oi = int(abs(rng.normal(20000, 3000)) * scale / 4)
                short_oi = int(abs(rng.normal(30000 if party == "外資及陸資" else 15000, 3000)) * scale / 4)
                fut.append(
                    {
                        "date": iso,
                        "contract": contract,
                        "party": party,
                        "long_oi": long_oi,
                        "short_oi": short_oi,
                        "net_oi": long_oi - short_oi,
                    }
                )
        for contract in ("TX", "MTX", "TMF"):
            oi.append({"date": iso, "contract": contract, "total_oi": int(abs(rng.normal(80000, 5000)))})
        fx *= 1 + rng.normal(0, 0.002)
        y10 += rng.normal(0, 0.02)
        fxs.append({"date": iso, "usd_twd": round(fx, 3)})
        ust.append({"date": iso, "y10": round(y10, 2)})
    for name, rows_, keys in (
        ("taifex_insti", fut, ["date", "contract", "party"]),
        ("taifex_oi", oi, ["date", "contract"]),
        ("fx_usdtwd", fxs, ["date"]),
    ):
        df = pd.DataFrame(rows_)
        for key, part in df.groupby(pd.to_datetime(df["date"]).dt.to_period("M")):
            store.upsert(name, key.to_timestamp().date(), part.reset_index(drop=True), keys)
    store.write("ust_10y", date(dates[-1].year, 1, 1), pd.DataFrame(ust))
    # 季財報（YTD 累計）。2026-11：往前補到 10 年前，並加上生意體質需要的欄位（營業利益、所得稅、資產、負債）；
    # 近兩年的原有欄位與亂數順序不變（rng），較早年度用另一個亂數源（rq），不影響其他示範資料
    last = dates[-1]
    rq = np.random.default_rng(108)
    rq2 = np.random.default_rng(109)  # 2026-12：fin_detail 多一個更早的年度（只當年初投入資本），不動原本的亂數順序
    # 2026-12 研究流程：個別公司完整財報（fin_detail）＝各年度的年報＋去年與今年的各季；比彙總表多一個更早的年度
    for y in range(last.year - DEMO_FIN_YEARS - 1, last.year + 1):
        recent = y >= last.year - 1
        extra_year = y < last.year - DEMO_FIN_YEARS
        for q in (1, 2, 3, 4):
            if (y, q) > (last.year, 2):
                break
            if extra_year and q != 4:
                continue
            frows: list[dict[str, object]] = []
            detail: list[dict[str, object]] = []
            for c, n, m, _, base in DEMO_STOCKS:
                k = y - last.year
                rev_q = base * 3e4 * (1 if recent else DEMO_REV_GROWTH.get(c, 1.06) ** (k + 1))
                gm = 0.3 + 0.02 * k + (rq2 if extra_year else rng if recent else rq).normal(0, 0.01)
                loss = c == DEMO_LOSS and recent  # 近兩年虧損（營業利益仍為正，業外損失）
                row: dict[str, object] = {
                    "code": c,
                    "name": n,
                    "market": m,
                    "year": y,
                    "quarter": q,
                    "revenue": rev_q * q,
                    "gross_profit": rev_q * gm * q,
                    "ni_parent": rev_q * (-0.03 if loss else 0.1) * q,
                    "eps": (-0.6 if loss else 2.0) * q,
                    "equity_parent": base * 2e5,
                    **_demo_quality_cols(c, max(k, -DEMO_FIN_YEARS), q, base),
                }
                frows.append(row)
                # 各年度的年報；近兩年各季的季報，以及季報比較欄帶來的前一年同季（所以往前多一年）
                if q == 4 or y >= last.year - 2:
                    drow = _demo_detail_row(c, y, q, k, base, row)
                    if drow is not None:
                        detail.append({**drow, "fetched": last.isoformat()})
            if not extra_year:
                store.write("financials", date(y, q * 3, 1), pd.DataFrame(frows))
            if detail:
                store.write("fin_detail", date(y, q * 3, 1), pd.DataFrame(detail))
    # 央行貨幣市場利率（無風險利率）：近兩年；國庫券 31–91 天沒有報價（-），用 1–30 天的；最近一個月還沒公布
    months = pd.period_range(end=pd.Period(last, freq="M") - 1, periods=24, freq="M")
    store.write(
        "cbc_rates",
        date(months[-1].year, months[-1].month, 1),
        pd.DataFrame(
            [{"ym": str(mm), "tb_31_91": None, "tb_1_30": 0.85, "cp_31_90": 1.78} for mm in months],
            columns=["ym", "tb_31_91", "tb_1_30", "cp_31_90"],
        ),
    )
    iso = last.isoformat()
    store.write(
        "twse_short_halt",
        last,
        pd.DataFrame(
            [
                {
                    "code": "2412",
                    "name": "中華電",
                    "last_cover_date": (last + timedelta(days=12)).isoformat(),
                    "end": (last + timedelta(days=17)).isoformat(),
                    "reason": "股東常會",
                }
            ]
        ),
    )
    store.write(
        "twse_exright_notice",
        last,
        pd.DataFrame(
            [
                {
                    "date": (last + timedelta(days=20)).isoformat(),
                    "code": "2412",
                    "name": "中華電",
                    "kind": "息",
                    "cash_dividend": 4.7,
                }
            ]
        ),
    )
    store.write(
        "twse_insider",
        last,
        pd.DataFrame(
            [
                {
                    "report_date": iso,
                    "code": "2317",
                    "name": "鴻海",
                    "holder_type": "董事",
                    "holder": "示範",
                    "method": "一般交易",
                    "shares": 500000,
                    "start": iso,
                    "end": (last + timedelta(days=30)).isoformat(),
                }
            ]
        ),
    )
    # 2026-11 生意體質：董監持股與設質（每家公司一列；穩懋設質比例較高）
    for sid, mkt in (("twse_directors", "twse"), ("tpex_directors", "tpex")):
        store.write(
            sid,
            date(last.year, last.month, 1),
            pd.DataFrame(
                [
                    {
                        "ym": f"{last.year}-{last.month:02d}",
                        "code": c,
                        "name": n,
                        "directors": 9,
                        "shares": 2.0e7,
                        "pledged": 8.0e6 if c == "3105" else 0.0,
                        "pledge_pct": 40.0 if c == "3105" else 0.0,
                    }
                    for c, n, m, _, _ in DEMO_STOCKS
                    if m == mkt and c in DEMO_ROIC
                ]
            ),
        )
    att = pd.DataFrame(
        [
            {"date": dates[-k].isoformat(), "code": "6182", "name": "合晶", "count": 3 - k, "reason": "示範：漲幅異常"}
            for k in (1, 2)
        ]
    )
    store.write("tpex_attention", last.replace(day=1), att)
    store.write(
        "tpex_disposition",
        last.replace(day=1),
        pd.DataFrame(
            [
                {
                    "announce_date": dates[-3].isoformat(),
                    "code": "3105",
                    "name": "穩懋",
                    "count": 1,
                    "start": dates[-2].isoformat(),
                    "end": (last + timedelta(days=8)).isoformat(),
                    "reason": "連續3個營業日",
                    "measure": "處置",
                    "interval_minutes": 5,
                    "detail": "示範：約每五分鐘撮合一次",
                }
            ]
        ),
    )
