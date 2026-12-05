#!/usr/bin/env python3
"""
handoff-show.py — セッションの始まり（SessionStart）に、引継ぎ（docs/handoff.md）の「0. 最新」の節を見せる（Cpp-HAR-027。JavaVisualizer の HAR-007 を写した）。

引継ぎを書く側は Stop の hook（handoff-gate.py）が強制するが、読む側は CLAUDE.md の「今の状態は docs/handoff.md」という
文章頼みだった。SessionStart の hook の標準出力は、セッションの始まりのコンテキストに入るので、読み忘れがなくなる。

- 「## 0」で始まる見出しから、次の「## 」の見出しの前（なければ終わり）までを出す
- 引継ぎがない・節がないときは何も出さない
- 長すぎるときは 120 行で切り、続きはファイルを読むように書く（引継ぎは 80 行までなので、ふつうは切れない）
"""
import os
import sys

HANDOFF = "docs/handoff.md"
MAX_LINES = 120


def latest_section(text):
    """「## 0」の節（見出しを含む）。なければ None"""
    lines = text.split("\n")
    start = next((i for i, l in enumerate(lines) if l.startswith("## 0")), None)
    if start is None:
        return None
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith("## ")), len(lines))
    return "\n".join(lines[start:end]).rstrip()


def main():
    root = os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()
    path = os.path.join(root, HANDOFF)
    if not os.path.isfile(path):
        return 0
    with open(path, encoding="utf-8") as f:
        section = latest_section(f.read())
    if not section:
        return 0
    lines = section.split("\n")
    if len(lines) > MAX_LINES:
        lines = lines[:MAX_LINES] + [f"…（続きは {HANDOFF}）"]
    print(f"前のセッションからの引継ぎ（{HANDOFF} の「0. 最新」）。これを今の状態として作業を始める：\n")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
