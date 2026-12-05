#!/usr/bin/env python3
"""
handoff-gate.py — 応答を終える所（Stop）で、引継ぎ（docs/handoff.md）が最後の変更より古ければ、
終わらせずに引継ぎを書かせる（Cpp-HAR-020）。

利用者が「次のセッションで続きができるようにして」と言わずにセッションを終えても、続きができるようにする。
セッションの終わり（SessionEnd）の hook では、もう Claude が動けないので、応答を終えるたびに確かめる。

古いとみなすのは、次のどちらか：
- 引継ぎに触れていないコミットが、引継ぎを最後に書いたあとにある（HEAD が引継ぎに触れておらず、HEAD の時刻が引継ぎの更新時刻より新しい）
- 作業中のファイル（git status に出るもの。引継ぎ自身・.harness/ を除く）のどれかが、引継ぎより新しい

止めたあと、もう一度止めることはしない（stop_hook_active。同じ所で回り続けないように）。
git のリポジトリでなければ、何もしない。

ループ（scripts/loop.mjs）の実行中は、人のセッションでは止めない（GoVisualizer の HAR-008）。いま引継ぎを書くと作業ツリーが汚れ、
ループがその回を「人に返す」にする。実行中の印は .loop/running（ループのプロセス番号）。ループのセッション（JSL_LOOP=1）は今までどおり止める。
"""
import json
import os
import subprocess
import sys

HANDOFF = "docs/handoff.md"
IGNORED_PREFIXES = (".harness/",)


LOOP_MARK = ".loop/running"


def loop_running(root):
    """人のセッションから見て、ループが実行中か（印のプロセスが生きているか。古い印は数えない）"""
    if os.environ.get("JSL_LOOP") == "1":
        return False
    try:
        with open(os.path.join(root, LOOP_MARK)) as f:
            pid = int(f.read().split()[0])
    except (OSError, ValueError, IndexError):
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def git(root, *args):
    r = subprocess.run(["git", "-C", root, *args], capture_output=True, text=True)
    return r.stdout if r.returncode == 0 else None


def dirty_files(root):
    """git status に出るファイル（消したものを除く）の、リポジトリからの相対パス"""
    out = git(root, "status", "--porcelain", "-z", "--untracked-files=all")
    if out is None:
        return []
    files = []
    entries = out.split("\0")
    i = 0
    while i < len(entries):
        e = entries[i]
        i += 1
        if len(e) < 4:
            continue
        status, path = e[:2], e[3:]
        if status[0] in "RC":   # 移動・写し：次の項目が元の名前
            i += 1
        files.append(path)
    return files


def stale_reason(root):
    """引継ぎが古ければ、その理由（なければ None）"""
    handoff = os.path.join(root, HANDOFF)
    if git(root, "rev-parse", "--git-dir") is None or not os.path.exists(handoff):
        return None
    handoff_time = os.path.getmtime(handoff)
    head = git(root, "log", "-1", "--format=%ct %h %s")
    if head:
        ct, rest = head.strip().split(" ", 1)
        touched = git(root, "diff-tree", "--no-commit-id", "--name-only", "-r", "--root", "HEAD") or ""
        if HANDOFF not in touched.split("\n") and int(ct) > handoff_time:
            return f"引継ぎを書いたあとにコミット（{rest}）があります"
    newer = []
    for path in dirty_files(root):
        if path == HANDOFF or path.startswith(IGNORED_PREFIXES):
            continue
        full = os.path.join(root, path)
        if os.path.isfile(full) and os.path.getmtime(full) > handoff_time:
            newer.append(path)
    if newer:
        shown = "、".join(newer[:5]) + (f" ほか {len(newer) - 5} 件" if len(newer) > 5 else "")
        return f"引継ぎより新しい作業中のファイル（{shown}）があります"
    return None


def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        data = {}
    if data.get("stop_hook_active"):
        return 0
    root = os.environ.get("CLAUDE_PROJECT_DIR") or data.get("cwd") or os.getcwd()
    if loop_running(root):
        return 0
    reason = stale_reason(root)
    if not reason:
        return 0
    print(json.dumps({
        "decision": "block",
        "reason": (
            f"{reason}。利用者がこのままセッションを終えても次のセッションで続きができるように、"
            f"{HANDOFF} の「0. 最新」の「今の状態」を書き直してから応答を終えてください："
            "済んだこと・コミットしていない変更とその状態・push や公開の有無・利用者の確認待ちのこと・次にやること。"
            "コミットはしなくてよい（作業中のファイルより引継ぎが新しければ通る）。"
        ),
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
