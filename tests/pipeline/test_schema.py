"""輸出格式（M6）：示範資料符合 schema；故意改掉一個欄位的型別、拿掉必要欄位、塞進沒定義的值，檢查都會失敗。"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from pipeline import cli, schema
from pipeline.derive import guard

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    from pipeline.derive.demo import build_store
    from pipeline.derive.export import build_web

    root = tmp_path_factory.mktemp("schema")
    build_store(root / "data", days=80)
    build_web(root / "data", root / "out", demo=True)
    return root / "out"


@pytest.fixture
def out(tmp_path, site):
    for pattern in schema.load()["files"]:
        for p in site.glob(pattern):
            (tmp_path / p.relative_to(site)).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(p, tmp_path / p.relative_to(site))
    return tmp_path


def edit(path: Path, fn) -> None:
    data = json.loads(path.read_text(encoding="utf-8"))
    fn(data)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def test_demo_output_matches(out, capsys):
    assert schema.check(out) == []
    assert cli.main(["check-schema", "--out", str(out)]) == 0


@pytest.mark.parametrize(
    ("file", "change", "message"),
    [
        ("meta.json", lambda d: d.update(market_date=20261224), "market_date：應該是 string／null"),
        ("meta.json", lambda d: d.pop("sources_failed"), "sources_failed：缺少這個欄位"),
        ("meta.json", lambda d: d.update(status="maybe"), "status：'maybe' 不在"),
        ("index.json", lambda d: d["dates"].append(1), "應該是 string"),
        ("stocks/2330.json", lambda d: d["c"].__setitem__(3, "100"), "/c[3]：應該是 number／null"),
        (
            "summary.json",
            lambda d: d["rows"][0].__setitem__(d["columns"].index("close"), "1,000"),
            "/close：應該是 number／null",
        ),
        ("sectors.json", lambda d: next(iter(d["stocks"].values())).pop(), None),
    ],
)
def test_changed_output_is_caught(out, file, change, message):
    edit(out / file, change)
    found = schema.check(out)
    if message is None:  # 選用的最後一個值沒有也可以
        assert found == []
        return
    assert found and file in found[0] and message in found[0]
    assert cli.main(["check-schema", "--out", str(out)]) == 1
    # 部署前的守門只提醒，不因為格式擋下整站
    got = guard.check(out, None)
    assert any("格式不符" in w for w in got["warnings"]) and not any("格式不符" in e for e in got["errors"])


def test_every_definition_is_used_and_resolvable():
    doc = schema.load()
    text = json.dumps(doc)
    for name in doc["files"].values():
        assert name in doc["$defs"]
    for name in doc["$defs"]:
        assert f'#/$defs/{name}"' in text or name in doc["files"].values() or name == "StockRow"
