"""個別公司完整財報科目：公開資訊觀測站「IFRS 單一公司案例文件預覽」（server-java/t164sb01）。

一次請求有資產負債表、綜合損益表、現金流量表三張表（合併財報），每張表附前一期的比較數字。兩種格式（依 Actions 抓回的真實樣本）：
- 2019 年度起（coded）：每列有 4 碼會計項目代號（現金流量表是 A20100 這種 6 碼）與中英文名稱，明細層級都展開；負數用括號。
- 2018 年度以前（named）：只有會計項目名稱（多半加上「合計」「淨額」），而且不展開「其他流動負債」底下的細項——
  「一年或一營業週期內到期長期負債」看不到，所以舊格式的 cur_ltd 一律是空值（不能當 0）。

單位：新臺幣仟元。損益與現金流量是年初至該季的累計值；資產負債是期末值。資本支出（取得不動產、廠房及設備）存成正數。

缺一列代表什麼（重要）：
- 借款類（短期借款、應付短期票券、一年內到期長期負債、應付公司債、長期借款）、流動金融資產、無形資產、非控制權益、
  折舊、攤銷、資本支出：報表有解析成功而沒有那一列 → 0（那家公司沒有這個科目）。
- 商譽、固定資產毛額、累計折舊、未完工程及待驗設備：主表沒有單獨列示（在附註）→ 空值，不能當 0。
- 租賃負債：2019 年以前準則還沒有這個科目 → 0。之後，流動與非流動其中一列有、另一列沒有，或兩列都沒有但帳上有使用權資產
  → 沒有的那一列是空值（併在其他負債裡，主表看不出來）；都沒有、也沒有使用權資產 → 0。
- 推銷、研發費用：營業費用有按功能拆開（推銷／管理／研發至少有一列）時，沒有的那一列是 0；完全沒有拆 → 空值。

解析方式：必要科目用共用的「別名＋必要欄位」（frame_from_fields；找不到就整份失敗）；「可以沒有」的科目另外查，
沒有那一列是正常情況，不記格式變動警告。
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from typing import Any

import pandas as pd

from pipeline.core.normalize import strip_tags
from pipeline.sources.base import FieldSpec, ParseError, ParseResult, col, frame_from_fields, norm_field

URL = "https://mopsov.twse.com.tw/server-java/t164sb01?step=1&CO_ID={code}&SYEAR={year}&SSEASON={season}&REPORT_ID={report}"

#: 標準欄位（千元）。DEBT_PARTS 合計＝有息負債；租賃負債另計。
DEBT_PARTS = ("st_debt", "st_notes", "cur_ltd", "bonds", "lt_debt")
LEASE_PARTS = ("lease_cur", "lease_noncur")
BALANCE = (
    "cash",
    "fin_cur",
    *DEBT_PARTS,
    *LEASE_PARTS,
    "goodwill",
    "intangibles",
    "ppe",
    "ppe_gross",
    "acc_dep",
    "cip",
    "equity_total",
    "nci",
    "receivables",
    "inventory",
    "rel_recv",
    "share_capital",
)
INCOME = ("revenue", "gross_profit", "op_income", "pretax", "tax", "rd", "selling")
CASHFLOW = ("cfo", "dep", "amort", "capex", "div_paid", "buyback", "stock_issue", "acquisitions")
ACCOUNTS = (*BALANCE, *INCOME, *CASHFLOW)
#: report＝C 合併、A 個別；fmt＝coded／named；cmp＝1 表示這一列來自比較欄（前一期），0＝當期；fetched＝抓取日
COLS = ["code", "year", "quarter", *ACCOUNTS, "report", "fmt", "cmp", "ver", "fetched"]
#: 解析版本：2＝多抓應收、存貨、關係人其他應收款、普通股股本、股利發放、庫藏股買回、現金增資、併購（2026-12）。
#: 已入庫但版本較舊的報表會排在「還沒抓的報表」之後重抓（pipeline/fin_detail.py）
PARSE_VERSION = 2
LEASE_FROM = 2019  # IFRS 16 開始適用的年度

_TABLE = re.compile(r"<table[^>]*>(.*?)</table>", re.S)
_TR = re.compile(r"<tr[^>]*>(.*?)(?=<tr|</table>|$)", re.S)
_CELL = re.compile(r"<(t[hd])[^>]*>(.*?)(?=<t[hd]|</tr>|$)", re.S)
_EN = re.compile(r"<span class=\"en\">.*?</span>", re.S)
_SUFFIX = re.compile(r"(合計|淨額|總計|總額)$")
STATEMENTS = {"資產負債表": "balance", "綜合損益表": "income", "現金流量表": "cash"}
NO_DATA_MARKERS = ("查無", "不存在", "無此", "尚未", "t164form")

#: 必要科目（找不到 → 這份報表不能用）：欄位 → （代號, 名稱…）。有代號的格式用代號（名稱是別名）；舊格式只比對名稱
REQUIRED: dict[str, dict[str, tuple[str, ...]]] = {
    "balance": {"cash": ("1100", "現金及約當現金"), "equity_total": ("3XXX", "權益總計", "權益總額")},
    "income": {
        "revenue": ("4000", "營業收入"),
        "op_income": ("6900", "營業利益（損失）", "營業利益"),
        "pretax": ("7900", "繼續營業單位稅前淨利（淨損）", "稅前淨利（淨損）"),
        "tax": ("7950", "所得稅費用（利益）", "所得稅費用"),
    },
    "cash": {"cfo": ("AAAA", "營業活動之淨現金流入（流出）")},
}
#: 沒有那一列 → 0 的科目：欄位 → （代號或名稱…）
ZERO_IF_ABSENT: dict[str, dict[str, tuple[str, ...]]] = {
    "balance": {
        "st_debt": ("2100", "短期借款"),
        "st_notes": ("2110", "應付短期票券"),
        "bonds": ("2530", "應付公司債"),
        "lt_debt": ("2540", "長期借款"),
        "intangibles": ("1780", "無形資產"),
        "ppe": ("1600", "不動產、廠房及設備"),
        "nci": ("36XX", "非控制權益"),
    },
    "income": {},
    "cash": {
        "dep": ("A20100", "折舊費用"),
        "amort": ("A20200", "攤銷費用"),
        "capex": ("B02700", "取得不動產、廠房及設備"),
        "div_paid": ("C04500", "發放現金股利"),
        "buyback": ("C04900", "庫藏股票買回成本"),
        "stock_issue": ("C04600", "現金增資"),
    },
}
#: 流動金融資產：新準則三類（代號）；2017 年以前舊準則的對應分類（名稱）
FIN_CUR_CODES = ("1110", "1120", "1136")
FIN_CUR_NAMES = (
    "透過損益按公允價值衡量之金融資產－流動",
    "透過其他綜合損益按公允價值衡量之金融資產－流動",
    "按攤銷後成本衡量之金融資產－流動",
    "備供出售金融資產－流動",
    "持有至到期日金融資產－流動",
    "以成本衡量之金融資產－流動",
    "無活絡市場之債務工具投資－流動",
)
#: 幾個科目合計的欄位：有列出的加起來、都沒有 → 0（任一列有但沒有數字 → 空值）
SUM_PARTS: dict[str, dict[str, tuple[tuple[str, ...], ...]]] = {
    "balance": {
        "receivables": (
            ("1150", "應收票據淨額"),
            ("1170", "應收帳款淨額"),
            ("1180", "應收帳款－關係人淨額"),
        ),
        "inventory": (("130X", "存貨"),),
        "rel_recv": (("1210", "其他應收款－關係人淨額", "其他應收款－關係人"),),
    },
    "cash": {
        "acquisitions": (
            ("B01800", "取得採用權益法之投資"),
            ("B02200", "對子公司之收購（扣除所取得之現金）", "取得子公司之淨現金流出"),
        ),
    },
}
#: 現金流出的科目（報表上是負數或括號）：存成正數
OUTFLOWS = ("capex", "div_paid", "buyback", "acquisitions")
#: 普通股股本（沒有那一列時用股本合計）；都沒有 → 空值（不能當 0）
CAPITAL_KEYS = ("3110", "普通股股本", "3100", "股本合計")
#: 主表沒有單獨列示就是空值的科目
NAN_IF_ABSENT: dict[str, tuple[str, ...]] = {
    "goodwill": ("1805", "商譽"),
    "cip": ("未完工程及待驗設備",),
    "ppe_gross": ("不動產、廠房及設備成本", "不動產、廠房及設備總額"),
    "acc_dep": ("累計折舊－不動產、廠房及設備", "不動產、廠房及設備累計折舊"),
}
OPEX_KEYS = {"selling": ("6100", "推銷費用"), "admin": ("6200", "管理費用"), "rd": ("6300", "研究發展費用")}


def url(code: str, year: int, season: int, report: str = "C") -> str:
    return URL.format(code=code, year=year, season=season, report=report)


def decode(payload: bytes | str) -> str:
    """這個頁面是 Big5（cp950）編碼；測試可以直接給字串。"""
    return payload.decode("cp950", errors="replace") if isinstance(payload, bytes) else payload


def _num(text: str) -> float | None:
    """'1,234'、'(1,234)'（負數）、'-1,234'、'(0)' → 數字；空白 → None。"""
    t = strip_tags(text).replace(",", "").replace(" ", "")
    if not t:
        return None
    neg = t.startswith("(") and t.endswith(")")
    try:
        v = float(t.strip("()"))
    except ValueError:
        return None
    return -v if neg else v


def _name(text: str) -> str:
    return norm_field(strip_tags(_EN.sub("", text)))


def _statements(text: str) -> dict[str, tuple[list[str], dict[str, list[float | None]], bool]]:
    """三張表 → {種類: （期別表頭, {代號或名稱: 各期的值}, 是否有代號）}。同一個代號或名稱以第一次出現的為準。"""
    out: dict[str, tuple[list[str], dict[str, list[float | None]], bool]] = {}
    for body in _TABLE.findall(text):
        rows = [[(tag, cell) for tag, cell in _CELL.findall(tr)] for tr in _TR.findall(body)]
        heads = [[_name(c) for tag, c in r if tag == "th"] for r in rows]
        flat = [h for hs in heads for h in hs]
        kind = next((STATEMENTS[h] for h in flat if h in STATEMENTS), None)
        if kind is None or kind in out:
            continue
        coded = "代號" in flat
        periods = [h for h in flat if re.match(r"\d{4}年", h)]
        table: dict[str, list[float | None]] = {}
        for r in rows:
            tds = [c for tag, c in r if tag == "td"]
            skip = 2 if coded else 1
            if len(tds) < skip + 1:
                continue
            vals = [_num(v) for v in tds[skip:]]
            if all(v is None for v in vals):
                continue
            name = _name(tds[skip - 1])
            keys = [strip_tags(tds[0]).strip()] if coded else []
            keys += [name, _SUFFIX.sub("", name)]
            for k in keys:
                if k and k not in table:
                    table[k] = vals
        if periods and table:
            out[kind] = (periods, table, coded)
    return out


def _columns(kind: str, n: int, year: int, season: int) -> dict[int, tuple[int, int]] | None:
    """各張表的第幾欄是哪一期（年, 季）。季報資產負債表的「上年底」那一欄不取（年報才是完整的一列）。"""
    cur, prev = (year, season), (year - 1, season)
    if kind == "balance":
        if n == 2 and season == 4:
            return {0: cur, 1: prev}
        if n == 3 and season != 4:
            return {0: cur, 2: prev}
        return {0: cur} if n == 1 else None
    if kind == "income" and n == 4:  # 第 2、3 季：單季兩欄、累計兩欄
        return {2: cur, 3: prev}
    if n == 2:
        return {0: cur, 1: prev}
    return {0: cur} if n == 1 else None


def _get(table: Mapping[str, list[float | None]], keys: Sequence[str], i: int) -> tuple[bool, float | None]:
    """（有沒有這一列, 第 i 欄的值）。"""
    for k in keys:
        vals = table.get(norm_field(k))
        if vals is not None:
            return True, (vals[i] if i < len(vals) else None)
    return False, None


def parse(payload: bytes | str, code: str, year: int, season: int, report: str = "C") -> ParseResult:
    """一份報表 → 每一期一列（當期＋比較期）。查無這份報表 → no_data；不是一般行業格式或版面不符 → ParseError。"""
    text = decode(payload)
    st = _statements(text)
    if not st:
        if any(m in text for m in NO_DATA_MARKERS):
            return ParseResult(pd.DataFrame(columns=COLS[:-1]), no_data=True, message="查無這一期的財務報表")
        raise ParseError("個別公司財報：找不到資產負債表、綜合損益表、現金流量表")
    missing = [zh for zh, kind in STATEMENTS.items() if kind not in st]
    if missing:
        raise ParseError(f"個別公司財報：缺少{'、'.join(missing)}")
    if f"{year}年" not in st["balance"][0][0]:
        raise ParseError(f"個別公司財報：期別不符（要的是 {year} 年第 {season} 季，表頭是 {st['balance'][0][0]}）")
    coded = st["balance"][2]
    recs: dict[tuple[int, int], dict[str, Any]] = {}
    for kind, (periods, table, _coded) in st.items():
        cols = _columns(kind, len(periods), year, season)
        if cols is None:
            raise ParseError(f"個別公司財報：{kind} 的期別欄數不符（{periods}）")
        fields = list(table)
        try:
            mapping: dict[str, FieldSpec] = {k: col(*(v if coded else v[1:])) for k, v in REQUIRED[kind].items()}
            base = frame_from_fields(
                fields,
                [[table[f][i] if i < len(table[f]) else None for f in fields] for i in cols],
                mapping,
                source=f"個別公司財報 {code}",
            )
        except ParseError as exc:
            raise ParseError(f"不是一般行業的報表格式或版面改變：{exc}") from exc
        for row, (i, key) in zip(base.to_dict("records"), cols.items(), strict=True):
            rec = recs.setdefault(key, {})
            rec.update({k: (None if v is None or v != v else float(v)) for k, v in row.items()})
            for name, keys in ZERO_IF_ABSENT[kind].items():
                found, v = _get(table, keys, i)
                rec[name] = v if found else 0.0
            for name, parts in SUM_PARTS.get(kind, {}).items():
                rec[name] = _sum_parts(table, parts, i)
            if kind == "balance":
                _balance_extras(rec, table, i, key[0], coded)
            elif kind == "income":
                _income_extras(rec, table, i)
            else:
                for name in OUTFLOWS:
                    rec[name] = None if rec[name] is None else abs(rec[name])
    out = []
    for (y, q), rec in sorted(recs.items(), reverse=True):
        if not all(k in rec for k in ("cash", "revenue", "cfo")):
            continue  # 三張表沒有同時涵蓋的期別（例：只有資產負債表）不成一列
        out.append(
            {
                "code": code,
                "year": y,
                "quarter": q,
                **{a: rec.get(a) for a in ACCOUNTS},
                "report": report,
                "fmt": "coded" if coded else "named",
                "cmp": 0 if (y, q) == (year, season) else 1,
                "ver": PARSE_VERSION,
            }
        )
    df = pd.DataFrame(out, columns=COLS[:-1])
    if df.empty or (year, season) not in recs:
        raise ParseError("個別公司財報：沒有解析出當期的數字")
    for a in ACCOUNTS:
        df[a] = pd.to_numeric(df[a], errors="coerce")
    return ParseResult(df)


def _sum_parts(table: Mapping[str, list[float | None]], parts: Sequence[Sequence[str]], i: int) -> float | None:
    """幾列合計：有列出的相加；都沒有 → 0；任一列有列出但沒有數字 → 空值。"""
    got = [_get(table, keys, i) for keys in parts]
    vals = [v for found, v in got if found]
    return None if any(v is None for v in vals) else float(sum(v for v in vals if v is not None))


def _balance_extras(
    rec: dict[str, Any], table: Mapping[str, list[float | None]], i: int, year: int, coded: bool
) -> None:
    # 流動金融資產：三類（舊準則是對應的分類）的流動部分合計；都沒有 → 0
    parts = [_get(table, (k,), i) for k in (FIN_CUR_CODES if coded else FIN_CUR_NAMES)]
    vals = [v for found, v in parts if found]
    rec["fin_cur"] = None if any(v is None for v in vals) else float(sum(v for v in vals if v is not None))
    # 一年內到期長期負債：舊格式不展開「其他流動負債」的細項，看不到 → 空值
    found, v = _get(table, ("2320", "一年或一營業週期內到期長期負債"), i)
    rec["cur_ltd"] = v if found else (0.0 if coded else None)
    # 租賃負債
    if year < LEASE_FROM:
        rec["lease_cur"] = rec["lease_noncur"] = 0.0
    else:
        fc, vc = _get(table, ("2280", "租賃負債－流動"), i)
        fn, vn = _get(table, ("2580", "租賃負債－非流動"), i)
        _, rou = _get(table, ("1755", "使用權資產"), i)
        none_at_all = not fc and not fn and not rou
        rec["lease_cur"] = vc if fc else (0.0 if none_at_all else None)
        rec["lease_noncur"] = vn if fn else (0.0 if none_at_all else None)
    for name, keys in NAN_IF_ABSENT.items():
        rec[name] = _get(table, keys, i)[1]
    rec["share_capital"] = _get(table, CAPITAL_KEYS, i)[1]


def _income_extras(rec: dict[str, Any], table: Mapping[str, list[float | None]], i: int) -> None:
    _, rec["gross_profit"] = _get(table, ("5950", "5900", "營業毛利（毛損）淨額", "營業毛利（毛損）"), i)
    got = {k: _get(table, keys, i) for k, keys in OPEX_KEYS.items()}
    split = any(found for found, _ in got.values())  # 營業費用有沒有按功能拆開
    for name in ("selling", "rd"):
        found, v = got[name]
        rec[name] = v if found else (0.0 if split else None)
