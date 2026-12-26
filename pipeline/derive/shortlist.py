"""公司研究 › 名單（2026-12-27，M3；METHODOLOGY §4.21）：每月產生一次候選 → company/shortlist.json。

- 資格：普通股、非金融保險、近 60 日均成交值達門檻、品質／動能／估值三個分數都算得出來。
- 排序：QMV 在全部符合資格的公司裡排名（跟 ③ 排名同一套指標與權重）；估值缺「本益比 ÷ 自身 5 年中位數」時只用現金流殖利率，並標出來。
- 風向：所屬風格或類股順風 → 順風；都不是順風、也沒有逆風 → 中性；有逆風且沒有順風的不列。權值股帶動的類股看排除最大權值股後的狀態。
- 兩項底線（ROIC 高於資金成本、現金跟得上獲利）沒過 → 先放一邊，寫原因。
- 一個月只算一次：同一個快照月份、同一組規則就沿用前一版的檔案，名單不會每天跳動。

挑出 10 家（熟悉／不碰的類股、同類股上限）在前端做，因為只有使用者知道自己熟悉什麼。只排研究順序，不是策略訊號。
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from pipeline.core import config
from pipeline.derive import research as R
from pipeline.derive.export import write_json

log = logging.getLogger(__name__)

FILE = "company/shortlist.json"
VERSION = 1
#: QMV 的七個指標（與前端 lib/research/score.QMV_METRICS 相同）：指標、組別、方向
QMV = (
    ("roic3", "Q", "high"),
    ("gmSd", "Q", "low"),
    ("ndEbitda", "Q", "low"),
    ("rel12", "M", "high"),
    ("rel6", "M", "high"),
    ("peRel", "V", "low"),
    ("fcfYield", "V", "high"),
)


def cfg() -> dict[str, Any]:
    return dict(config.load("company")["shortlist"])


def rules_id(c: Mapping[str, Any]) -> str:
    return hashlib.sha256(json.dumps([VERSION, c], sort_keys=True).encode()).hexdigest()[:12]


def sector_state(s: Mapping[str, Any]) -> str | None:
    """類股用來判斷個股的狀態（與前端 tailwind.sectorEff 相同）：權值股帶動時看排除最大權值股後的狀態。"""
    ex = s.get("ex_top")
    return ex.get("state") if s.get("led") and ex else s.get("state")


def wind_of(states: Mapping[str, str | None], sector: str | None, styles: list[str]) -> tuple[str | None, list[str]]:
    """（tail／neutral／None, 哪幾陣風）。states：「類股名」「style:風格」→ 狀態。"""
    keys = [*([sector] if sector else []), *(f"style:{k}" for k in styles)]
    tails = [k for k in keys if states.get(k) == "tail"]
    if tails:
        return "tail", tails
    if any(states.get(k) == "head" for k in keys):
        return None, []
    return "neutral", []


def scores(rows: list[dict[str, Any]], weights: list[float]) -> None:
    """QMV 分數寫進每一列（q、m、v、total、vLegs）。"""
    acc: list[dict[str, list[float]]] = [{"Q": [], "M": [], "V": []} for _ in rows]
    for key, group, direction in QMV:
        _, ranked = R.rank_scores([r["raw"].get(key) for r in rows], direction)
        for a, (_, s) in zip(acc, ranked, strict=True):
            if s is not None:
                a[group].append(s)
    for r, a in zip(rows, acc, strict=True):
        q, m, v = (sum(a[g]) / len(a[g]) if a[g] else None for g in "QMV")
        r.update(q=q, m=m, v=v, total=R.composite(q, m, v, weights), vLegs=len(a["V"]))


def build(
    *,
    tailwind: Mapping[str, Any] | None,
    tags: list[list[Any]],
    keep: Mapping[str, Any],
    out: Path | None,
    previous: Path | None = None,
) -> dict[str, Any]:
    """寫出 company/shortlist.json。tailwind、tags：attribution.build 帶回的風向與每檔的風格、類股；keep：research／vincent 的指標。"""
    c = cfg()
    if not tailwind or not tags:
        # 風向算不出來（那一塊自己會回報失敗），或歷史太短還沒有風向：沿用上一份；連上一份都沒有就先不產生
        old = _previous(previous)
        if old and out is not None:
            write_json(out / FILE, old)
        return {"skipped": "沒有風向或風格資料", "reused": bool(old)}
    month = str(tailwind.get("snapshot_date") or tailwind["date"])[:7]
    rid = rules_id(c)
    old = _previous(previous)
    if old and old.get("month") == month and old.get("rules") == rid:
        if out is not None:
            write_json(out / FILE, old)
        return {"month": month, "reused": True, "tail": len(old["tail"]), "neutral": len(old["neutral"])}
    metrics, vinc = keep["metrics"], keep["vincent"]
    states: dict[str, str | None] = {str(s["key"]): sector_state(s) for s in tailwind["sectors"]}
    states.update({f"style:{s['key']}": s.get("state") for s in tailwind["styles"]})
    rows, fin = [], []
    for code, _main, sector, styles, *_ in tags:
        m, v = metrics.get(code), vinc.get(code)
        if m is None or v is None or not R.ok(v["v"].get("liq")) or v["v"]["liq"] < float(c["liq_min"]):
            continue
        if sector and str(sector).startswith(R.FIN_INDUSTRY):
            fin.append({"code": code, "sector": sector, "roe3": _r(v["v"].get("roe3")), "pb": _r(v["v"].get("pb"), 2)})
            continue
        raw = dict(m["v"])
        raw["peRel"] = R.pe_rel(raw.get("pe"), raw.get("peMed5"))
        raw["cash_conv5"] = v["v"].get("cash_conv5")
        rows.append({"code": code, "sector": sector, "styles": list(styles or []), "raw": raw})
    scores(rows, [float(x) for x in c["weights"]])
    rows = sorted((r for r in rows if r["total"] is not None), key=lambda r: (-r["total"], r["code"]))
    lists: dict[str, list[dict[str, Any]]] = {"tail": [], "neutral": [], "aside": []}
    for r in rows:
        tier, tails = wind_of(states, r["sector"], r["styles"])
        if tier is None:
            continue
        fails = [g["id"] for g in c["gates"] if not _passes(r["raw"].get(g["metric"]), g)]
        item = {
            "code": r["code"],
            "sector": r["sector"],
            "styles": r["styles"],
            "tails": tails,
            **{k: _r(r[k], 2) for k in ("q", "m", "v", "total")},
            "vLegs": r["vLegs"],
            "roic3": _r(r["raw"].get("roic3")),
            "rel12": _r(r["raw"].get("rel12")),
            "fcfYield": _r(r["raw"].get("fcfYield")),
            "cash": _r(r["raw"].get("cash_conv5"), 2),
        }
        if fails:
            if tier == "tail" and len(lists["aside"]) < int(c["aside"]):
                lists["aside"].append({**item, "fails": fails})
        elif len(lists[tier]) < int(c["keep"]):
            lists[tier].append(item)
    fin.sort(key=lambda r: (-(r["roe3"] or -9), r["code"]))
    data = {
        "month": month,
        "date": tailwind["date"],
        "rules": rid,
        "size": int(c["size"]),
        "per_sector": int(c["per_sector"]),
        "eligible": len(rows),
        "states": {k: v for k, v in states.items() if v},
        **lists,
        "fin": fin[: int(c["fin"])],
    }
    if out is not None:
        write_json(out / FILE, data)
    log.info(
        "公司研究名單 %s：順風 %d、中性 %d、先放一邊 %d（符合資格 %d 家）",
        month,
        *(len(lists[k]) for k in ("tail", "neutral", "aside")),
        len(rows),
    )
    return {
        "month": month,
        "reused": False,
        "tail": len(lists["tail"]),
        "neutral": len(lists["neutral"]),
        "eligible": len(rows),
    }


def _passes(v: Any, gate: Mapping[str, Any]) -> bool:
    """底線：沒有數字不算沒過（缺資料的公司 QMV 通常也算不出來，這裡不重複處罰）。"""
    if not R.ok(v):
        return True
    return v > gate["value"] if gate["op"] == ">" else v >= gate["value"]


def _previous(previous: Path | None) -> dict[str, Any] | None:
    if previous is None:
        return None
    try:
        data = json.loads((previous / FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) and all(k in data for k in ("tail", "neutral", "aside")) else None


def _r(v: Any, nd: int = 4) -> float | None:
    return round(float(v), nd) if R.ok(v) else None
