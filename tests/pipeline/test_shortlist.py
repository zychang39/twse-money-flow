"""公司研究的每月名單（M3）：資格、風向分層、兩項底線、金融保險另列、一個月只算一次。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from pipeline.derive import shortlist as S

RAW = {
    "roic3": 0.2,
    "gmSd": 2.0,
    "ndEbitda": 0.0,
    "rel12": 0.1,
    "rel6": 0.05,
    "pe": 15.0,
    "peMed5": 15.0,
    "fcfYield": 0.04,
}


def tw(**over: Any) -> dict[str, Any]:
    return {
        "date": "2026-12-01",
        "snapshot_date": "2026-12-01",
        "sectors": [
            {"key": "甲", "state": "tail", "led": False, "ex_top": None},
            {"key": "乙", "state": "tail", "led": True, "ex_top": {"state": "neutral"}},
            {"key": "丙", "state": "head", "led": False, "ex_top": None},
            {"key": "金融保險", "state": "tail", "led": False, "ex_top": None},
        ],
        "styles": [{"key": "value", "state": "neutral"}, {"key": "size", "state": "tail"}],
        **over,
    }


def run(
    rows: dict[str, tuple[str, list[str], dict[str, Any]]],
    out: Path | None = None,
    previous: Path | None = None,
    wind=None,
):
    keep = {
        "metrics": {c: {"v": {**RAW, **o}} for c, (_, _, o) in rows.items()},
        "vincent": {
            c: {"v": {"liq": 1e8, "cash_conv5": 1.0, "roe3": 0.1, "pb": 1.0, **o}} for c, (_, _, o) in rows.items()
        },
    }
    tags = [[c, None, sec, st, {}, {}] for c, (sec, st, _) in rows.items()]
    return S.build(tailwind=wind or tw(), tags=tags, keep=keep, out=out, previous=previous)


def load(out: Path) -> dict[str, Any]:
    return json.loads((out / S.FILE).read_text(encoding="utf-8"))


def test_tiers_gates_and_financials(tmp_path):
    rows = {
        "1": ("甲", [], {}),  # 類股順風
        "2": ("乙", [], {"rel12": 0.2}),  # 權值股帶動 → 看排除最大權值股後的狀態：中性
        "3": ("丙", [], {}),  # 逆風，沒有順風 → 不列
        "4": ("丙", ["size"], {"rel12": 0.3}),  # 類股逆風、風格順風 → 順風
        "5": ("甲", [], {"roic3": 0.05}),  # 底線沒過 → 先放一邊
        "6": ("甲", [], {"cash_conv5": 0.5}),
        "7": ("甲", [], {"liq": 2.9e7}),  # 成交太少 → 不列
        "8": ("金融保險", [], {"roe3": 0.15}),
        "9": ("甲", [], {"rel12": None, "rel6": None}),  # 動能算不出來 → 沒有綜合分數，不列
    }
    got = run(rows, tmp_path)
    d = load(tmp_path)
    assert {x["code"] for x in d["tail"]} == {"1", "4"}
    assert d["tail"][0]["code"] == "4" and d["tail"][0]["tails"] == ["style:size"]
    assert [x["code"] for x in d["neutral"]] == ["2"]
    assert {x["code"]: x["fails"] for x in d["aside"]} == {"5": ["roic"], "6": ["cash"]}
    assert [(x["code"], x["roe3"]) for x in d["fin"]] == [("8", 0.15)]
    assert got["eligible"] == 6
    for x in [*d["tail"], *d["neutral"]]:
        assert all(x[k] is not None for k in ("q", "m", "v", "total", "roic3", "rel12"))


def test_value_with_one_leg_is_marked(tmp_path):
    run({"1": ("甲", [], {"peMed5": None}), "2": ("甲", [], {"fcfYield": 0.1}), "3": ("甲", [], {"pe": 9.0})}, tmp_path)
    assert {x["code"]: x["vLegs"] for x in load(tmp_path)["tail"]} == {"1": 1, "2": 2, "3": 2}


def test_same_month_keeps_the_list(tmp_path):
    a, b, c = tmp_path / "a", tmp_path / "b", tmp_path / "c"
    run({"1": ("甲", [], {}), "2": ("甲", [], {"rel12": 0.3})}, a)
    # 同一個月、規則沒變：成員與分數完全沿用，就算今天的數字已經不同
    got = run({"1": ("甲", [], {"rel12": 0.9}), "2": ("甲", [], {})}, b, previous=a)
    assert got["reused"] and load(b) == load(a)
    # 下個月重新產生
    got = run(
        {"1": ("甲", [], {"rel12": 0.9}), "2": ("甲", [], {})}, c, previous=a, wind=tw(snapshot_date="2027-01-04")
    )
    assert not got["reused"] and load(c)["tail"][0]["code"] == "1"


def test_rule_change_rebuilds(tmp_path, monkeypatch):
    a, b = tmp_path / "a", tmp_path / "b"
    rows = {"1": ("甲", [], {}), "2": ("甲", [], {"rel12": 0.3})}
    run(rows, a)
    cfg = {**S.cfg(), "liq_min": 1}
    monkeypatch.setattr(S, "cfg", lambda: cfg)
    assert not run(rows, b, previous=a)["reused"]


def test_no_wind_keeps_last_list(tmp_path):
    """風向算不出來：沿用上一份；第一次（連上一份都沒有）就先不產生，不算失敗。"""
    a, b = tmp_path / "a", tmp_path / "b"
    run({"1": ("甲", [], {}), "2": ("甲", [], {"rel12": 0.3})}, a)
    got = S.build(tailwind=None, tags=[], keep={}, out=b, previous=a)
    assert got == {"skipped": "沒有風向或風格資料", "reused": True} and load(b) == load(a)
    assert S.build(tailwind=None, tags=[], keep={}, out=tmp_path / "c")["reused"] is False
    assert not (tmp_path / "c").exists()


def test_scores_average_the_ranked_metrics():
    """名次換成 0–10 分、每組取平均、照權重合成（名次與合成本身另有 golden 驗收）。"""
    from pipeline.derive import research as R

    rows = [{"raw": {**RAW, "roic3": v, "peRel": 1.0}} for v in (0.1, 0.3, 0.2)]
    S.scores(rows, [40, 30, 30])
    assert [r["q"] for r in rows] == pytest.approx([(0 + 5 + 5) / 3, (10 + 5 + 5) / 3, 5.0])
    assert rows[1]["total"] == pytest.approx(R.composite(rows[1]["q"], 5.0, 5.0, [40, 30, 30]))
