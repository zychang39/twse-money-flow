"""指標效度的每日模式（M5）：同一天的資料，今天的訊號要跟完整評估完全相同；什麼時候要完整重算。"""

from __future__ import annotations

import json
import shutil
from datetime import date

import pytest

from pipeline.derive import dataset
from pipeline.derive.demo import build_store
from pipeline.evidence import daily
from pipeline.evidence import data as evdata
from pipeline.evidence.run import run_and_write

DAY = date(2026, 12, 24)  # 週四


@pytest.fixture(scope="module")
def full(tmp_path_factory):
    root = tmp_path_factory.mktemp("daily")
    ev = evdata.from_dataset(dataset.load(build_store(root / "data", days=320)))
    out = root / "full"
    out.mkdir()
    rep = run_and_write(ev, out, None)
    daily.write_state(out, DAY, "r1")
    return ev, out, rep


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def test_daily_mode_equals_full_evaluation(full, tmp_path):
    ev, out, rep = full
    prev = tmp_path / "prev"
    shutil.copytree(out, prev)
    # 把「今天」的欄位弄壞，確認真的有重算，不是照抄
    lib = read(prev / "strategies.json")
    for s in lib["strategies"]:
        if "today" in s:
            s["today"], s["today_note"] = [{"code": "x"}], "x"
    lib["date"], lib["env_today"] = "x", {}
    (prev / "strategies.json").write_text(json.dumps(lib))
    (prev / "evidence_today.json").write_text("{}")
    new = tmp_path / "new"
    new.mkdir()
    got = daily.refresh(ev, prev, new)
    for f in ("strategies.json", "evidence_today.json", "screen.json", "evidence.json"):
        assert read(new / f) == read(out / f), f
    assert got["mode"] == "daily" and got["stats_from"] == DAY.isoformat()
    # 訊號追蹤用的每日觸發也相同
    assert got["_signals"]["labels"] == rep["_signals"]["labels"]
    assert got["_signals"]["presets"].keys() == rep["_signals"]["presets"].keys()
    for k, v in rep["_signals"]["presets"].items():
        assert {d: c for d, c in v.items() if c} == got["_signals"]["presets"][k]
    # 個別指標與策略的明細照抄
    names = sorted(p.name for p in (out / "evidence").glob("*.json"))
    assert names and names == sorted(p.name for p in (new / "evidence").glob("*.json"))


def test_when_to_run_the_full_evaluation(full, tmp_path):
    _, out, _ = full
    assert daily.full_reason(None, DAY, "r1") == "沒有上一次的結果"
    assert daily.full_reason(tmp_path, DAY, "r1") == "沒有上一次的結果"
    assert daily.full_reason(out, DAY, "r1") is None
    assert daily.full_reason(out, date(2026, 12, 25), "r1") is None  # 同一週
    assert daily.full_reason(out, date(2026, 12, 26), "r1") == "新的一週"  # 週六
    assert daily.full_reason(out, date(2026, 12, 29), "r1") == "新的一週"  # 週六沒跑到，之後第一次補
    assert daily.full_reason(out, DAY, "r2") == "評估的程式或設定有變"
    broken = tmp_path / "broken"
    shutil.copytree(out, broken)
    (broken / "evidence.json").write_text(json.dumps({"meta": {"error": "x"}, "rows": []}))
    assert daily.full_reason(broken, DAY, "r1") == "上一次評估失敗"
    (broken / "evidence.json").write_text("{")
    assert daily.full_reason(broken, DAY, "r1") == "上一次的結果讀不出來"


def test_rules_fingerprint_is_stable():
    assert daily.rules_fingerprint() == daily.rules_fingerprint()
