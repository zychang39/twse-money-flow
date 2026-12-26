"""單一工作清單（M6）：排程延遲、漏跑、中途中斷，下一次都補齊、不重複抓；可以切回原本的流程；同時寫入不互相覆蓋。"""

from __future__ import annotations

import argparse
from datetime import datetime

import pytest

from pipeline import cli, jobs, tasks
from pipeline.core import config
from pipeline.core.dates import TPE
from pipeline.core.store import DataStore
from pipeline.gitdata import merge_manifests


def at(text: str) -> datetime:
    return datetime.fromisoformat(text).replace(tzinfo=TPE)


class World:
    """假的外面世界：記下每個來源被抓了幾次；fail 裡的來源會失敗、boom 裡的會讓整個程式中斷。"""

    def __init__(self, tmp_path, monkeypatch):
        self.root = tmp_path
        self.calls: list[str] = []
        self.sent: list[dict] = []
        self.fail: set[str] = set()
        self.boom: set[str] = set()
        self.now = at("2026-11-02 09:00")
        monkeypatch.setitem(config.load("schedule"), "runner", "jobs")
        monkeypatch.setattr(cli, "now_tpe", lambda: self.now)
        monkeypatch.setattr(cli, "run_catchup_task", self._daily)
        monkeypatch.setattr(tasks, "task_periodic", self._periodic)
        monkeypatch.setattr(cli, "in_quiet_window", lambda now, cal: self.quiet)
        monkeypatch.setattr(
            "pipeline.notify.github.dispatch_workflow", lambda wf, inputs, ref="main": self.sent.append(inputs) or True
        )
        self.quiet = False

    def _daily(self, ctx, args):
        self.calls.append("daily")
        return {"progressed": False, "fixed": []}

    def _periodic(self, ctx, sources):
        (source,) = sources
        if source in self.boom:
            raise KeyboardInterrupt
        self.calls.append(source)
        ctx.note(source, "failed" if source in self.fail else "ok")

    def wake(self, when: str, schedule: str = "5 0 * * 1-5", minutes: float = 0) -> list[str]:
        self.now, self.calls = at(when), []
        args = argparse.Namespace(
            task="",
            schedule=schedule,
            source="",
            start="",
            end="",
            refresh="",
            stage="",
            data_dir=str(self.root),
            max_minutes=minutes,
            chain=True,
        )
        cli.cmd_run(args)
        return self.calls

    @property
    def manifest(self):
        return DataStore(self.root).load_manifest()


@pytest.fixture
def world(tmp_path, monkeypatch):
    w = World(tmp_path, monkeypatch)
    # 已經做到 10 月底的狀態：之後的到期日才算欠
    DataStore(tmp_path).save_manifest(
        {
            "jobs": {
                "weekly": {"period": "2026-10-31"},
                "revenue": {"period": "2026-10-11"},
                "financials": {"period": "2026-08-15"},
            }
        }
    )
    return w


WEEKLY = jobs.SOURCES["weekly"]


def test_nothing_overdue_only_checks_daily(world):
    assert world.wake("2026-11-02 08:05") == ["daily"]


@pytest.mark.parametrize("schedule", ["0 2 * * 6", "5 0 * * 1-5", "40 14 * * 1-5"])
def test_missed_weekly_is_done_by_whichever_wakes_first(world, schedule):
    """週六的排程漏掉（或延遲）：不管之後是哪一個排程先醒，都補上，而且只做一次。"""
    assert world.wake("2026-11-09 08:05", schedule) == ["daily", *WEEKLY]
    assert world.manifest["jobs"]["weekly"]["period"] == "2026-11-07"
    assert world.wake("2026-11-09 10:05") == ["daily"]
    assert world.wake("2026-11-13 22:40") == ["daily", "mops_revenue"]  # 11 日的月營收也漏了


def test_delayed_schedules_do_not_repeat(world):
    """延遲好幾小時的排程一個接一個醒來：第一個做完，後面的沒有事做。"""
    first = world.wake("2026-11-07 17:02", "0 2 * * 6")
    assert first == ["daily", *WEEKLY]
    assert [world.wake(f"2026-11-07 {h}:10", "0 2 * * 6") for h in (18, 19)] == [["daily"], ["daily"]]


def test_interrupted_run_continues_where_it_stopped(world):
    world.boom = {"cbc_rates"}
    with pytest.raises(KeyboardInterrupt):
        world.wake("2026-11-07 10:05")
    assert world.calls == ["daily", "tdcc_holders", "fin_detail", "cbc_money"]
    assert world.manifest["jobs"]["weekly"]["ok"] == ["tdcc_holders", "fin_detail", "cbc_money"]
    world.boom = set()
    assert world.wake("2026-11-07 11:05") == ["daily", *WEEKLY[3:]]


def test_failed_source_is_retried_alone_and_not_forever(world):
    world.fail = {"directors"}
    assert world.wake("2026-11-07 10:05") == ["daily", *WEEKLY]
    for h in range(11, 11 + jobs.MAX_TRIES - 1):
        assert world.wake(f"2026-11-07 {h}:05") == ["daily", "directors"]
    assert world.wake("2026-11-07 20:05") == ["daily"]  # 試滿了，留給資料健康頁顯示
    world.fail = set()
    assert world.wake("2026-11-14 10:05")[1:] == [*WEEKLY, "mops_revenue"]  # 下一期重新算


def test_out_of_time_leaves_the_rest_for_next_run(world, monkeypatch):
    monkeypatch.setattr(tasks.RunContext, "out_of_time", lambda self: len(world.calls) >= 3)
    assert world.wake("2026-11-07 10:05") == ["daily", "tdcc_holders", "fin_detail"]
    monkeypatch.setattr(tasks.RunContext, "out_of_time", lambda self: False)
    assert world.wake("2026-11-07 11:05") == ["daily", *WEEKLY[2:]]


def test_quarterly_and_long_outage(world):
    assert world.wake("2026-11-16 08:05") == ["daily", *WEEKLY, "mops_revenue", "financials", "fin_detail"]
    # 停了一個多月：月營收與週資料只補最近一期，不追過期太久的
    assert "financials" not in world.wake("2026-12-28 08:05")


def test_first_run_after_switch_uses_the_old_run_log(tmp_path):
    runs = [{"task": "periodic", "at": "2026-12-26T17:02:00+08:00"}]
    assert jobs.todo({"runs": runs}, at("2026-12-28 08:05")) == []
    assert [j.id for j in jobs.todo({"runs": runs}, at("2027-01-02 10:30"))] == ["weekly"]


def test_deferred_backfill_is_sent_once(world):
    st = DataStore(world.root)
    m = st.load_manifest()
    m["backfill_pending"] = {
        "task": "backfill",
        "source": "x",
        "start": "2026-01-01",
        "end": "2026-02-01",
        "deferred_at": "2026-11-02T18:00",
    }
    st.save_manifest(m)
    world.quiet = True
    world.wake("2026-11-02 19:00")
    assert world.sent == []
    world.quiet = False
    world.wake("2026-11-02 22:40", "40 14 * * 1-5")
    world.wake("2026-11-02 23:40")  # 那一段還在排隊：不重複送
    assert [x["source"] for x in world.sent] == ["x"]
    world.wake("2026-11-03 22:40")  # 隔天還在：那一次沒跑成，再送一次
    assert len(world.sent) == 2


def test_switching_back_uses_the_old_flow(world, monkeypatch):
    monkeypatch.setitem(config.load("schedule"), "runner", "relay")
    seen = []
    monkeypatch.setattr(tasks, "task_periodic", lambda ctx, sources: seen.append(sources))
    assert world.wake("2026-11-09 08:05") == ["daily"]  # 補抓只管每日資料
    assert world.wake("2026-11-14 10:05", "0 2 * * 6") == [] and seen == [None]  # 週六的排程自己跑原本的週期任務
    assert "weekly" not in (world.manifest["runs"][-1].get("jobs") or {})
    assert cli.resolve_task(argparse.Namespace(task="", schedule="40 14 * * 1-5")) == "resume"


def test_concurrent_writers_keep_the_furthest_progress():
    done = {
        "updated_at": "2026-11-07T12:00",
        "jobs": {"weekly": {"period": "2026-11-07"}, "resume": {"sent": {"a": "1"}}},
    }
    late = {
        "updated_at": "2026-11-07T13:00",
        "jobs": {
            "weekly": {"period": "2026-10-31", "trying": "2026-11-07", "ok": ["tdcc_holders"]},
            "revenue": {"period": "2026-10-11"},
            "resume": {"sent": {"b": "2"}},
        },
    }
    for ours, theirs in ((done, late), (late, done)):
        got = merge_manifests(ours, theirs)["jobs"]
        assert got["weekly"] == {"period": "2026-11-07"} and got["revenue"] == {"period": "2026-10-11"}
        assert got["resume"]["sent"] == {"a": "1", "b": "2"}
    half = {"weekly": {"period": "2026-10-31", "trying": "2026-11-07", "ok": ["a", "b"]}}
    assert merge_manifests({"jobs": half}, late)["jobs"]["weekly"] == half["weekly"]


def test_stalled_holders_backfill_is_restarted_once(world, monkeypatch):
    st = DataStore(world.root)
    m = st.load_manifest()
    m["holders_backfill"] = {"remaining": 5}
    st.save_manifest(m)
    monkeypatch.setattr(cli, "holders_stalled", lambda prog, now: bool(prog.get("remaining")))
    world.wake("2026-11-02 08:05")
    world.wake("2026-11-02 10:05")
    assert [x["task"] for x in world.sent] == ["holders_backfill"]


def test_three_writers_at_once_all_land(tmp_path):
    """每日任務、兩段回補同時寫入 data 分支：三邊的檔案、紀錄、工作清單進度都在，沒有誰蓋掉誰。"""
    import json
    import subprocess
    from concurrent.futures import ThreadPoolExecutor

    from pipeline import gitdata

    def git(*a, cwd):
        return subprocess.run(["git", *a], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()

    def clone(name):
        subprocess.run(
            ["git", "clone", "-q", "-b", "data", str(tmp_path / "remote.git"), str(tmp_path / name)], check=True
        )
        git("config", "user.email", "t@t", cwd=tmp_path / name)
        git("config", "user.name", "t", cwd=tmp_path / name)
        return tmp_path / name

    git("init", "--bare", "-q", "-b", "data", str(tmp_path / "remote.git"), cwd=tmp_path)
    (tmp_path / "seed").mkdir()
    git("init", "-q", "-b", "data", cwd=tmp_path / "seed")
    (tmp_path / "seed" / "manifest.json").write_text(
        json.dumps({"updated_at": "2026-11-07T10:00", "sources": {}, "runs": []})
    )
    git("add", ".", cwd=tmp_path / "seed")
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "seed", cwd=tmp_path / "seed")
    git("push", "-q", str(tmp_path / "remote.git"), "data", cwd=tmp_path / "seed")
    work = {
        "a": {"weekly": {"period": "2026-11-07"}},
        "b": {"revenue": {"period": "2026-11-11"}},
        "c": {"weekly": {"period": "2026-10-31", "trying": "2026-11-07", "ok": ["x"]}},
    }
    dirs = {k: clone(k) for k in work}
    for i, (k, d) in enumerate(dirs.items()):
        (d / "raw").mkdir()
        (d / "raw" / f"{k}.csv").write_text(k)
        m = {
            "updated_at": f"2026-11-07T1{i}:30",
            "sources": {},
            "runs": [{"task": k, "at": f"2026-11-07T1{i}:30"}],
            "jobs": work[k],
        }
        (d / "manifest.json").write_text(json.dumps(m))
    with ThreadPoolExecutor(3) as pool:
        got = list(
            pool.map(
                lambda kv: gitdata.commit_and_push(kv[1], kv[0], squash_monthly=False, sleep=lambda s: None),
                dirs.items(),
            )
        )
    assert all(x.startswith("pushed") for x in got)
    final = clone("final")
    assert {p.name for p in (final / "raw").iterdir()} == {"a.csv", "b.csv", "c.csv"}
    m = json.loads((final / "manifest.json").read_text())
    assert [r["task"] for r in m["runs"]] == ["a", "b", "c"]
    assert m["jobs"] == {"weekly": {"period": "2026-11-07"}, "revenue": {"period": "2026-11-11"}}
