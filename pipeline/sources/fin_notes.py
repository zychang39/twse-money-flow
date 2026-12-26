"""個別公司財報的附註（跟 fin_detail 同一份 t164sb01 回應，不另外發請求）。

2019 年度起的報表，附註裡有一部分是有標準標籤的數字（inline XBRL 的 tifrs-notes／tifrs-ar），用標籤名稱讀、不靠版面：
- 關係人交易：銷貨、進貨、應收、應付的合計（與上年同期）。
- 資金貸與他人、為他人背書保證：每一筆期末餘額的加總（只有當期）。包含集團內部的往來，數字大不等於有問題，只是線索。
- 營業外的一次性項目：匯兌、處分投資／不動產、評價、減損利益。
- 會計師事務所、簽證會計師、意見類型。
- 應收帳款帳齡：沒有逾期的金額與合計。

實測（2330、2912、6488；2024 年報與 2025 第 3 季）：固定資產毛額、累計折舊、商譽都不在這份檔案裡，仍然只能標「資料不足」。

缺一項代表什麼：附註寫「無此情形／免揭露」時沒有標籤 → 空值，不能當 0（可能是沒有，也可能是免揭露）。
例外是營業外項目：「其他利益及損失淨額」有列示而沒有那一項 → 0。單位：新臺幣仟元（標籤的 scale 不是 3 時換算）。
"""

from __future__ import annotations

import re
from typing import Any

import pandas as pd

from pipeline.core.normalize import strip_tags
from pipeline.sources.fin_detail import decode

SOURCE = "fin_notes"
#: 期間合計（context＝From…To…）：欄位 → 標籤名稱（不含前綴）
FLOW = {
    "rp_sales": "TotalOperationRevenue",
    "rp_purchases": "TotalPurchasesOfGoods",
    "fx_gain": "ForeignExchangeGainsLosses_n",
    "inv_gain": "GainsLossesOnDisposalsOfInvestments_n",
    "ppe_gain": "GainsLossesOnDisposalsOfPropertyPlantAndEquipment_n",
    "ip_gain": "GainsLossesOnDisposalsOfInvestmentProperty_n",
    "fv_gain": "GainsLossesOnFinancialAssetsOrLiabilitiesAtFairValueThroughProfitOrLoss_n",
    "impair_gain": "ReversalOfImpairmentLossImpairmentLossRecognisedInProfitOrLoss_n",
    "other_gains": "OtherGainsAndLosses_n",
    "other_income": "OtherIncome_n",
}
#: 期末合計（context＝AsOf…）
POINT = {
    "rp_payable": "TotalAmountsPayableToRelatedParties",
    "rp_loans_in": "TotalLoanFromRelatedParties",
}
#: 逐筆加總（只有當期）
SUMS = {"loans_out": "EndingBalance1", "guarantees": "EndingBalance2"}
#: 有「其他利益及損失淨額」而沒有這一項 → 0
ONE_OFF = ("fx_gain", "inv_gain", "ppe_gain", "ip_gain", "fv_gain", "impair_gain")
NUMBERS = (*FLOW, "rp_recv", *POINT, *SUMS, "recv_total", "recv_not_due")
TEXTS = ("auditor", "cpa1", "cpa2", "opinion")
COLS = ["code", "year", "quarter", *NUMBERS, *TEXTS, "cmp", "fetched"]
#: 意見類型的標籤 → 說法（Y＝勾選）
OPINIONS = (
    ("UnqualifiedOpinionWithEmphasis", "無保留（有強調或其他事項）"),
    ("UnqualifiedOpinion", "無保留"),
    ("UnqualifiedConclusion", "無保留"),
    ("Qualified", "保留"),
    ("Adverse", "否定"),
    ("Disclaimer", "無法表示意見"),
)

_FACT = re.compile(r"<ix:non(?:Fraction|Numeric)\b([^>]*)>(.*?)</ix:non(?:Fraction|Numeric)>", re.S | re.I)
_ATTR = re.compile(r'(\w+)="([^"]*)"')
_NOT_DUE = re.compile(r"^(未逾期|尚未逾期)")


def _facts(text: str) -> list[tuple[str, str, dict[str, str], str]]:
    """[(標籤名稱（不含前綴）, contextRef, 屬性, 內容)]，照文件順序。"""
    out = []
    for attrs, body in _FACT.findall(text):
        a = dict(_ATTR.findall(attrs))
        out.append((a.get("name", "").split(":")[-1], a.get("contextRef", ""), a, body))
    return out


def _value(attrs: dict[str, str], body: str) -> float | None:
    t = strip_tags(body).replace(",", "").strip()
    try:
        v = float(t)
    except ValueError:
        return None
    try:
        v *= 10 ** (int(attrs.get("scale", "3")) - 3)
    except ValueError:
        return None
    return -v if attrs.get("sign") == "-" else v


def contexts(year: int, season: int) -> tuple[dict[str, str], dict[str, str]]:
    """（當期、上年同期）的 context 名稱：flow＝年初至該季、point＝季末。"""
    end = {1: "0331", 2: "0630", 3: "0930", 4: "1231"}[season]
    cur, prev = ({"flow": f"From{y}0101To{y}{end}", "point": f"AsOf{y}{end}"} for y in (year, year - 1))
    return cur, prev


def parse_notes(payload: bytes | str, code: str, year: int, season: int) -> pd.DataFrame:
    """一份報表的附註 → 當期一列、上年同期一列（有數字才有）。沒有標籤（2018 年度以前的格式）→ 空表。"""
    facts = _facts(decode(payload))
    if not any(ctx.startswith(("From", "AsOf")) for _, ctx, _, _ in facts):
        return pd.DataFrame(columns=COLS[:-1])
    by: dict[tuple[str, str], float | None] = {}
    sums: dict[str, list[float]] = {}
    texts: dict[str, str] = {}
    flags: list[str] = []
    cur, prev = contexts(year, season)
    for name, ctx, attrs, body in facts:
        if (name, ctx) not in by:
            by[(name, ctx)] = _value(attrs, body)
        for field, tag in SUMS.items():
            if name == tag and ctx == cur["point"]:
                v = _value(attrs, body)
                if v is not None:
                    sums.setdefault(field, []).append(v)
        if name in ("AccountantName", "AssuranceAccountantName1", "AssuranceAccountantName2"):
            texts.setdefault(name, "".join(strip_tags(body).split()))
        if strip_tags(body).strip() == "Y":
            flags.append(name)
    recv = _related_receivable(facts)
    aging = _aging(facts)
    rows: list[dict[str, Any]] = []
    for refs, y, cmp_ in ((cur, year, 0), (prev, year - 1, 1)):
        rec: dict[str, Any] = {k: by.get((tag, refs["flow"])) for k, tag in FLOW.items()}
        rec.update({k: by.get((tag, refs["point"])) for k, tag in POINT.items()})
        if rec["other_gains"] is not None:
            rec.update({k: 0.0 for k in ONE_OFF if rec[k] is None})
        rec["rp_recv"] = recv.get(refs["point"])
        rec["recv_total"], rec["recv_not_due"] = aging.get(refs["point"], (None, None))
        for k in SUMS:
            rec[k] = sum(sums[k]) if cmp_ == 0 and k in sums else None
        if cmp_ == 0:
            rec.update(
                auditor=texts.get("AccountantName"),
                cpa1=texts.get("AssuranceAccountantName1"),
                cpa2=texts.get("AssuranceAccountantName2"),
                opinion=next((zh for tag, zh in OPINIONS if any(f.startswith(tag) for f in flags)), None),
            )
        if any(rec.get(k) is not None for k in (*NUMBERS, *TEXTS)):
            rows.append({"code": code, "year": y, "quarter": season, **rec, "cmp": cmp_})
    df = pd.DataFrame(rows, columns=COLS[:-1])
    for k in NUMBERS:
        df[k] = pd.to_numeric(df[k], errors="coerce")
    return df


def _related_receivable(facts: list[tuple[str, str, dict[str, str], str]]) -> dict[str, float]:
    """應收關係人款項：每一列（Amount3）加總；合計列的標籤各公司不一致，所以自己加。"""
    out: dict[str, float] = {}
    for name, ctx, attrs, body in facts:
        if name == "Amount3":
            v = _value(attrs, body)
            if v is not None:
                out[ctx] = out.get(ctx, 0.0) + v
    return out


def _aging(facts: list[tuple[str, str, dict[str, str], str]]) -> dict[str, tuple[float, float | None]]:
    """應收款項帳齡：{context: （各區間合計（不含備抵）, 沒有逾期的金額）}。區間名稱由公司自訂，只認得出「未逾期」。"""
    total: dict[str, float] = {}
    fresh: dict[str, float] = {}
    label = ""
    for name, ctx, attrs, body in facts:
        if name == "AgeDistribution":
            label = re.sub(r"\s+", "", strip_tags(body))
        elif name == "Amount2" and label and "備抵" not in label:
            v = _value(attrs, body)
            if v is None:
                continue
            total[ctx] = total.get(ctx, 0.0) + v
            if _NOT_DUE.match(label):
                fresh[ctx] = fresh.get(ctx, 0.0) + v
    return {c: (t, fresh.get(c)) for c, t in total.items()}
