"""成長對不對得起價格（2026-12-27，M1；METHODOLOGY §4.12.8）：全市場一份 research/garp.json。

跟前端 web/src/lib/research/garp.ts 是同一套公式與規則，共用設定 config/garp.yml 與驗收數字 tests/fixtures/golden/garp_example.json。

- 三層：資產＝投入資本；護城河＝NOPAT ÷ 資本成本 − 資產；成長＝企業價值 − NOPAT ÷ 資本成本。
- 三個成長率：付了多少（十年隱含成長，三組假設寫成區間）、做到多少（有機成長）、養得起多少（增量 ROIC × 再投資率）。
- 三項判定：付的沒有超過做到的、做到的沒有超過養得起的、成長的品質。

沒有數字的地方一律寫原因，不補估計值。只排研究順序，不是策略訊號。
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from typing import Any

from pipeline.core import config
from pipeline.derive.research import (
    WHY_FIN,
    FinYear,
    N,
    enterprise_value,
    incremental_of,
    invested_capital,
    latest_point,
    ok,
    roic_series,
)


def cfg() -> dict[str, Any]:
    return dict(config.load("garp"))


@dataclass(frozen=True)
class Assume:
    k: float = 0.09
    years: int = 10
    g2: float = 0.03
    r2: float = 0.15
    alt_r1: float = 0.15


def default_assume() -> Assume:
    a = cfg()["assume"]
    return Assume(float(a["k"]), int(a["years"]), float(a["g2"]), float(a["r2"]), float(a["alt_r1"]))


# ------------------------------------------------------------------ 公式
def two_stage(nopat: float, g1: float, r1: float, n: int, a: Assume) -> float:
    """兩段式價值：前 n 年成長 g1（再投資率 g1 ÷ r1），之後永遠成長 g2（再投資率 g2 ÷ r2），用 k 折現。"""
    q = (1 + g1) / (1 + a.k)
    first = nopat * (1 - g1 / r1) * sum(q**t for t in range(1, n + 1))
    tail = nopat * (1 + g1) ** n * (1 + a.g2) * (1 - a.g2 / a.r2) / (a.k - a.g2)
    return first + tail / (1 + a.k) ** n


def implied_ten(ev: N, nopat: N, r1: N, a: Assume) -> tuple[float | None, bool]:
    """十年隱含成長：（g1, 是否超過模型上限）。找最小的 g1 讓價值等於企業價值；再高的成長也撐不起這個價格 → (None, True)。"""
    if not (ok(ev) and ok(nopat) and ok(r1)) or ev <= 0 or nopat <= 0 or r1 <= 0 or a.k <= a.g2 or a.r2 <= a.g2:
        return None, False
    lo, hi, steps = -0.5, min(r1, 1.0), 300
    prev = lo
    if two_stage(nopat, lo, r1, a.years, a) > ev:
        return None, False  # 價格低於每年衰退五成的價值：沒有意義
    for i in range(1, steps + 1):
        g = lo + (hi - lo) * i / steps
        if two_stage(nopat, g, r1, a.years, a) >= ev:
            x, y = prev, g
            for _ in range(80):
                mid = (x + y) / 2
                if two_stage(nopat, mid, r1, a.years, a) >= ev:
                    y = mid
                else:
                    x = mid
            return (x + y) / 2, False
        prev = g
    return None, True


def hold_years(ev: N, nopat: N, g: N, r1: N, a: Assume, limit: int = 30) -> float | None:
    """成長 g 要維持幾年，價值才等於企業價值（年之間用直線內插）。

    0＝不需要；inf＝limit 年還不夠；None＝這個成長率不比長期成長高、或缺數字，問這個問題沒有意義。
    """
    if not (ok(ev) and ok(nopat) and ok(g) and ok(r1)) or nopat <= 0 or r1 <= 0 or g <= a.g2:
        return None
    prev = two_stage(nopat, g, r1, 0, a)
    if prev >= ev:
        return 0.0
    for n in range(1, limit + 1):
        cur = two_stage(nopat, g, r1, n, a)
        if cur >= ev:
            return n - 1 + (ev - prev) / (cur - prev)
        prev = cur
    return math.inf


def scenarios(r1: N, a: Assume) -> list[tuple[str, float | None, Assume]]:
    """三組假設：預設、前十年新資本報酬換成 alt_r1、十年後新資本報酬等於資本成本。"""
    return [("base", r1, a), ("alt_r1", a.alt_r1, a), ("fade", r1, replace(a, r2=a.k))]


def layers(ev: N, ic: N, nopat: N, k: float) -> dict[str, float] | None:
    """三層占企業價值的比例（可以是負的：護城河為負＝賺不到資本成本；成長為負＝價格低於不成長的價值）。"""
    if not (ok(ev) and ok(ic) and ok(nopat)) or ev <= 0:
        return None
    epv = nopat / k
    return {"asset": ic / ev, "moat": (epv - ic) / ev, "growth": (ev - epv) / ev}


# ------------------------------------------------------------------ 判定
def verdict_paid(lo: N, hi: N, over: bool, organic: N, total: N, near: float) -> str:
    """一、付的沒有超過做到的：yes／near（邊界）／no／na。拆不出有機成長時，總成長是上限：連總成長都不到才能判定不過。"""
    if lo is None:
        return "no" if over and (ok(organic) or ok(total)) else "na"
    top = math.inf if over or hi is None else hi
    if ok(organic):
        if top <= organic - near:
            return "yes"
        return "no" if lo > organic + near else "near"
    return "no" if ok(total) and lo > total + near else "na"


def verdict_afford(organic: N, total: N, sustain: N, no_capital: bool) -> str:
    """二、做到的沒有超過養得起的。no_capital＝投入資本沒有增加：成長沒有用到外部資金。"""
    if no_capital:
        return "yes" if ok(organic) or ok(total) else "na"
    if not ok(sustain):
        return "na"
    if ok(organic):
        return "yes" if organic <= sustain else "no"
    return "yes" if ok(total) and total <= sustain else "na"


def verdict_quality(organic: N, total: N, flag: bool | None, share: float) -> str:
    """三、成長的品質：有機占總成長七成以上，而且低效擴張旗標沒亮。"""
    if ok(total) and total <= 0:
        return "na"
    if flag:
        return "no"
    if not (ok(organic) and ok(total)):
        return "na"
    if organic / total < share:
        return "no"
    return "na" if flag is None else "yes"


# ------------------------------------------------------------------ 一家公司
@dataclass
class Inputs:
    ev: float | None = None
    ic: float | None = None
    nopat: float | None = None
    #: latest＝最新年度；cycle＝近年平均 NOPAT 率 × 最新營收
    nopat_kind: str = "latest"
    r1: float | None = None
    total: float | None = None
    organic: float | None = None
    #: none＝期間沒有併購；acq＝含併購、拆不出來；unknown＝還不知道有沒有併購（財報補抓中）
    organic_kind: str | None = None
    sustain: float | None = None
    no_capital: bool = False
    flag: bool | None = None
    why: dict[str, str] = field(default_factory=dict)


def expansion_flag(ic_growth: N, d_roic: N, peer_growth: Sequence[float], share: float) -> bool | None:
    """低效擴張旗標（與前端 roic.expansionFlag 相同）：資本成長在同業最快的 share，而且三年 ΔROIC < 0。peer_growth 不含自己。"""
    n = len(peer_growth) + (1 if ok(ic_growth) else 0)
    if not ok(ic_growth) or not ok(d_roic) or n < 5:
        return None
    higher = sum(1 for g in peer_growth if g > ic_growth)
    same = 1 + sum(1 for g in peer_growth if g == ic_growth)
    rank = higher + (same + 1) / 2
    return rank <= math.ceil(share * n) and d_roic < 0


def swings(xs: Sequence[float]) -> tuple[float, float]:
    """（從前面的低點最多升了多少, 從前面的高點最多跌了多少）。"""
    up = down = 0.0
    lo = hi = xs[0]
    for x in xs:
        lo, hi = min(lo, x), max(hi, x)
        up, down = max(up, x - lo), max(down, hi - x)
    return up, down


def is_cyclical(margins: Sequence[float], c: dict[str, Any]) -> bool:
    """營業利益率高低差夠大，而且來回過（一路變好或一路變差不是循環，用平均反而失真）。"""
    if len(margins) < int(c["cycle_min_years"]):
        return False
    span = max(margins) - min(margins)
    return span >= float(c["margin_range"]) and min(swings(margins)) >= span * float(c["cycle_swing"])


def ex_goodwill_roic(years: Sequence[FinYear], y: int) -> float | None:
    """最新年度不含商譽的 ROIC；報表主表沒有單獨列商譽 → None（呼叫端改用標準化 ROIC）。"""
    at = {fy["y"]: fy for fy in years}
    cur, prev = at.get(y), at.get(y - 1)
    if cur is None or prev is None or not ok(cur.get("goodwill")) or not ok(prev.get("goodwill")):
        return None
    ics = [invested_capital(f) for f in (prev, cur)]
    pt = next((p for p in roic_series(years) if p["y"] == y), None)
    if pt is None or pt["nopat"] is None or any(x is None for x in ics):
        return None
    avg = (ics[0] - prev["goodwill"] + ics[1] - cur["goodwill"]) / 2  # type: ignore[operator]
    return float(pt["nopat"]) / avg if avg > 0 else None


def inputs(
    years: Sequence[FinYear], bs: dict[str, Any] | None, mcap: N, peer_growth: Sequence[float], c: dict[str, Any]
) -> Inputs:
    """由年度科目、最新一季的資產負債（bs：近四季那一欄）與市值組成計算要的數字；缺的寫原因。mcap：百萬元。"""
    out = Inputs()
    series = roic_series(years)
    pt = latest_point(series)
    if pt is None:
        out.why["all"] = "沒有可以計算 ROIC 的完整年度財報"
        return out
    by = {p["y"]: p for p in series}
    fy = next(y for y in years if y["y"] == pt["y"])
    src = bs or fy
    out.ev = enterprise_value(mcap, src.get("debt"), src.get("lease"), src.get("cash"))
    if out.ev is None:
        out.why["ev"] = "缺市值、有息負債或現金"
    out.ic, out.nopat = pt["ic"], pt["nopat"]
    margins = [
        y["oi"] / y["rev"]
        for y in years[-int(c["cycle_years"]) :]
        if ok(y.get("oi")) and ok(y.get("rev")) and y["rev"] > 0
    ]
    if is_cyclical(margins, c):
        ms = [p["margin"] for p in series[-int(c["cycle_years"]) :] if p["margin"] is not None]
        if ms and pt["rev"]:
            out.nopat, out.nopat_kind = sum(ms) / len(ms) * pt["rev"], "cycle"
    if out.nopat is None or out.nopat <= 0:
        out.why["paid"] = "獲利能力不是正數，算不出價格要求的成長"
    exg = ex_goodwill_roic(years, pt["y"])
    out.r1 = exg if exg is not None else pt["roic"]
    # 做到多少
    n = int(c["growth_years"])
    first = by.get(pt["y"] - n)
    if first and ok(first["rev"]) and ok(pt["rev"]) and first["rev"] > 0 and pt["rev"] > 0:
        out.total = (pt["rev"] / first["rev"]) ** (1 / n) - 1
        acq = [y.get("acq") for y in years if pt["y"] - n < y["y"] <= pt["y"]]
        if len(acq) < n or any(not ok(a) for a in acq):
            out.organic_kind = "unknown"
            out.why["organic"] = "資料補抓中：還不知道期間內有沒有併購"
        elif sum(float(v) for v in acq if ok(v)) / pt["rev"] >= float(c["acq_rev"]):
            out.organic_kind = "acq"
            out.why["organic"] = "期間內有併購支出，報表拆不出併購貢獻"
        else:
            out.organic_kind, out.organic = "none", out.total
    else:
        out.why["organic"] = f"缺 {n} 年前或最新年度的營收"
    # 養得起多少：資本比獲利早一年
    a4, a1, n3 = by.get(pt["y"] - n - 1), by.get(pt["y"] - 1), by.get(pt["y"] - n)
    span = [by.get(y) for y in range(pt["y"] - n, pt["y"])]
    if a4 and a1 and n3 and ok(a4["ic"]) and ok(a1["ic"]) and ok(n3["nopat"]) and ok(pt["nopat"]):
        d_ic = a1["ic"] - a4["ic"]
        earned = sum(p["nopat"] for p in span if p and ok(p["nopat"]))
        if d_ic <= 0:
            out.no_capital = True
            out.why["sustain"] = "投入資本沒有增加，成長沒有用到新的資金"
        elif any(p is None or not ok(p["nopat"]) for p in span) or earned <= 0:
            out.why["sustain"] = "同期稅後營業利益合計不是正數，算不出再投資率"
        else:
            inc = incremental_of(n3["nopat"], pt["nopat"], a4["ic"], a1["ic"])
            out.sustain = None if inc is None else inc * (d_ic / earned)
    else:
        out.why["sustain"] = f"投入資本或獲利不足連續 {n + 2} 年"
    grow = pt["ic"] / n3["ic"] - 1 if n3 and ok(pt["ic"]) and ok(n3["ic"]) and n3["ic"] > 0 else None
    d_roic = pt["roic"] - n3["roic"] if n3 and ok(pt["roic"]) and ok(n3["roic"]) else None
    out.flag = expansion_flag(grow, d_roic, peer_growth, float(c["expansion_share"]))
    return out


@dataclass
class Result:
    layers: dict[str, float] | None
    #: 三組假設各自的十年隱含成長
    paid: list[dict[str, Any]]
    lo: float | None
    hi: float | None
    #: 至少一組假設下，再高的成長也撐不起現在的價格
    over: bool
    years: tuple[int, int | None] | None
    verdicts: tuple[str, str, str]


def evaluate(x: Inputs, a: Assume, c: dict[str, Any]) -> Result:
    rows: list[dict[str, Any]] = []
    for key, r1, s in scenarios(x.r1, a):
        g, over = implied_ten(x.ev, x.nopat, r1, s)
        rows.append({"key": key, "r1": r1, "r2": s.r2, "g": g, "over": over})
    gs = [r["g"] for r in rows if r["g"] is not None]
    over = any(r["over"] for r in rows)
    lo, hi = (min(gs), max(gs)) if gs else (None, None)
    actual = x.organic if x.organic is not None else x.total
    ys = [hold_years(x.ev, x.nopat, actual, r1, s, int(c["max_hold_years"])) for _, r1, s in scenarios(x.r1, a)]
    have = [y for y in ys if y is not None]
    span: tuple[int, int | None] | None = None
    if have:
        top = max(have)
        first = min(have)
        span = (
            int(c["max_hold_years"]) if math.isinf(first) else math.floor(first),
            None if math.isinf(top) else math.floor(top + 0.5),
        )
    v = c["verdict"]
    return Result(
        layers=layers(x.ev, x.ic, x.nopat, a.k),
        paid=rows,
        lo=lo,
        hi=hi,
        over=over,
        years=span,
        verdicts=(
            verdict_paid(lo, hi, over, x.organic, x.total, float(v["near"])),
            verdict_afford(x.organic, x.total, x.sustain, x.no_capital),
            verdict_quality(x.organic, x.total, x.flag, float(v["organic_share"])),
        ),
    )


# ------------------------------------------------------------------ 全市場
COLUMNS = (
    "code", "fin", "asset", "moat", "growth", "lo", "hi", "over", "total", "organic", "organicKind", "sustain", "noCapital",
    "yearsLo", "yearsHi", "nopatKind", "v1", "v2", "v3", "why",
)  # fmt: skip


def table(rows: list[dict[str, Any]], date: str) -> dict[str, Any]:
    """rows：{code, fin, years, bs, mcap, peers}。why 存原因的索引（reasons），省空間。"""
    c, a = cfg(), default_assume()
    reasons: list[str] = []
    index: dict[str, int] = {}

    def rid(text: str) -> int:
        if text not in index:
            index[text] = len(reasons)
            reasons.append(text)
        return index[text]

    def r4(v: float | None) -> float | None:
        return round(v, 4) if v is not None and math.isfinite(v) else None

    out, have = [], 0
    for r in rows:
        if r["fin"]:
            out.append([r["code"], True, *[None] * (len(COLUMNS) - 3), {"all": rid(WHY_FIN)}])
            continue
        x = inputs(r["years"], r["bs"], r["mcap"], r["peers"], c)
        res = evaluate(x, a, c)
        have += res.lo is not None or res.over
        ly = res.layers or {}
        yr = res.years or (None, None)
        out.append(
            [
                r["code"], False, r4(ly.get("asset")), r4(ly.get("moat")), r4(ly.get("growth")), r4(res.lo), r4(res.hi), res.over,
                r4(x.total), r4(x.organic), x.organic_kind, r4(x.sustain), x.no_capital, yr[0], yr[1], x.nopat_kind,
                *res.verdicts, {k: rid(t) for k, t in x.why.items()},
            ]
        )  # fmt: skip
    return {
        "date": date,
        "columns": list(COLUMNS),
        "rows": out,
        "reasons": reasons,
        "assume": {"k": a.k, "years": a.years, "g2": a.g2, "r2": a.r2, "alt_r1": a.alt_r1},
        "coverage": {"implied": have, "total": len(rows)},
    }
