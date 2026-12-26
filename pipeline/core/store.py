"""資料儲存：data 分支上的 raw/{來源}/{YYYY}/{YYYYMMDD}.csv.gz 與 manifest.json。"""

from __future__ import annotations

import json
import os
from collections.abc import Iterable
from datetime import date, datetime
from pathlib import Path
from typing import Any

import pandas as pd

from pipeline.core.archive import Archive
from pipeline.core.dates import TPE, parse_date
from pipeline.core.framecache import FrameCache

TEXT_COLUMNS = {
    "code",
    "etf",  # ETF 代號（0050、00940 不能讀成數字；2026-11-13 風格 ETF 持股）
    "name",
    "market",
    "industry",
    "industry_code",
    "kind",
    "reason",
    "measure",
    "note",
    "party",
    "contract",
    "ym",
    "report_date",
    "first_seen",
    "date",
    "start",
    "end",
    "announce_date",
    "fin_period",
    "situation",
    "method",
    "holder_type",
    "holder",
    "period",
    "session",
    "title",
    "description",
}

#: 影響讀出來的表的規則（進快取與封存的雜湊：規則變了就重讀）
READ_RULES = ",".join(sorted(TEXT_COLUMNS))


class DataStore:
    def __init__(self, root: Path | str, frame_cache: Path | str | None = None, archive_dir: Path | str | None = None):
        self.root = Path(root)
        self.raw = self.root / "raw"
        #: 過完的年度整年快取、封存（部署加速；都沒有設定就每個檔案都讀）
        arch = Archive(archive_dir) if archive_dir else None
        self.cache = FrameCache(frame_cache, READ_RULES, arch) if frame_cache or arch else None

    # ---------- 路徑 ----------
    def path(self, source: str, d: date) -> Path:
        return self.raw / source / f"{d.year:04d}" / f"{d:%Y%m%d}.csv.gz"

    def exists(self, source: str, d: date) -> bool:
        return self.path(source, d).exists()

    def dates(self, source: str) -> list[date]:
        base = self.raw / source
        if not base.exists():
            return []
        out = []
        for p in base.glob("*/*.csv.gz"):
            d = parse_date(p.name.split(".")[0])
            if d:
                out.append(d)
        return sorted(out)

    # ---------- 讀寫 ----------
    def write(self, source: str, d: date, df: pd.DataFrame) -> Path:
        path = self.path(source, d)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        df.to_csv(tmp, index=False, compression={"method": "gzip", "mtime": 0}, lineterminator="\n")
        os.replace(tmp, path)
        return path

    def read(self, source: str, d: date) -> pd.DataFrame | None:
        path = self.path(source, d)
        if not path.exists():
            return None
        return read_csv_gz(path)

    def latest(self, source: str, before: date | None = None) -> tuple[date, pd.DataFrame] | None:
        for d in reversed(self.dates(source)):
            if before is None or d < before:
                df = self.read(source, d)
                if df is not None:
                    return d, df
        return None

    def read_range(self, source: str, start: date | None = None, end: date | None = None) -> pd.DataFrame:
        days = [d for d in self.dates(source) if not ((start and d < start) or (end and d > end))]
        if self.cache is None or start or end or not days:
            return self.read_days(source, days)
        # 過完的年度一年一份、今年過完的月份一月一份；最後一個月的檔案每天都在變，直接讀
        last = days[-1]
        parts: dict[str, list[date]] = {}
        for d in days:
            parts.setdefault(f"{d:%Y}" if d.year < last.year else f"{d:%Y%m}", []).append(d)
        frames = []
        for label, part in parts.items():
            if label == f"{last:%Y%m}":
                df = self.read_days(source, part)
            else:
                files = [self.path(source, d) for d in part]
                df = self.cache.load(source, label, files, lambda p=part: self.read_days(source, p))  # type: ignore[misc]
            if not df.empty:
                frames.append(df)
        return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()

    def past_years(self, source: str) -> dict[str, list[date]]:
        """過完的年度（最後一個檔案所在的那一年之前）→ 日期。"""
        days = self.dates(source)
        out: dict[str, list[date]] = {}
        for d in days:
            if d.year < days[-1].year:
                out.setdefault(f"{d:%Y}", []).append(d)
        return out

    def read_days(self, source: str, days: list[date]) -> pd.DataFrame:
        frames = [df for df in (self.read(source, d) for d in days) if df is not None and not df.empty]
        return share_strings(pd.concat(frames, ignore_index=True)) if frames else pd.DataFrame()

    def upsert(self, source: str, d: date, df: pd.DataFrame, keys: Iterable[str]) -> pd.DataFrame:
        """合併寫入（月／年檔）：以 keys 為鍵，新資料覆蓋舊資料。"""
        keys = list(keys)
        old = self.read(source, d)
        if old is not None and not old.empty:
            merged = pd.concat([old, df], ignore_index=True)
            merged = merged.drop_duplicates(subset=keys, keep="last")
        else:
            merged = df
        merged = merged.sort_values(keys).reset_index(drop=True)
        self.write(source, d, merged)
        return merged

    # ---------- manifest ----------
    @property
    def manifest_path(self) -> Path:
        return self.root / "manifest.json"

    def load_manifest(self) -> dict[str, Any]:
        if self.manifest_path.exists():
            data: dict[str, Any] = json.loads(self.manifest_path.read_text(encoding="utf-8"))
            return data
        return {"version": 1, "sources": {}, "runs": [], "closed_days": []}

    def save_manifest(self, manifest: dict[str, Any]) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        manifest["updated_at"] = datetime.now(TPE).isoformat(timespec="seconds")
        text = json.dumps(manifest, ensure_ascii=False, indent=1, sort_keys=True)
        self.manifest_path.write_text(text + "\n", encoding="utf-8")


def share_strings(df: pd.DataFrame) -> pd.DataFrame:
    """相同的文字共用同一個物件（代號、名稱每天重複），內容不變；十年的行情因此少用一半記憶體。"""
    for c in df.columns:
        if isinstance(df[c].dtype, pd.StringDtype):
            codes, uniques = pd.factorize(df[c])
            df[c] = uniques.array.take(codes, allow_fill=True)
    return df


def read_csv_gz(path: Path) -> pd.DataFrame:
    head = pd.read_csv(path, nrows=0)
    dtypes = {c: str for c in head.columns if c in TEXT_COLUMNS}
    return pd.read_csv(path, dtype=dtypes, keep_default_na=True)  # type: ignore[arg-type]


def record(
    manifest: dict[str, Any],
    source: str,
    *,
    status: str,
    data_date: date | None = None,
    rows: int | None = None,
    message: str | None = None,
    format_warnings: list[str] | None = None,
) -> None:
    """更新 manifest 中某來源的狀態。status：ok / failed / no_data / skipped / pending。

    format_warnings：本次解析的格式變動警告（欄位改名、缺少選用欄位…）。有警告就記錄（相容模式）；
    一次沒有警告的成功解析才清除，讓資料健康頁能持續顯示「已改用相容模式」直到格式恢復。
    """
    entry = manifest.setdefault("sources", {}).setdefault(source, {})
    now = datetime.now(TPE).isoformat(timespec="seconds")
    # Q-08：回補由新到舊，舊日期的格式警告（例：2024 年以前本來就沒有的欄位）不代表現在的格式有變 → 不記
    prev_success = entry.get("last_success")
    if format_warnings and data_date is not None and prev_success and data_date.isoformat() < prev_success:
        format_warnings = None
    if format_warnings:
        entry["format_warnings"] = sorted(set(format_warnings))
        entry["format_warning_at"] = now
        if data_date is not None:
            entry["format_warning_date"] = data_date.isoformat()
    elif status == "ok" and "format_warnings" in entry and format_warnings is not None:
        for k in ("format_warnings", "format_warning_at", "format_warning_date"):
            entry.pop(k, None)
    entry["last_attempt"] = now
    entry["last_status"] = status
    entry["last_message"] = message
    if status == "ok":
        entry["last_success_at"] = now
        if data_date is not None:
            prev = entry.get("last_success")
            if prev is None or str(data_date) >= prev:
                entry["last_success"] = data_date.isoformat()
                entry["rows"] = rows
        entry["validation"] = "ok"
        entry["consecutive_failures"] = 0
    elif status == "failed":
        entry["validation"] = "failed"
        entry["consecutive_failures"] = int(entry.get("consecutive_failures", 0)) + 1
