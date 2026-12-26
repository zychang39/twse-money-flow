"""個股檔（stocks/{代號}.json）與全市場清單的一列。

個股檔由很多區塊組成（籌碼、大戶、營收、事件…）。每個區塊各自計算：某一塊出錯，只有那一塊沿用前一版，其他照常。
沿用的陣列會依日期重新對齊（前一版的第一天、最後一天都跟今天不同）。
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from pipeline.derive import etf as etfmod
from pipeline.derive import fairvalue, fundamentals, scores, stockdetail
from pipeline.derive import momentum as momentummod
from pipeline.derive import quality as qualitymod
from pipeline.derive import sectors as sectormod
from pipeline.derive import trend as trendmod
from pipeline.derive.build import (
    ADJ_RECENT_DAYS,
    SCORE_COLUMNS,
    SUMMARY_COLUMNS,
    Panels,
    adjust_events_by_code,
    need,
    short_halt_for,
    stock_file,
    stock_metrics,
    summary_adj_events,
)
from pipeline.derive.dataset import Dataset, rows_of
from pipeline.derive.export import arr, clean, write_json
from pipeline.derive.modules import Runner

log = logging.getLogger(__name__)

FLAG_COLUMNS = ("flags", "new_flags", "new_flags_5d")
#: 個別股票整檔算不出來時沿用前一版；超過這個比例就不是個案，讓整次建置失敗
MAX_BROKEN = 0.02


@dataclass
class StockCtx:
    """逐檔計算要用的共用資料。值是 None 的表示準備階段失敗，用到它的區塊會沿用前一版。"""

    ds: Dataset
    p: Panels
    mp: Any
    sc: dict[str, pd.DataFrame]
    fv: dict[str, pd.DataFrame]
    since: str
    recent_from: str
    ev_by_code: dict[str, list[list[Any]]]
    fin: pd.DataFrame
    previous: Path | None = None
    flags: tuple[dict[str, Any], dict[str, Any], dict[str, Any]] | None = None
    qual: dict[str, Any] | None = None
    fin_rows: dict[str, Any] = field(default_factory=dict)
    directors: Any = None
    etf_holders: dict[str, Any] | None = None
    etf_summary: dict[str, Any] | None = None
    chip: dict[str, pd.DataFrame] | None = None
    holders: dict[str, pd.DataFrame] | None = None
    conf: dict[str, pd.DataFrame] | None = None
    attn: dict[str, Any] | None = None
    mom: Any = None
    sec_layers: Any = None
    sec_res: Any = None
    trend: Any = None
    prev_rows: dict[str, dict[str, Any]] = field(default_factory=dict)


@dataclass
class One:
    """一檔股票計算到一半的內容。"""

    code: str
    m: dict[str, Any]
    idx: list[str]
    mask: np.ndarray
    flags: list[dict[str, Any]]
    fair: dict[str, Any] | None = None
    dividends: list[dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class Block:
    """個股檔的一個區塊。keys：寫進個股檔的欄位；只有一個時 fn 回傳那個值，多個時回傳字典（沒有的欄位就不寫）。

    aligned：內容是跟 d（日期）對齊的陣列，沿用前一版時要重新對齊。
    """

    id: str
    label: str
    keys: tuple[str, ...]
    fn: Callable[[StockCtx, One], Any]
    aligned: bool = False


# ------------------------------------------------------------------ 各區塊
def _fair(c: StockCtx, s: One) -> Any:
    s.fair = fairvalue.fair_detail(c.fv, c.p.close, s.code)
    return s.fair


def _summary_text(c: StockCtx, s: One) -> Any:
    rev = {k: c.mp.last(k, s.code) for k in ("revenue_high_ratio", "revenue_yoy_3m", "revenue_growth_months")}
    return stockdetail.health_summary(s.code, s.m, s.flags, s.fair, rev)


def _dividends(c: StockCtx, s: One) -> Any:
    s.dividends = stockdetail.dividends_for(c.ds, s.code)
    return s.dividends


def _series(c: StockCtx, s: One) -> Any:
    keys = ("rs_percentile", "pe_percentile", "pb_percentile")
    return {k: arr(c.mp.get(k)[s.code].to_numpy()[s.mask], 2) for k in keys if k in c.mp.panels}


EXTRA_SERIES = (
    ("sbl", "sbl_balance", 1000),
    ("whale", "whale_pct", 1),
    ("whale400", "whale400_pct", 1),
    ("whale800", "whale800_pct", 1),
    ("qfii", "foreign_hold_pct", 1),
    ("dt", "daytrade_pct", 1),
)


def _extra_series(c: StockCtx, s: One) -> Any:
    out = {}
    for key, name, scale in EXTRA_SERIES:
        if name in c.mp.panels:
            v = c.mp.get(name)[s.code].to_numpy()
            if not np.isnan(v).all():
                out[key] = arr(v[s.mask] / scale, 2)
    return out


def _quality(c: StockCtx, s: One) -> Any:
    qual = need(c.qual, "生意體質")
    q = qual.get(s.code)
    # 盈餘配發率（當年除息的現金股利 ÷ 前一年度 EPS）、董監持股與設質
    qualitymod.attach_payout(q, c.fin_rows.get(s.code), s.dividends, c.p.dates[-1])
    qualitymod.attach_insiders(q, need(c.directors, "董監持股").get(s.code), c.p.shares.get(s.code))
    return q or {"status": "none"}


def _sectors(c: StockCtx, s: One) -> Any:
    return sectormod.stock_block(need(c.sec_res, "族群"), s.code, c.p.names)


def _similar(c: StockCtx, s: One) -> Any:
    return [[x, c.p.names.get(x, x), r] for x, r in need(c.sec_res, "族群").similar.get(s.code, [])]


def _trend(c: StockCtx, s: One) -> Any:
    fine = next(iter(need(c.sec_layers, "族群").fine_of.get(s.code) or []), None)
    return trendmod.trend_block(need(c.trend, "均線走勢"), s.code, need(c.sec_res, "族群"), fine)


BLOCKS: tuple[Block, ...] = (
    Block("scores", "個股分數明細", ("scores",), lambda c, s: scores.factor_detail(c.mp, c.sc, s.code)),
    Block("fair", "個股合理價", ("fair",), _fair),
    Block(
        "revenue",
        "個股月營收",
        ("revenue",),
        lambda c, s: stockdetail.revenue_table(rows_of(c.ds.revenue, s.code), s.code),
    ),
    Block("events", "個股近期事件", ("events",), lambda c, s: stockdetail.events_for(c.ds, s.code, c.since)),
    Block(
        "cost",
        "法人成本線",
        ("cost",),
        lambda c, s: stockdetail.cost_lines(c.p, s.code, s.idx) or None,
        aligned=True,
    ),
    Block("summary_text", "個股健檢摘要", ("summary_text",), _summary_text),
    Block("flags", "風險旗標", ("flags",), lambda c, s: s.flags),
    Block("dividends", "個股股利", ("dividends",), _dividends),
    Block("series", "個股百分位走勢", ("series",), _series, aligned=True),
    Block(
        "extra_series",
        "借券、大戶、外資持股走勢",
        tuple(k for k, _, _ in EXTRA_SERIES),
        _extra_series,
        aligned=True,
    ),
    Block(
        "quarters",
        "個股季財報",
        ("quarters",),
        lambda c, s: fundamentals.latest_table(c.fin, s.code),
    ),
    Block("quality", "生意體質", ("quality",), _quality),
    Block("short_halt", "停券資訊", ("short_halt",), lambda c, s: short_halt_for(c.ds, s.code)),
    Block("etf", "主動式 ETF 持股", ("etf_holders",), lambda c, s: need(c.etf_holders, "主動式 ETF").get(s.code)),
    Block("etf", "主動式 ETF 持股", ("etf",), lambda c, s: need(c.etf_summary, "主動式 ETF").get(s.code)),
    Block(
        "chip",
        "個股籌碼明細",
        ("chip",),
        lambda c, s: stockdetail.chip_block(c.p, c.mp, need(c.chip, "籌碼"), s.code, s.idx),
    ),
    Block(
        "holders", "集保持股分級", ("holders",), lambda c, s: stockdetail.holders_block(need(c.holders, "集保"), s.code)
    ),
    Block(
        "conferences",
        "法說會",
        ("conferences",),
        lambda c, s: stockdetail.conferences_for(need(c.conf, "法說會"), s.code, c.since),
    ),
    Block(
        "attn",
        "注意與處置",
        ("attn",),
        lambda c, s: stockdetail.attention_block(need(c.attn, "注意與處置"), s.code, c.p.dates),
    ),
    # stock 2026-10-03：報酬與全市場百分位、RS 20 日前、產業名次（需要橫斷面）
    Block("mom", "個股動能", ("mom",), lambda c, s: momentummod.mom_block(need(c.mom, "動能"), s.code)),
    # M1.2：官方產業 › 細產業 › 題材（名次、3 個月中位數、本股在族群內名次）；走勢相近 10 檔
    Block("sector_calc", "族群計算", ("sectors",), _sectors),
    Block("sector_calc", "族群計算", ("similar",), _similar),
    # M1.3：均線斜率、間距、排列、ATR、52 週、對 0050／細產業
    Block("trend", "均線走勢", ("trend",), _trend),
)


# ------------------------------------------------------------------ 逐檔
def realign(value: Any, prev_dates: list[str], idx: list[str]) -> Any:
    """前一版跟日期對齊的陣列（可包在字典裡）→ 對齊今天的日期；對不上的日子是空值。"""
    if isinstance(value, dict):
        return {k: realign(v, prev_dates, idx) for k, v in value.items()}
    if isinstance(value, list) and len(value) == len(prev_dates):
        at = dict(zip(prev_dates, value, strict=True))
        return [at.get(d) for d in idx]
    return None


def make_file(c: StockCtx, s: One, runner: Runner) -> dict[str, Any]:
    prev: dict[str, Any] | None = None
    extra: dict[str, Any] = {}
    broken: set[str] = set()
    for b in BLOCKS:
        try:
            got = b.fn(c, s)
        except Exception as exc:
            if b.id not in broken:
                broken.add(b.id)
                log.warning("%s 的%s算不出來：%s: %s", s.code, b.label, type(exc).__name__, exc)
                runner.fail(b.id, b.label, f"{s.code}：{type(exc).__name__}: {exc}")
            if prev is None:
                prev = runner.read_previous(f"stocks/{s.code}.json") or {}
            for k in b.keys:
                if k in prev:
                    extra[k] = realign(prev[k], prev.get("d") or [], s.idx) if b.aligned else prev[k]
                elif len(b.keys) == 1:
                    extra[k] = None
            continue
        if len(b.keys) == 1:
            extra[b.keys[0]] = got
        else:
            extra.update(got)
    # D-01：還原事件（日期、因子、類型），前端換算持倉的進場價、停損價、股數
    extra["adj_events"] = [e for e in c.ev_by_code.get(s.code, []) if s.idx and e[0] > s.idx[0]]
    return stock_file(c.p, s.code, s.m, extra)


def summary_row(c: StockCtx, code: str, m: dict[str, Any]) -> list[Any]:
    """補齊清單需要的欄位（分數、指標、旗標、還原事件），回傳 SUMMARY_COLUMNS 的一列。"""
    p, mp, sc = c.p, c.mp, c.sc
    prev = c.prev_rows.get(code) or {}
    for name in SUMMARY_COLUMNS:
        if name in m or name in ("code", "name", "market", "industry", "flags"):
            continue
        if name in SCORE_COLUMNS:
            m[name] = clean(sc[name][code].iloc[-1], 0)
        elif name == "fair_position":
            m[name] = clean(c.fv["position"][code].iloc[-1], 1)
        elif name == "roic_pct":
            m[name] = c.qual.get(code, {}).get("pct") if c.qual is not None else prev.get(name)
        else:
            m[name] = clean(mp.last(name, code), 2)
    if c.flags is None:
        for k in FLAG_COLUMNS:
            m[k] = prev.get(k) or []
    else:
        now, before, week = c.flags
        m["flags"] = now.get(code, [])
        prev_ids = {f["id"] for f in before.get(code, [])}
        m["new_flags"] = [f["id"] for f in m["flags"] if f["id"] not in prev_ids]
        week_ids = {f["id"] for f in week.get(code, [])}
        m["new_flags_5d"] = [f["id"] for f in m["flags"] if f["id"] not in week_ids]
    for cat in SCORE_COLUMNS:
        series = sc[cat][code]
        m[f"{cat}_chg"] = clean(series.iloc[-1] - series.iloc[-2], 0) if len(series) >= 2 else None
    comp = sc["composite"][code]
    m["composite_chg_5d"] = clean(comp.iloc[-1] - comp.iloc[-6], 0) if len(comp) >= 6 else None
    sbal = p.short_balance[code]
    m["short_change"] = clean(sbal.diff().iloc[-1] if len(sbal.dropna()) >= 2 else None, 0)
    m.update(
        {"code": code, "name": p.names.get(code), "market": p.markets.get(code), "industry": p.industries.get(code)}
    )
    m["adj_ev"] = summary_adj_events(c.ev_by_code.get(code, []), c.recent_from)
    return [clean(m.get(col)) for col in SUMMARY_COLUMNS]


def write_stocks(c: StockCtx, codes: list[str], out: Path) -> dict[str, Any]:
    """寫出 codes 的個股檔；回傳清單的列、這一批裡失敗的區塊。在子行程執行，所以失敗用回傳值帶回去。"""
    local = Runner(out, c.previous, workers=1)
    rows: list[list[Any]] = []
    broken: list[str] = []
    for code in codes:
        try:
            m = stock_metrics(c.p, code)
            if not m:
                continue
            row = summary_row(c, code, m)
            mask = c.p.close[code].notna().to_numpy()  # 有收盤價的日子
            idx = [d for d, ok in zip(c.p.dates, mask, strict=True) if ok]
            write_json(out / "stocks" / f"{code}.json", make_file(c, One(code, m, idx, mask, m["flags"]), local))
            rows.append(row)
        except Exception as exc:
            log.exception("個股 %s 算不出來", code)
            broken.append(code)
            old, prev = local.read_previous(f"stocks/{code}.json"), c.prev_rows.get(code)
            if old is not None and prev is not None:
                write_json(out / "stocks" / f"{code}.json", old)
                rows.append([prev.get(col) for col in SUMMARY_COLUMNS])
            local.fail("stock_files", "部分個股", f"{code}：{type(exc).__name__}: {exc}")
    return {"rows": rows, "failed": local.failed, "broken": broken}


def split(codes: list[str], parts: int) -> list[list[str]]:
    """分成幾批（交錯分配：上市與上櫃、有無資料的股票平均分散）。"""
    return [codes[i::parts] for i in range(parts) if codes[i::parts]]


def make_ctx(
    ds: Dataset,
    p: Panels,
    mp: Any,
    sc: dict[str, pd.DataFrame],
    fv: dict[str, pd.DataFrame],
    active: list[str],
    r: Runner,
) -> StockCtx:
    """逐檔計算的共用資料；每一項各自準備，失敗的那一項之後沿用前一版。"""
    from pipeline.derive import flags as flagmod

    fin = ds.table("financials")
    c = StockCtx(
        ds=ds,
        p=p,
        mp=mp,
        sc=sc,
        fv=fv,
        since=p.dates[max(0, len(p.dates) - 260)],
        recent_from=p.dates[max(0, len(p.dates) - ADJ_RECENT_DAYS)],
        ev_by_code=adjust_events_by_code(p.events),
        fin=fin,
        previous=r.previous,
    )

    def quality() -> dict[str, Any]:
        c.fin_rows = qualitymod.rows_by_code(fin, ds.table("fin_detail"))
        c.directors = qualitymod.directors_by_code(ds.table("directors"))
        return qualitymod.build(fin, p.codes, c.fin_rows)

    c.qual = r.prep("quality", "生意體質", quality)

    def build_flags() -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
        at = {n: flagmod.build_flags(ds, p, mp, at=-n, quality=c.qual or {}) for n in (2, 6) if len(p.dates) >= n}
        return flagmod.build_flags(ds, p, mp, quality=c.qual or {}), at.get(2, {}), at.get(6, {})

    c.flags = r.prep("flags", "風險旗標", build_flags)

    def etf() -> dict[str, Any]:
        # 2026-10-09：持股含海外（foreign）；個股頁、跨檔排行只看台股，詳細頁用完整持股
        held = etfmod.domestic(ds.table("etf_holdings"))
        c.etf_holders = etfmod.holders_by_stock(etfmod.holdings_changes(held), p.names)
        # SPEC §5.8／§7：個股頁「主動式 ETF」一列（持有檔數｜近 5 日淨變動金額｜佔 20 日均成交額 %）
        return etfmod.stock_summary(held, p)

    c.etf_summary = r.prep("etf", "主動式 ETF 持股", etf)
    c.chip = r.prep("chip", "個股籌碼明細", lambda: stockdetail.chip_sources(ds))
    c.holders = r.prep("holders", "集保持股分級", lambda: stockdetail.holder_sources(ds))
    c.conf = r.prep("conferences", "法說會", lambda: stockdetail.conference_sources(ds))
    c.attn = r.prep("attn", "注意與處置", lambda: stockdetail.attention_sources(ds))
    c.mom = r.prep("mom", "個股動能", lambda: momentummod.build_context(p, mp))

    def sectors() -> Any:
        c.sec_layers = sectormod.build_layers(active, p.names, p.industries)
        return sectormod.compute(p, c.sec_layers, need(c.mom, "動能").rs_now)

    # M1.2／M1.3：族群三層、走勢相近、個股衍生指標
    c.sec_res = r.prep("sector_calc", "族群計算", sectors)
    c.trend = r.prep("trend", "均線走勢", lambda: trendmod.build_context(p))
    prev = r.read_previous("summary.json") or {}
    cols = prev.get("columns") or []
    c.prev_rows = {str(row[0]): dict(zip(cols, row, strict=False)) for row in prev.get("rows") or [] if row}
    return c
