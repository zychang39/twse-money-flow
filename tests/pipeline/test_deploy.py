"""部署的決策（pipeline/deploy.py，M5）：什麼時候重算資料、發布用哪一份、退回、同一份程式不重測。"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest
import yaml

from pipeline import deploy as D

NOW = datetime(2026, 12, 27, 12, 0, tzinfo=UTC)
WORKFLOWS = Path(__file__).parents[2] / ".github" / "workflows"


def art(i: int, name: str, at: str, **kw) -> dict:
    run = {"id": 1000 + i, "head_branch": "main", "head_sha": f"sha{i}", "repository_id": 7, "head_repository_id": 7}
    return {"id": i, "name": name, "created_at": at, "expired": False, "workflow_run": {**run, **kw}}


WEB1, WEB2 = art(1, "site-web", "2026-12-26T01:00:00Z"), art(4, "site-web", "2026-12-27T01:00:00Z")
DATA1, DATA2 = art(2, "site-data-aaa", "2026-12-26T02:00:00Z"), art(3, "site-data-aaa", "2026-12-26T09:00:00Z")


def plan(event: str, arts: list[dict], fp: str = "aaa", **kw) -> tuple[str, str]:
    p = D.make_plan(event=event, fp=fp, artifacts=arts, now=NOW, **kw)
    return p["web"], p["data"]


def test_fingerprint_ignores_front_end_only_files():
    base = "100644 blob a1\tpipeline/cli.py\n100644 blob b1\tconfig/ui.yml\n100644 blob c1\tconfig/glossary.yml\n"
    assert D.fingerprint(base) == D.fingerprint(base.replace("c1", "c2"))  # 名詞說明只有前端會讀
    assert D.fingerprint(base) != D.fingerprint(base.replace("b1", "b2"))  # 參數會影響計算
    assert D.fingerprint(base) != D.fingerprint(base.replace("a1", "a2"))
    assert re.fullmatch(r"[0-9a-f]{12}", D.current_fingerprint())


def test_plan():
    arts = [WEB1, DATA1, DATA2]
    assert plan("workflow_run", arts) == ("build", "reuse")  # 只改畫面：不重算
    assert plan("workflow_run", arts, fp="bbb") == ("build", "build")  # 算法有變
    assert plan("workflow_dispatch", arts) == ("reuse", "build")  # 資料更新：不重建前端
    assert plan("workflow_dispatch", arts, quick=True) == ("reuse", "margin")
    assert plan("workflow_dispatch", arts, fp="bbb", quick=True) == ("reuse", "build")  # 沒有同一版算法的底 → 完整重算
    assert plan("workflow_dispatch", [], quick=True) == ("build", "build")  # 第一次
    assert plan("workflow_dispatch", arts, rollback="previous") == ("reuse", "reuse")
    # 改回舊的算法：同名但不是最新的那一份資料已經舊了，不能沿用
    old_then_new = [WEB1, DATA1, art(9, "site-data-bbb", "2026-12-27T00:00:00Z")]
    assert plan("workflow_run", old_then_new) == ("build", "build")
    # 太久沒推新版：前端快過期，資料更新時順便重建
    assert plan("workflow_dispatch", [art(1, "site-web", "2026-12-01T00:00:00Z"), DATA2]) == ("build", "build")
    assert plan("workflow_run", [WEB1, {**DATA2, "expired": True}]) == ("build", "build")


def release(n: int, web: dict, data: dict, at: str, pinned: str | None = None) -> dict:
    return {"number": n, "at": at, "web": D.slim(web), "data": D.slim(data), "pinned_at": pinned}


def test_resolve_uses_newest_of_each():
    got = D.make_resolve(artifacts=[WEB1, DATA1, DATA2, WEB2], releases=[])
    assert (got["web"]["id"], got["data"]["id"], got["pinned_at"]) == (4, 3, None)
    assert got["web"]["commit"] == "sha4" and got["data"]["run"] == 1003
    with pytest.raises(SystemExit):
        D.make_resolve(artifacts=[WEB1], releases=[])


def test_rollback_and_later_data_updates():
    arts = [WEB1, WEB2, DATA1, DATA2]
    r2 = release(12, WEB2, DATA2, "2026-12-27T01:10:00Z")
    r1 = release(11, WEB1, DATA1, "2026-12-26T02:10:00Z")
    got = D.make_resolve(artifacts=arts, releases=[r2, r1], rollback="previous")
    assert (got["web"]["id"], got["data"]["id"], got["pinned_at"]) == (1, 3, "now")  # 前端退、資料維持最新
    got = D.make_resolve(artifacts=arts, releases=[r2, r1], rollback="#11", with_data=True)
    assert (got["web"]["id"], got["data"]["id"]) == (1, 2)
    # 退回之後的資料更新：仍用退回的前端
    r3 = release(13, WEB1, DATA2, "2026-12-27T02:00:00Z", pinned="2026-12-27T02:00:00Z")
    new_data = art(5, "site-data-aaa", "2026-12-27T06:00:00Z")
    got = D.make_resolve(artifacts=[*arts, new_data], releases=[r3, r2, r1])
    assert (got["web"]["id"], got["data"]["id"], got["pinned_at"]) == (1, 5, "2026-12-27T02:00:00Z")
    # 之後推了更新的前端：換成新的
    fixed = art(6, "site-web", "2026-12-27T08:00:00Z")
    got = D.make_resolve(artifacts=[*arts, new_data, fixed], releases=[r3, r2, r1])
    assert (got["web"]["id"], got["pinned_at"]) == (6, None)
    with pytest.raises(SystemExit, match="#12"):
        D.make_resolve(artifacts=arts, releases=[r2, r1], rollback="99")
    with pytest.raises(SystemExit):
        D.make_resolve(artifacts=arts, releases=[], rollback="previous")


def test_already_tested_only_trusts_this_repo_and_green_runs():
    ok = art(1, "tested-abc", "2026-12-27T00:00:00Z", head_branch="claude/x")
    run = {1001: {"conclusion": "success", "path": ".github/workflows/ci.yml"}}
    assert D.already_tested([ok], run, "abc", 7)
    assert not D.already_tested([ok], run, "def", 7)
    assert not D.already_tested([ok], {1001: {**run[1001], "conclusion": "failure"}}, "abc", 7)
    assert not D.already_tested([ok], {1001: {**run[1001], "path": ".github/workflows/other.yml"}}, "abc", 7)
    fork = art(1, "tested-abc", "2026-12-27T00:00:00Z", head_repository_id=99)
    assert not D.already_tested([fork], run, "abc", 7)
    assert not D.already_tested([{**ok, "expired": True}], run, "abc", 7)


def test_only_main_artifacts_are_published():
    assert D.main_only([WEB1, art(8, "site-web", "2026-12-28T00:00:00Z", head_branch="claude/x")]) == [WEB1]


def test_record_and_load(tmp_path, monkeypatch):
    (tmp_path / "data").mkdir()
    (tmp_path / "data" / "meta.json").write_text(json.dumps({"market_date": "2026-12-24"}), encoding="utf-8")
    got = D.make_resolve(artifacts=[WEB1, DATA1], releases=[])
    (tmp_path / "resolved.json").write_text(json.dumps(got), encoding="utf-8")
    monkeypatch.setenv("GITHUB_RUN_NUMBER", "651")
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(tmp_path / "sum.md"))
    args = ["record", "--resolved", str(tmp_path / "resolved.json"), "--data", str(tmp_path / "data")]
    assert D.main([*args, "--out", str(tmp_path / "r" / "release.json")]) == 0
    rows = D.load_releases(tmp_path)
    assert rows[0]["number"] == 651 and rows[0]["market_date"] == "2026-12-24" and rows[0]["web"]["id"] == 1
    assert "#651" in (tmp_path / "sum.md").read_text(encoding="utf-8")


def test_workflows_keep_every_check_and_pin_actions():
    ci = yaml.safe_load((WORKFLOWS / "ci.yml").read_text(encoding="utf-8"))
    runs = "\n".join(str(s.get("run", "")) for j in ci["jobs"].values() for s in j["steps"])
    for need in ("ruff check", "ruff format --check", "mypy", "pytest", "demo-data", "check-json", "npm run lint",
                 "npm run typecheck", "contrast.py", "npm test", "npm run build", "--project=iphone --shard=",
                 "--project=sw-update", "align-audit.mjs"):  # fmt: skip
        assert need in runs, need
    shards = ci["jobs"]["e2e"]["strategy"]["matrix"]["shard"]
    assert shards == list(range(1, len(shards) + 1)) and f"/{len(shards)}" in runs  # 每一份都有跑
    assert set(ci["jobs"]["mark"]["needs"]) == {"python", "site", "web", "e2e", "audit"}  # 全部通過才做記號
    setup = WORKFLOWS.parent / "actions" / "setup-web" / "action.yml"
    for path in (WORKFLOWS / "ci.yml", WORKFLOWS / "deploy.yml", WORKFLOWS / "data.yml", setup):
        for ref in re.findall(r"uses: (actions/\S+)", path.read_text(encoding="utf-8")):
            assert re.search(r"@[0-9a-f]{40}$", ref), ref


def test_runs_without_packages():
    """部署的 plan／resolve／record／mark 與 CI 的 tested 不裝套件就執行：只用標準函式庫也要能載入。"""
    code = (
        "import sys, runpy\n"
        "for m in ('pandas', 'numpy', 'yaml', 'pyarrow', 'requests'): sys.modules[m] = None\n"
        "sys.argv = ['deploy', '--help']\n"
        "runpy.run_module('pipeline.deploy', run_name='__main__')\n"
    )
    got = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=Path(__file__).parents[2])
    assert got.returncode == 0, got.stderr[-400:]
