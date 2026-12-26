"""部署的決策（M5，2026-12-27）：前端與資料分開打包，發布時再組起來。只用標準函式庫，不必先裝套件。

GitHub Actions 的 artifact 就是「打包好的版本」：
- site-web：前端（vite build 的輸出，不含 data/）。
- site-data-{指紋}：衍生資料（web/public/data 打包成一個檔）。指紋＝pipeline 與 config 的內容雜湊；指紋相同代表
  算法沒變，只改畫面時直接沿用最新的一份，不重算全站。
- release：每次發布寫一份紀錄（用了哪一份前端、哪一份資料），退回時照它換上，不用重新建置。

規則：
- 推上 main：前端一定重建；資料的指紋跟最新一份相同就沿用，不同才重算。
- 資料更新（data.yml 觸發）：只重算資料，前端沿用最新的一份。
- 退回：發布指定版本的前端（資料預設用最新的；要連資料一起退就加 with_data）。退回之後的資料更新仍沿用退回的前端，
  直到有更新的前端推上 main 為止。
- 發布時才決定用哪一份，所以兩個部署先後完成時，後發布的一定包含先完成的內容。

用法（deploy.yml、ci.yml）：python3 -m pipeline.deploy plan|resolve|record|tested|mark ...
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import urllib.parse
import urllib.request
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

WEB = "site-web"
DATA_PREFIX = "site-data-"
RELEASE = "release"
TESTED_PREFIX = "tested-"
#: 前端 artifact 保留 30 天；太久沒有推新版時提早重建一份，資料更新才不會找不到前端
WEB_REFRESH_DAYS = 20
#: 不影響衍生資料的設定（只有前端會讀）
WEB_ONLY_CONFIG = ("config/glossary.yml",)


# ------------------------------------------------------------------ 指紋


def fingerprint(ls_tree: str) -> str:
    """git ls-tree -r 的輸出 → 12 碼指紋。只看會影響衍生資料的檔案（pipeline/ 與 config/，排除只有前端會讀的設定）。"""
    keep = []
    for line in ls_tree.splitlines():
        meta, _, path = line.partition("\t")
        if not path or path in WEB_ONLY_CONFIG or path.endswith(".md"):
            continue
        # 部署的決策程式本身不影響算出來的數字
        if path == "pipeline/deploy.py":
            continue
        keep.append(f"{meta.split()[-1]} {path}")
    return hashlib.sha256("\n".join(sorted(keep)).encode()).hexdigest()[:12]


def current_fingerprint(ref: str = "HEAD") -> str:
    out = subprocess.run(
        ["git", "ls-tree", "-r", ref, "pipeline", "config"], check=True, capture_output=True, text=True
    ).stdout
    return fingerprint(out)


def tree_sha(ref: str = "HEAD") -> str:
    return subprocess.run(
        ["git", "rev-parse", f"{ref}^{{tree}}"], check=True, capture_output=True, text=True
    ).stdout.strip()


# ------------------------------------------------------------------ 挑選（純函式）


def _at(a: dict[str, Any]) -> str:
    return str(a.get("created_at") or "")


def newest(artifacts: list[dict[str, Any]], prefix: str) -> dict[str, Any] | None:
    """名稱以 prefix 開頭、還沒過期的最新一份。"""
    ok = [a for a in artifacts if str(a.get("name", "")).startswith(prefix) and not a.get("expired")]
    return max(ok, key=_at, default=None)


def slim(a: dict[str, Any] | None) -> dict[str, Any] | None:
    """紀錄裡只留需要的欄位。"""
    if a is None:
        return None
    run = a.get("workflow_run") or {}
    return {
        "id": a["id"],
        "name": a["name"],
        "run": run.get("id", a.get("run")),
        "commit": a.get("commit") or run.get("head_sha"),
        "created_at": _at(a),
    }


def make_plan(
    *,
    event: str,
    fp: str,
    artifacts: list[dict[str, Any]],
    now: datetime,
    quick: bool = False,
    rollback: str = "",
) -> dict[str, str]:
    """這次部署要做哪些事：web＝build／reuse；data＝build／margin／reuse。"""
    if rollback:
        return {"web": "reuse", "data": "reuse", "why": f"退回 {rollback}：直接換上打包好的版本"}
    web, data = newest(artifacts, WEB), newest(artifacts, DATA_PREFIX)
    stale = web is None or _at(web) < (now - timedelta(days=WEB_REFRESH_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    push = event in ("workflow_run", "push")
    out = {"web": "build" if push or stale else "reuse"}
    same = data is not None and data["name"] == DATA_PREFIX + fp
    if push:
        out["data"] = "reuse" if same else "build"
        out["why"] = "只改畫面：沿用最新的資料" if same else "算法或設定有變：重算資料"
    elif quick and same:
        out["data"], out["why"] = "margin", "只補到融資：沿用最新的資料，只重算融資增減"
    else:
        out["data"], out["why"] = "build", "資料更新"
    return out


def make_resolve(
    *,
    artifacts: list[dict[str, Any]],
    releases: list[dict[str, Any]],
    rollback: str = "",
    with_data: bool = False,
) -> dict[str, Any]:
    """發布時決定用哪一份前端與資料。releases：新到舊的發布紀錄。"""
    web, data = slim(newest(artifacts, WEB)), slim(newest(artifacts, DATA_PREFIX))
    last = releases[0] if releases else None
    pinned_at = None
    if rollback:
        target = pick_release(releases, rollback)
        web = target["web"]
        if with_data:
            data = target["data"]
        pinned_at = "now"
    elif last and last.get("pinned_at") and web is not None and web["created_at"] <= str(last["pinned_at"]):
        web, pinned_at = last["web"], last["pinned_at"]  # 退回之後沒有更新的前端：資料更新不能把它換回來
    if web is None or data is None:
        raise SystemExit("找不到打包好的前端或資料：請改走完整部署（重新執行 Deploy，不要填 rollback）")
    return {"web": web, "data": data, "pinned_at": pinned_at}


def pick_release(releases: list[dict[str, Any]], want: str) -> dict[str, Any]:
    """want＝previous（目前線上之前、前端不同的最近一版）或發布編號。"""
    if not releases:
        raise SystemExit("還沒有任何發布紀錄可以退回")
    if want == "previous":
        now = releases[0]["web"]["id"]
        found = next((r for r in releases[1:] if r["web"]["id"] != now), None)
    else:
        found = next((r for r in releases if str(r.get("number")) == want.lstrip("#")), None)
    if found is None:
        have = "、".join(f"#{r.get('number')}" for r in releases[:10])
        raise SystemExit(f"找不到要退回的版本 {want}；保留中的版本：{have}")
    return found


def already_tested(artifacts: list[dict[str, Any]], runs: dict[int, dict[str, Any]], tree: str, repo_id: int) -> bool:
    """同一份內容（tree 相同）是不是已經在 PR 測過並全部通過。只認本 repo 的分支，且那次 CI 整個成功。"""
    for a in artifacts:
        run = a.get("workflow_run") or {}
        if a.get("name") != TESTED_PREFIX + tree or a.get("expired"):
            continue
        if run.get("repository_id") != repo_id or run.get("head_repository_id") != repo_id:
            continue
        r = runs.get(int(run.get("id") or 0)) or {}
        if r.get("conclusion") == "success" and str(r.get("path", "")).startswith(".github/workflows/ci.yml"):
            return True
    return False


# ------------------------------------------------------------------ GitHub API


def _api(path: str) -> Any:
    repo, token = os.environ["GITHUB_REPOSITORY"], os.environ["GITHUB_TOKEN"]
    req = urllib.request.Request(
        f"{os.environ.get('GITHUB_API_URL', 'https://api.github.com')}/repos/{repo}{path}",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.load(res)


def list_artifacts(name: str | None = None, pages: int = 3) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for page in range(1, pages + 1):
        q = {"per_page": "100", "page": str(page), **({"name": name} if name else {})}
        got = _api(f"/actions/artifacts?{urllib.parse.urlencode(q)}")["artifacts"]
        out += got
        if len(got) < 100:
            break
    return out


def main_only(artifacts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """只用 main 產生的版本：分支上手動試跑的不能拿來發布。"""
    return [a for a in artifacts if (a.get("workflow_run") or {}).get("head_branch") == "main"]


def load_releases(directory: Path) -> list[dict[str, Any]]:
    """已下載的發布紀錄（每份一個 JSON），新到舊。"""
    rows = [json.loads(p.read_text(encoding="utf-8")) for p in directory.glob("**/release.json")]
    return sorted(rows, key=lambda r: str(r.get("at")), reverse=True)


def fetch_releases(limit: int = 20) -> list[dict[str, Any]]:
    """下載最近幾份發布紀錄（artifact 是 zip，裡面一個 release.json）。"""
    import io
    import zipfile

    rows = []
    for a in [x for x in main_only(list_artifacts(RELEASE, 1)) if not x.get("expired")][:limit]:
        req = urllib.request.Request(
            a["archive_download_url"], headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}"}
        )
        opener = urllib.request.build_opener(_DropAuth())
        with opener.open(req, timeout=30) as res, zipfile.ZipFile(io.BytesIO(res.read())) as z:
            rows.append(json.loads(z.read("release.json")))
    return sorted(rows, key=lambda r: str(r.get("at")), reverse=True)


class _DropAuth(urllib.request.HTTPRedirectHandler):
    """下載 artifact 會轉址到儲存空間：不把 GitHub 的權杖帶過去。"""

    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> Any:
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None:
            new.remove_header("Authorization")
        return new


# ------------------------------------------------------------------ 指令


def _output(values: dict[str, Any]) -> None:
    text = "".join(f"{k}={v}\n" for k, v in values.items())
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a", encoding="utf-8") as f:
            f.write(text)
    print(text, end="")


def _now() -> datetime:
    return datetime.now(UTC)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="部署的決策")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("plan")
    p.add_argument("--event", required=True)
    p.add_argument("--quick", default="false")
    p.add_argument("--rollback", default="")
    r = sub.add_parser("resolve")
    r.add_argument("--rollback", default="")
    r.add_argument("--with-data", default="false")
    r.add_argument("--out", default="resolved.json")
    c = sub.add_parser("record")
    c.add_argument("--resolved", default="resolved.json")
    c.add_argument("--data", required=True, help="發布的資料目錄（讀 meta.json 的資料日期）")
    c.add_argument("--rollback", default="")
    c.add_argument("--out", default="release.json")
    sub.add_parser("tested")
    sub.add_parser("mark")
    a = ap.parse_args(argv)

    if a.cmd == "plan":
        fp = current_fingerprint()
        arts = main_only(list_artifacts())
        plan = make_plan(
            event=a.event,
            fp=fp,
            artifacts=arts,
            now=_now(),
            quick=a.quick == "true",
            rollback=a.rollback.strip(),
        )
        latest = newest(arts, DATA_PREFIX)
        _output(
            {
                **plan,
                "fingerprint": fp,
                "prev_data_id": latest["id"] if latest else "",
                "prev_data_run": (latest.get("workflow_run") or {}).get("id", "") if latest else "",
            }
        )
    elif a.cmd == "resolve":
        got = make_resolve(
            artifacts=main_only(list_artifacts()),
            releases=fetch_releases(),
            rollback=a.rollback.strip(),
            with_data=a.with_data == "true",
        )
        if got["pinned_at"] == "now":
            got["pinned_at"] = _now().strftime("%Y-%m-%dT%H:%M:%SZ")
        Path(a.out).write_text(json.dumps(got, ensure_ascii=False, indent=1), encoding="utf-8")
        _output({f"{k}_{f}": got[k][f] for k in ("web", "data") for f in ("id", "run")})
    elif a.cmd == "record":
        got = json.loads(Path(a.resolved).read_text(encoding="utf-8"))
        meta = json.loads((Path(a.data) / "meta.json").read_text(encoding="utf-8"))
        rec = {
            "number": int(os.environ.get("GITHUB_RUN_NUMBER", "0")),
            "run": int(os.environ.get("GITHUB_RUN_ID", "0")),
            "at": _now().strftime("%Y-%m-%dT%H:%M:%SZ"),
            "market_date": meta.get("market_date"),
            "rollback": a.rollback.strip() or None,
            **got,
        }
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(json.dumps(rec, ensure_ascii=False, indent=1), encoding="utf-8")
        line = f"版本 #{rec['number']}：前端 {str(rec['web']['commit'])[:7]}・資料 {rec['market_date']}"
        summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary:
            with open(summary, "a", encoding="utf-8") as f:
                f.write(f"### {line}\n\n要退回：Actions › Deploy › Run workflow，rollback 填版本編號或 previous。\n")
        print(line)
    elif a.cmd == "tested":
        tree = tree_sha()
        arts = list_artifacts(TESTED_PREFIX + tree, 1)
        ids = {int((x.get("workflow_run") or {}).get("id") or 0) for x in arts} - {0}
        runs = {i: _api(f"/actions/runs/{i}") for i in ids}
        ok = already_tested(arts, runs, tree, int(os.environ.get("GITHUB_REPOSITORY_ID", "0")))
        _output({"skip": "true" if ok else "false"})
    elif a.cmd == "mark":
        _output({"name": TESTED_PREFIX + tree_sha()})
    return 0


if __name__ == "__main__":
    sys.exit(main())
