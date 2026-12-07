#!/usr/bin/env python3
"""
handoff-show.py — セッションの始まり（SessionStart）に、引継ぎ（docs/handoff.md）の「0. 最新」の節を見せる（Cpp-HAR-027。JavaVisualizer の HAR-007 を写した）。

引継ぎを書く側は Stop の hook（handoff-gate.py）が強制するが、読む側は CLAUDE.md の「今の状態は docs/handoff.md」という
文章頼みだった。SessionStart の hook の標準出力は、セッションの始まりのコンテキストに入るので、読み忘れがなくなる。

- 「## 0」で始まる見出しから、次の「## 」の見出しの前（なければ終わり）までを出す
- 引継ぎがない・節がないときは何も出さない
- 長すぎるときは 120 行で切り、続きはファイルを読むように書く（引継ぎは 80 行までなので、ふつうは切れない）
- わざと壊す確認（mutation）の全部の通りを最後に流してから 1 日以上たっていたら、そのことを添える（Cpp-HAR-036、台帳 XR-034。
  ふだんは変わった通りだけを流し、全部は高々 1 日 1 回、人の手で流す。印 .harness/mutation.json の fullAt）
"""
import datetime
import json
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


def mutation_notice(root, now=None):
    """全部の通りを流してから 1 日以上たっていたら、知らせの文。印がない（流したことのない作業ツリー）・1 日以内なら None"""
    path = os.path.join(os.environ.get("HARNESS_STAMP_DIR") or os.path.join(root, ".harness"), "mutation.json")
    try:
        with open(path, encoding="utf-8") as f:
            full = json.load(f).get("fullAt")
    except (OSError, ValueError):
        return None
    now = now or datetime.datetime.now(datetime.timezone.utc)
    if full:
        at = datetime.datetime.fromisoformat(full.replace("Z", "+00:00"))
        if now - at < datetime.timedelta(days=1):
            return None
        when = f"最後に流したのは {at.astimezone().strftime('%Y-%m-%d %H:%M')}（{(now - at).days} 日前）"
    else:
        when = "まだ流した記録がない"
    return (f"わざと壊す確認（mutation）の全部の通りは、{when}。ふだんは変わった通りだけを流す。全部は高々 1 日 1 回、"
            "人の手で流す（npm run mutation:check -- --all。約 6 分。流すかは利用者に聞く。Cpp-HAR-036）")


def main():
    root = os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()
    notice = mutation_notice(root)
    if notice:
        print(notice + "\n")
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
