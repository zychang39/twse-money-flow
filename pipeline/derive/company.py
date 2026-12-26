"""公司研究：全市場的警訊與「數字難看但值得看」（2026-12-27，M2；METHODOLOGY §4.21）→ company/flags.json。

一種情況由幾個訊號組成（config/company.yml）：達到門檻的訊號權重相加 ≥ 1 才亮。沒有數字的訊號不算、並寫出缺什麼；
缺的那幾項可能會改變結論時，那一種標「資料不足」，不當成沒事。

數字全部沿用已經算好的：研究流程（derive/research.py）、Vincent 選股（derive/vincent.py）、共用指標面板；這裡只新增
財報附註（fin_notes：一次性損益、關係人、資金貸與、背書保證、會計師）與少數幾個比率。只排研究順序，不是策略訊號。
"""

from __future__ import annotations

import logging
from collections.abc import Collection, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from statistics import median
from typing import Any

import numpy as np
import pandas as pd

from pipeline.core import config
from pipeline.derive import research as R
from pipeline.derive.export import Reasons, write_json
from pipeline.derive.garp import swings

log = logging.getLogger(__name__)

N = float | None
WHY_NOTES = "財報附註補抓中"
WHY_ABSENT = "附註沒有列出（沒有，或免揭露）"
WHY_ONE_YEAR = "只有一個年度的會計師，還不能比"
ONE_OFF = ("fx_gain", "inv_gain", "ppe_gain", "ip_gain", "fv_gain", "impair_gain")


def cfg() -> dict[str, Any]:
    return dict(config.load("company"))


# ------------------------------------------------------------------ 判定
def hit(v: N, op: str, th: float) -> bool | None:
    """訊號有沒有達到門檻；沒有數字 → None。"""
    if v is None or not R.ok(v):
        return None
    if op == "abs>=":
        return abs(v) >= th
    if op == "is":
        return v == th
    return {"<": v < th, "<=": v <= th, ">": v > th, ">=": v >= th}[op]


def judge(case: Mapping[str, Any], values: Mapping[str, N], na: Collection[str] = ()) -> bool | None:
    """一種情況：True 亮、False 沒亮、None 資料不足（缺的訊號可能會改變結論）。na：不適用的訊號，不算缺。"""
    got = missing = 0.0
    for s in case["signals"]:
        h = hit(values.get(s["id"]), str(s["op"]), float(s["value"]))
        if h is None and s["id"] in na:
            continue
        if h is None:
            missing += float(s["weight"])
        elif h:
            got += float(s["weight"])
    if got >= 1:
        return True
    return None if got + missing >= 1 else False


# ------------------------------------------------------------------ 訊號的數字
@dataclass
class Facts:
    """一家公司的訊號：數字、沒有數字的原因、數字是哪一期的。"""

    v: dict[str, N] = field(default_factory=dict)
    why: dict[str, str] = field(default_factory=dict)
    asof: dict[str, str] = field(default_factory=dict)
    #: 不適用（例：沒有存貨）或公司沒有列出：再等也不會有數字，不算「資料不足」
    na: set[str] = field(default_factory=set)

    def put(self, key: str, value: N, why: str, asof: str | None = None) -> None:
        self.v[key] = value if R.ok(value) else None
        if self.v[key] is None:
            self.why[key] = why
            if "不適用" in why or why in (WHY_ABSENT, WHY_ONE_YEAR):
                self.na.add(key)
        elif asof:
            self.asof[key] = asof


def _ratio(a: N, b: N) -> N:
    return a / b if R.ok(a) and R.ok(b) and b > 0 else None


def rd_capital_gap(years: list[R.FinYear], n: int = 5) -> N:
    """研發資本化（n 年直線攤銷）後的 ROIC − 標準化 ROIC（與前端 roic.rdCapital 同一個算法）；研發不齊 → None。"""

    def capital(i: int) -> tuple[float, float] | None:
        if i - n < 0:
            return None
        rds = [years[i - k].get("rd") for k in range(n + 1)]
        if any(not R.ok(x) for x in rds):
            return None
        xs = [float(x) for x in rds if x is not None]
        return sum(x * (n - k) / n for k, x in enumerate(xs[:n])), sum(xs[1:]) / n

    series = R.roic_series(years)
    pt = R.latest_point(series)
    if pt is None:
        return None
    i = next(k for k, y in enumerate(years) if y["y"] == pt["y"])
    if i == 0 or years[i - 1]["y"] != pt["y"] - 1:
        return None
    now, prev = capital(i), capital(i - 1)
    ics = series[i]["ic"], series[i - 1]["ic"]
    if now is None or prev is None or ics[0] is None or ics[1] is None:
        return None
    avg = (ics[0] + now[0] + ics[1] + prev[0]) / 2
    rd = float(years[i]["rd"])
    return (pt["nopat"] + rd - now[1]) / avg - pt["roic"] if avg > 0 else None


def fundamentals_facts(f: Facts, fund: Mapping[str, Any]) -> None:
    """由年度科目與近四季算出的訊號：循環位置、毛利率變化、轉機、研發。"""
    years, ttm = fund["years"], fund["ttm"] or {}
    fy = f"{years[-1]['y']} 年報" if years else None
    q = fund["period"]
    margins = [y["oi"] / y["rev"] for y in years[-10:] if R.ok(y.get("oi")) and R.ok(y.get("rev")) and y["rev"] > 0]
    om_now = _ratio(ttm.get("oi"), ttm.get("rev"))
    short = "營業利益率不足 5 個年度"
    f.put("swing", min(swings(margins)) if len(margins) >= 5 else None, short, fy)
    rank = sum(1 for m in margins if m <= om_now) / len(margins) if len(margins) >= 5 and om_now is not None else None
    f.put("om_rank", rank, short if len(margins) < 5 else "缺近四季營業利益或營收", q)
    f.put("loss_before", min(margins[-2:]) if len(margins) >= 2 else None, "缺前兩年營業利益", fy)
    om_up = om_now - margins[-1] if margins and om_now is not None else None
    # 近四季就是最新年度時沒有新資訊
    f.put("om_up", om_up, "缺近四季營業利益或營收", q)
    f.put("om_hold", om_up, "缺近四季營業利益或營收", q)
    gms = [y["gp"] / y["rev"] for y in years[-4:] if R.ok(y.get("gp")) and R.ok(y.get("rev")) and y["rev"] > 0]
    f.put("gm_drop", gms[-1] - sum(gms[:3]) / 3 if len(gms) == 4 else None, "毛利率不足連續 4 年", fy)
    last = years[-1] if years else {}
    f.put("rd_rev", _ratio(last.get("rd"), last.get("rev")), "財報沒有單獨列研發費用", fy)
    f.put("rd_gap", rd_capital_gap(years), "研發或投入資本不足連續 7 年", fy)


def roic_vs_peers(series: list[dict[str, Any]], peers: list[Mapping[str, Any]], code: str) -> N:
    """3 年 ROIC 變動 − 同業（不含自己）中位數；同業有數字的不足 4 家 → None。"""
    pt = R.latest_point(series)
    if pt is None:
        return None
    old = next((p["roic"] for p in series if p["y"] == pt["y"] - 3), None)
    if old is None:
        return None
    a, b = str(pt["y"] - 3), str(pt["y"])
    moves = [
        r["roic"][b] - r["roic"][a]
        for r in peers
        if r["code"] != code and r["roic"].get(a) is not None and r["roic"].get(b) is not None
    ]
    return (pt["roic"] - old) - median(moves) if len(moves) >= 4 else None


def notes_by_code(notes: pd.DataFrame) -> dict[str, list[dict[str, Any]]]:
    """財報附註依代號分組，由舊到新；同一期別優先用當期那一列（cmp＝0）。"""
    if notes is None or notes.empty:
        return {}
    d = notes.sort_values(["code", "year", "quarter", "cmp"]).drop_duplicates(["code", "year", "quarter"], keep="first")
    out: dict[str, list[dict[str, Any]]] = {}
    for rec in d.to_dict("records"):
        out.setdefault(str(rec["code"]), []).append({str(k): v for k, v in rec.items()})
    return out


def note_facts(f: Facts, rows: list[dict[str, Any]], acc: R.Accounts | None) -> None:
    """財報附註的訊號：一次性利益、關係人、資金貸與與背書保證（最新一期）；會計師與意見（年報，每季核閱不看）。"""
    cur = next((r for r in reversed(rows) if r.get("cmp") == 0), None)
    keys = ("oneoff", "lend", "related", "opinion", "auditor")
    if cur is None:
        for k in keys:
            f.put(k, None, WHY_NOTES)
        return
    key = (int(cur["year"]), int(cur["quarter"]))
    label = f"{key[0]}Q{key[1]}"
    row = (acc.rows.get(key) if acc else None) or {}
    gains = [cur.get(k) for k in ONE_OFF]
    total = sum(float(g) for g in gains if R.ok(g)) if all(R.ok(g) for g in gains) else None
    pretax = row.get("pretax")
    if R.ok(pretax) and pretax <= 0:
        f.put("oneoff", None, "稅前淨利不是正數，占比沒有意義")
    else:
        f.put("oneoff", _ratio(total, pretax), "附註沒有這一期的營業外明細", label)
    lend = [cur.get(k) for k in ("loans_out", "guarantees")]
    amount = sum(float(x) for x in lend if R.ok(x)) if any(R.ok(x) for x in lend) else None
    f.put("lend", _ratio(amount, row.get("equity_total")), WHY_ABSENT, label)
    f.put("related", _ratio(cur.get("rp_sales"), row.get("revenue")), WHY_ABSENT, label)
    annual = [r for r in rows if int(r["quarter"]) == 4]
    a = annual[-1] if annual else None
    op = a.get("opinion") if a and a.get("cmp") == 0 else None
    f.put(
        "opinion",
        None if not isinstance(op, str) else float(not op.startswith("無保留")),
        "年報附註補抓中",
        f"{a['year']} 年報" if a else None,
    )
    prev = next((r for r in reversed(annual[:-1]) if isinstance(r.get("auditor"), str)), None)
    name = a.get("auditor") if a else None
    same = None if prev is None or not isinstance(name, str) else float(prev["auditor"] != name)
    f.put(
        "auditor", same, WHY_ONE_YEAR if isinstance(name, str) else "年報附註補抓中", f"{a['year']} 年報" if a else None
    )


def relative_return(adj: pd.DataFrame, market: pd.Series | None, days: int) -> pd.Series:
    """近 days 個交易日的報酬 − 大盤（小數）。"""
    if market is None or len(adj) <= days:
        return pd.Series(np.nan, index=adj.columns)
    px = adj.ffill(limit=5)
    m = market.reindex(adj.index).astype(float)
    return px.iloc[-1] / px.iloc[-1 - days] - m.iloc[-1] / m.iloc[-1 - days]


# ------------------------------------------------------------------ 全市場
def build(
    *,
    p: Any,
    mp: Any,
    funds: R.FundCache,
    keep: Mapping[str, Any],
    notes: pd.DataFrame,
    market: pd.Series | None,
    layers: Any,
    out: Path | None,
    codes: list[str],
) -> dict[str, Any]:
    """寫出 company/flags.json。keep：research.build 與 vincent.build 帶回的 metrics、peer_rows、vincent。"""
    c = cfg()
    cases = {k: list(c[k]) for k in ("warn", "lean")}
    signals = [s["id"] for k in cases for case in cases[k] for s in case["signals"]]
    metrics, vinc, peer_rows = keep["metrics"], keep["vincent"], keep["peer_rows"]
    day = p.dates[-1]
    key = R.visible_key(day)
    note_rows = notes_by_code(notes)
    rel3 = relative_return(p.adj_close[codes], market, 60)
    rank = pd.Series({x: metrics[x]["v"].get("rel12") for x in metrics}, dtype=float).rank(pct=True)
    value = p.value[codes]
    surge = value.iloc[-20:].mean() / value.iloc[-240:].mean().where(lambda x: x > 0)
    usage = mp.get("margin_usage")
    rows, reasons, dates = [], Reasons(), Reasons()
    count = {k: dict.fromkeys((x["id"] for x in cases[k]), 0) for k in cases}
    for code in codes:
        m, v = metrics.get(code), vinc.get(code)
        if m is None or v is None:
            continue
        f = Facts()
        fund = funds.at(code, key)
        q = fund["period"]
        for name, src, box in (
            ("cash", "cash_conv5", v), ("rec_gap", "rec_gap3", v), ("inv_gap", "inv_gap3", v), ("pledge", "pledge_pct", v),
            ("transfer", "transfer_pct", v), ("liq", "liq", v), ("mcap", "mcap", v), ("fcf_neg", "fcfYield", m),
        ):  # fmt: skip
            f.put(name, box["v"].get(src), box["why"].get(src, "資料不足"), day if name in ("liq", "mcap") else q)
        fundamentals_facts(f, fund)
        peers = R.peers_for(code, layers, peer_rows, fund["fy"], 5) if code in peer_rows else None
        f.put(
            "roic_peer",
            roic_vs_peers(fund["series"], (peers or {}).get("rows", []), code),
            "自己或同業的 ROIC 不足",
            fund["fy"] and f"{fund['fy']} 年報",
        )
        note_facts(f, note_rows.get(code, []), funds.accounts.get(code))
        f.put("rel_rank", _num(rank.get(code)), m["why"].get("rel12", "價格資料不足"), day)
        f.put("turnover", _num(surge.get(code)), "成交資料不足 240 日", day)
        f.put(
            "pe_rel",
            R.pe_rel(m["v"].get("pe"), m["v"].get("peMed5")),
            m["why"].get("peMed5") or m["why"].get("pe", "資料不足"),
            day,
        )
        use = _num(usage[code].iloc[-1]) if code in usage.columns else None
        f.put("margin_use", use / 100 if use is not None else None, "沒有融資資料", day)
        f.put(
            "capex_rel",
            _ratio(m["v"].get("capexRev"), m["v"].get("capexRevMed5")),
            m["why"].get("capexRevMed5") or m["why"].get("capexRev", "資料不足"),
            q,
        )
        f.put("rel_3m", _num(rel3.get(code)), "價格資料不足 60 日", day)
        got: dict[str, list[list[str]]] = {}
        for k in cases:
            res = {x["id"]: judge(x, f.v, f.na) for x in cases[k]}
            got[k] = [[i for i, r in res.items() if r], [i for i, r in res.items() if r is None]]
            for i in got[k][0]:
                count[k][i] += 1
        rows.append(
            [
                code,
                *got["warn"],
                *got["lean"],
                [None if f.v.get(s) is None else round(float(f.v[s]), 4) for s in signals],  # type: ignore[arg-type]
                {signals.index(s): reasons.id(t) for s, t in f.why.items()},
                [None if s not in f.asof else dates.id(f.asof[s]) for s in signals],
            ]
        )
    report = {"stocks": len(rows), "date": day, "on": count}
    if out is not None:
        write_json(
            out / "company" / "flags.json",
            {
                "date": day,
                "columns": ["code", "warn", "warnNa", "lean", "leanNa", "v", "why", "asof"],
                "signals": signals,
                "rows": rows,
                "reasons": reasons.texts,
                "asof": dates.texts,
                "count": count,
                "total": len(rows),
            },
        )
    log.info("公司研究警訊：%d 家；%s", len(rows), count)
    return report


def _num(v: Any) -> N:
    return float(v) if v is not None and np.isfinite(v) else None
