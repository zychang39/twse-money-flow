"""衍生計算的執行器（M5，2026-12-27）：各模組同時算；某一個失敗就沿用它的前一版，其他照常上線。

以前十幾件事依序做、任何一件出錯整個網站就停更（2026-12-23～24 連續 5 次）。現在每個輸出檔都屬於一個模組：

- 模組寫到自己的暫存目錄，成功才一次搬進輸出目錄，所以不會留下只寫一半的檔案。
- 失敗時清掉暫存，改放前一版（previous）同一批檔案，並記下是哪一塊、從哪一天起沿用（meta.json 的 modules，資料健康頁顯示）。
- 沒有前一版可用時記為 missing，那一塊沒有資料，其他照常。

同時執行用 fork：子行程直接看到父行程已經算好的面板，不必序列化；回傳值只有小小的摘要。

不隔離的部分（出錯就不部署、保留整個前一版）：讀檔、行情面板、共用指標面板、分數與全市場清單。它們一錯，全站都沒有正確的數字。
"""

from __future__ import annotations

import fnmatch
import gc
import json
import logging
import multiprocessing
import os
import pickle
import shutil
import time
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from multiprocessing.connection import Connection, wait
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

STAGE = ".stage"


@dataclass(frozen=True)
class Module:
    """一個輸出模組。

    run(out)：把檔案寫到 out（暫存目錄），回傳摘要。outputs：它負責的檔案（相對路徑的萬用字元，失敗時照這份從前一版複製）。
    keep：輸出目錄裡符合 outputs、但不屬於它的檔案（例：stocks/*.json 之中的長歷史檔）。
    """

    id: str
    label: str
    run: Callable[[Path], dict[str, Any] | None]
    outputs: tuple[str, ...]
    keep: Callable[[str], bool] | None = None

    def owns(self, rel: str) -> bool:
        return any(fnmatch.fnmatchcase(rel, g) for g in self.outputs) and not (self.keep and self.keep(rel))


@dataclass
class Runner:
    out: Path
    previous: Path | None = None
    workers: int = 0
    #: 失敗的模組：[{id, label, status: stale|missing, asof, error}]
    failed: list[dict[str, Any]] = field(default_factory=list)
    reports: dict[str, dict[str, Any]] = field(default_factory=dict)
    seconds: dict[str, float] = field(default_factory=dict)
    _at: float = field(default_factory=time.monotonic)
    _live: dict[Connection, tuple[Any, list[Module], float]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not self.workers:
            self.workers = min(4, os.cpu_count() or 1)
        if self.previous is not None and not (self.previous / "meta.json").exists():
            self.previous = None
        self._prev_meta = self.read_previous("meta.json") or {}

    # ------------------------------------------------------------ 前一版
    def read_previous(self, rel: str) -> Any | None:
        if self.previous is None:
            return None
        try:
            return json.loads((self.previous / rel).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def previous_meta(self, key: str) -> Any | None:
        return self._prev_meta.get(key)

    def _asof(self, module_id: str) -> str | None:
        """前一版裡這個模組的內容是哪一天的：前一版也是沿用的，就接著算同一天。"""
        for m in self._prev_meta.get("modules") or []:
            if m.get("id") == module_id:
                return m.get("asof")
        return self._prev_meta.get("market_date")

    def fail(self, module_id: str, label: str, error: str, *, has_previous: bool | None = None) -> None:
        """記下失敗（同一個模組只記第一次）。"""
        if any(m["id"] == module_id for m in self.failed):
            return
        ok = self.previous is not None if has_previous is None else has_previous
        self.failed.append(
            {
                "id": module_id,
                "label": label,
                "status": "stale" if ok else "missing",
                "asof": self._asof(module_id) if ok else None,
                "error": error[:300],
            }
        )
        log.error("模組失敗：%s（%s）→ %s", label, error[:300], "沿用前一版" if ok else "沒有前一版可用")

    def adopt(self, failure: dict[str, Any]) -> None:
        """併入子行程裡記下的失敗（同一個模組只留第一筆）。"""
        if not any(m["id"] == failure["id"] for m in self.failed):
            self.failed.append(failure)

    # ------------------------------------------------------------ 共用的準備工作
    def prep[T](self, module_id: str, label: str, fn: Callable[[], T]) -> T | None:
        """多個模組共用的中間結果；失敗時記下並回傳 None，用到它的地方改用前一版。"""
        t = time.monotonic()
        try:
            return fn()
        except Exception as exc:
            log.exception("%s 失敗", label)
            self.fail(module_id, label, f"{type(exc).__name__}: {exc}")
            return None
        finally:
            self.seconds[f"prep:{module_id}"] = round(time.monotonic() - t, 1)

    def mark(self, name: str) -> None:
        """記下從上一個記號到現在花了幾秒（執行紀錄看得出時間花在哪）。"""
        now = time.monotonic()
        self.seconds[f"step:{name}"] = round(now - self._at, 1)
        self._at = now

    # ------------------------------------------------------------ 執行
    def start(self, *modules: Module) -> None:
        """在背景執行；一次給好幾個＝同一個行程依序做（後面的要用到前面算出來的東西）。"""
        chain = list(modules)
        if self.workers == 1:
            self._finish(chain, _run_chain(chain, self.out))
            return
        while len(self._live) >= self.workers:
            self._collect()
        gc.collect()
        gc.freeze()  # 子行程的垃圾回收不去碰共用的物件，省記憶體
        ctx = multiprocessing.get_context("fork")
        recv, send = ctx.Pipe(duplex=False)
        proc = ctx.Process(target=_child, args=(chain, self.out, send), name=chain[0].id)
        proc.start()
        send.close()
        gc.unfreeze()
        self._live[recv] = (proc, chain, time.monotonic())

    def run(self, jobs: Iterable[Module | Sequence[Module]]) -> None:
        for job in jobs:
            self.start(*([job] if isinstance(job, Module) else job))
        self.wait()

    def wait(self) -> None:
        while self._live:
            self._collect()

    def _collect(self) -> None:
        for conn in wait(list(self._live)):
            assert isinstance(conn, Connection)
            proc, chain, _ = self._live.pop(conn)
            try:
                results = pickle.loads(conn.recv_bytes())
            except (EOFError, OSError):  # 行程被系統中止（例：記憶體不足）：沒有任何回報
                results = {}
            conn.close()
            proc.join()
            self._finish(chain, results)

    def _finish(self, chain: list[Module], results: dict[str, dict[str, Any]]) -> None:
        for m in chain:
            r = results.get(m.id) or {"error": "計算中途被中止（可能是記憶體不足）"}
            stage = self.out / STAGE / m.id
            if "error" in r:
                shutil.rmtree(stage, ignore_errors=True)
                self.fail(m.id, m.label, r["error"], has_previous=self.restore(m) > 0)
            else:
                move_tree(stage, self.out)
                self.reports[m.id] = r["report"]
                self.seconds[m.id] = r["seconds"]

    def restore(self, m: Module) -> int:
        """把前一版裡屬於這個模組的檔案放回來；回傳檔數。"""
        if self.previous is None:
            return 0
        n = 0
        for g in m.outputs:
            for src in sorted(self.previous.glob(g)):
                rel = src.relative_to(self.previous).as_posix()
                if src.is_file() and m.owns(rel):
                    dst = self.out / rel
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src, dst)
                    n += 1
        return n

    def meta_or_previous(self, module_id: str, key: str, value: Any) -> Any:
        """meta.json 裡跟著模組走的欄位：那個模組失敗時沿用前一版的值。"""
        return self.previous_meta(key) if module_id not in self.reports else value

    def close(self) -> None:
        shutil.rmtree(self.out / STAGE, ignore_errors=True)


def _run_chain(chain: list[Module], out: Path) -> dict[str, dict[str, Any]]:
    results: dict[str, dict[str, Any]] = {}
    for m in chain:
        stage = out / STAGE / m.id
        shutil.rmtree(stage, ignore_errors=True)
        stage.mkdir(parents=True)
        t = time.monotonic()
        try:
            report = m.run(stage) or {}
            if report.get("error"):  # 模組自己接住例外、寫在摘要裡
                raise ModuleError(str(report["error"]))
            stray = [r for r in _files(stage) if not m.owns(r)]
            if stray:
                raise ModuleError(f"寫出了沒有登記的檔案：{'、'.join(stray[:3])}")
            results[m.id] = {"report": report, "seconds": round(time.monotonic() - t, 1)}
        except Exception as exc:
            log.exception("%s 失敗", m.label)
            results[m.id] = {"error": str(exc) if isinstance(exc, ModuleError) else f"{type(exc).__name__}: {exc}"}
    return results


class ModuleError(RuntimeError):
    pass


def _child(chain: list[Module], out: Path, send: Connection) -> None:
    send.send_bytes(pickle.dumps(_run_chain(chain, out)))
    send.close()
    # 不做收尾（釋放共用的大面板很慢，而且沒有必要）
    logging.shutdown()
    os._exit(0)


def _files(root: Path) -> list[str]:
    return sorted(p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file())


def move_tree(src: Path, dst: Path) -> None:
    """把 src 底下的檔案搬進 dst（同一個磁碟，直接改名）。"""
    for p in src.rglob("*"):
        if p.is_file():
            to = dst / p.relative_to(src)
            to.parent.mkdir(parents=True, exist_ok=True)
            os.replace(p, to)
    shutil.rmtree(src, ignore_errors=True)
