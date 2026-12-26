"""產生前端用衍生資料（web/public/data）。衍生資料不 commit，部署時產生。

輸出：
- meta.json       產生時間、市場最新交易日、資料狀態
- health.json     各資料源狀態（資料健康頁）
- summary.json    全市場摘要（每檔一列，欄位見 columns）
- stocks/{code}.json  個股歷史（延遲載入）
"""

from __future__ import annotations

import gzip
import json
import logging
import math
import multiprocessing
import shutil
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np
import pandas as pd

from pipeline.core import config
from pipeline.core.dates import TPE
from pipeline.core.normalize import is_common_stock, is_etf
from pipeline.core.store import DataStore
from pipeline.derive import dataset as dsmod
from pipeline.derive.dataset import Dataset

if TYPE_CHECKING:
    from pipeline.derive.modules import Module, Runner

log = logging.getLogger(__name__)
SUMMARY_LIMIT_BYTES = 800 * 1024


def clean(value: Any, digits: int = 4) -> Any:
    """JSON 友善：NaN/inf → None；浮點數四捨五入。"""
    if value is None:
        return None
    if isinstance(value, float | np.floating):
        v = float(value)
        if math.isnan(v) or math.isinf(v):
            return None
        r = round(v, digits)
        return int(r) if r == int(r) and abs(r) < 1e15 else r
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, np.bool_):
        return bool(value)
    return value


def arr(values: Any, digits: int = 4) -> list[Any]:
    """clean() 套到每個元素。浮點數陣列（個股檔有上千萬個值）走快速路徑，結果相同。"""
    if isinstance(values, np.ndarray) and values.dtype == np.float64:
        isfinite = math.isfinite
        out: list[Any] = []
        append = out.append
        for v in values.tolist():
            if not isfinite(v):
                append(None)
                continue
            r = round(v, digits)
            append(int(r) if r.is_integer() and -1e15 < r < 1e15 else r)
        return out
    return [clean(v, digits) for v in values]


def text(value: Any, default: str = "") -> str:
    """文字欄位：None／NaN／空白／字面上的 "nan" → default（避免畫面出現「nan」，見 U-07）。"""
    if value is None:
        return default
    if isinstance(value, float | np.floating) and not math.isfinite(float(value)):
        return default
    if value is pd.NaT or (not isinstance(value, str | list | dict | tuple) and pd.isna(value)):
        return default
    s = str(value).strip()
    return default if s == "" or s.lower() in ("nan", "none", "nat", "<na>") else s


def text_or_none(value: Any) -> str | None:
    return text(value) or None


def num_text(value: Any, default: str = "—") -> str:
    """數字轉文字（事件說明用）：NaN → default；整數值不帶 .0。"""
    if value is None or isinstance(value, str):
        return text(value, default)
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    return f"{v:g}" if math.isfinite(v) else default


def _sanitize_slow(obj: Any) -> Any:
    if obj is None or isinstance(obj, bool | str | int):
        return obj
    if isinstance(obj, dict):
        return {str(k): sanitize(v) for k, v in obj.items()}
    if isinstance(obj, list | tuple):
        return [sanitize(v) for v in obj]
    if isinstance(obj, float | np.floating):
        v = float(obj)
        return v if math.isfinite(v) else None
    if isinstance(obj, np.integer):
        return int(obj)
    if isinstance(obj, np.bool_):
        return bool(obj)
    if isinstance(obj, np.ndarray):
        return [sanitize(v) for v in obj.tolist()]
    if obj is pd.NaT or obj is pd.NA:
        return None
    if isinstance(obj, pd.Timestamp):
        return obj.date().isoformat() if obj == obj.normalize() else obj.isoformat()
    return obj


_PLAIN = (str, int, bool, type(None))


def _seq(items: Any) -> list[Any]:
    """list／tuple 的元素：最常見的 float／int／str／None 直接處理，其餘遞迴（避免每個元素一次函式呼叫）。"""
    isfinite = math.isfinite
    out: list[Any] = []
    append = out.append
    for v in items:
        t = type(v)
        if t is float:
            append(v if isfinite(v) else None)
        elif t in _PLAIN:
            append(v)
        else:
            append(sanitize(v))
    return out


def sanitize(obj: Any) -> Any:
    """遞迴清理輸出物件：NaN／inf／NaT → None、numpy 型別 → Python 型別（不改變精度）。

    E-01：個股檔的 dict 欄位（例：short_halt.reason）可能含 NaN，json.dumps 會寫成字面上的 NaN，
    瀏覽器的 JSON.parse 無法解析。write_json 一律先經過這裡，並以 allow_nan=False 在 build 時就失敗。
    2026-10-08：先判斷確切型別走快速路徑（部署時約 1 億次呼叫）；其他型別（numpy、子類別、時間）走 _sanitize_slow，結果相同。
    """
    t = type(obj)
    if t is float:
        return obj if math.isfinite(obj) else None
    if t in _PLAIN:
        return obj
    if t is list or t is tuple:
        return _seq(obj)
    if t is dict:
        isfinite = math.isfinite
        d = {}
        for k, v in obj.items():
            tv = type(v)
            if tv is float:
                d[str(k)] = v if isfinite(v) else None
            elif tv in _PLAIN:
                d[str(k)] = v
            else:
                d[str(k)] = sanitize(v)
        return d
    if t is np.ndarray:
        return _seq(obj.tolist())
    return _sanitize_slow(obj)


def write_json(path: Path, obj: Any) -> None:
    _write(path, obj)


def write_json_sized(path: Path, obj: Any) -> int:
    """寫檔並回傳壓縮後的大小（壓縮很花時間，只有要用到大小的地方才用這個）。"""
    return len(gzip.compress(_write(path, obj).encode("utf-8")))


def _write(path: Path, obj: Any) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(sanitize(obj), ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    path.write_text(payload, encoding="utf-8")
    return payload


class Reasons:
    """「沒有數字」的原因字串表：列裡只存索引，同一句話不重複寫幾千次。"""

    def __init__(self) -> None:
        self.texts: list[str] = []
        self._at: dict[str, int] = {}

    def id(self, text: str) -> int:
        if text not in self._at:
            self._at[text] = len(self.texts)
            self.texts.append(text)
        return self._at[text]


MAX_GZIP = 300 * 1024
ROWS = "_"  # 整個檔案就是一個陣列時，分檔後放在這個鍵


def write_json_split(path: Path, obj: Any, row_keys: list[str] | None = None, limit: int = MAX_GZIP) -> int:
    """F 節：單一資料檔壓縮後 ≤ 300KB。超過時把 row_keys 指定的陣列（obj 本身是陣列時整個陣列）依列切成 k 份：
    主檔保留其他欄位並加上 parts＝k，分檔 {stem}-{i}.json 只有被切的陣列。前端 api.getJsonParts 讀回並依序接起來。"""
    for f in path.parent.glob(f"{path.stem}-*.json"):
        if f.stem[len(path.stem) + 1 :].isdigit():
            f.unlink()
    size = write_json_sized(path, obj)
    if size <= limit:
        return size
    data: dict[str, Any] = {ROWS: obj} if isinstance(obj, list) else dict(obj)
    keys = [ROWS] if isinstance(obj, list) else [k for k in (row_keys or []) if isinstance(data.get(k), list)]
    if not keys:
        log.warning("%s 壓縮後 %dKB 超過上限，但沒有可切的陣列", path.name, size // 1024)
        return size
    k = size // int(limit * 0.85) + 1
    n = max(len(data[key]) for key in keys)
    step = -(-n // k)
    base = {key: v for key, v in data.items() if key not in keys}
    base["parts"] = k
    base["part_keys"] = keys
    total = write_json_sized(path, base)
    for i in range(k):
        total += write_json_sized(
            path.parent / f"{path.stem}-{i}.json", {key: data[key][i * step : (i + 1) * step] for key in keys}
        )
    return total


# ------------------------------------------------------------------ 健康頁
def stale_warning(entry: dict[str, Any]) -> bool:
    wd, last = entry.get("format_warning_date"), entry.get("last_success")
    return bool(wd and last and str(wd) < str(last))


def build_health(ds: Dataset, market_date: str | None) -> dict[str, Any]:
    manifest = ds.manifest
    src_cfg = config.sources()
    rows = []
    trading = ds.dates
    for sid, cfg in src_cfg.items():
        entry = manifest.get("sources", {}).get(sid, {})
        last = entry.get("last_success")
        lag = None
        if last and market_date and cfg.get("frequency") == "daily":
            lag = sum(1 for d in trading if last < d <= market_date)
        status = cfg.get("status", "unverified")
        failed = entry.get("last_status") == "failed"
        # 失敗是否影響「最新」資料：每日型只有落後（或從未成功）才算；回補歷史日期失敗不影響今天的畫面
        # 手動回補型（on_demand，例：集保個股歷史）只補過去，失敗不影響最新資料
        affects_latest = (
            failed
            and cfg.get("frequency") != "on_demand"
            and (cfg.get("frequency") != "daily" or not last or lag is None or lag > 0)
        )
        rows.append(
            {
                "id": sid,
                "label": cfg.get("label", sid),
                "tier": cfg.get("tier"),
                "market": cfg.get("market"),
                "frequency": cfg.get("frequency"),
                "verified": status,
                "last_success": last,
                "last_status": entry.get("last_status"),
                "last_message": entry.get("last_message"),
                "last_attempt": entry.get("last_attempt"),
                "rows": entry.get("rows"),
                "lag_days": lag,
                "consecutive_failures": entry.get("consecutive_failures", 0),
                "affects_latest": bool(affects_latest),
                # Q-08：警告日期早於最後成功日 → 是回補舊資料留下的，現在的格式正常，不顯示相容模式
                "format_warnings": [] if stale_warning(entry) else entry.get("format_warnings") or [],
                "format_warning_date": None if stale_warning(entry) else entry.get("format_warning_date"),
                # M3.4：分段更新實測的公布時間（5 分鐘粒度）
                "publish": publish_summary(manifest.get("publish_times", {}).get(sid, [])),
            }
        )
    return {
        "market_date": market_date,
        "sources": rows,
        "closed_days": manifest.get("closed_days", []),
        "runs": list(reversed(manifest.get("runs", [])))[:15],
        "coverage": manifest.get("coverage", {}),
        "trading_days": len(trading),
        "first_date": trading[0] if trading else None,
        # 2026-10-02 健檢：每個資料集的最新資料日（各頁區塊標自己的資料日，不共用「資料至」）
        "asof": dataset_asof(ds),
        # 2026-10-02 健檢 M2：集保全市場回補進度（資料狀態頁）；nodata 清單太長不輸出
        "backfill": {k: v for k, v in (manifest.get("holders_backfill") or {}).items() if k != "nodata"},
        "backfilled": manifest.get("backfilled", {}),
    }


# 各資料集的最新資料日：鍵名與前端 lib/asof.ts 共用（quotes 收盤行情、insti 法人、credit 信用、valuation 本益比、
# sbl 借券、daytrade 當沖、qfii 外資持股、tdcc 集保、etf_holdings 主動式 ETF 持股、revenue 月營收、financials 季財報、
# taifex 期貨法人、margin_total 融資總計）
def _max_col(df: pd.DataFrame, col: str = "date") -> str | None:
    if df is None or df.empty or col not in df.columns:
        return None
    s = df[col].dropna()
    return str(s.max()) if len(s) else None


def dataset_asof(ds: Dataset) -> dict[str, str | None]:
    return {
        "quotes": _max_col(ds.quotes),
        "insti": _max_col(ds.insti),
        "credit": _max_col(ds.margin),
        "valuation": _max_col(ds.valuation),
        "sbl": _max_col(ds.table("sbl")),
        "daytrade": _max_col(ds.table("daytrade")),
        "qfii": _max_col(ds.table("qfii")),
        "tdcc": _max_col(ds.table("tdcc")),
        "etf_holdings": _max_col(ds.table("etf_holdings")),
        "revenue": _max_col(ds.revenue, "ym"),
        "financials": _max_col(ds.table("financials")) if "date" in ds.table("financials").columns else None,
        "taifex": _max_col(ds.table("taifex_insti")),
        "margin_total": _max_col(ds.margin_total),
        "index": _max_col(ds.index),
    }


def publish_summary(rows: list[dict[str, str]], last: int = 20) -> dict[str, Any] | None:
    """最近 last 次實測的公布時間：中位數、最早、最晚（HH:MM）與天數。"""
    times = sorted(str(r["at"]) for r in rows[-last:] if r.get("at"))
    if not times:
        return None
    return {"median": times[(len(times) - 1) // 2], "earliest": times[0], "latest": times[-1], "days": len(times)}


# ------------------------------------------------------------------ 主流程
def build_web(
    data_dir: Path,
    out: Path,
    *,
    demo: bool = False,
    previous: Path | None = None,
    frame_cache: Path | None = None,
    archive_dir: Path | None = None,
    workers: int = 0,
) -> dict[str, Any]:
    """previous：上一份算好的資料（deploy.yml 取回）；沒變的沿用、某個模組失敗時沿用它的上一版。沒有就全部重算。

    workers：同時算幾個模組（0＝依處理器數量，最多 4；1＝不另開行程）。
    """
    from pipeline.derive.modules import Runner

    # config/storage.yml 的 history 設成 csv 時不用封存（退回方式）
    use_archive = archive_dir and config.load("storage")["history"] == "parquet"
    store = DataStore(data_dir, frame_cache, archive_dir if use_archive else None)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)
    runner = Runner(out, previous, workers)
    ds = dsmod.load(store)
    runner.mark("讀檔")
    market_date = ds.last_date
    health = build_health(ds, market_date)
    write_json(out / "health.json", health)
    meta = base_meta(ds, health, market_date, demo)
    if not market_date:
        write_json(out / "meta.json", meta)
        log.warning("沒有收盤行情資料：只輸出 meta 與 health")
        return {"status": "no_data"}

    from pipeline.derive import history
    from pipeline.derive.build import build_all

    # M1：指標效度評估用全期間資料，所以在截衍生計算視窗之前開始；跟後面的計算同時進行
    runner.start(evidence_module(ds, runner.previous))
    # v3：衍生計算只用最近一段（約 4.5 年）；更早的收盤另存長歷史檔（stocks/{code}.hist.json）
    full_quotes = history.trim_window(ds)
    runner.mark("截取視窗")
    built = build_all(ds, out, runner, full_quotes)
    report = finish(ds, out, runner, built, meta, demo)
    runner.close()
    return report


def base_meta(ds: Dataset, health: dict[str, Any], market_date: str | None, demo: bool) -> dict[str, Any]:
    from pipeline.core.calendar import TradingCalendar

    return {
        "generated_at": datetime.now(TPE).isoformat(timespec="seconds"),
        "market_date": market_date,
        "demo": demo,
        # E-02：前端與 pipeline 共用同一份交易日曆（證交所休市日曆＋臨時休市日）
        "calendar": TradingCalendar.from_store(ds.store, ds.manifest).to_json(),
        "status": "ok" if market_date else "no_data",
        "sources_failed": [s["id"] for s in health["sources"] if s["last_status"] == "failed"],
        # 影響最新資料的異常來源（頁首「N 個資料源異常」只依這份清單與該頁用到的來源判斷）
        "sources_affected": [s["id"] for s in health["sources"] if s["affects_latest"]],
        # M3.4 分段更新：今晚頁狀態列（各段的目標日、狀態、完成時間）與排程
        "stages": ds.manifest.get("stages"),
        "schedule": {k: {"label": v["label"], "time": v["time"]} for k, v in config.load("schedule")["stages"].items()},
        # 2026-10-02 健檢：各資料集最新資料日（前端每個區塊標自己的資料日）
        "asof": health["asof"],
    }


def finish(
    ds: Dataset, out: Path, runner: Runner, built: dict[str, Any], meta: dict[str, Any], demo: bool
) -> dict[str, Any]:
    """各模組都寫完之後：要用到兩個以上模組輸出的收尾，與 meta.json。"""
    from pipeline.derive.sectors import add_triggers
    from pipeline.derive.signals import merge_strategy_signals, previous_strategy_signals

    reports = runner.reports
    meta.update(built.pop("meta"))
    lab = reports["evidence"].pop("_signals", None) if "evidence" in reports else None
    if lab is None and "signals" in reports:  # 評估失敗：策略的歷次觸發沿用前一版
        lab = previous_strategy_signals(runner.read_previous("signals.json"))
    if "signals" in reports:
        names = dict(zip(ds.quotes["code"], ds.quotes["name"], strict=True))
        reports["signals"]["lab_signals"] = merge_strategy_signals(out, lab, names)
    # M1.2：族群「今日新觸發」檔數（需要 evidence_today.json）
    built["sector_triggers"] = add_triggers(out)
    # 2026-10-20：融資增減（每天一個排行檔，可回看；快速部署 build-margin 只重算這一段）
    meta["margin_date"] = runner.meta_or_previous("margin", "margin_date", reports.get("margin", {}).get("date"))
    long = {k: v for k, v in reports.get("history", {}).items() if k in ("files", "first_date")}
    meta["long_history"] = runner.meta_or_previous("history", "long_history", long)
    if not demo:
        from pipeline.derive import ai_summary

        meta["ai_summary"] = ai_summary.generate(out) is not None
    if runner.failed:  # 資料健康頁：哪一塊沿用前一版、從哪天起
        meta["modules"] = runner.failed
        # 頁首「N 個資料源異常」：用到那一塊的頁面也要提示（前端 lib/health.PAGE_SOURCES）
        meta["sources_affected"] = [*meta["sources_affected"], *(f"module:{m['id']}" for m in runner.failed)]
    # M10：首頁用的精簡檔（從上面已經定案的完整檔挑欄位）
    from pipeline.derive import light

    built["light"] = light.write(out)
    write_json(out / "meta.json", meta)
    runner.mark("收尾")
    size = len(gzip.compress((out / "summary.json").read_bytes()))
    if size > SUMMARY_LIMIT_BYTES:
        log.warning("summary.json gzip %d bytes 超過 800KB", size)
    return {
        **built,
        "long_history": reports.pop("history", {}),
        "modules": reports,
        "failed": runner.failed,
        "seconds": runner.seconds,
        "summary_gzip_bytes": size,
    }


EVIDENCE_OUTPUTS = (
    "evidence.json",
    "evidence_today.json",
    "strategies.json",
    "screen.json",
    "evidence_state.json",
    "evidence/*.json",
    "strategy/*.json",
)


def evidence_module(ds: Dataset, previous: Path | None = None) -> Module:
    """指標效度評估（M1）→ evidence.json、evidence/{id}.json、strategies.json、screen.json、evidence_today.json。

    2026-12-27（M5）：完整評估每週一次（週六起的第一次部署，或評估的程式、設定有變）；平日沿用統計與分級，只重算今天的訊號。
    """
    from pipeline.derive.modules import Module
    from pipeline.evidence import daily

    def run(out: Path) -> dict[str, Any]:
        from pipeline.evidence import data as evdata

        today, rules = daily.today_tpe(), daily.rules_fingerprint()
        ev = evdata.from_dataset(ds)
        if multiprocessing.parent_process() is not None:
            ds.release()
        why = daily.full_reason(previous, today, rules)
        if why is None and previous is not None:
            return daily.refresh(ev, previous, out)
        log.info("指標效度：完整評估（%s）", why)
        from pipeline.evidence.run import run_and_write

        res = run_and_write(ev, out, None)
        daily.write_state(out, today, rules)
        return {**res, "mode": "full", "why": why}

    return Module("evidence", "指標效度與策略庫", run, EVIDENCE_OUTPUTS)


def is_listed_security(code: str) -> bool:
    return is_common_stock(code) or is_etf(code) or (len(code) == 5 and code[:4].isdigit())


__all__ = [
    "Reasons",
    "arr",
    "build_web",
    "clean",
    "is_listed_security",
    "num_text",
    "pd",
    "sanitize",
    "text",
    "text_or_none",
    "write_json",
    "write_json_sized",
]
