"""輸出格式的檢查（M6，2026-12-27）：最常用的 16 種檔照 schema/data.json 檢查。

格式只定義一次：前端的型別（web/src/data/schema.gen.ts）由同一份產生。改了 pipeline 的輸出卻沒改 schema，這裡會失敗；
改了 schema 沒有重新產生型別，前端的檢查會失敗（npm run gen:types -- --check）。

- CI：用示範資料檢查，不符就擋下。
- 部署前（guard）：用真實資料檢查，不符只列警告、不擋部署——真實資料偶爾會有沒想到的空值，為此整站停更不划算。

只支援這份 schema 用到的寫法（$ref、type、enum、properties、required、additionalProperties、items、prefixItems、anyOf、allOf）。
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from functools import cache
from itertools import islice
from pathlib import Path
from typing import Any

FILE = Path(__file__).resolve().parents[1] / "schema" / "data.json"
#: 個股檔 2,000 多個格式相同：平均抽這麼多個檢查
SAMPLE = 60


@cache
def load() -> dict[str, Any]:
    return dict(json.loads(FILE.read_text(encoding="utf-8")))


def _is(value: Any, kind: str) -> bool:
    if kind == "null":
        return value is None
    if kind == "boolean":
        return isinstance(value, bool)
    if kind == "number":
        return isinstance(value, int | float) and not isinstance(value, bool)
    return isinstance(value, {"string": str, "array": list, "object": dict}[kind])


def errors(value: Any, schema: dict[str, Any], where: str = "") -> Iterator[str]:
    if "$ref" in schema:
        yield from errors(value, load()["$defs"][schema["$ref"].rsplit("/", 1)[1]], where)
        return
    if "enum" in schema and not any(value is e or (value == e and type(value) is type(e)) for e in schema["enum"]):
        yield f"{where or '（最外層）'}：{value!r} 不在 {schema['enum']}"
        return
    if "anyOf" in schema:
        tries = [list(islice(errors(value, s, where), 1)) for s in schema["anyOf"]]
        if all(tries):
            yield min((t[0] for t in tries), key=len) if value is None else max((t[0] for t in tries), key=len)
        return
    for s in schema.get("allOf", []):
        yield from errors(value, s, where)
    kinds = schema.get("type")
    if kinds is None:
        return
    kinds = [kinds] if isinstance(kinds, str) else kinds
    if not any(_is(value, k) for k in kinds):
        yield f"{where or '（最外層）'}：應該是 {'／'.join(kinds)}，實際是 {type(value).__name__}（{str(value)[:40]}）"
        return
    if isinstance(value, dict):
        props = schema.get("properties", {})
        for k in schema.get("required", []):
            if k not in value:
                yield f"{where}/{k}：缺少這個欄位"
        rest = schema.get("additionalProperties")
        for k, v in value.items():
            sub = props.get(k, rest if isinstance(rest, dict) else None)
            if sub is not None:
                yield from errors(v, sub, f"{where}/{k}")
    elif isinstance(value, list):
        if "prefixItems" in schema:
            if not schema.get("minItems", 0) <= len(value) <= schema.get("maxItems", len(value)):
                yield f"{where}：應該有 {schema['minItems']} 個值，實際 {len(value)} 個"
            for i, (v, s) in enumerate(zip(value, schema["prefixItems"], strict=False)):
                yield from errors(v, s, f"{where}[{i}]")
        elif schema.get("items"):
            for i, v in enumerate(value):
                yield from errors(v, schema["items"], f"{where}[{i}]")


def _files(out: Path, pattern: str) -> list[Path]:
    """這個格式要檢查的檔；個股檔平均抽樣，分檔與長歷史檔（.p2.json、.hist.json）是別的格式。"""
    if "*" not in pattern:
        return [out / pattern] if (out / pattern).exists() else []
    found = sorted(p for p in out.glob(pattern) if p.name.count(".") == 1)
    return found[:: max(1, len(found) // SAMPLE)]


def check(out: Path, limit: int = 20) -> list[str]:
    """out 底下的輸出不符合格式的地方（最多 limit 條）；沒有的檔不算錯（某些資料當天可能沒有）。"""
    found: list[str] = []
    doc = load()
    for pattern, name in doc["files"].items():
        for path in _files(out, pattern):
            data = json.loads(path.read_text(encoding="utf-8"))
            rel = path.relative_to(out)
            got = list(islice((f"{rel} {e}" for e in errors(data, {"$ref": f"#/$defs/{name}"})), 5))
            if pattern == "summary.json" and not got:  # 欄位名稱在 columns：轉成物件再檢查每一列
                rows = [dict(zip(data["columns"], r, strict=True)) for r in data["rows"]]
                got = list(
                    islice((f"{rel} {e}" for r in rows for e in errors(r, {"$ref": "#/$defs/StockRow"}, r["code"])), 5)
                )
            found += got
            if len(found) >= limit:
                return found[:limit]
    return found
