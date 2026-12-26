"""個別公司完整財報（fin_detail）的抓取：每家公司、每份報表一次請求（公開資訊觀測站 t164sb01；解析在 sources/fin_detail.py）。

儲存：fin_detail/{YYYY}/{YYYY}{季末月}01.csv.gz（與季財報彙總表相同的期別檔，每家公司一列；千元）。

要抓哪些報表（每家公司）：
- 最新一季的季報（帶來本季與去年同季的累計數字，近四季用）。
- 會計年度 start_year 到最新年度的年報。每份年報附前一年度的比較欄，所以隔一年抓一份就夠（請求數減半）。
- 2018 年度多抓一份 2019 年報：2019 年度起的報表才有代號與明細層級，2018 年度要從 2019 年報的比較欄才拿得到
  「一年內到期長期負債」（舊格式看不到）。

禮貌爬取：沿用共用的 HTTP 客戶端（3–5 秒間隔＋抖動、指數退避、斷路器）；每次執行有請求上限（config/sources.yml 的 max_requests），
跑不完回報剩餘量，由回補的接力（或下一次定期任務）接續。可中斷、可續跑：已入庫的期別不再請求；查無報表的期別記在 manifest
（公司當時還沒公開發行、或還沒申報），最新一期隔 7 天再試、其餘不再試。順序：市值大的公司先抓。
"""

from __future__ import annotations

import logging
from datetime import date, timedelta
from typing import Any

import pandas as pd

from pipeline.core import config
from pipeline.core.normalize import is_common_stock
from pipeline.sources import fin_detail as src
from pipeline.sources import fin_notes as notes

log = logging.getLogger(__name__)

SOURCE = "fin_detail"
Key = tuple[int, int]
RETRY_LATEST_DAYS = 7  # 最新一期查無報表（可能還沒申報）：隔幾天再試
RETRY_SKIP_DAYS = 30  # 格式不符的公司：隔幾天再試一次（格式可能只是暫時異常）


def settings() -> dict[str, Any]:
    return dict(config.source(SOURCE))


def quarter_key(year: int, quarter: int) -> date:
    return date(year, quarter * 3, 1)


def tag(key: Key) -> str:
    return f"{key[0]}Q{key[1]}"


def latest_fiscal_year(latest: Key) -> int:
    """已過法定期限的最新年報年度。"""
    return latest[0] if latest[1] == 4 else latest[0] - 1


def universe(store: Any, exclude_industry_codes: set[str]) -> list[str]:
    """要抓的公司：上市櫃普通股（排除金融保險等格式不同的產業），依市值由大到小；算不出市值的排最後。"""
    frames = [got[1] for got in (store.latest(s) for s in ("twse_company", "tpex_company")) if got is not None]
    if not frames:
        return []
    comp = pd.concat(frames, ignore_index=True).drop_duplicates("code", keep="last")
    close: dict[str, float] = {}
    for sid in ("twse_quotes", "tpex_quotes"):
        got = store.latest(sid)
        if got is not None and "close" in got[1].columns:
            close.update({str(c): float(v) for c, v in zip(got[1]["code"], got[1]["close"], strict=True) if v == v})
    rows = []
    for rec in comp.to_dict("records"):
        code = str(rec["code"])
        ind = str(rec.get("industry_code") or "")
        ind = ind.zfill(2) if ind.isdigit() else ind
        if not is_common_stock(code) or ind in exclude_industry_codes:
            continue
        shares = rec.get("shares")
        cap = close[code] * float(shares) if code in close and shares is not None and shares == shares else -1.0
        rows.append((-cap, code))
    return [code for _, code in sorted(rows)]


def load_index(store: Any) -> dict[str, dict[Key, tuple[str, int, int]]]:
    """已入庫的期別：{代號: {(年, 季): (格式, 是否來自比較欄, 解析版本)}}。"""
    out: dict[str, dict[Key, tuple[str, int, int]]] = {}
    for d in store.dates(SOURCE):
        df = store.read(SOURCE, d)
        if df is None or df.empty:
            continue
        key = (d.year, (d.month - 1) // 3 + 1)
        fmt = df["fmt"] if "fmt" in df.columns else pd.Series("coded", index=df.index)
        cmp_ = df["cmp"] if "cmp" in df.columns else pd.Series(0, index=df.index)
        ver = df["ver"] if "ver" in df.columns else pd.Series(1, index=df.index)
        for code, f, c, v in zip(df["code"].astype(str), fmt, cmp_, ver, strict=True):
            out.setdefault(code, {})[key] = (str(f), int(c) if c == c else 0, int(v) if v == v else 1)
    return out


def plan(
    have: dict[Key, tuple[str, int, int]] | dict[Key, tuple[str, int]],
    nodata: dict[str, str],
    latest: Key,
    start_year: int,
    coded_from: int,
    today: date,
) -> list[Key]:
    """這家公司還要請求哪些報表（依重要性排序：最新一季 → 年報由近到遠 → 2018 年度的補抓）。

    have：已入庫的期別；nodata：查無報表的期別 → 記錄日期。年報由最新年度往回走：缺的年度抓那一年的年報，
    它的比較欄會帶來前一年，所以接著跳兩年；遇到查無報表的年度就不再往更早的年度找（公司當時還沒有公開的財報）。
    """

    def blocked(key: Key, is_latest: bool) -> bool:
        seen = nodata.get(tag(key))
        if seen is None:
            return False
        return not is_latest or date.fromisoformat(seen) > today - timedelta(days=RETRY_LATEST_DAYS)

    out: list[Key] = []
    if latest[1] != 4 and (latest not in have or have[latest][1] == 1) and not blocked(latest, True):
        out.append(latest)
    fy = latest_fiscal_year(latest)
    y = fy
    while y >= start_year:
        key = (y, 4)
        if key in have:
            y -= 1
            continue
        if tag(key) in nodata:
            if y < fy:
                break  # 更早的年度也不會有
            if blocked(key, True):
                y -= 1
                continue
        out.append(key)
        y -= 2
    # 舊格式的最後一年（2018）：要從第一份新格式年報（2019）的比較欄取得，才有一年內到期長期負債
    edge = (coded_from - 1, 4)
    first_coded = (coded_from, 4)
    got = have.get(edge)
    will_be_named = got is None and edge in out
    if (
        start_year <= edge[0] <= fy
        and coded_from <= fy
        and first_coded not in out
        and tag(first_coded) not in nodata
        and ((got is not None and got[0] == "named") or will_be_named)
    ):
        out.append(first_coded)
    return out


def _current(rec: dict[str, Any]) -> bool:
    v = rec.get("ver")
    return v is not None and v == v and int(v) >= src.PARSE_VERSION


def merge(old: pd.DataFrame | None, new: pd.DataFrame) -> pd.DataFrame:
    """同一期別檔的合併：當期欄（cmp＝0）一律覆蓋；比較欄（cmp＝1）在原本沒有、或原本是舊格式而新的有代號時寫入。

    原本那一列是舊解析版本（少了新科目）時：保留原本報表上的數字，只把缺的科目從比較欄補上，並記成新版本。
    """
    if old is None or old.empty:
        return new.sort_values("code").reset_index(drop=True)
    keep = []
    by = {str(r["code"]): r for r in old.to_dict("records")}
    for rec in new.to_dict("records"):
        cur = by.get(str(rec["code"]))
        if cur is None or int(rec["cmp"]) == 0 or (str(cur.get("fmt")) == "named" and rec["fmt"] == "coded"):
            keep.append(rec)
        elif not _current(cur) and _current(rec):
            have = {k: v for k, v in cur.items() if v is not None and v == v}
            keep.append({**rec, **have, "ver": rec["ver"]})
    if not keep:
        return old
    cols = list(dict.fromkeys([*old.columns, *new.columns]))
    add = pd.DataFrame(keep, columns=cols)
    rest = old[~old["code"].astype(str).isin(set(add["code"].astype(str)))]
    return pd.concat([rest, add], ignore_index=True).sort_values("code").reset_index(drop=True)


def fetch_report(ctx: Any, code: str, key: Key, report: str) -> tuple[Any, Any]:
    """（解析結果, 原始回應）；原始回應留給附註解析（同一份報表不重複請求）。"""
    from pipeline.tasks import _fetch

    payload = _fetch(ctx, src.url(code, key[0], key[1], report))
    return src.parse(payload, code, key[0], key[1], report), payload


# ------------------------------------------------------------------ 附註（fin_notes）：同一份報表順便存


def notes_index(store: Any) -> dict[str, set[Key]]:
    """已有附註的期別（只算當期那一列；比較欄帶來的上年同期沒有會計師與逐筆加總）。"""
    out: dict[str, set[Key]] = {}
    for d in store.dates(notes.SOURCE):
        df = store.read(notes.SOURCE, d)
        if df is None or df.empty:
            continue
        key = (d.year, (d.month - 1) // 3 + 1)
        for code in df.loc[df["cmp"] == 0, "code"].astype(str):
            out.setdefault(code, set()).add(key)
    return out


def notes_wanted(have: set[Key], tried: dict[str, str], stated: set[Key], latest: Key) -> list[Key]:
    """附註只要最新一季與最近一個會計年度；主要報表還沒入庫的期別由 plan() 負責，這裡不重複列。"""
    keys = dict.fromkeys([latest, (latest_fiscal_year(latest), 4)])
    return [k for k in keys if k in stated and k not in have and tag(k) not in tried]


def save_notes(store: Any, payload: Any, code: str, key: Key, today_iso: str) -> bool:
    """解析並寫入附註；這份報表沒有附註標籤 → False。附註解析失敗不影響三張主要報表。"""
    try:
        df = notes.parse_notes(payload, code, key[0], key[1])
    except (ValueError, KeyError, TypeError) as exc:
        log.warning("附註解析失敗：%s %s：%s", code, tag(key), exc)
        return False
    if df.empty or not (df["cmp"] == 0).any():
        return False
    df = df.assign(fetched=today_iso)[notes.COLS]
    for (y, q), part in df.groupby(["year", "quarter"]):
        k = quarter_key(int(y), int(q))
        old = store.read(notes.SOURCE, k)
        if old is not None and not old.empty:
            same = old["code"].astype(str) == code
            if same.any() and int(part["cmp"].iloc[0]) == 1:
                continue  # 已經有這一期：比較欄不蓋過去
            part = pd.concat([old[~same], part], ignore_index=True)
        store.write(notes.SOURCE, k, part.sort_values("code").reset_index(drop=True))
    return True


def run(ctx: Any, start: date | None = None, end: date | None = None, max_requests: int | None = None) -> int:
    """抓還缺的報表（市值大的公司先）；回傳還沒請求的報表數（0＝都補齊了）。進度寫在 manifest["fin_detail"]。"""
    from pipeline import financials
    from pipeline.core.http import CircuitOpenError, FetchError
    from pipeline.tasks import SOURCE_ERRORS, err_text

    cfg = settings()
    budget = int(max_requests if max_requests is not None else cfg.get("max_requests", 420))
    start_year = max(start.year, int(cfg["start_year"])) if start else int(cfg["start_year"])
    latest = financials.latest_due_quarter(min(end, ctx.today) if end else ctx.today)
    state = ctx.manifest.setdefault(SOURCE, {})
    nodata: dict[str, dict[str, str]] = state.setdefault("nodata", {})
    reports: dict[str, str] = state.setdefault("report", {})
    skip: dict[str, dict[str, str]] = state.setdefault("skip", {})
    no_notes: dict[str, dict[str, str]] = state.setdefault("no_notes", {})
    codes = universe(ctx.store, {str(x) for x in cfg.get("exclude_industry_codes") or []})
    if not codes:
        ctx.note(SOURCE, "no_data", message="還沒有公司基本資料（twse_company／tpex_company），無法決定要抓哪些公司")
        return 0
    index = load_index(ctx.store)
    have_notes = notes_index(ctx.store)
    today_iso = ctx.today.isoformat()
    todo: list[tuple[str, list[Key]]] = []
    upgrades: list[tuple[str, list[Key]]] = []  # 舊解析版本的報表：缺的先抓完，再重抓補新科目
    for code in codes:
        seen = skip.get(code)
        if seen and date.fromisoformat(seen["at"]) > ctx.today - timedelta(days=RETRY_SKIP_DAYS):
            continue
        have = index.get(code, {})
        args = (nodata.get(code, {}), latest, start_year, int(cfg["coded_from"]), ctx.today)
        keys = plan(have, *args)
        if keys:
            todo.append((code, keys))
        current = {k: v for k, v in have.items() if v[2] >= src.PARSE_VERSION}
        again = [k for k in plan(current, *args) if k not in keys] if len(current) < len(have) else []
        extra = notes_wanted(have_notes.get(code, set()), no_notes.get(code, {}), set(have), latest)
        again = [k for k in extra if k not in keys and k not in again] + again
        if again:
            upgrades.append((code, again))
    todo += upgrades
    total = sum(len(k) for _, k in todo)
    used = done = rows_written = 0
    errors: list[str] = []
    stopped = ""
    for code, keys in todo:
        if stopped:
            break
        for key in keys:
            if used >= budget or ctx.out_of_time():
                stopped = "budget"
                break
            report = reports.get(code, "C")
            try:
                used += 1
                res, payload = fetch_report(ctx, code, key, report)
                if res.no_data and code not in reports:
                    # 沒有合併財報：公司沒有子公司、只編個別財報 → 改查個別財報並記住
                    used += 1
                    alt, alt_payload = fetch_report(ctx, code, key, "A")
                    if not alt.no_data:
                        res, payload, reports[code] = alt, alt_payload, "A"
            except CircuitOpenError as exc:
                errors.append(f"{code} {tag(key)}：{exc}")
                stopped = "circuit"
                break
            except FetchError as exc:
                errors.append(f"{code} {tag(key)}：{exc}")
                break  # 這家公司先跳過，下次再試
            except SOURCE_ERRORS as exc:
                skip[code] = {"at": today_iso, "reason": err_text(exc)[:200]}
                errors.append(f"{code} {tag(key)}：{err_text(exc)}")
                break
            done += 1
            if res.no_data:
                nodata.setdefault(code, {})[tag(key)] = today_iso
                if key[1] == 4 and key[0] < latest_fiscal_year(latest):
                    break  # 更早的年度也不會有
                continue
            skip.pop(code, None)
            wants_notes = key in (latest, (latest_fiscal_year(latest), 4))
            if wants_notes and not save_notes(ctx.store, payload, code, key, today_iso):
                no_notes.setdefault(code, {})[tag(key)] = today_iso
            df = res.df.assign(fetched=today_iso)[src.COLS]
            df = df[df["year"] >= start_year]
            for (y, q), part in df.groupby(["year", "quarter"]):
                k = quarter_key(int(y), int(q))
                merged = merge(ctx.store.read(SOURCE, k), part.reset_index(drop=True))
                ctx.store.write(SOURCE, k, merged)
                rows_written += len(part)
    remaining = max(total - done, 0) if stopped else 0
    state.update(remaining=remaining, updated_at=ctx.now.isoformat(timespec="minutes"), latest=tag(latest))
    msg = f"{done} 份報表（{used} 次請求）、寫入 {rows_written} 列；還有 {remaining} 份待抓"
    if errors:
        msg += f"；{len(errors)} 個錯誤，例：{errors[0][:160]}"
    key_date = quarter_key(*latest)
    if stopped == "circuit" or (errors and done == 0 and rows_written == 0):
        ctx.note(SOURCE, "failed", data_date=key_date, message=msg[:300])
    else:
        ctx.note(SOURCE, "ok", data_date=key_date, rows=rows_written, message=msg[:300])
    return remaining
