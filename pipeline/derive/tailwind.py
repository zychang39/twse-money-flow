"""順風檢查：風格 ETF 與類股當溫度計（探索 › 報酬拆解 › 順風檢查；2026-11-13；定義見 METHODOLOGY §4.12.2）。

依 Freddy〈法人級選股實戰〉單元 2「因子動能選股」、單元 3「類股輪動分析」的做法（只取方法，不轉載課文）：
- 每一類查兩個數字：自己過去 12 個月的含息報酬 r、同期大盤的含息報酬 m →
  順風（r > 0 且 r > m）／中性（r > 0 且 r ≤ m）／逆風（r ≤ 0；贏大盤也不升級，只註記「相對強勢但絕對為負」）。
  不另訂誤差帶（`near_pp`＝0）：跟大盤幾乎一樣的情況交給穩健性檢查。
- 狀態以月為單位（2026-12）：每月第一個交易日是快照日，主要數字與狀態都以快照日為準；另附最近 13 個月的快照。
- 穩健性檢查：初判順風的溫度計重算三次——a 期間終點往前挪一個月底、b 換另一個溫度計、c 形成期改成 6 個月；
  有任何一次不再是順風 → 中性（差距在誤差內）。初判逆風只看 a、c。
- 風格：單元 2 對照表台股那一欄的 ETF（`config/ui.yml` attribution.tailwind.styles）。溫度計只用 ETF 自己的還原價（含息）；
  快照日之前掛牌不滿 12 個月 → 沒有狀態（資料不足），不拿追蹤的指數接上、也不改用較短的期間。
  第二個溫度計是特徵籃子（延伸做法；pipeline/derive/research.py）：兩個溫度計的狀態不同 → 中性（不一致）。
- 類股：台股沒有對應 11 個類股的 ETF，改用證交所的類股報酬指數（含息）；類股指數常被單一權值股主導，
  另附「排除最大權值股的等權籃子」（至少 5 家）。兩個數字的狀態不同 → 權值股帶動，不計入順風數。
- 一份順風不是兩份：風格 ETF 的類股權重（投信公布的持股）跟大盤並排；粗略的拆法（Brinson 配置效果的簡化）：
  Σ（ETF 權重 − 大盤權重）×（類股報酬 − 大盤報酬），再除以風格領先大盤的幅度。順風類股之間近 12 個月月報酬的相關
  ≥ `same_wind_corr` 的連成一組（同一陣風）。
- 個股的兩個狀態：所屬風格（特徵百分位 ≥ 門檻，或出現在那一檔風格 ETF 的持股裡）與所屬類股（官方產業 → 類股報酬指數）。

用途是排研究的優先順序與替報酬定位，不是進出場訊號；ETF 只是溫度計。規則的前端版在 web/src/lib/research/wind.ts。
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd

from pipeline.core import config

log = logging.getLogger(__name__)

STATES = ("tail", "neutral", "head")  # 順風／中性／逆風
SECTOR_SUFFIX = "類報酬指數"


def settings() -> dict[str, Any]:
    return dict(config.load("ui")["attribution"]["tailwind"])


def sector_key(industry: str | None) -> str | None:
    """官方產業名稱 → 類股名稱（「半導體業」→「半導體」、「水泥工業」→「水泥」）；ETF、存託憑證等不是類股。"""
    if not industry or industry in ("ETF", "存託憑證"):
        return None
    for suffix in ("工業", "業"):
        if industry.endswith(suffix) and len(industry) > len(suffix):
            return industry[: -len(suffix)]
    return industry


def state_of(r: float | None, rm: float | None, near_pp: float = 0.0) -> str | None:
    """兩個數字 → 三種狀態。r、rm 為小數（0.2＝20%）；near_pp：領先大盤不到幾個百分點仍算中性（設定值 0＝沒有誤差帶）。"""
    if r is None or rm is None or not np.isfinite(r) or not np.isfinite(rm):
        return None
    if r <= 0:
        return "head"
    return "tail" if (r - rm) * 100 > near_pp else "neutral"


def wind_rule(r: float | None, m: float | None) -> str | None:
    """沒有誤差帶的規則（wind.ts windRule）：順風＝r > 0 且 r > m；中性＝r > 0 且 r ≤ m；逆風＝r ≤ 0。"""
    return state_of(r, m, 0.0)


def rel_strong(r: float | None, m: float | None) -> bool:
    """相對強勢但絕對為負：r ≤ 0 但 r > m。只是註記，不升級成順風。"""
    if r is None or m is None or not np.isfinite(r) or not np.isfinite(m):
        return False
    return bool(r <= 0 and r > m)


def is_close(raw: str | None, r: float | None, m: float | None, close_pp: float | None) -> bool:
    """差距小不小：小才需要做穩健性檢查（wind.ts isClose）。

    順風看領先大盤多少、逆風看離 0 多遠；close_pp（百分點）以內算小。None＝一律檢查。
    """
    if raw not in ("tail", "head") or r is None:
        return False
    if close_pp is None:
        return True
    gap = r - (m or 0.0) if raw == "tail" else -r
    return round(gap * 100, 6) <= close_pp


def robust_state(raw: str | None, checks: list[dict[str, Any]]) -> tuple[str | None, bool]:
    """穩健性檢查後的狀態（wind.ts robustState）：（狀態, 是否被降成中性）。沒有數字的重算不列入。

    初判順風：任何一次重算不再是順風 → 中性。初判逆風：只看 a、c，有一次不再是逆風 → 中性。
    """
    if raw == "tail":
        bad = any(c["state"] is not None and c["state"] != "tail" for c in checks)
        return ("neutral" if bad else "tail"), bad
    if raw == "head":
        bad = any(c["key"] != "b" and c["state"] is not None and c["state"] != "head" for c in checks)
        return ("neutral" if bad else "head"), bad
    return raw, False


def led_by_top(index_state: str | None, ex_top_state: str | None) -> bool:
    """類股的兩個數字（類股報酬指數、排除最大權值股的等權籃子）狀態不同 → 權值股帶動。"""
    return bool(index_state) and bool(ex_top_state) and index_state != ex_top_state


def allocation_term(overweight_pp: float, sector_lead_pp: float) -> float:
    """配置貢獻的一項：（ETF 權重 − 大盤權重）×（類股報酬 − 大盤報酬）；輸入、輸出都是百分點。"""
    return overweight_pp / 100 * sector_lead_pp


def corr(a: list[float | None], b: list[float | None]) -> float | None:
    """皮爾森相關；兩邊都有數字的不到 6 筆 → None。"""
    xs, ys = [], []
    for x, y in zip(a, b, strict=False):
        if x is not None and y is not None and np.isfinite(x) and np.isfinite(y):
            xs.append(float(x))
            ys.append(float(y))
    if len(xs) < 6:
        return None
    xa, ya = np.array(xs) - np.mean(xs), np.array(ys) - np.mean(ys)
    sxx, syy = float((xa**2).sum()), float((ya**2).sum())
    return float((xa * ya).sum() / np.sqrt(sxx * syy)) if sxx > 1e-12 and syy > 1e-12 else None


def corr_groups(series: list[tuple[str, list[float | None]]], cut: float = 0.7) -> list[list[str]]:
    """兩兩近 12 個月月報酬的相關 ≥ 門檻的連成一組（連通分量）；只回傳兩個以上的組。"""
    parent = list(range(len(series)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i in range(len(series)):
        for j in range(i + 1, len(series)):
            c = corr(series[i][1][-12:], series[j][1][-12:])
            if c is not None and c >= cut:
                parent[find(i)] = find(j)
    groups: dict[int, list[str]] = {}
    for i, (key, _) in enumerate(series):
        groups.setdefault(find(i), []).append(key)
    return [g for g in groups.values() if len(g) >= 2]


def index_levels(index: pd.DataFrame, dates: list[str]) -> pd.DataFrame:
    """含息（報酬）指數的每日收盤：交易日 × 指數名稱。"""
    if index is None or index.empty:
        return pd.DataFrame(index=dates, dtype=float)
    t = index[index["kind"] == "return"] if "kind" in index.columns else index
    t = t.drop_duplicates(["date", "name"], keep="last")
    wide = t.pivot(index="date", columns="name", values="close")
    return wide.reindex(dates).astype(float)


def _fresh(s: pd.Series, stale_days: int) -> bool:
    """最後一筆離最新交易日不超過 stale_days 天（證交所停止公布的指數不再使用）。"""
    last = s.last_valid_index()
    if last is None:
        return False
    return (pd.Timestamp(s.index[-1]) - pd.Timestamp(last)).days <= stale_days


def thermo_series(
    etf: pd.Series | None, idx: pd.Series | None, index_fallback: bool = False
) -> tuple[pd.Series | None, str | None, str | None]:
    """風格溫度計的每日序列：只用 ETF 自己的還原價，不拿追蹤的指數接上掛牌前的期間。

    回傳（序列, ETF 在行情裡的第一個交易日, 來源）；來源：etf＝ETF 還原價、None＝行情裡沒有這檔 ETF。
    index_fallback 只給示範資料用（示範行情沒有這幾檔 ETF）：整段改用追蹤的報酬指數，來源標 index。
    """
    if etf is not None and etf.notna().any():
        return etf.copy(), str(etf.first_valid_index()), "etf"
    if index_fallback and idx is not None and idx.notna().any():
        return idx.copy(), None, "index"
    return None, None, None


def trailing(s: pd.Series, months: int, end: int | None = None) -> float | None:
    """到第 end 個交易日（預設最新）為止、過去 months 個月的報酬：期末 ÷（期末往前推 months 個月當天或之前最近一筆）− 1。

    期末沒有值、或往前推的那一天之前沒有資料 → None（不拿舊值頂替）。
    """
    e = len(s) - 1 if end is None else end
    v = s.iloc[e]
    if not np.isfinite(v):
        return None
    start = pd.Timestamp(s.index[e]) - pd.DateOffset(months=months)
    head = s.iloc[: e + 1]
    prior = head[pd.DatetimeIndex(head.index) <= start].dropna()
    if prior.empty or prior.iloc[-1] <= 0:
        return None
    return float(v / prior.iloc[-1] - 1)


@dataclass
class Thermos:
    """溫度計的每日序列（含息）與說明。daily 的欄位：mkt、style:{key}、sector:{名稱}、etf:{代號}（對照用）。"""

    dates: list[str]
    daily: pd.DataFrame
    styles: list[dict[str, Any]] = field(default_factory=list)
    sectors: dict[str, str] = field(default_factory=dict)  # 類股名稱 → 指數名稱
    market_name: str = ""

    def col(self, key: str) -> pd.Series | None:
        return self.daily[key] if key in self.daily.columns else None


def build_thermos(
    adj: pd.DataFrame, index: pd.DataFrame, dates: list[str], names: dict[str, str], cfg: dict[str, Any] | None = None
) -> Thermos:
    cfg = cfg or settings()
    lv = index_levels(index, dates)
    stale = int(cfg["stale_days"])
    cols: dict[str, pd.Series] = {}
    mname = str(cfg["market"]["index"])
    if mname in lv.columns:
        cols["mkt"] = lv[mname]
    metf = str(cfg["market"].get("etf") or "")
    if metf and metf in adj.columns:
        cols[f"etf:{metf}"] = adj[metf]
    styles: list[dict[str, Any]] = []
    for st in cfg["styles"]:
        code = str(st["etf"])
        idx = lv[st["index"]] if st.get("index") in lv.columns else None
        s, first, source = thermo_series(
            adj[code] if code in adj.columns else None, idx, bool(cfg.get("demo_index_as_etf"))
        )
        if s is None or not _fresh(s, stale):
            styles.append({**st, "name": names.get(code, code), "source": None, "listed": first})
            continue
        cols[f"style:{st['key']}"] = s
        alt = str(st.get("alt") or "")
        if alt and alt in adj.columns:
            cols[f"etf:{alt}"] = adj[alt]
        styles.append(
            {
                **st,
                "name": names.get(code, code),
                "source": source,
                "listed": first,
                "start": str(s.first_valid_index()),
                "alt_name": names.get(alt) if alt else None,
            }
        )
    sectors: dict[str, str] = {}
    exclude = set(cfg.get("sector_exclude") or [])
    for name in lv.columns:
        if not str(name).endswith(SECTOR_SUFFIX):
            continue
        key = str(name)[: -len(SECTOR_SUFFIX)]
        if key in exclude or not _fresh(lv[name], stale):
            continue
        sectors[key] = str(name)
        cols[f"sector:{key}"] = lv[name]
    daily = pd.DataFrame(cols, index=dates) if cols else pd.DataFrame(index=dates, dtype=float)
    return Thermos(dates=dates, daily=daily, styles=styles, sectors=sectors, market_name=mname)


def period_returns(s: pd.Series | None, months: list[int], end: int | None = None) -> dict[str, float | None]:
    return {str(m): (None if s is None else _r(trailing(s, m, end))) for m in months}


def _r(v: float | None, d: int = 4) -> float | None:
    return None if v is None or not np.isfinite(v) else round(float(v), d)


def snapshot_positions(dates: list[str]) -> list[int]:
    """快照日（每月第一個交易日）的位置。資料起點所在的那個月不算（無法確定那一天是不是當月第一個交易日）。"""
    out = [i for i in range(1, len(dates)) if dates[i][:7] != dates[i - 1][:7]]
    return out


def month_end_positions(dates: list[str]) -> list[int]:
    """每個月最後一個交易日的位置（最後一個月取資料的最後一天）。"""
    return [i for i in range(len(dates)) if i == len(dates) - 1 or dates[i][:7] != dates[i + 1][:7]]


def month_end_before(month_ends: list[int], e: int, back: int) -> int | None:
    """位置 e 之前（不含）倒數第 back 個月底的位置；不夠遠 → None。"""
    prior = [i for i in month_ends if i < e]
    return prior[-back] if len(prior) >= back >= 1 else None


def trailing_all(adj: pd.DataFrame, adj_ff: pd.DataFrame, idx: pd.DatetimeIndex, e: int, months: int) -> pd.Series:
    """每一檔到第 e 個交易日為止、過去 months 個月的報酬（與 trailing 相同的端點規則，一次算完）。adj_ff＝adj.ffill()。"""
    k = int(idx.searchsorted(idx[e] - pd.DateOffset(months=months), side="right")) - 1
    if k < 0:
        return pd.Series(np.nan, index=adj.columns)
    base = adj_ff.iloc[k]
    return adj.iloc[e] / base.where(base > 0) - 1


# ------------------------------------------------------------------ 類股權重、超配
def market_weights(mcap: pd.Series, industries: dict[str, str], markets: dict[str, str]) -> dict[str, float]:
    """大盤（上市普通股）的類股權重（%）：市值加總。"""
    tot: dict[str, float] = {}
    for code, v in mcap.items():
        if not np.isfinite(v) or markets.get(str(code)) != "twse":
            continue
        k = sector_key(industries.get(str(code)))
        if k:
            tot[k] = tot.get(k, 0.0) + float(v)
    s = sum(tot.values())
    return {k: v / s * 100 for k, v in tot.items()} if s > 0 else {}


def etf_weights(holdings: pd.DataFrame, etf: str, industries: dict[str, str]) -> tuple[dict[str, float], str | None]:
    """風格 ETF 的類股權重（%，以股票部位為 100%）與持股日；沒有持股資料 →（{}, None）。"""
    if holdings is None or holdings.empty:
        return {}, None
    h = holdings[holdings["etf"].astype(str) == etf]
    if h.empty:
        return {}, None
    day = str(h["date"].max())
    h = h[h["date"].astype(str) == day]
    tot: dict[str, float] = {}
    for code, w in zip(h["code"].astype(str), h["weight"].astype(float), strict=True):
        k = sector_key(industries.get(code))
        if k and np.isfinite(w):
            tot[k] = tot.get(k, 0.0) + float(w)
    s = sum(tot.values())
    return ({k: v / s * 100 for k, v in tot.items()} if s > 0 else {}), day


def allocation(
    w: dict[str, float], wm: dict[str, float], sector_r: dict[str, float | None], rm: float | None
) -> float | None:
    """類股配置效果（小數）：Σ（ETF 權重 − 大盤權重）×（類股報酬 − 大盤報酬）；只算有報酬的類股。"""
    if rm is None or not w:
        return None
    tot = 0.0
    for k in sorted(set(w) | set(wm)):
        rs = sector_r.get(k)
        if rs is None:
            continue
        tot += (w.get(k, 0.0) - wm.get(k, 0.0)) / 100 * (rs - rm)
    return tot


# ------------------------------------------------------------------ 個股的風格
def style_percentiles(chars: dict[str, pd.Series]) -> pd.DataFrame:
    """各特徵在樣本內的百分位（0–100；越高越屬於那一種風格）。chars：風格 key → 特徵值（越高越屬於）。"""
    out = {}
    for k, ch in chars.items():
        v = ch.dropna()
        if len(v) < 2:
            out[k] = pd.Series(np.nan, index=ch.index)
            continue
        out[k] = ((v.rank(method="average") - 0.5) / len(v) * 100).reindex(ch.index)
    return pd.DataFrame(out)


def main_style(pct: dict[str, float | None], held: dict[str, float], order: list[str], cut: float) -> str | None:
    """主要風格：特徵百分位 ≥ cut、或出現在那一檔風格 ETF 持股裡的風格中，百分位最高的；都沒有 → None。"""
    cand = [k for k in order if (pct.get(k) is not None and (pct[k] or 0) >= cut) or k in held]
    if not cand:
        return None
    return max(cand, key=lambda k: (pct.get(k) if pct.get(k) is not None else cut, -order.index(k)))


def belongs(pct: dict[str, float | None], held: dict[str, float], order: list[str], cut: float) -> list[str]:
    """屬於哪幾種風格（依 order 的順序）：特徵百分位 ≥ cut，或出現在那一檔風格 ETF 的持股裡。"""
    return [k for k in order if (pct.get(k) is not None and (pct[k] or 0) >= cut) or k in held]


def chained(monthly: dict[str, float | None], snap_dates: list[str], k: int, months: int) -> float | None:
    """特徵籃子到第 k 個快照日為止、過去 months 個月的報酬：把每個月（快照日 → 下一個快照日）的報酬連乘。

    每個月的報酬用的是那個月月初就決定好的成員；中間有任何一個月沒有籃子 → None（不縮短期間）。
    """
    if k - months < 0:
        return None
    total = 1.0
    for j in range(k - months, k):
        r = monthly.get(snap_dates[j])
        if r is None or not np.isfinite(r):
            return None
        total *= 1 + float(r)
    return total - 1


# ------------------------------------------------------------------ 輸出
def build(
    *,
    th: Thermos,
    adj: pd.DataFrame,
    mcap: pd.Series,
    industries: dict[str, str],
    markets: dict[str, str],
    names: dict[str, str],
    commons: list[str],
    holdings: pd.DataFrame | None,
    month_pos: list[int],
    cfg: dict[str, Any] | None = None,
    mcap_panel: pd.DataFrame | None = None,
    baskets: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """tailwind.json：大盤、五種風格、各類股在快照日的兩個數字與狀態、穩健性檢查、月快照、風格 ETF 的類股超配。

    month_pos：報酬拆解的月底位置（factors.json 的 months 對齊），輸出各溫度計的月報酬（三把尺、同步性用）。
    mcap_panel：每日市值（交易日 × 代號）；有的話類股權重與最大權值股用快照日當天的市值，沒有就用 mcap（最新）。
    baskets：特徵籃子（research.build_baskets）：{風格: {monthly: {快照日: 到下一個快照日的報酬}, n: {快照日: 檔數}, rule}}。
    """
    cfg = cfg or settings()
    months = [int(m) for m in cfg["months"]]
    near = float(cfg.get("near_pp", 0.0))
    robust = dict(cfg.get("robust") or {})
    a_back, c_months = int(robust.get("a_month_ends_back", 2)), int(robust.get("c_months", 6))
    close_pp = float(robust["close_pp"]) if robust.get("close_pp") is not None else None
    dates = th.dates
    idx = pd.DatetimeIndex(dates)
    snaps = snapshot_positions(dates) or [len(dates) - 1]
    snap_dates = [dates[i] for i in snaps]
    month_ends = month_end_positions(dates)
    mk = th.col("mkt")
    mk_ff = mk.ffill(limit=3) if mk is not None else None
    stock_cols = [c for c in commons if c in adj.columns]
    adj_s = adj[stock_cols]
    adj_ff = adj_s.ffill()
    baskets = baskets or {}

    def monthly(s: pd.Series | None) -> list[float | None]:
        if s is None:
            return [None] * len(month_pos)
        p = s.ffill(limit=3).iloc[month_pos]
        return [_r(v, 5) for v in (p / p.shift(1) - 1).to_numpy(dtype=float)]

    def at(s: pd.Series | None, n: int, e: int | None) -> float | None:
        return None if s is None or e is None else _r(trailing(s, n, e))

    def thermo(s: pd.Series | None, e: int, other: tuple[float | None, float | None] | None) -> dict[str, Any]:
        """一把溫度計在位置 e 的數字、初判、三次重算與最後的狀態。狀態一律用四捨五入後（寫進檔案）的數字判定。"""
        r = period_returns(s, months, e)
        r12, m12 = r.get("12"), at(mk, 12, e)
        raw = state_of(r12, m12, near)
        checks: list[dict[str, Any]] = []
        if is_close(raw, r12, m12, close_pp):
            ea = month_end_before(month_ends, e, a_back)
            ra, ma = at(s, 12, ea), at(mk, 12, ea)
            checks.append({"key": "a", "r": ra, "m": ma, "state": state_of(ra, ma, near)})
            if raw == "tail":
                rb, mb = other if other is not None else (None, None)
                checks.append({"key": "b", "r": rb, "m": mb, "state": state_of(rb, mb, near)})
            rc, mc = at(s, c_months, e), at(mk, c_months, e)
            checks.append({"key": "c", "r": rc, "m": mc, "state": state_of(rc, mc, near)})
        final, down = robust_state(raw, checks)
        return {
            "r": r,
            "state": final,
            "raw_state": raw,
            "checks": checks,
            "why": "margin" if down else None,
            "rel_strong": rel_strong(r12, m12),
        }

    def evaluate(k: int) -> dict[str, Any]:
        """第 k 個快照日的全部數字（主要輸出與月快照共用同一套算法）。"""
        e = snaps[k]
        cap = mcap_panel.iloc[e] if mcap_panel is not None else mcap
        rm = period_returns(mk, months, e)
        wm = market_weights(cap, industries, markets)
        members: dict[str, list[str]] = {}
        for c in stock_cols:
            if markets.get(c) == "twse" and np.isfinite(cap.get(c, np.nan)):
                key = sector_key(industries.get(c))
                if key:
                    members.setdefault(key, []).append(c)
        r12_stock = trailing_all(adj_s, adj_ff, idx, e, 12)
        sectors: dict[str, dict[str, Any]] = {}
        for key in th.sectors:
            s = th.col(f"sector:{key}")
            mem = members.get(key, [])
            top: dict[str, Any] | None = None
            ex: dict[str, Any] | None = None
            if mem:
                caps = cap.reindex(mem).astype(float)
                top_code = str(caps.idxmax())
                top = {
                    "code": top_code,
                    "name": names.get(top_code, top_code),
                    "w": _r(float(caps.max() / caps.sum() * 100), 1),
                }
                rest = r12_stock.reindex([c for c in mem if c != top_code]).dropna()
                if len(rest) >= int(cfg["basket_min"]):
                    ex = {"r12": _r(float(rest.mean())), "n": len(rest)}
            item = thermo(s, e, (ex["r12"], rm.get("12")) if ex else None)
            if ex:
                ex["state"] = state_of(ex["r12"], rm.get("12"), near)
            item.update(w=_r(wm.get(key), 2), n=len(mem), top=top, ex_top=ex)
            item["led"] = led_by_top(item["raw_state"], ex["state"] if ex else None)
            sectors[key] = item
        styles: dict[str, dict[str, Any]] = {}
        for st in th.styles:
            key = str(st["key"])
            bk = baskets.get(key)
            basket: dict[str, Any] | None = None
            other = None
            if bk:
                br = {str(m): _r(chained(bk["monthly"], snap_dates, k, m)) for m in months}
                bm = (
                    _r(float(mk_ff.iloc[e] / mk_ff.iloc[snaps[k - 12]] - 1))
                    if mk_ff is not None and k >= 12 and mk_ff.iloc[snaps[k - 12]] > 0
                    else None
                )
                basket = {
                    "r": br,
                    "state": state_of(br.get("12"), bm, near),
                    "n": int((bk.get("n") or {}).get(snap_dates[k], 0)),
                    "rule": bk.get("rule"),
                }
                other = (br.get("12"), bm)
            item = thermo(th.col(f"style:{key}"), e, other)
            # 最後的狀態跟著 ETF；兩個溫度計的狀態不同 → 中性（不一致）
            if basket and basket["state"] and item["raw_state"] and basket["state"] != item["raw_state"]:
                item.update(state="neutral", why="disagree")
            item["basket"] = basket
            styles[key] = item
        return {"e": e, "rm": rm, "wm": wm, "sectors": sectors, "styles": styles}

    n_snap = int(cfg.get("snapshots", 13))
    ks = list(range(max(0, len(snaps) - n_snap), len(snaps)))
    evals = {k: evaluate(k) for k in ks}
    cur = evals[ks[-1]]
    prev = evals[ks[-2]] if len(ks) >= 2 else None
    rm = cur["rm"]
    metf = str(cfg["market"].get("etf") or "")
    e = cur["e"]
    out: dict[str, Any] = {
        # 主要數字與狀態以本月快照日為準（date＝snapshot_date）；live_date 是資料的最新交易日
        "date": dates[e],
        "snapshot_date": dates[e],
        "live_date": dates[-1],
        "prev_date": dates[prev["e"]] if prev else None,
        "months": months,
        "near_pp": near,
        "style_pct": float(cfg["style_pct"]),
        "top_weight_warn": float(cfg["top_weight_warn"]),
        "same_wind_corr": float(cfg["same_wind_corr"]),
        "overlap_weak_share": float(cfg.get("overlap_weak_share", 0.8)),
        "robust": {"a_month_ends_back": a_back, "c_months": c_months, "close_pp": close_pp},
        "market": {
            "name": th.market_name,
            "r": rm,
            "etf": None
            if th.col(f"etf:{metf}") is None
            else {"code": metf, "name": names.get(metf, metf), "r": period_returns(th.col(f"etf:{metf}"), months, e)},
        },
    }
    # 類股
    sectors = []
    sector_r12: dict[str, float | None] = {}
    for key, iname in th.sectors.items():
        ev = cur["sectors"][key]
        item: dict[str, Any] = {
            "key": key,
            "index": iname,
            "r": ev["r"],
            "state": ev["state"],
            "prev": prev["sectors"][key]["state"] if prev else None,
            "m": monthly(th.col(f"sector:{key}")),
            "w": ev["w"],
            "n": ev["n"],
            "raw_state": ev["raw_state"],
            "checks": ev["checks"],
            "why": ev["why"],
            "rel_strong": ev["rel_strong"],
            "led": ev["led"],
        }
        if ev["top"]:
            item["top"] = ev["top"]
        if ev["ex_top"]:
            item["ex_top"] = ev["ex_top"]
        sector_r12[key] = ev["r"].get("12")
        sectors.append(item)
    # 風格
    styles = []
    for st in th.styles:
        key = str(st["key"])
        ev = cur["styles"][key]
        r12, m12 = ev["r"].get("12"), rm.get("12")
        lead = _r(r12 - m12) if r12 is not None and m12 is not None else None
        item = {
            "key": key,
            "label": st["label"],
            "etf": str(st["etf"]),
            "name": st.get("name"),
            "index": st.get("index"),
            "mix": st.get("mix"),
            "char": st.get("char"),
            "note": st.get("note"),
            "source": st.get("source"),
            "listed": st.get("listed"),
            "start": st.get("start"),
            "r": ev["r"],
            "state": ev["state"],
            "prev": prev["styles"][key]["state"] if prev else None,
            "m": monthly(th.col(f"style:{key}")),
            "raw_state": ev["raw_state"],
            "checks": ev["checks"],
            "why": ev["why"],
            "rel_strong": ev["rel_strong"],
            "etf_info": {
                "index": st.get("index"),
                "rule": st.get("rule"),
                "listed": st.get("listed"),
                "mix": st.get("mix"),
            },
            "basket": ev["basket"],
            # 風格領先大盤的幅度（小數）；類股配置效果占它的比例在下面（有持股資料而且有領先才算）
            "lead": lead,
            "alloc_share": None,
        }
        alt = str(st.get("alt") or "")
        if alt and th.col(f"etf:{alt}") is not None:
            item["alt"] = {
                "code": alt,
                "name": st.get("alt_name") or alt,
                "r": period_returns(th.col(f"etf:{alt}"), months, e),
            }
        w, day = etf_weights(holdings if holdings is not None else pd.DataFrame(), str(st["etf"]), industries)
        if w:
            wm = cur["wm"]
            rows: list[dict[str, Any]] = sorted(
                (
                    {
                        "s": k,
                        "w": _r(w.get(k, 0.0), 1),
                        "wm": _r(wm.get(k, 0.0), 1),
                        "d": _r(w.get(k, 0.0) - wm.get(k, 0.0), 1),
                    }
                    for k in sorted(set(w) | set(wm))
                ),
                key=lambda x: -float(x["d"] or 0),
            )
            alloc = _r(allocation(w, wm, sector_r12, m12))
            item["weights"] = {"date": day, "rows": rows, "alloc": alloc}
            if alloc is not None and lead is not None and lead > 0:
                item["alloc_share"] = _r(alloc / lead)
        styles.append(item)
    out["styles"] = styles
    out["sectors"] = sectors
    # 權值股帶動的類股不計入順風數
    tails = [x for x in sectors if x["state"] == "tail" and not x["led"]]
    out["sector_tail_count"] = len(tails)
    out["sector_led_count"] = sum(1 for x in sectors if x["led"])
    out["sector_groups"] = sector_groups(th, [str(x["key"]) for x in tails], dates, e, float(cfg["same_wind_corr"]))
    out["snapshots"] = [
        {
            "date": dates[evals[k]["e"]],
            "market": evals[k]["rm"].get("12"),
            "styles": {
                key: {
                    "r": v["r"].get("12"),
                    "state": v["state"],
                    "basket": v["basket"]["r"].get("12") if v["basket"] else None,
                }
                for key, v in evals[k]["styles"].items()
            },
            "sectors": {
                key: {
                    "r": v["r"].get("12"),
                    "ex": v["ex_top"]["r12"] if v["ex_top"] else None,
                    "state": v["state"],
                    "led": v["led"],
                }
                for key, v in evals[k]["sectors"].items()
            },
        }
        for k in ks
    ]
    return out


def sector_groups(th: Thermos, keys: list[str], dates: list[str], e: int, cut: float) -> dict[str, Any]:
    """順風類股之間是不是同一陣風：快照日之前 12 個完整月份的月報酬（沒有扣大盤）兩兩相關，≥ cut 的連成一組。

    回傳 {groups: [[類股…]], pairs: [{a, b, corr}], months: [第一個月, 最後一個月]}。
    """
    month = dates[e][:7]
    ends = [i for i in month_end_positions(dates) if dates[i][:7] < month][-13:]
    series: list[tuple[str, list[float | None]]] = []
    for key in keys:
        s = th.col(f"sector:{key}")
        if s is None or len(ends) < 2:
            continue
        p = s.ffill(limit=3).iloc[ends]
        series.append((key, [_r(v, 5) for v in (p / p.shift(1) - 1).to_numpy(dtype=float)[1:]]))
    pairs = []
    for i in range(len(series)):
        for j in range(i + 1, len(series)):
            c = corr(series[i][1][-12:], series[j][1][-12:])
            pairs.append({"a": series[i][0], "b": series[j][0], "corr": _r(c, 3)})
    return {
        "groups": corr_groups(series, cut),
        "pairs": pairs,
        "months": [dates[ends[1]][:7], dates[ends[-1]][:7]] if len(ends) >= 2 else None,
    }


def holdings_by_code(holdings: pd.DataFrame | None, styles: list[dict[str, Any]]) -> dict[str, dict[str, float]]:
    """代號 → {風格 key: 在那一檔風格 ETF 的權重 %}（最新一份持股）。"""
    out: dict[str, dict[str, float]] = {}
    if holdings is None or holdings.empty:
        return out
    for st in styles:
        h = holdings[holdings["etf"].astype(str) == str(st["etf"])]
        if h.empty:
            continue
        h = h[h["date"].astype(str) == str(h["date"].max())]
        for code, w in zip(h["code"].astype(str), h["weight"].astype(float), strict=True):
            if np.isfinite(w):
                out.setdefault(code, {})[str(st["key"])] = round(float(w), 2)
    return out
