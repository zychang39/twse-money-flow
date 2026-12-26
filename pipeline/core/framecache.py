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

log = logging.getLogger(__name__)

VERSION = 2  # 2：文字欄位共用物件
MIN_FILES = 8  # 檔案太少直接讀比較快


class FrameCache:
    def __init__(self, root: Path | str, rules: str = ""):
        self.root = Path(root)
        self.salt = f"v{VERSION}|{pd.__version__}|{platform.python_version()}|{rules}"
        self.hits = self.misses = 0

    def key(self, files: list[Path]) -> str:
        h = hashlib.blake2b(self.salt.encode(), digest_size=16)
        for p in files:
            h.update(p.name.encode())
            h.update(p.read_bytes())
        return h.hexdigest()

    def load(self, source: str, label: str, files: list[Path], read: Callable[[], pd.DataFrame]) -> pd.DataFrame:
        """這一段（label＝年或年月）的表：內容沒變就用快取，否則呼叫 read() 重讀並存起來。"""
        if len(files) < MIN_FILES:
            return read()
        key = self.key(files)
        path = self.root / source / f"{label}-{key}.pkl"
        if path.exists():
            try:
                df: pd.DataFrame = pickle.loads(path.read_bytes())
                self.hits += 1
                return df
            except Exception as exc:  # 快取損壞：重讀
                log.warning("讀取快取失敗，改讀原始檔：%s（%s）", path, exc)
        payload = pickle.dumps(read(), protocol=5)
        self.misses += 1
        df = pickle.loads(payload)  # 重新載入一次：讀 csv 留下的零碎記憶體才還得回去
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            for old in path.parent.glob(f"{label}-*.pkl"):
                old.unlink()
            path.write_bytes(payload)
            (self.root / "updated").write_text(key, encoding="utf-8")  # deploy.yml 有這個檔才存新的快取
        except OSError as exc:  # 磁碟不足等：不影響結果
            log.warning("寫入快取失敗：%s", exc)
        return df
