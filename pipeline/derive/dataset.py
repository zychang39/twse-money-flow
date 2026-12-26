"""把 data 分支的正規化檔案載入成分析用的面板（panel）。"""

from __future__ import annotations

import logging
import weakref
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import numpy as np
import pandas as pd

from pipeline.core import config
from pipeline.core.normalize import is_etf
from pipeline.core.store import DataStore

log = logging.getLogger(__name__)


def _concat(store: DataStore, sources: list[str], market_names: list[str] | None = None) -> pd.DataFrame:
    frames = []
    for i, sid in enumerate(sources):
        df = store.read_range(sid)
        if df.empty:
            continue
        if market_names:
            df["market"] = market_names[i]
        frames.append(df)
    if not frames:
        return pd.DataFrame()
    return pd.concat(frames, ignore_index=True)


def with_code(df: pd.DataFrame) -> pd.DataFrame:
    """丟掉沒有代號的列：名單是空的時候，櫃買會回一列全空白的佔位列（2026-12-23 起）。"""
    if df.empty or "code" not in df.columns:
        return df.copy()
    return df[df["code"].fillna("").astype(str).str.strip() != ""].copy()


class FrameMemo[T]:
    """同一張表只算一次的中間結果；跟著那張表走，表被回收就清掉。只用在載入後不再改內容的表。"""

    def __init__(self, compute: Callable[[pd.DataFrame], T]):
        self.compute = compute
        self.cache: dict[int, tuple[weakref.ref[pd.DataFrame], T]] = {}

    def __call__(self, df: pd.DataFrame) -> T:
        key = id(df)
        hit = self.cache.get(key)
        if hit is not None and hit[0]() is df:
            return hit[1]
        value = self.compute(df)
        self.cache[key] = (weakref.ref(df, lambda _: self.cache.pop(key, None)), value)
        return value


_positions: FrameMemo[dict[Any, np.ndarray]] = FrameMemo(lambda df: dict(df.groupby("code").indices))


def rows_of(df: pd.DataFrame, code: str) -> pd.DataFrame:
    """df 裡代號是 code 的列（順序不變，等同 df[df["code"] == code]）。

    逐檔取用時，每檔都掃一次整張表很慢（2,400 檔 × 數十萬列）；這裡只分組一次，之後直接取位置。
    """
    pos = _positions(df).get(code)
    return df.iloc[pos] if pos is not None else df.iloc[:0]


@dataclass
class Dataset:
    store: DataStore
    quotes: pd.DataFrame = field(default_factory=pd.DataFrame)
    insti: pd.DataFrame = field(default_factory=pd.DataFrame)
    margin: pd.DataFrame = field(default_factory=pd.DataFrame)
    valuation: pd.DataFrame = field(default_factory=pd.DataFrame)
    index: pd.DataFrame = field(default_factory=pd.DataFrame)
    exright: pd.DataFrame = field(default_factory=pd.DataFrame)
    capreduce: pd.DataFrame = field(default_factory=pd.DataFrame)
    attention: pd.DataFrame = field(default_factory=pd.DataFrame)
    disposition: pd.DataFrame = field(default_factory=pd.DataFrame)
    attention_accum: pd.DataFrame = field(default_factory=pd.DataFrame)
    exright_notice: pd.DataFrame = field(default_factory=pd.DataFrame)
    revenue: pd.DataFrame = field(default_factory=pd.DataFrame)
    company: pd.DataFrame = field(default_factory=pd.DataFrame)
    margin_total: pd.DataFrame = field(default_factory=pd.DataFrame)
    extra: dict[str, list[pd.DataFrame]] = field(default_factory=dict)
    tables: dict[str, pd.DataFrame] = field(default_factory=dict)

    def table(self, name: str) -> pd.DataFrame:
        return self.tables.get(name, pd.DataFrame())

    manifest: dict[str, Any] = field(default_factory=dict)

    @property
    def dates(self) -> list[str]:
        if self.quotes.empty:
            return []
        return sorted(self.quotes["date"].unique().tolist())

    def release(self) -> None:
        """放掉所有資料表。只在另開的行程裡用：評估資料整理好之後，原始的十年資料就用不到了。"""
        for name, value in vars(self).items():
            if isinstance(value, pd.DataFrame):
                setattr(self, name, pd.DataFrame())
        self.tables, self.extra = {}, {}

    @property
    def last_date(self) -> str | None:
        d = self.dates
        return d[-1] if d else None


def load(store: DataStore) -> Dataset:
    ds = Dataset(store=store, manifest=store.load_manifest())
    ds.quotes = _concat(store, ["twse_quotes", "tpex_quotes"], ["twse", "tpex"])
    ds.insti = _concat(store, ["twse_insti", "tpex_insti"])
    ds.margin = _concat(store, ["twse_margin", "tpex_margin"])
    ds.valuation = _concat(store, ["twse_valuation", "tpex_valuation"])
    ds.index = _concat(store, ["twse_index", "tpex_index"], ["twse", "tpex"])
    ds.exright = _concat(store, ["twse_exright", "tpex_exright"], ["twse", "tpex"])
    ds.capreduce = _concat(store, ["twse_capreduce", "tpex_capreduce"], ["twse", "tpex"])
    ds.attention = _concat(store, ["twse_attention", "tpex_attention"], ["twse", "tpex"])
    ds.disposition = _concat(store, ["twse_disposition", "tpex_disposition"], ["twse", "tpex"])
    ds.margin_total = _concat(store, ["twse_margin_total", "tpex_margin_total"], ["twse", "tpex"])
    ds.revenue = store.read_range("revenue")
    for name, sources in {
        "sbl": ["twse_sbl", "tpex_sbl"],
        "qfii": ["twse_qfii", "tpex_qfii"],
        "daytrade": ["twse_daytrade", "tpex_daytrade"],
        "tdcc": ["tdcc_holders", "tdcc_history"],
        "taifex_insti": ["taifex_insti"],
        "taifex_oi": ["taifex_oi"],
        "taifex_pc": ["taifex_pc"],  # 臺指選擇權 Put/Call 比（M2 2026-10-03；只作資訊呈現）
        "fx": ["fx_usdtwd"],
        "ust": ["ust_10y"],
        "financials": ["financials"],
        "margin_total": [],
        "daytrade_total": ["twse_daytrade_total", "tpex_daytrade_total"],
        "etf_holdings": ["etf_holdings"],  # 主動式 ETF 持股（資料源待處理；有資料即生效）
        "esb_quotes": ["tpex_esb_quotes"],  # 興櫃股票行情（另外輸出，不進上市櫃的面板；2026-11-14）
        "style_etf_holdings": ["style_etf_holdings"],  # 風格與大盤 ETF 持股（順風檢查的類股超配；2026-11-13）
        "conference": ["conference"],
        "fin_detail": ["fin_detail"],  # 個別公司完整財報科目（標準化 ROIC；2026-12）
        "fin_notes": ["fin_notes"],  # 財報附註：關係人、資金貸與、背書保證、一次性損益、會計師（2026-12-27）
        "insider_hist": ["twse_insider", "tpex_insider"],  # 內部人申報轉讓的歷次快照（Vincent 選股看近一年；2026-12）
    }.items():
        if sources:
            ds.tables[name] = _concat(store, sources)
    tdcc = ds.tables.get("tdcc")
    if tdcc is not None and not tdcc.empty:
        # 開放資料（整週全部股票）優先；個股歷史查詢只補開放資料沒有的週別
        tdcc = tdcc.drop_duplicates(["date", "code", "level"], keep="first")
        # 審查修正 2026-10-01：個股歷史查詢偶爾回傳錯誤的資料日期（例：2022-10-23 週日、2035-02-28 未來），
        # 集保資料日一定是營業日且不晚於最新行情日；不合的列視為壞資料（DATA_AUDIT.md）
        d = pd.to_datetime(tdcc["date"], errors="coerce")
        last = pd.Timestamp(ds.dates[-1]) if ds.dates else pd.Timestamp.max
        ok = d.notna() & (d.dt.weekday < 5) & (d <= last)
        ds.tables["tdcc"] = tdcc[ok.to_numpy()].reset_index(drop=True)
    for name, sources in {
        "short_halt": ["twse_short_halt", "tpex_short_halt"],
        "intraday_index": ["twse_intraday_index"],  # 只需要最新一天（首頁 1D）
        "insider": ["twse_insider", "tpex_insider"],
        "cbc_money": ["cbc_money"],
        "cbc_rates": ["cbc_rates"],  # 央行貨幣市場利率（無風險利率；取最新一份）
        "directors": ["twse_directors", "tpex_directors"],  # 董監持股與設質（每月；取最新一份）
    }.items():
        frames = [latest[1] for latest in (store.latest(s) for s in sources) if latest is not None]
        ds.tables[name] = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    # v3 M1：上市櫃狀態。終止上市櫃取最新一份（名單本身就是全部歷史）；變更交易目前名單每一份快照都保留（asof＝快照日）
    frames = [
        latest[1] for latest in (store.latest(s) for s in ("twse_delisted", "tpex_delisted")) if latest is not None
    ]
    ds.tables["delisted"] = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    snaps = []
    for sid in ("twse_cmode", "tpex_cmode"):
        for d in store.dates(sid):
            snap = store.read(sid, d)
            if snap is not None:
                snaps.append(snap.assign(asof=d.isoformat(), source=sid))
    ds.tables["cmode"] = pd.concat(snaps, ignore_index=True) if snaps else pd.DataFrame()
    ds.tables["fulldelivery"] = store.read_range("twse_fulldelivery")
    splits = [store.read_range(s) for s in ("twse_parchange", "twse_etfsplit", "tpex_etfsplit", "tpex_etfrevsplit")]
    ds.extra["splits"] = [s for s in splits if not s.empty]
    # 快照：取最新一份
    for sid, attr in [("twse_attention_accum", None), ("tpex_attention_accum", None)]:
        latest = store.latest(sid)
        if latest is not None:
            df = with_code(latest[1])
            df["market"] = "twse" if sid.startswith("twse") else "tpex"
            ds.attention_accum = pd.concat([ds.attention_accum, df], ignore_index=True)
        _ = attr
    for sid in ("twse_exright_notice", "tpex_exright_notice"):
        latest = store.latest(sid)
        if latest is not None:
            ds.exright_notice = pd.concat([ds.exright_notice, latest[1]], ignore_index=True)
    comp = []
    for sid in ("twse_company", "tpex_company"):
        latest = store.latest(sid)
        if latest is not None:
            comp.append(latest[1])
    if comp:
        ds.company = pd.concat(comp, ignore_index=True).drop_duplicates(subset=["code"], keep="last")
    for df in (ds.quotes, ds.insti, ds.margin, ds.valuation):
        if not df.empty:
            df.drop_duplicates(subset=["date", "code"], keep="last", inplace=True)
    log.info("載入：quotes %d 列、%d 個交易日", len(ds.quotes), len(ds.dates))
    return ds


def industry_map(ds: Dataset) -> dict[str, str]:
    """代號 → 產業名稱（公司基本資料的產業代碼；缺漏時以月營收的產業別補；ETF 另計）。"""
    names = config.industries()
    out: dict[str, str] = {}
    if not ds.revenue.empty and "industry" in ds.revenue.columns:
        latest = ds.revenue.sort_values("ym").drop_duplicates("code", keep="last")
        out.update({c: str(i) for c, i in zip(latest["code"], latest["industry"], strict=True) if isinstance(i, str)})
    if not ds.company.empty:
        for code, ic in zip(ds.company["code"], ds.company["industry_code"], strict=True):
            key = str(ic).zfill(2) if str(ic).isdigit() else str(ic)
            if key in names:
                out[code] = names[key]
    etf_label = str(config.load("industries").get("etf_label", "ETF"))
    return {**out, **{c: etf_label for c in ds.quotes.get("code", pd.Series(dtype=str)).unique() if is_etf(c)}}


_grid: FrameMemo[tuple[np.ndarray, pd.Index, np.ndarray, pd.Index]] = FrameMemo(
    lambda df: (*pd.factorize(df["date"], sort=True), *pd.factorize(df["code"], sort=True))
)


def pivot(df: pd.DataFrame, value: str, dates: list[str] | None = None) -> pd.DataFrame:
    """長表 → 寬表（index=date, columns=code）。同一天同一檔有多筆時取最後一筆有值的；整天、整檔都沒有值的不列。

    結果等同 pivot_table(aggfunc="last")；同一張表常要轉十幾個欄位，日期與代號的對應只算一次。
    """
    if df.empty or value not in df.columns:
        return pd.DataFrame()
    row, days, col, codes = _grid(df)
    v = pd.to_numeric(df[value]).to_numpy(dtype=float, na_value=np.nan)
    ok = (row >= 0) & (col >= 0) & ~np.isnan(v)
    grid = np.full((len(days), len(codes)), np.nan)
    grid[row[ok], col[ok]] = v[ok]
    seen = ~np.isnan(grid)
    keep_row, keep_col = seen.any(axis=1), seen.any(axis=0)
    wide = pd.DataFrame(
        grid[np.ix_(keep_row, keep_col)],
        index=pd.Index(days[keep_row], name="date"),
        columns=pd.Index(codes[keep_col], name="code"),
    )
    return wide.reindex(dates) if dates is not None else wide


def shares_outstanding(ds: Dataset) -> dict[str, float]:
    out: dict[str, float] = {}
    if not ds.company.empty:
        out.update({c: float(s) for c, s in zip(ds.company["code"], ds.company["shares"], strict=True) if s == s})
    if not ds.quotes.empty and "shares" in ds.quotes.columns:
        last = ds.quotes.dropna(subset=["shares"]).sort_values("date").drop_duplicates("code", keep="last")
        out.update({c: float(s) for c, s in zip(last["code"], last["shares"], strict=True) if s and s == s})
    return out


def as_date(s: str) -> date:
    return date.fromisoformat(s)


__all__ = ["Dataset", "as_date", "industry_map", "load", "np", "pivot", "rows_of", "shares_outstanding"]
