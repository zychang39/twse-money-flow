"""過完的年度另存一份 Parquet（M4，2026-12-27；config/storage.yml）。

data 分支的 csv.gz 是唯一的資料來源，一個都不移走。這裡把「一個來源、一個過完的年度」讀出來的表存成一個 Parquet，放在 GitHub Releases：
沒有 Actions 快取可用時（7 天沒用會被清掉、或超過容量），不必重讀 3.4 萬個 csv。

- 檔名帶 csv 內容的雜湊：那一年的 csv 有任何改動（回補、重抓），檔名就對不上，自動改讀 csv。
- 寫的時候當場讀回來逐欄比對（含型別），不完全相同的表不封存。
- 缺檔、損壞、比對不符都改讀 csv 並留下紀錄；封存只影響速度、不影響結果。
"""

from __future__ import annotations

import io
import json
import logging
from pathlib import Path
from typing import Any

import pandas as pd

log = logging.getLogger(__name__)

VERSION = "a1"
META = b"tmf"


def _kinds(s: pd.Series) -> str:
    """欄位的還原方式：文字（object）裡的空值是 None 還是 NaN 也要一樣。"""
    if s.dtype != object:
        return str(s.dtype)
    na = s[s.isna()]
    if na.empty:
        return "object"
    none = na.map(lambda v: v is None)
    return "object:none" if none.all() else "object:nan" if not none.any() else "object:mixed"


def dumps(df: pd.DataFrame) -> bytes:
    import pyarrow as pa
    import pyarrow.parquet as pq

    kinds = {str(c): _kinds(df[c]) for c in df.columns}
    table = pa.Table.from_pandas(df, preserve_index=False)
    table = table.replace_schema_metadata({META: json.dumps({"v": VERSION, "kinds": kinds}).encode()})
    buf = io.BytesIO()
    pq.write_table(table, buf, compression="zstd")
    return buf.getvalue()


def loads(payload: bytes) -> pd.DataFrame:
    import pyarrow.parquet as pq

    from pipeline.core.store import share_strings

    table = pq.read_table(io.BytesIO(payload))
    kinds: dict[str, str] = json.loads(table.schema.metadata[META])["kinds"]
    out: dict[str, Any] = {}
    for name in table.column_names:
        col, kind = table.column(name), kinds[name]
        if kind.startswith("object"):
            # 同樣的文字共用同一個物件（跟讀 csv 之後的 share_strings 一樣省記憶體）
            enc = col.combine_chunks().dictionary_encode()
            words = enc.dictionary.to_pylist()
            na = None if kind == "object:none" else float("nan")
            idx = enc.indices.fill_null(-1).to_pylist()
            out[name] = pd.Series([words[i] if i >= 0 else na for i in idx], dtype=object)
        else:
            s = col.to_pandas()
            out[name] = s if str(s.dtype) == kind else s.astype(kind)
    return share_strings(pd.DataFrame(out, columns=table.column_names))


def same(a: pd.DataFrame, b: pd.DataFrame) -> bool:
    """逐欄完全相同：欄位順序、型別、每一格的值（含 None 與 NaN 的差別）。"""
    try:
        pd.testing.assert_frame_equal(a, b, check_exact=True, check_freq=False)
    except AssertionError:
        return False
    return all(_kinds(a[c]) == _kinds(b[c]) for c in a.columns)


class Archive:
    """一個資料夾的封存檔：{來源}-{年}-{雜湊}.parquet。"""

    def __init__(self, root: Path | str):
        self.root = Path(root)
        self.hits = 0
        self.failed: list[str] = []

    @staticmethod
    def name(source: str, year: str, key: str) -> str:
        return f"{source}-{year}-{key}.parquet"

    def load(self, source: str, year: str, key: str) -> pd.DataFrame | None:
        path = self.root / self.name(source, year, key)
        if not path.exists():
            return None
        try:
            df = loads(path.read_bytes())
        except Exception as exc:  # 損壞、版本不合：改讀 csv
            log.warning("封存檔讀取失敗，改讀 csv：%s（%s）", path.name, exc)
            self.failed.append(path.name)
            return None
        self.hits += 1
        return df

    def save(self, source: str, year: str, key: str, df: pd.DataFrame) -> Path | None:
        """存一份並當場讀回來比對；不完全相同就不留。"""
        payload = dumps(df)
        if not same(loads(payload), df):
            log.warning("封存後讀回來不完全相同，這張表不封存：%s %s", source, year)
            self.failed.append(f"{source}-{year}")
            return None
        self.root.mkdir(parents=True, exist_ok=True)
        path = self.root / self.name(source, year, key)
        path.write_bytes(payload)
        return path


def refresh(store: Any, out: Path, existing: set[str]) -> dict[str, Any]:
    """把還沒封存的（來源、過完的年度）存到 out；另寫 obsolete.txt：Releases 上已經對不上 csv 的舊檔，可以刪。"""
    from pipeline.core.framecache import MIN_FILES, archive_key, content_digest
    from pipeline.core.store import READ_RULES

    arch = Archive(out)
    out.mkdir(parents=True, exist_ok=True)
    keep, made, size = set(), [], 0
    for source in sorted(p.name for p in store.raw.iterdir() if p.is_dir()):
        for year, days in store.past_years(source).items():
            if len(days) < MIN_FILES:
                continue
            key = archive_key(content_digest([store.path(source, d) for d in days]), READ_RULES)
            name = arch.name(source, year, key)
            keep.add(name)
            if name in existing or (out / name).exists():
                continue
            path = arch.save(source, year, key, store.read_days(source, days))
            if path:
                made.append(path.name)
                size += path.stat().st_size
    obsolete = sorted(n for n in existing if n.endswith(".parquet") and n not in keep)
    (out / "obsolete.txt").write_text("".join(f"{n}\n" for n in obsolete), encoding="utf-8")
    log.info("封存：需要 %d 份，新做 %d 份（%.0f MB），過期 %d 份", len(keep), len(made), size / 1e6, len(obsolete))
    return {"needed": len(keep), "made": len(made), "bytes": size, "obsolete": obsolete, "failed": arch.failed}
