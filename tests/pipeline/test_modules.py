"""模組執行器（M5）：同時算的結果與依序相同、某一塊失敗沿用前一版、每個輸出檔都有歸屬。"""

from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

import pytest

from pipeline.derive import extras, stockdetail
from pipeline.derive import flags as flagmod
from pipeline.derive.demo import build_store
from pipeline.derive.export import build_web
from pipeline.derive.modules import Module, Runner
from pipeline.derive.stocks import realign


def put(name: str, value: object, **extra: object):
    def run(out: Path) -> dict:
        (out / name).parent.mkdir(parents=True, exist_ok=True)
        (out / name).write_text(json.dumps(value))
        return dict(extra)

    return run


def boom(out: Path) -> dict:
    (out / "b.json").write_text("half")  # 寫到一半才出錯
    raise ValueError("格式變了")


@pytest.fixture
def previous(tmp_path) -> Path:
    prev = tmp_path / "prev"
    prev.mkdir()
    (prev / "meta.json").write_text(json.dumps({"market_date": "2026-12-23", "esb": {"stocks": 9}}))
    (prev / "b.json").write_text('"old"')
    return prev


@pytest.mark.parametrize("workers", [1, 3])
def test_failed_module_keeps_previous_version(tmp_path, previous, workers):
    r = Runner(tmp_path / "out", previous, workers)
    r.run([Module("a", "甲", put("a.json", 1, n=1), ("a.json",)), Module("b", "乙", boom, ("b.json",))])
    assert json.loads((r.out / "a.json").read_text()) == 1 and r.reports["a"] == {"n": 1}
    assert json.loads((r.out / "b.json").read_text()) == "old"  # 前一版，不是寫到一半的
    assert [(m["id"], m["label"], m["status"], m["asof"]) for m in r.failed] == [("b", "乙", "stale", "2026-12-23")]
    assert "格式變了" in r.failed[0]["error"]
    assert r.meta_or_previous("b", "esb", None) == {"stocks": 9} and r.meta_or_previous("a", "esb", None) is None


def test_stale_date_does_not_move_forward(tmp_path, previous):
    """連續失敗好幾天：寫的是內容真正的日期，不是昨天。"""
    (previous / "meta.json").write_text(
        json.dumps({"market_date": "2026-12-24", "modules": [{"id": "b", "asof": "2026-12-20"}]})
    )
    r = Runner(tmp_path / "out", previous, 1)
    r.run([Module("b", "乙", boom, ("b.json",))])
    assert r.failed[0]["asof"] == "2026-12-20"


def test_no_previous_version(tmp_path):
    r = Runner(tmp_path / "out", None, 1)
    r.run([Module("b", "乙", boom, ("b.json",))])
    assert r.failed[0]["status"] == "missing" and not (r.out / "b.json").exists()


def test_killed_process_counts_as_failure(tmp_path, previous):
    """行程被系統中止（例：記憶體不足）也沿用前一版，不會卡住。"""
    r = Runner(tmp_path / "out", previous, 2)
    r.run([Module("b", "乙", lambda out: os._exit(9), ("b.json",)), Module("a", "甲", put("a.json", 1), ("a.json",))])
    assert json.loads((r.out / "b.json").read_text()) == "old" and "a" in r.reports


def test_chain_shares_state_and_isolates_failures(tmp_path):
    shared: dict = {}

    def first(out: Path) -> dict:
        shared["x"] = 5
        return {}

    r = Runner(tmp_path / "out", None, 2)
    r.run(
        [
            [
                Module("one", "一", first, ()),
                Module("bad", "二", boom, ("b.json",)),
                Module("three", "三", lambda out: {"x": shared["x"]}, ()),
            ]
        ]
    )
    assert r.reports["three"] == {"x": 5} and [m["id"] for m in r.failed] == ["bad"]


def test_unregistered_output_is_an_error(tmp_path):
    r = Runner(tmp_path / "out", None, 1)
    r.run([Module("a", "甲", put("other.json", 1), ("a.json",))])
    assert "other.json" in r.failed[0]["error"]


def test_realign_matches_dates():
    prev = ["d1", "d2", "d3"]
    assert realign([1, 2, 3], prev, ["d2", "d3", "d4"]) == [2, 3, None]
    assert realign({"foreign20": [1, 2, 3]}, prev, ["d3"]) == {"foreign20": [3]}
    assert realign([1, 2], prev, ["d1"]) is None  # 長度對不上：寧可沒有


# ------------------------------------------------------------------ 整個網站
@pytest.fixture(scope="module")
def site(tmp_path_factory) -> tuple[Path, Path]:
    root = tmp_path_factory.mktemp("site")
    build_store(root / "data", days=80)
    build_web(root / "data", root / "base", demo=True, workers=1)
    return root / "data", root / "base"


def files(root: Path) -> dict[str, object]:
    out: dict[str, object] = {}
    for p in sorted(root.rglob("*.json")):
        rel = p.relative_to(root).as_posix()
        data = json.loads(p.read_text(encoding="utf-8"))
        if rel == "meta.json":
            data.pop("generated_at")
        if rel == "evidence.json":
            data["meta"].pop("seconds", None)
            data["meta"].pop("generated_at", None)
        out[rel] = data
    return out


def test_parallel_equals_sequential(site, tmp_path):
    data, base = site
    rep = build_web(data, tmp_path / "out", demo=True, workers=4)
    assert rep["failed"] == []
    a, b = files(base), files(tmp_path / "out")
    assert a.keys() == b.keys()
    assert [k for k in a if a[k] != b[k]] == []
    assert not (tmp_path / "out" / ".stage").exists()


def test_broken_modules_do_not_stop_the_site(site, tmp_path, monkeypatch):
    """故意讓風險旗標、行事曆、注意處置三塊出錯：網站照常產生，那幾塊是前一版的內容。"""
    data, base = site
    prev = tmp_path / "prev"
    shutil.copytree(base, prev)
    summary = json.loads((prev / "summary.json").read_text())
    at = summary["columns"].index("flags")
    summary["rows"][0][at] = [{"id": "old", "label": "前一版的旗標"}]
    code = summary["rows"][0][0]
    (prev / "summary.json").write_text(json.dumps(summary))
    (prev / "calendar.json").write_text(json.dumps({"date": "2026-09-23", "events": []}))

    def broken(*_a, **_k):
        raise KeyError("code")

    monkeypatch.setattr(flagmod, "build_flags", broken)
    monkeypatch.setattr(extras, "calendar_file", broken)
    monkeypatch.setattr(stockdetail, "attention_block", broken)
    out = tmp_path / "out"
    rep = build_web(data, out, demo=True, previous=prev, workers=2)
    assert {m["id"] for m in rep["failed"]} == {"flags", "calendar", "attn"}
    meta = json.loads((out / "meta.json").read_text())
    assert {m["label"] for m in meta["modules"]} == {"風險旗標", "行事曆", "注意與處置"}
    assert all(m["status"] == "stale" and m["asof"] == "2026-09-24" for m in meta["modules"])
    new = json.loads((out / "summary.json").read_text())
    row = next(r for r in new["rows"] if r[0] == code)
    assert row[at] == [{"id": "old", "label": "前一版的旗標"}] and len(new["rows"]) == len(summary["rows"])
    assert json.loads((out / "calendar.json").read_text())["date"] == "2026-09-23"
    stock, before = (json.loads((d / "stocks" / f"{code}.json").read_text()) for d in (out, base))
    assert stock["attn"] == before["attn"] and stock["c"] == before["c"] and stock["chip"] == before["chip"]


def test_too_many_broken_stocks_stops_the_build(site, tmp_path, monkeypatch):
    """不是個案（大量個股都算不出來）：不部署，保留整個前一版。"""
    from pipeline.derive import stocks

    data, base = site

    def broken(*_a, **_k):
        raise ValueError("壞了")

    monkeypatch.setattr(stocks, "stock_metrics", broken)
    with pytest.raises(RuntimeError, match="檔個股算不出來"):
        build_web(data, tmp_path / "out", demo=True, previous=base, workers=1)
