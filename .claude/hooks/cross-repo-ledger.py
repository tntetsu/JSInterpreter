#!/usr/bin/env python3
"""
cross-repo-ledger.py — セッションの始まり（SessionStart）に、他のリポジトリに関わる課題の台帳から、
このリポジトリに関係する「まだ」の項目を見せる（Cpp-HAR-016）。

台帳は ../agentic-coding-notes/cross-repo/XR-*.md（1 件 1 ファイル。先頭の --- の間に id・title・owner・repos・status）。
repos に自分（JSInterpreter）の名前がある status: open の項目を一覧にする。台帳がなければ何も出さない（CI・ほかの PC）。
台帳の場所は環境変数 CROSS_REPO_LEDGER で変えられる（テスト用）。
"""
import glob
import os
import sys

REPO = "JSInterpreter"


def ledger_dir():
    if os.environ.get("CROSS_REPO_LEDGER"):
        return os.environ["CROSS_REPO_LEDGER"]
    root = os.environ.get("CLAUDE_PROJECT_DIR") or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    return os.path.join(os.path.dirname(root), "agentic-coding-notes", "cross-repo")


def read_item(path):
    """先頭の --- と --- の間の「名前: 値」を読む（# より後ろは注釈）"""
    meta = {}
    with open(path, encoding="utf-8") as f:
        lines = f.read().split("\n")
    if not lines or lines[0].strip() != "---":
        return None
    for line in lines[1:]:
        if line.strip() == "---":
            return meta
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip()] = v.split(" #")[0].strip()
    return None


def open_items(directory, repo=REPO):
    items = []
    for path in sorted(glob.glob(os.path.join(directory, "XR-*.md"))):
        meta = read_item(path)
        if not meta or meta.get("status") != "open":
            continue
        repos = [r.strip() for r in meta.get("repos", "").split(",")]
        if repo in repos:
            items.append(meta)
    return items


def main():
    directory = ledger_dir()
    if not os.path.isdir(directory):
        return 0
    items = open_items(directory)
    if not items:
        return 0
    rel = os.path.relpath(directory, os.environ.get("CLAUDE_PROJECT_DIR", os.getcwd()))
    print(f"他のリポジトリに関わる課題の台帳（{rel}/）に、このリポジトリに関係する「まだ」の項目が {len(items)} 件あります。"
          "関係する作業をするときは、その項目のファイルを読んでください。直したら status: done にします（台帳の README.md）。")
    for m in items:
        print(f"- {m.get('id')}（直す先：{m.get('owner', '?')}）{m.get('title', '')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
