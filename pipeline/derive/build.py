"""組裝全市場面板並輸出 summary.json 與個股檔。"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np
import pandas as pd

from pipeline.core import config
from pipeline.core.normalize import is_common_stock
from pipeline.derive import adjust
from pipeline.derive import indicators as ind
from pipeline.derive.dataset import Dataset, industry_map, pivot, rows_of, shares_outstanding
from pipeline.derive.export import arr, clean, is_listed_security, text_or_none, write_json
from pipeline.derive.modules import Module, Runner

if TYPE_CHECKING:
    from pipeline.derive.stocks import StockCtx

log = logging.getLogger(__name__)


@dataclass
class Panels:
    dates: list[str]
    codes: list[str]
    names: dict[str, str]
    markets: dict[str, str]
    industries: dict[str, str]
    shares: dict[str, float]
    open: pd.DataFrame
    high: pd.DataFrame
    low: pd.DataFrame
    close: pd.DataFrame
    volume: pd.DataFrame
    value: pd.DataFrame
    change: pd.DataFrame
    af: pd.DataFrame
    foreign_net: pd.DataFrame
    trust_net: pd.DataFrame
    dealer_net: pd.DataFrame
    total_net: pd.DataFrame
    margin_balance: pd.DataFrame
    margin_limit: pd.DataFrame
    short_balance: pd.DataFrame
    pe: pd.DataFrame
    pb: pd.DataFrame
    dy: pd.DataFrame
    extra: dict[str, pd.DataFrame] = field(default_factory=dict)
    events: pd.DataFrame = field(default_factory=pd.DataFrame)

    # 還原價、均價用到的地方很多（族群指數每組都用），只算一次；面板建好後不再改內容
    @cached_property
    def adj_close(self) -> pd.DataFrame:
        return self.close * self.af

    @cached_property
    def adj_open(self) -> pd.DataFrame:
        return self.open * self.af

    @cached_property
    def avg_price(self) -> pd.DataFrame:
        return (self.value / self.volume).where(self.volume > 0)


def build_panels(ds: Dataset) -> Panels:
    dates = ds.dates
    q = ds.quotes[ds.quotes["code"].map(is_listed_security)]
    codes = sorted(q["code"].unique().tolist())
    last = q.sort_values("date").drop_duplicates("code", keep="last")
    names = dict(zip(last["code"], last["name"], strict=True))
    markets = dict(zip(last["code"], last["market"], strict=True))

    def p(df: pd.DataFrame, col: str) -> pd.DataFrame:
        wide = pivot(df, col, dates)
        return wide.reindex(columns=codes) if not wide.empty else pd.DataFrame(np.nan, index=dates, columns=codes)

    close = p(q, "close")
    open_ = p(q, "open")
    change = p(q, "change")
    events = adjust.all_events(close, open_, change, *adjust.tag_official(ds))
    panels = Panels(
        dates=dates,
        codes=codes,
        names=names,
        markets=markets,
        industries=industry_map(ds),
        shares=shares_outstanding(ds),
        open=open_,
        high=p(q, "high"),
        low=p(q, "low"),
        close=close,
        volume=p(q, "volume"),
        value=p(q, "value"),
        change=change,
        af=ind.adjustment_table(dates, codes, events),
        foreign_net=p(ds.insti, "foreign_net"),
        trust_net=p(ds.insti, "trust_net"),
        dealer_net=p(ds.insti, "dealer_net"),
        total_net=p(ds.insti, "total_net"),
        margin_balance=p(ds.margin, "margin_balance"),
        margin_limit=p(ds.margin, "margin_limit"),
        short_balance=p(ds.margin, "short_balance"),
        pe=p(ds.valuation, "pe"),
        pb=p(ds.valuation, "pb"),
        dy=p(ds.valuation, "dividend_yield"),
    )
    panels.events = events
    return panels


def _last_valid(s: pd.Series) -> float | None:
    s = s.dropna()
    return float(s.iloc[-1]) if len(s) else None


def _sum_last(s: pd.Series, n: int) -> float | None:
    tail = s.iloc[-n:]
    return float(tail.sum()) if tail.notna().any() else None


def _f(v: Any) -> float | None:
    """轉成 float；None／NaN → None。"""
    if v is None:
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if x == x else None


def _div(a: float | None, b: float | None, scale: float = 1.0) -> float | None:
    return a / b * scale if a is not None and b else None


def stock_metrics(p: Panels, code: str) -> dict[str, Any]:
    """單檔最新一日的基本指標（行情、法人、信用、估值）。"""
    c = p.close[code]
    last_i = c.last_valid_index()
    if last_i is None:
        return {}
    close = float(c[last_i])
    market_last = p.dates[-1]
    # U-02：最新交易日沒有收盤價時，不把舊的漲跌當成「今日」。
    # 行情表有這檔但沒有成交 → no_trade；行情表完全沒有這檔（暫停交易、停牌）→ halted
    trade_status = None
    if last_i != market_last:
        listed_today = pd.notna(p.volume[code].get(market_last)) or pd.notna(p.open[code].get(market_last))
        trade_status = "no_trade" if listed_today else "halted"
    chg = _f(p.change[code].get(last_i)) if trade_status is None else None
    prev_close = close - chg if chg is not None else None
    vol = _f(p.volume[code].get(market_last if trade_status else last_i))
    val = _f(p.value[code].get(market_last if trade_status else last_i))
    mb = p.margin_balance[code]
    fn5 = _sum_last(p.foreign_net[code], 5)
    tn5 = _sum_last(p.trust_net[code], 5)
    avg20 = _f(p.value[code].iloc[-21:-1].mean())
    # 量比（stock 2026-10-03）：當日成交股數 ÷ 前 20 個市場交易日平均成交股數（分母不含當日；有成交的日子 ≥ 10 才計算）
    prior = p.volume[code].iloc[-21:-1]
    vol20 = _f(prior.mean()) if int(prior.notna().sum()) >= 10 else None
    return {
        "date": last_i,
        "last_trade_date": last_i if trade_status else None,
        "trade_status": trade_status,
        "close": close,
        "change": clean(chg),
        "change_pct": clean(_div(chg, prev_close, 100), 2),
        "volume_lots": clean(_div(vol, 1000), 0),
        "value_million": clean(_div(val, 1e6), 1),
        "foreign_net_lots": clean((_last_valid(p.foreign_net[code].loc[:last_i]) or 0) / 1000, 0),
        "trust_net_lots": clean((_last_valid(p.trust_net[code].loc[:last_i]) or 0) / 1000, 0),
        "dealer_net_lots": clean((_last_valid(p.dealer_net[code].loc[:last_i]) or 0) / 1000, 0),
        "foreign_streak": ind.streak_last(p.foreign_net[code].to_numpy(dtype=float)),
        "trust_streak": ind.streak_last(p.trust_net[code].to_numpy(dtype=float)),
        "foreign_net_5d": clean(_div(fn5, 1000), 0),
        "trust_net_5d": clean(_div(tn5, 1000), 0),
        "margin_balance": clean(_last_valid(mb)),
        # 2026-10-02 健檢：信用資料晚一天時最後一列是 NaN，改用最後兩筆有值的差
        "margin_change": clean(mb.dropna().diff().iloc[-1] if len(mb.dropna()) >= 2 else None, 0),
        "short_balance": clean(_last_valid(p.short_balance[code])),
        "pe": clean(p.pe[code].get(last_i), 2),
        "pb": clean(p.pb[code].get(last_i), 2),
        "dividend_yield": clean(p.dy[code].get(last_i), 2),
        "volume_ratio_20": clean(_div(val, avg20), 2),
        "vol_ratio": clean(_div(vol, vol20), 2),
        "vol20_lots": clean(_div(vol20, 1000), 0),
    }


def stock_file(p: Panels, code: str, metrics: dict[str, Any], extra: dict[str, Any]) -> dict[str, Any]:
    c = p.close[code]
    mask = c.notna().to_numpy()
    idx = [d for d, ok in zip(p.dates, mask, strict=True) if ok]

    def col(frame: pd.DataFrame, scale: float = 1.0, digits: int = 2) -> list[Any]:
        return arr(frame[code].to_numpy()[mask] / scale, digits)

    return {
        "code": code,
        "name": p.names.get(code, code),
        "market": p.markets.get(code),
        "industry": p.industries.get(code),
        "shares": clean(p.shares.get(code)),
        "d": idx,
        "o": col(p.open),
        "h": col(p.high),
        "l": col(p.low),
        "c": col(p.close),
        "v": col(p.volume, 1000, 0),
        "val": col(p.value, 1e6, 1),
        "af": col(p.af, 1, 6),
        "fn": col(p.foreign_net, 1000, 0),
        "tn": col(p.trust_net, 1000, 0),
        "dn": col(p.dealer_net, 1000, 0),
        "mb": col(p.margin_balance, 1, 0),
        "sb": col(p.short_balance, 1, 0),
        "pe": col(p.pe),
        "pb": col(p.pb),
        "dy": col(p.dy),
        "metrics": metrics,
        **extra,
    }


BASE_COLUMNS = [
    "code",
    "name",
    "market",
    "industry",
    "close",
    "change",
    "change_pct",
    "volume_lots",
    "value_million",
    "foreign_net_lots",
    "trust_net_lots",
    "dealer_net_lots",
    "foreign_streak",
    "trust_streak",
    "foreign_net_5d",
    "trust_net_5d",
    "margin_balance",
    "margin_change",
    "short_balance",
    "pe",
    "pb",
    "dividend_yield",
    "last_trade_date",
    "trade_status",
    "adj_ev",
]
SCORE_COLUMNS = ["composite", "chip", "momentum", "fundamental", "valuation"]


def summary_columns() -> list[str]:
    fields = list(config.load("screener")["fields"].keys())
    extra = [f for f in fields if f not in BASE_COLUMNS and f not in SCORE_COLUMNS]
    return [
        *BASE_COLUMNS,
        *SCORE_COLUMNS,
        *extra,
        "margin_usage",
        "turnover",
        "price_change_5d",
        "fair_position",
        # 生意體質：標準化 ROIC 的全市場百分位（跨產業，只供參考；2026-12 拿掉 biz_type）
        "roic_pct",
        *[f"{c}_chg" for c in SCORE_COLUMNS],
        "short_change",
        "vol_ratio",
        "vol20_lots",
        "composite_chg_5d",
        "new_flags_5d",
        "new_flags",
        "flags",
    ]


SUMMARY_COLUMNS = summary_columns()


def short_halt_for(ds: Dataset, code: str) -> dict[str, Any] | None:
    sh = ds.table("short_halt")
    if sh.empty:
        return None
    hit = rows_of(sh, code)
    if hit.empty:
        return None
    r = hit.iloc[0]
    return {
        "last_cover_date": text_or_none(r.get("last_cover_date")),
        "end": text_or_none(r.get("end")),
        "reason": text_or_none(r.get("reason")),
    }


# summary 的 adj_ev 只放最近這麼多個交易日內的還原事件（快照比較、持股警示用；更早的由個股檔的 adj_events 提供）
ADJ_RECENT_DAYS = 120


def adjust_events_by_code(events: pd.DataFrame) -> dict[str, list[list[Any]]]:
    """還原事件依代號分組：[[日期, 因子, 類型], …]（日期由舊到新）。類型：dividend、capreduce、split、inferred。"""
    if events.empty:
        return {}
    out: dict[str, list[list[Any]]] = {}
    ev = events.sort_values("date")
    kinds = ev["kind"] if "kind" in ev.columns else pd.Series("official", index=ev.index)
    for d, c, f, k in zip(ev["date"], ev["code"], ev["factor"], kinds, strict=True):
        out.setdefault(str(c), []).append([str(d), round(float(f), 6), str(k)])
    return out


def summary_adj_events(code_ev: list[list[Any]], since: str) -> list[list[Any]] | None:
    """summary 的精簡版還原事件（只給「自上次查看」的快照比較用；持股換算一律讀個股檔的完整 adj_events）。

    分割、減資等結構性事件全部保留；除權息只保留跌幅 ≥ 顯著門檻一半（預設 1.5%）的——較小的股利
    不會讓「自上次漲跌 ≥ 3%」誤判。除權息寫成 [日期, 因子]、其他寫成 [日期, 因子, 類型]，減少 summary 大小。
    """
    half = float(config.ui()["significance"]["price_pct"]) / 200
    out: list[list[Any]] = []
    for d, f, k in code_ev:
        if d <= since:
            continue
        if k != "dividend":
            out.append([d, round(float(f), 4), k])
        elif f < 1 - half:
            out.append([d, round(float(f), 4)])
    return out or None


def prepare_research(ds: Dataset, p: Panels) -> dict[str, Any]:
    """研究流程第一階段的共用部分：各檔的科目表（fin_detail＋彙總表）與特徵籃子。失敗只記錄，不影響其他輸出。"""
    from pipeline.derive import attribution, research

    ctx: dict[str, Any] = {}
    try:
        std = research.standard_cfg()
        tw = dict((attribution.demo_settings() if ds.manifest.get("demo") else attribution.settings())["tailwind"])
        ctx["funds"] = research.FundCache(
            research.accounts_by_code(ds.table("fin_detail"), ds.table("financials")), research.roic_rule(std), std
        )
        listing: dict[str, str] = {}
        if not ds.company.empty and "listing_date" in ds.company.columns:
            listing = {
                str(c): str(d)
                for c, d in zip(ds.company["code"], ds.company["listing_date"], strict=True)
                if isinstance(d, str) and d
            }
        ctx["listing"] = listing
        ctx["basket_rules"] = dict(tw["basket"].get("rules") or {})
        ctx["baskets"] = research.build_baskets(
            p, ctx["funds"], listing, tw["basket"], int(tw.get("snapshots", 13)), int(std["price_stale_days"])
        )
    except Exception as exc:
        log.exception("研究流程（科目表、特徵籃子）失敗")
        ctx["error"] = f"{type(exc).__name__}: {exc}"[:300]
    return ctx


def full_pe(ds: Dataset, p: Panels) -> pd.DataFrame | None:
    """完整歷史的每日本益比（交易日 × 代號；近 6 年）。本益比自身 5 年中位數要用它：衍生計算視窗只有約 4.5 年，
    history.trim_window 截斷前留了一份（valuation_full）。沒有被截斷（資料比視窗短）→ None，呼叫端用面板的本益比。"""
    from pipeline.derive.dataset import pivot

    full = ds.table("valuation_full")
    if full.empty or "pe" not in full.columns:
        return None
    start = str((pd.Timestamp(p.dates[-1]) - pd.DateOffset(years=6)).date())
    return pivot(full[full["date"] >= start], "pe")


def build_research(
    ds: Dataset, p: Panels, layers: Any, out: Path, ctx: dict[str, Any], codes: list[str] | None
) -> dict[str, Any]:
    """研究流程第一階段（research/metrics.json、research/{代號}.json）。失敗只記錄，不影響其他輸出。"""
    from pipeline.derive import research
    from pipeline.derive.extras import TAIEX_TR, index_series

    try:
        pe_full = full_pe(ds, p)
        return research.build(
            p=p,
            detail=ds.table("fin_detail"),
            fin=ds.table("financials"),
            market=index_series(ds, TAIEX_TR, p.dates),
            layers=layers,
            out=out,
            codes=codes,
            listing=ctx.get("listing"),
            pe_full=pe_full,
            wind=ctx.get("wind"),
            baskets=ctx.get("baskets"),
            funds=ctx.get("funds"),
            keep=ctx.setdefault("keep", {}),
        )
    except Exception as exc:
        log.exception("研究流程輸出失敗")
        return {"error": f"{type(exc).__name__}: {exc}"[:300]}


def build_vincent(ds: Dataset, p: Panels, out: Path, ctx: dict[str, Any], codes: list[str]) -> dict[str, Any]:
    """Vincent 選股（vincent/screen.json、vincent/{代號}.json；2026-12）。失敗只記錄，不影響其他輸出。"""
    from pipeline.derive import quality as qualitymod
    from pipeline.derive import stockdetail, vincent

    try:
        funds = ctx.get("funds")
        if funds is None:
            return {"error": ctx.get("error") or "沒有財報科目表"}
        ex = ds.exright
        with_cash = set(ex["code"].astype(str)) if not ex.empty else set()
        dividends = {c: stockdetail.dividends_for(ds, c) for c in p.codes if is_common_stock(c) and c in with_cash}
        return vincent.build(
            p=p,
            funds=funds,
            dividends=dividends,
            directors=qualitymod.directors_by_code(ds.table("directors")),
            transfers=ds.table("insider_hist"),
            out=out,
            codes=codes,
            keep=ctx.setdefault("keep", {}),
        )
    except Exception as exc:
        log.exception("Vincent 選股輸出失敗")
        return {"error": f"{type(exc).__name__}: {exc}"[:300]}


def build_attribution(
    ds: Dataset,
    p: Panels,
    fine_of: dict[str, list[str]],
    out: Path,
    research_ctx: dict[str, Any] | None = None,
    stocks: bool = True,
    roe: pd.DataFrame | None = None,
) -> dict[str, Any]:
    """風向與報酬拆解（attribution/*.json）。roe：已經算好的 ROE 面板（沒有就從季財報算）。失敗寫在回傳值的 error。"""
    from pipeline.derive import attribution, fundamentals
    from pipeline.derive.extras import TAIEX_TR, index_series

    try:
        fin = ds.table("financials")
        ctx = research_ctx if research_ctx is not None else {}
        baskets = ctx.get("baskets")
        wind: dict[str, Any] = {}
        ctx["wind"] = wind
        if roe is None and not fin.empty:
            roe = fundamentals.fundamental_panels(fin, p.dates, p.codes).get("roe")
        return attribution.build(
            adj=p.adj_close,
            close=p.close,
            value=p.value,
            shares=p.shares,
            pb=p.pb,
            roe=roe if roe is not None else pd.DataFrame(np.nan, index=p.dates, columns=p.codes),
            market=index_series(ds, TAIEX_TR, p.dates),
            industries=p.industries,
            fine_of=fine_of,
            out=out,
            cfg=attribution.demo_settings() if ds.manifest.get("demo") else None,
            index=ds.index,
            holdings=ds.table("style_etf_holdings"),
            markets=p.markets,
            names=p.names,
            rf_rates=ds.table("cbc_rates"),
            baskets=baskets.for_tailwind(ctx.get("basket_rules") or {}) if baskets is not None else None,
            extras=wind,
            stocks=stocks,
        )
    except Exception as exc:  # 新功能失敗不擋部署（執行紀錄看得到）
        log.exception("報酬拆解失敗")
        return {"error": f"{type(exc).__name__}: {exc}"[:300]}


def build_esb(ds: Dataset, p: Panels, cols: list[str], out: Path) -> dict[str, Any]:
    """興櫃股票（另外輸出 esb.json 與個股檔，不進上市櫃的面板）。失敗只記錄，不影響其他輸出。"""
    from pipeline.derive import esb

    try:
        return esb.build(ds, p.dates, set(p.codes), cols, out)
    except Exception as exc:
        log.exception("興櫃輸出失敗")
        return {"error": f"{type(exc).__name__}: {exc}"[:300]}


def inactive_list(ds: Dataset, p: Panels, active: set[str], last_date: str) -> dict[str, Any]:
    """U-01：近 20 個交易日沒有成交、因此沒有個股檔的證券（下市、長期停牌）。

    輸出最小資料（名稱、市場、最後交易日、是否仍在上市櫃公司清單），讓持股／自選與個股頁
    能說明原因，而不是無聲消失或露出 HTTP 404。
    """
    listed: set[str] | None = None
    if not ds.company.empty and "code" in ds.company.columns:
        listed = set(ds.company["code"].astype(str))
    rows = []
    for code in p.codes:
        if code in active:
            continue
        last = p.close[code].last_valid_index()
        rows.append(
            {
                "code": code,
                "name": p.names.get(code, code),
                "market": p.markets.get(code),
                "last_trade_date": last,
                "status": "halted" if listed is not None and code in listed else "inactive",
            }
        )
    return {"date": last_date, "rows": rows}


def build_all(ds: Dataset, out: Path, runner: Runner, full_quotes: pd.DataFrame | None = None) -> dict[str, Any]:
    """衍生計算（截到最近一段的資料）：先準備共用面板，再把每個輸出交給 runner 同時算。

    full_quotes：截斷前的完整收盤行情（長歷史檔用）。回傳執行紀錄；"meta" 是要併進 meta.json 的欄位。
    """
    from pipeline.derive import fairvalue, metrics, scores
    from pipeline.derive.advanced_panels import advanced_panels
    from pipeline.derive.lists import build_lists
    from pipeline.derive.stocks import make_ctx

    # ---- 共用面板：失敗就整個不部署（全站的數字都從這裡來）
    p = build_panels(ds)
    runner.mark("行情面板")
    last_date = p.dates[-1]
    # 合理價（逐日），供估值因子使用
    divs = fairvalue.dividend_panel(ds.exright, p.dates, p.codes)
    fv = fairvalue.fair_value_panels(p.close, p.pe, p.pb, divs)
    runner.mark("合理價")
    adv = advanced_panels(ds, p)
    runner.mark("進階面板")
    mp = metrics.build_metrics(p, ds.revenue, {"fair_value_position": fv["position"], **adv})
    runner.mark("指標")
    sc = scores.compute_scores(mp)
    runner.mark("分數")
    active = [c for c in p.codes if pd.notna(p.close[c].iloc[-20:]).any()]  # 近 20 日有交易
    ctx = make_ctx(ds, p, mp, sc, fv, active, runner)
    runner.mark("個股共用資料")

    # ---- 各模組同時算（個股檔分批；花時間的排前面）
    batches, other = output_modules(ctx, active, full_quotes)
    runner.run([*batches, *other])
    runner.mark("各模組")

    rows = collect_rows(runner, [m.id for m in batches], active)
    write_json(out / "summary.json", {"date": last_date, "columns": SUMMARY_COLUMNS, "rows": rows})
    write_json(out / "inactive.json", inactive_list(ds, p, set(active), last_date))
    write_json(out / "lists.json", build_lists(SUMMARY_COLUMNS, rows, last_date))
    return {"stocks": len(rows), "dates": len(p.dates), "meta": build_meta(ds, p, runner, len(rows))}


def collect_rows(runner: Runner, ids: list[str], active: list[str]) -> list[list[Any]]:
    """各批個股的清單列依原本的順序接起來；太多檔算不出來就讓建置失敗（不是個案，保留整個前一版）。"""
    from pipeline.derive.stocks import MAX_BROKEN

    rows: dict[str, list[Any]] = {}
    broken: list[str] = []
    for i in ids:
        rep = runner.reports.pop(i, None)
        if rep is None:
            err = next((m["error"] for m in runner.failed if m["id"] == i), "")
            raise RuntimeError(f"個股檔算不出來：{err}")
        rows.update({str(r[0]): r for r in rep["rows"]})
        broken += rep["broken"]
        for f in rep["failed"]:
            runner.adopt(f)
    if len(broken) > max(3, len(active) * MAX_BROKEN):
        raise RuntimeError(f"{len(broken)} 檔個股算不出來（{'、'.join(broken[:5])}…）")
    return [rows[c] for c in active if c in rows]


def build_meta(ds: Dataset, p: Panels, runner: Runner, stocks: int) -> dict[str, Any]:
    """meta.json 裡跟著各模組走的欄位；模組失敗時沿用前一版的值。"""
    from pipeline.derive.signals import weekly_asof

    inferred = p.events[p.events["source"] == "inferred"] if not p.events.empty else p.events
    meta: dict[str, Any] = {
        "stocks": stocks,
        "adjust_events": len(p.events),
        "adjust_inferred": [
            {"date": d, "code": c, "name": p.names.get(c, c), "factor": round(float(f), 4)}
            for d, c, f in zip(
                inferred.get("date", []), inferred.get("code", []), inferred.get("factor", []), strict=True
            )
        ],
        # S2：週資料（集保大戶）的資料基準日與公布日，選股頁在條件含這些欄位時顯示
        "weekly": weekly_asof(ds),
    }

    def pick(module_id: str, keys: tuple[str, ...]) -> dict[str, Any] | None:
        rep = runner.reports.get(module_id) or {}
        return {k: rep.get(k) for k in keys} if rep.get("stocks") else None

    # 前端有這些欄位才讀對應的檔案（避免 404）；coverage＝每個指標有數字的檔數（資料健康頁用）
    esb = runner.reports.get("esb") or {}
    for key, value in (
        ("esb", esb if esb.get("stocks") else None),
        ("research", pick("research", ("stocks", "date", "total", "coverage", "basket_date"))),
        ("vincent", pick("vincent", ("stocks", "date", "total", "coverage"))),
    ):
        got = runner.meta_or_previous(key, key, value)
        if got:
            meta[key] = got
    return meta


def output_modules(
    c: StockCtx, active: list[str], full_quotes: pd.DataFrame | None
) -> tuple[list[Module], list[Module | list[Module]]]:
    """每個輸出檔屬於哪個模組。回傳（個股檔的各批，其他模組；清單＝同一個行程依序做，後面的要用前面的結果）。"""
    from pipeline.derive import etf, extras, history, margin, signals, whaleflow
    from pipeline.derive import flags as flagmod
    from pipeline.derive import sectors as sectormod
    from pipeline.derive.stocks import split, write_stocks

    ds, p, mp, sc = c.ds, c.p, c.mp, c.sc
    listed = set(p.codes)
    commons = [x for x in active if x in listed]
    research_ctx: dict[str, Any] = {}

    def not_esb(rel: str) -> bool:
        return rel.startswith("stocks/") and (rel.endswith(".hist.json") or Path(rel).stem in listed)

    def stock_batch(codes: list[str]) -> Callable[[Path], dict[str, Any]]:
        return lambda out: write_stocks(c, codes, out)

    def sectors(out: Path) -> dict[str, Any]:
        return sectormod.write_outputs(p, need(c.sec_res, "族群計算"), out)

    def whales(out: Path) -> dict[str, Any]:
        return whaleflow.write_output(p, ds.table("tdcc"), need(c.sec_layers, "族群計算"), out)

    def attribution(out: Path) -> dict[str, Any]:
        research_ctx.update(prepare_research(ds, p))
        return build_attribution(
            ds, p, need(c.sec_layers, "族群計算").fine_of, out, research_ctx, roe=mp.panels.get("roe")
        )

    def research(out: Path) -> dict[str, Any]:
        return build_research(ds, p, need(c.sec_layers, "族群計算"), out, research_ctx, commons)

    def vincent(out: Path) -> dict[str, Any]:
        return build_vincent(ds, p, out, research_ctx, commons)

    def company(out: Path) -> dict[str, Any]:
        from pipeline.derive import company as companymod
        from pipeline.derive.extras import TAIEX_TR, index_series

        return companymod.build(
            p=p,
            mp=mp,
            funds=need(research_ctx.get("funds"), "財報科目表"),
            keep=need(research_ctx.get("keep"), "研究流程與 Vincent 選股的指標"),
            notes=ds.table("fin_notes"),
            market=index_series(ds, TAIEX_TR, p.dates),
            layers=need(c.sec_layers, "族群計算"),
            out=out,
            codes=[x for x in commons if is_common_stock(x)],
        )

    def latest(out: Path) -> dict[str, Any]:
        from pipeline.derive import fundamentals
        from pipeline.derive import latest as latestmod

        return latestmod.build(
            revenue=ds.revenue,
            quarterly=fundamentals.quarterly(c.fin) if not c.fin.empty else c.fin,
            codes=[x for x in commons if is_common_stock(x)],
            date=p.dates[-1],
            out=out,
        )

    def shortlist(out: Path) -> dict[str, Any]:
        from pipeline.derive import shortlist as shortmod

        wind = research_ctx.get("wind") or {}
        return shortmod.build(
            tailwind=wind.get("tailwind"),
            tags=wind.get("tags") or [],
            keep=need(research_ctx.get("keep"), "研究流程與 Vincent 選股的指標"),
            out=out,
            previous=c.previous,
        )

    def disposition(out: Path) -> dict[str, Any]:
        write_json(out / "disposition.json", flagmod.disposition_watchlist(ds, p))
        return {}

    def long_history(out: Path) -> dict[str, Any]:
        return history.write_long_history(full_quotes if full_quotes is not None else pd.DataFrame(), ds, out, active)

    def quiet(fn: Callable[[Path], Any]) -> Callable[[Path], dict[str, Any]]:
        """回傳值不是摘要的函式。"""

        def run(out: Path) -> dict[str, Any]:
            fn(out)
            return {}

        return run

    batches = [
        Module(f"stocks-{i}", "個股檔", stock_batch(codes), ("stocks/*.json",))
        for i, codes in enumerate(split(active, 8))
    ]
    other: list[Module | list[Module]] = [
        # 風向檢查的結果（research_ctx["wind"]）給研究流程用；科目表給 Vincent 選股用
        [
            Module("attribution", "風向與報酬拆解", attribution, ("attribution/*.json",)),
            Module("research", "研究流程（ROIC、排名）", research, ("research/*.json",)),
            Module("vincent", "Vincent 選股", vincent, ("vincent/*.json",)),
            Module("company", "公司研究的警訊", company, ("company/flags.json",)),
            Module("shortlist", "公司研究的名單", shortlist, ("company/shortlist.json",)),
        ],
        Module("backtests", "選股組合回測", lambda o: extras.preset_backtests(ds, p, mp, sc, o), ("backtests/*.json",)),
        Module("custom", "自訂條件回測資料", lambda o: extras.custom_panel(ds, p, mp, sc, o), ("bt/*",)),
        Module("history", "長期走勢", long_history, ("stocks/*.hist.json",)),
        Module(
            "market",
            "市場與主動式 ETF",
            quiet(lambda o: extras.market_file(ds, p, mp, o)),
            ("market.json", "etf_flows.json"),
        ),
        Module("kbar", "個股分鐘走勢", lambda o: extras.kbar_files(ds, p, o), ("intraday/*",)),
        Module("sectors", "族群輪動", sectors, ("sectors.json", "sectors/*.json")),
        Module("whaleflow", "族群大戶流向", whales, ("sector_flows.json",)),
        Module(
            "esb",
            "興櫃股票",
            lambda o: build_esb(ds, p, SUMMARY_COLUMNS, o),
            ("esb.json", "stocks/*.json"),
            keep=not_esb,
        ),
        Module(
            "signals",
            "訊號追蹤",
            lambda o: signals.tracking_signals(ds, p, mp, sc, o),
            ("signals.json", "signals_px.json"),
        ),
        Module("screen_days", "選股新觸發", lambda o: signals.screen_days(ds, p, mp, sc, o), ("screen_days*.json",)),
        Module("margin", "融資增減", lambda o: margin.build(ds.store, o), ("margin/*.json",)),
        Module(
            "etf_detail",
            "主動式 ETF 詳細頁",
            lambda o: {"etf_details": etf.write_details(ds.table("etf_holdings"), p, o)},
            ("etf/*.json",),
        ),
        Module("disposition", "處置與注意", disposition, ("disposition.json",)),
        Module("index", "大盤走勢", quiet(lambda o: extras.index_file(ds, p, o)), ("index.json",)),
        Module("intraday", "大盤分鐘走勢", quiet(lambda o: extras.intraday_file(ds, p, o)), ("intraday.json",)),
        Module("latest", "最新營收與季報", latest, ("company/latest.json",)),
        Module("calendar", "行事曆", lambda o: {"calendar_events": extras.calendar_file(ds, p, o)}, ("calendar.json",)),
    ]
    return batches, other


def need[T](value: T | None, what: str) -> T:
    """準備階段失敗的共用結果是 None：用到它的模組也跟著失敗，沿用前一版。"""
    if value is None:
        raise RuntimeError(f"{what}沒有算出來")
    return value
