"""首頁用的精簡檔（2026-12-27，M10）：從完整檔挑欄位另存一份，完整檔照樣輸出。

- summary_core.json／esb_core.json：清單、簡報、今日流程用得到的欄位（完整的 summary.json 壓縮後約 300 KB，手機第一次打開要等）。
- strategies_lite.json：只有分級與今日觸發（完整的 strategies.json 含每套策略的淨值曲線，約 235 KB）。

放在收尾（export.finish）做：不管那一塊是今天重算、每日模式或沿用前一版，兩份一定來自同一個檔案。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pipeline.derive.export import write_json

#: 前端 web/src/data/api.ts 的 loadSummaryCore 讀這一份；加欄位時兩邊都不用改別的地方
CORE_COLUMNS = [
    "code", "name", "market", "industry", "close", "change", "change_pct", "volume_lots", "last_trade_date", "trade_status", "adj_ev",
    "foreign_net_lots", "trust_net_lots", "foreign_streak", "trust_streak", "margin_balance", "margin_change", "vol_ratio", "vol20_lots",
    "rs_percentile", "composite", "chip", "momentum", "fundamental", "valuation", "flags", "new_flags",
]  # fmt: skip
LITE_KEYS = ("id", "label", "subtitle", "grade", "grade_label", "enabled", "limited", "today")


def _read(path: Path) -> dict[str, Any] | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def pick_columns(table: dict[str, Any], columns: list[str]) -> dict[str, Any]:
    ix = [table["columns"].index(c) for c in columns if c in table["columns"]]
    rest = {k: v for k, v in table.items() if k not in ("columns", "rows")}
    return {**rest, "columns": [table["columns"][i] for i in ix], "rows": [[r[i] for i in ix] for r in table["rows"]]}


def write(out: Path) -> dict[str, int]:
    done: dict[str, int] = {}
    for name in ("summary", "esb"):
        table = _read(out / f"{name}.json")
        if table and "columns" in table:
            write_json(out / f"{name}_core.json", pick_columns(table, CORE_COLUMNS))
            done[name] = len(table["rows"])
    lib = _read(out / "strategies.json")
    if lib and "strategies" in lib:
        rows = [{k: s[k] for k in LITE_KEYS if k in s} for s in lib["strategies"]]
        write_json(out / "strategies_lite.json", {"date": lib.get("date"), "strategies": rows})
        done["strategies"] = len(rows)
    return done
