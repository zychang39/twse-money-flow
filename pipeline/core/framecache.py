"""每日檔讀取的快取（M5，2026-12-27）。

載入時要讀約 3.4 萬個 csv.gz，但除了今年，其他年度幾乎不會再變。這裡把「一個來源、一個過完的年度」讀出來的表存成一個檔，
下次直接載入（今年過完的月份同樣一月一份）。原始 csv 仍是唯一的資料來源：每次都把那一年全部檔案的內容算一次雜湊，跟快取不同（例：回補、重抓）就重讀重存。

快取只影響速度、不影響結果：沒有快取、快取損壞、套件或讀檔規則換版，都會自動改成直接讀 csv。
"""

from __future__ import annotations

import hashlib
import logging
import pickle
import platform
from collections.abc import Callable
from pathlib import Path

import pandas as pd

from pipeline.core import archive

log = logging.getLogger(__name__)

VERSION = 2  # 2：文字欄位共用物件
MIN_FILES = 8  # 檔案太少直接讀比較快


def content_digest(files: list[Path]) -> bytes:
    """這些檔案的檔名與內容。任何一個檔變了就不同。"""
    h = hashlib.blake2b(digest_size=32)
    for p in files:
        h.update(p.name.encode())
        h.update(p.read_bytes())
    return h.digest()


def _short(salt: str, content: bytes) -> str:
    return hashlib.blake2b(salt.encode() + content, digest_size=16).hexdigest()


def archive_key(content: bytes, rules: str = "") -> str:
    """封存檔的雜湊：csv 內容＋讀檔規則＋pandas 版本（不含 Python 版本，換了也能用）。"""
    return _short(f"{archive.VERSION}|{pd.__version__}|{rules}", content)


class FrameCache:
    """root：快取的資料夾（None＝不存快取，只用封存）；arch：過完年度的封存（core/archive.py）。"""

    def __init__(self, root: Path | str | None, rules: str = "", arch: archive.Archive | None = None):
        self.root = Path(root) if root else None
        self.rules = rules
        self.salt = f"v{VERSION}|{pd.__version__}|{platform.python_version()}|{rules}"
        self.arch = arch
        self.hits = self.misses = 0

    def load(self, source: str, label: str, files: list[Path], read: Callable[[], pd.DataFrame]) -> pd.DataFrame:
        """這一段（label＝年或年月）的表：內容沒變就用快取，再來是封存，都沒有才呼叫 read() 重讀。"""
        if len(files) < MIN_FILES:
            return read()
        content = content_digest(files)
        key = _short(self.salt, content)
        path = self.root / source / f"{label}-{key}.pkl" if self.root else None
        if path and path.exists():
            try:
                df: pd.DataFrame = pickle.loads(path.read_bytes())
                self.hits += 1
                return df
            except Exception as exc:  # 快取損壞：重讀
                log.warning("讀取快取失敗，改讀原始檔：%s（%s）", path, exc)
        stored = (
            self.arch.load(source, label, archive_key(content, self.rules)) if self.arch and len(label) == 4 else None
        )
        if path is None:
            return stored if stored is not None else read()
        payload = pickle.dumps(stored if stored is not None else read(), protocol=5)
        self.misses += 1
        df = pickle.loads(payload)  # 重新載入一次：讀 csv 留下的零碎記憶體才還得回去
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            for old in path.parent.glob(f"{label}-*.pkl"):
                old.unlink()
            path.write_bytes(payload)
            (path.parents[1] / "updated").write_text(key, encoding="utf-8")  # deploy.yml 有這個檔才存新的快取
        except OSError as exc:  # 磁碟不足等：不影響結果
            log.warning("寫入快取失敗：%s", exc)
        return df
