"""首頁用的精簡檔（M10）：欄位是完整檔的子集、數值逐列相同、沒有完整檔時不產生。"""

from __future__ import annotations

import json

from pipeline.derive import light as L


def test_core_is_a_subset_with_identical_values(tmp_path):
    cols = [*reversed(L.CORE_COLUMNS), "roe", "whale_pct"]
    rows = [[f"{c}{i}" for c in cols] for i in range(3)]
    (tmp_path / "summary.json").write_text(json.dumps({"date": "d", "columns": cols, "rows": rows}), encoding="utf-8")
    strategies = [{"id": "a", "label": "甲", "grade": {"id": "valid"}, "today": [{"code": "1"}], "curve": [1] * 99}]
    (tmp_path / "strategies.json").write_text(
        json.dumps({"date": "d", "judge_meta": {}, "strategies": strategies}), encoding="utf-8"
    )
    assert L.write(tmp_path) == {"summary": 3, "strategies": 1}
    core = json.loads((tmp_path / "summary_core.json").read_text(encoding="utf-8"))
    assert core["date"] == "d" and core["columns"] == L.CORE_COLUMNS
    full = [dict(zip(cols, r, strict=True)) for r in rows]
    for got, want in zip(core["rows"], full, strict=True):
        assert dict(zip(core["columns"], got, strict=True)) == {c: want[c] for c in L.CORE_COLUMNS}
    lite = json.loads((tmp_path / "strategies_lite.json").read_text(encoding="utf-8"))
    assert lite == {
        "date": "d",
        "strategies": [{"id": "a", "label": "甲", "grade": {"id": "valid"}, "today": [{"code": "1"}]}],
    }


def test_missing_files_are_skipped(tmp_path):
    (tmp_path / "strategies.json").write_text("{壞掉", encoding="utf-8")
    assert L.write(tmp_path) == {}
    assert not list(tmp_path.glob("*_core.json"))
