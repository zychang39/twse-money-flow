"""單一工作清單（M6，2026-12-27；config/schedule.yml `runner`、METHODOLOGY §12.2）。

以前每個排程各管一件事：週六抓集保、11 日抓營收、期限後抓季報、22:40 接續回補。GitHub 的排程會延遲、也會整個漏掉，漏掉的那一件就要等下一週。
現在不管是哪一次被叫醒，都照同一份清單依序處理「現在還欠什麼」：

1. daily：應已公布但還沒拿到的每日資料、每日任務的其他來源、複查（pipeline/freshness.py，原本的補抓）
2. weekly／revenue／financials：期限已經過了、而且還沒做過的週、月、季工作
3. resume：交易日 13:30–22:30 延後的回補

- 做過的記在 manifest `jobs`（哪一期、什麼時候）；同一期只做一次，所以重複叫醒不會重抓。
- 每做完一件就記下來：中途被中斷，下次從沒做完的那一件接著做。
- 來源失敗不算做過，下次只重試失敗的那幾個；同一期最多試 MAX_TRIES 次（之後由資料健康頁顯示，不無限重試）。
- 一次的時間不夠時，剩下的留給下一次；期限過了 KEEP_DAYS 天還沒做成就放棄那一期，等下一期。
- `runner: relay` 切回原本的流程：每個排程各管各的，這個檔案完全不參與。
"""

from __future__ import annotations

import argparse
import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any

from pipeline.core import config
from pipeline.core.dates import TPE

log = logging.getLogger(__name__)

#: 改由清單處理的任務（data.yml 的這些排程都跑同一份清單）
LISTED = frozenset({"catchup", "periodic", "resume"})
MAX_TRIES = 4
KEEP_DAYS = 20
RESEND_HOURS = 20
#: 週期工作 → 要跑的來源（tasks.task_periodic 認得的名字）
SOURCES = {
    "weekly": [
        "tdcc_holders",
        "fin_detail",
        "cbc_money",
        "cbc_rates",
        "directors",
        "tpex_delisted",
        "investor_conference",
    ],
    "revenue": ["mops_revenue"],
    "financials": ["financials", "fin_detail"],
}
LABELS = {
    "daily": "每日資料",
    "weekly": "每週資料（集保等）",
    "revenue": "月營收",
    "financials": "季報",
    "resume": "接續回補",
}


def enabled() -> bool:
    return str(config.load("schedule").get("runner", "relay")) == "jobs"


@dataclass(frozen=True)
class Job:
    id: str
    #: 哪一期（到期日）；每日資料與接續回補沒有
    period: str | None
    why: str


def _at(d: date, hh: int) -> datetime:
    return datetime.combine(d, time(hh), TPE)


def last_due(job: str, now: datetime) -> datetime:
    """這個工作最近一次到期的時間（台北）；跟原本的排程同一天、同一個時間。"""
    today = now.date()
    if job == "weekly":  # 週六 10:00
        d = today - timedelta(days=(today.weekday() - 5) % 7)
        return _at(d, 10) if _at(d, 10) <= now else _at(d - timedelta(days=7), 10)
    if job == "revenue":  # 每月 11 日 11:00（MOPS 彙總表以 today 決定抓哪個月）
        d = today.replace(day=11)
        return _at(d, 11) if _at(d, 11) <= now else _at((today.replace(day=1) - timedelta(days=1)).replace(day=11), 11)
    # 季報、年報：法定期限的次日 11:00
    out = []
    for year in (today.year - 1, today.year):
        for md in config.thresholds()["backtest"]["financial_deadlines"].values():
            m, day = (int(x) for x in str(md).split("-"))
            out.append(_at(date(year, m, day) + timedelta(days=1), 11))
    return max(t for t in out if t <= now)


def _done(manifest: dict[str, Any], job: str) -> str:
    """最近做完的一期。還沒有紀錄（第一次改用清單）→ 用原本排程最後一次跑的時間推。"""
    st = (manifest.get("jobs") or {}).get(job) or {}
    if st.get("period"):
        return str(st["period"])
    runs = [r for r in manifest.get("runs") or [] if r.get("task") == "periodic"]
    if not runs:
        return ""
    return last_due(job, datetime.fromisoformat(str(runs[-1]["at"]))).date().isoformat()


def resume_due(manifest: dict[str, Any], now: datetime, *, stalled: bool = False) -> bool:
    """有延後（或停擺）的回補，而且還沒送出過（送出超過 RESEND_HOURS 小時還在＝那一次沒跑成，再送一次）。"""
    sent = ((manifest.get("jobs") or {}).get("resume") or {}).get("sent") or {}
    for key, slot in manifest.items():
        if not key.endswith("_pending") or not isinstance(slot, dict):
            continue
        at = sent.get(f"{key}@{slot.get('deferred_at')}")
        if not at or now - datetime.fromisoformat(str(at)) > timedelta(hours=RESEND_HOURS):
            return True
    if stalled:
        at = sent.get("stalled")
        return not at or now - datetime.fromisoformat(str(at)) > timedelta(hours=RESEND_HOURS)
    return False


def todo(manifest: dict[str, Any], now: datetime, *, stalled: bool = False) -> list[Job]:
    """現在還欠的工作（每日資料之外），依先後。stalled：全市場集保回補停擺了（要重新觸發）。"""
    out: list[Job] = []
    for job in SOURCES:
        due = last_due(job, now)
        period = due.date().isoformat()
        if _done(manifest, job) >= period:
            continue
        st = (manifest.get("jobs") or {}).get(job) or {}
        tries = int(st.get("tries") or 0) if st.get("trying") == period else 0
        late = (now - due).days
        if late > KEEP_DAYS or tries >= MAX_TRIES:
            continue
        out.append(Job(job, period, f"{period} 到期" + (f"，晚了 {late} 天" if late else "")))
    if resume_due(manifest, now, stalled=stalled):
        out.append(Job("resume", None, "有延後的回補"))
    return out


def _run_periodic(ctx: Any, job: Job) -> tuple[list[str], bool]:
    """這一期還沒做成的來源各跑一次，每做完一個就存檔。回傳（還沒做成的來源, 有沒有新資料）。"""
    from pipeline import tasks

    st = ctx.manifest.setdefault("jobs", {}).setdefault(job.id, {})
    if st.get("trying") != job.period:
        st.update(trying=job.period, tries=0, ok=[])
    st["tries"] = int(st["tries"]) + 1
    fresh = False
    for source in SOURCES[job.id]:
        if source in st["ok"] or ctx.out_of_time():
            continue
        before = len(ctx.results)
        tasks.task_periodic(ctx, [source])
        new = ctx.results[before:]
        fresh = fresh or any(r["status"] == "ok" for r in new)
        if not any(r["status"] in ("failed", "pending") for r in new):
            st["ok"] = [*st["ok"], source]
        ctx.store.save_manifest(ctx.manifest)
    left = [x for x in SOURCES[job.id] if x not in st["ok"]]
    if not left:
        ctx.manifest["jobs"][job.id] = {"period": job.period, "at": ctx.now.isoformat(timespec="minutes")}
        ctx.store.save_manifest(ctx.manifest)
    return left, fresh


def run(
    ctx: Any,
    args: argparse.Namespace,
    *,
    daily: Callable[[Any, argparse.Namespace], dict[str, object]],
    resume: Callable[[argparse.Namespace], int],
    quiet: Callable[[datetime, Any], bool],
    after: Callable[[Any, argparse.Namespace, dict[str, object]], None],
    stalled: Callable[[dict[str, Any], datetime], bool],
) -> dict[str, object]:
    """依序做完清單上的工作。daily、resume 沿用原本的函式，回傳的形狀也跟原本的補抓一樣（另外加 jobs）。

    quiet：交易日的每日任務時段（不接續回補）；after：週、季工作做完後看個別公司財報要不要接力；
    stalled：全市場集保回補是不是停擺了。
    """
    extra = daily(ctx, args)
    did: dict[str, str] = {"daily": "ok"}
    stuck = not ctx.manifest.get("holders_backfill_pending") and stalled(
        dict(ctx.manifest.get("holders_backfill") or {}), ctx.now
    )
    for job in todo(ctx.manifest, ctx.now, stalled=stuck):
        log.info("工作清單：%s（%s）", LABELS[job.id], job.why)
        if job.id == "resume":
            if quiet(ctx.now, ctx.calendar):
                continue
            ctx.store.save_manifest(ctx.manifest)  # resume 自己讀檔
            ok = resume(args) == 0
            if ok:
                slots = {k: v for k, v in ctx.manifest.items() if k.endswith("_pending") and isinstance(v, dict)}
                at = ctx.now.isoformat(timespec="minutes")
                sent = {f"{k}@{v.get('deferred_at')}": at for k, v in slots.items()} | (
                    {"stalled": at} if stuck else {}
                )
                ctx.manifest.setdefault("jobs", {})["resume"] = {"sent": sent}
            did["resume"] = "ok" if ok else "failed"
            continue
        left, fresh = _run_periodic(ctx, job)
        did[job.id] = "還沒完成：" + "、".join(left) if left else "ok"
        if fresh:
            extra["progressed"], extra["quick"] = True, False
        if "fin_detail" in SOURCES[job.id]:
            after(ctx, args, extra)
    extra["jobs"] = did
    return extra
