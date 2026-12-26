"""指標效度評估的每日模式（M5，2026-12-27）。

完整評估（事件研究、判定、分級、組合模擬、隨機對照）看的是近十年的統計，多一天資料幾乎不會改變結論，卻占部署時間約三成。
改成每週一次：每週六起的第一次部署重算；程式或設定有變時也重算。平日沿用上一次的統計與分級，只重算「今天的訊號」：

- evidence_today.json：有效指標與上架策略的近期觸發、接近觸發。
- strategies.json：每套策略的今日觸發、今日環境（統計欄位不動）。
- screen.json：目前篩出、觸發日、第幾日、觸發以來報酬、今日新觸發。
- 訊號追蹤用的每日觸發。

這幾項跟完整評估用同一批函式，同一天的資料兩種模式的結果必須完全相同（tests/pipeline/test_evidence_daily.py）。
"""

from __future__ import annotations

import hashlib
import json
import logging
import shutil
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

import numpy as np

from pipeline.core import config
from pipeline.evidence import catalog, engine, judge, periods, run, strategies, swing, universe, verdict
from pipeline.evidence import indicators as ind
from pipeline.evidence.data import EvData, cfg

log = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parents[2]
STATE = "evidence_state.json"
#: 完整評估的輸出（每日模式先整批沿用，再改寫今天的部分）
FILES = ("evidence.json", "evidence_today.json", "strategies.json", "screen.json", STATE)
DIRS = ("evidence", "strategy")
#: 會影響統計的程式與設定：任何一個變了就重算
CODE = ("pipeline/evidence", "pipeline/derive/adjust.py", "pipeline/derive/indicators.py")
CONFIG = ("evidence", "strategies", "swing", "costs")
WEEKLY_ANCHOR = 5  # 週六（週一＝0）


def rules_fingerprint(root: Path = ROOT) -> str:
    h = hashlib.sha256()
    paths = [p for c in CODE for p in ([root / c] if (root / c).is_file() else sorted((root / c).rglob("*.py")))]
    paths += [root / "config" / f"{n}.yml" for n in CONFIG]
    for p in paths:
        if p.exists() and p.name != "daily.py":
            h.update(str(p.relative_to(root)).encode())
            h.update(p.read_bytes())
    return h.hexdigest()[:16]


def last_anchor(today: date) -> date:
    """最近一個週六（含今天）。"""
    return today - timedelta(days=(today.weekday() - WEEKLY_ANCHOR) % 7)


def full_reason(prev: Path | None, today: date, rules: str) -> str | None:
    """要不要完整重算：回傳原因；None＝用每日模式。"""
    if prev is None or not all((prev / f).exists() for f in FILES):
        return "沒有上一次的結果"
    try:
        st = json.loads((prev / STATE).read_text(encoding="utf-8"))
        ev = json.loads((prev / "evidence.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return "上一次的結果讀不出來"
    if (ev.get("meta") or {}).get("error"):
        return "上一次評估失敗"
    if st.get("rules") != rules:
        return "評估的程式或設定有變"
    if str(st.get("full_on") or "") < last_anchor(today).isoformat():
        return "新的一週"
    return None


def write_state(out: Path, today: date, rules: str) -> None:
    (out / STATE).write_text(json.dumps({"full_on": today.isoformat(), "rules": rules}), encoding="utf-8")


def copy_previous(prev: Path, out: Path) -> None:
    for f in FILES:
        shutil.copy2(prev / f, out / f)
    for d in DIRS:
        if (prev / d).is_dir():
            shutil.copytree(prev / d, out / d, dirs_exist_ok=True)


def _read(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def refresh(ev: EvData, prev: Path, out: Path) -> dict[str, Any]:
    """沿用 prev 的統計與分級，重算今天的訊號，寫到 out。回傳與完整評估相同形狀的摘要（含訊號追蹤用的 _signals）。"""
    from pipeline.derive.export import write_json, write_json_sized

    t0 = time.monotonic()
    copy_previous(prev, out)
    c = cfg()
    uni = universe.build(ev, c["universe"])
    mk = engine.market(ev, uni, c)
    f = ind.build_features(ev, uni, c["indicators"])
    tests = {t.id: t for t in catalog.build(ev, f, c["indicators"], uni)}
    rows = {r["id"]: r for r in _read(out / "evidence.json")["rows"]}
    lib = _read(out / "strategies.json")
    H = int(c["primary_horizon"])
    j = judge.jcfg(c)
    today_tests = _today_tests(tests, rows, ev, uni, H)
    masks = _strategy_masks(lib, tests, rows, ev, f, uni, mk, c)
    signals = _refresh_library(lib, masks, {k: t.basis for k, t in tests.items()}, ev, mk, uni)
    listed = [s for s in lib["strategies"] if s.get("enabled")]
    window = int(j["trigger_window"])
    dates, codes = list(ev.dates), list(ev.codes)
    write_json(
        out / "evidence_today.json",
        {
            "date": dates[-1],
            "tests": today_tests,
            "strategies": {
                s["id"]: {
                    "window": window,
                    "t": judge.recent_triggers(masks[s["id"]], uni, dates, codes, window) if s["id"] in masks else {},
                }
                for s in listed
            },
            "window": window,
        },
    )
    screen = _read(out / "screen.json")
    ctx = {"ev": ev, "mk": mk, "uni": uni}
    for row in screen["strategies"]:
        if row["id"] in masks:
            row.update(periods.screen_now(ctx, masks[row["id"]], int(j["horizon"])))
    write_json(out / "screen.json", screen)
    size = write_json_sized(out / "strategies.json", lib)
    log.info("指標效度：沿用 %s 的統計，只重算今日訊號（%.0f 秒）", _state_day(out), time.monotonic() - t0)
    return {
        "mode": "daily",
        "stats_from": _state_day(out),
        "strategies_bytes": size,
        "strategies": len(listed),
        "seconds": round(time.monotonic() - t0),
        "verdict_changes": [],
        "_signals": {
            "presets": {s["id"]: signals[s["id"]] for s in listed if s["id"] in signals},
            "labels": {s["id"]: (s["label"], s["subtitle"]) for s in lib["strategies"]},
        },
    }


def _state_day(out: Path) -> str:
    return str(_read(out / STATE).get("full_on"))


def _main_mask(t: catalog.Test, row: dict[str, Any]) -> np.ndarray | None:
    """主結果的訊號：固定參數的指標看 main；有參數格的看上一次完整評估選出的那一格。"""
    if row.get("param") and t.grid:
        return next((cell.mask for cell in t.grid if cell.key == row["param"]), None)
    return t.variants["main"][1] if "main" in t.variants else None


def _today_tests(
    tests: dict[str, catalog.Test], rows: dict[str, dict[str, Any]], ev: EvData, uni: np.ndarray, H: int
) -> dict[str, Any]:
    """有效與環境依賴的指標：近期觸發與接近觸發（參數沿用上一次選出的那一組）。"""
    out = {}
    for tid, row in rows.items():
        t = tests.get(tid)
        if t is None or t.kind != "event" or row.get("verdict") not in (verdict.VALID, verdict.ENV):
            continue
        res = {"grid": {"chosen": row["param"]} if row.get("param") else None}
        mask = _main_mask(t, row)
        if mask is not None:
            out[tid] = run.stock_states(t, res, mask, ev, uni, 25 if t.data == "revenue" else H)
    return out


def _strategy_masks(
    lib: dict[str, Any],
    tests: dict[str, catalog.Test],
    rows: dict[str, dict[str, Any]],
    ev: EvData,
    f: dict[str, Any],
    uni: np.ndarray,
    mk: engine.Market,
    c: dict[str, Any],
) -> dict[str, np.ndarray]:
    """每套策略的訊號遮罩（停用的也要算：列表會顯示它的今日觸發）。"""
    specs = {s["id"]: s for s in swing.cfg()["strategies"]}
    out: dict[str, np.ndarray] = {}
    for s in lib["strategies"]:
        if s.get("kind") == "swing":
            spec = specs.get(s["id"])
            if spec and swing.period_start(spec, ev, f, uni, c) is not None:
                out[s["id"]] = swing.signal_mask(spec, ev, f, uni, mk, dict(spec.get("params") or {}))
        elif s.get("test") in tests:
            mask = _main_mask(tests[s["test"]], rows.get(s["test"]) or {})
            if mask is not None:
                out[s["id"]] = mask
    return out


def _refresh_library(
    lib: dict[str, Any],
    masks: dict[str, np.ndarray],
    basis: dict[str, list[Any]],
    ev: EvData,
    mk: engine.Market,
    uni: np.ndarray,
) -> dict[str, dict[str, list[str]]]:
    """改寫 strategies.json 裡跟「今天」有關的欄位；回傳近 250 日每天的首次觸發（訊號追蹤用）。"""
    T = len(ev.dates)
    last = T - 1
    H = int(config.load("strategies").get("horizon", cfg()["primary_horizon"]))
    lib["date"] = ev.dates[last]
    lib["env_today"] = {k: bool(getattr(mk, v)[last]) for k, v in strategies.ENV_STATE.items()}
    signals: dict[str, dict[str, list[str]]] = {}
    for s in lib["strategies"]:
        if s["id"] not in masks or "today" not in s:  # 沒有評估結果的策略
            continue
        is_swing = s.get("kind") == "swing"
        hold = int((s.get("swing") or {}).get("hold") or H) if is_swing else H
        first = engine.first_triggers(masks[s["id"]], uni, hold)
        s["today"] = [
            {
                "code": ev.codes[i],
                "name": ev.names.get(ev.codes[i], ev.codes[i]),
                "basis": [] if is_swing else strategies.basis_values(basis.get(s["test"]) or [], ev, ev.codes[i], last),
            }
            for i in np.nonzero(first[last])[0]
        ]
        env = s.get("env")
        if env:
            on = lib["env_today"][env["dim"]]
            env["today"] = on if env["side"] == "on" else not on
        if is_swing:
            s["today_note"] = None if s["today"] else f"{ev.dates[last]} 收盤後沒有股票首次同時符合全部條件。"
        else:
            s["today_note"] = strategies.today_note(s, ev, mk, last)
        signals[s["id"]] = {
            ev.dates[t]: [ev.codes[i] for i in np.nonzero(first[t])[0]]
            for t in range(max(0, T - 250), T)
            if first[t].any()
        }
    return signals


def today_tpe() -> date:
    from pipeline.core.dates import TPE

    return datetime.now(TPE).date()
