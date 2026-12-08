#!/usr/bin/env python3
"""危ないコマンドを止める・人に確かめる PreToolUse フック（Bash・Monitor 用。docs/harness-plan.md 3-1・3-7、Cpp-HAR-005）。

- 止める（deny）:
    pkill -f・killall … コマンドの文面で探すと、そのコマンドを動かしている自分のシェルにも当たる
                        （2026-11-27、pkill -f capture-js-dom が、その文字列を含むシェルを止めた。Cpp-HAR-005）。
                        pgrep -fa で番号を確かめ、kill <番号> で止める。pgrep -f の結果をそのまま kill に渡す形も止める（Cpp-HAR-034）
    while・until の条件の pgrep -f … 待っているシェル自身（文面に同じ文字列を含む）に当たり、いつまでも抜けない
                        （GoVisualizer の HAR-009、台帳 XR-022。Cpp-HAR-034）。run_in_background で流して終わりの知らせを待つ
    このリポジトリの外での git push を、ほかのコマンドとつなぐこと（Cpp-HAR-032）
                      … 共有のリポジトリには、ほかのセッションのまだ push していないコミットもある。出ていくコミットを
                        確かめてから、push だけのコマンドで行う（確かめるときは、出ていくコミットの一覧を見せる）
    このリポジトリの外でのブランチの push で、確かめたコミットを名指ししないもの（Cpp-HAR-040）
                      … `git -C <リポジトリ> push origin <コミット>:main` だけを通す。確かめたあとに足されたコミットを出さない。タグの push は通す
    このリポジトリの外での git add -A・git add .・git add <ディレクトリ>・git commit -a
                      … agentic-coding-notes・作業ブランチの worktree は、ほかのセッションも同じ作業ツリーを使う。
                        別のセッションの未コミットの変更まで自分のコミットに入れる（2026-12-01、台帳 XR-013。Cpp-HAR-029）。
                        自分が変えたファイルを名指しして git add する
- 人に確かめる（ask）:
    git push・タグの push・gh の公開につながる操作（workflow run・release・repo create/edit）
        … CLAUDE.md「確認を取ること」。利用者が許可すれば通る
    rm -rf で、このリポジトリとセッションの一時ディレクトリ（/tmp/claude-*）の外を消す

入力（標準入力の JSON）: { tool_name: "Bash" か "Monitor", tool_input: { command }, cwd }
"""
import json
import os
import re
import shlex
import subprocess
import sys


def decide(decision, reason):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": decision,
        "permissionDecisionReason": reason}}, ensure_ascii=False))


def repo_root():
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.realpath(os.path.join(here, "..", ".."))


def outside_paths_of_rm(command, cwd):
    """rm -r（-rf・-fr）の対象のうち、このリポジトリとセッションの一時ディレクトリの外にあるもの"""
    out = []
    for seg in re.split(r"&&|\|\||;|\|", command):
        try:
            words = shlex.split(seg)
        except ValueError:
            continue
        if not words or words[0] != "rm":
            continue
        flags = "".join(w[1:] for w in words[1:] if w.startswith("-") and not w.startswith("--"))
        if "r" not in flags.lower() and "--recursive" not in words:
            continue
        for w in words[1:]:
            if w.startswith("-"):
                continue
            p = os.path.realpath(os.path.join(cwd, os.path.expanduser(w)))
            ok = p.startswith(repo_root() + os.sep) or re.match(r"^/tmp/claude-[^/]+/", p + "/")
            if not ok or p == repo_root():
                out.append(w)
    return out


def commands_of(command):
    """&& ・ || ・ ; ・ | で区切った各コマンドの語の列（先頭の環境変数の代入を除く。区切れないものは除く）。
    コミットのメッセージや heredoc の中の語は、コマンドとして数えない"""
    out = []
    for seg in re.split(r"&&|\|\||;|\||\n", command):
        try:
            words = shlex.split(seg)
        except ValueError:
            continue
        while words and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[0]):
            words = words[1:]
        if words:
            out.append([os.path.basename(words[0])] + words[1:])
    return out


def git_subcommands(command):
    """コマンドの中の git のサブコマンド（git -C x push の push）。引数・メッセージの中の語は数えない"""
    subs = []
    for seg in re.split(r"&&|\|\||;|\|", command):
        try:
            words = shlex.split(seg)
        except ValueError:
            # 引用符が閉じていない：控えめに、文面で探す
            m = re.search(r"\bgit\s+(?:-\S+\s+(?:\S+\s+)?)*(\w[\w-]*)", seg)
            if m:
                subs.append(m.group(1))
            continue
        while words and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[0]):
            words = words[1:]
        if not words or os.path.basename(words[0]) != "git":
            continue
        i = 1
        while i < len(words) and words[i].startswith("-"):
            i += 2 if words[i] in ("-C", "-c", "--git-dir", "--work-tree") else 1
        if i < len(words):
            subs.append(words[i])
    return subs


def strip_heredocs(command):
    """heredoc の中身（<<EOF … EOF）を除く。中身はファイルに書くデータで、コマンドではない（Cpp-HAR-026 と同じ）"""
    out, lines, i = [], command.split("\n"), 0
    while i < len(lines):
        line = lines[i]
        out.append(line)
        tags = re.findall(r"<<-?\s*['\"]?([A-Za-z_][A-Za-z0-9_]*)['\"]?", line)
        i += 1
        for tag in tags:
            while i < len(lines) and lines[i].strip() != tag:
                i += 1
            i += 1
    return "\n".join(out)


BULK_ADD = {"-A", "--all", "-u", "--update", ".", ":/", "*"}


def segments(command):
    """コマンドを &&・||・;・|・改行で区切った語の列（heredoc の中身・先頭の環境変数の代入を除く）"""
    for seg in re.split(r"&&|\|\||;|\||\n", strip_heredocs(command)):
        try:
            words = shlex.split(seg)
        except ValueError:
            continue
        while words and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[0]):
            words = words[1:]
        if words:
            yield seg.strip(), words


def git_in_other_repos(command, cwd):
    """このリポジトリの外で動く git のコマンド：(行き先, サブコマンド, 引数, 文面) の列。cd・-C をたどる"""
    here = cwd
    for seg, words in segments(command):
        if words[0] == "cd" and len(words) > 1:
            here = os.path.realpath(os.path.join(here, os.path.expanduser(words[1])))
            continue
        if os.path.basename(words[0]) != "git":
            continue
        target, i = here, 1
        while i < len(words) and words[i].startswith("-"):
            if words[i] == "-C" and i + 1 < len(words):
                target = os.path.realpath(os.path.join(target, os.path.expanduser(words[i + 1])))
            i += 2 if words[i] in ("-C", "-c", "--git-dir", "--work-tree") else 1
        if i >= len(words):
            continue
        target = os.path.realpath(target)
        if target == repo_root() or target.startswith(repo_root() + os.sep):
            continue
        yield target, words[i], words[i + 1:], seg


def bulk_stage_in_other_repo(command, cwd):
    """このリポジトリの外で、変えたファイルを名指ししないで入れる git add・git commit -a（Cpp-HAR-029、台帳 XR-013）。
    agentic-coding-notes・作業ブランチの worktree は、ほかの言語のセッションも同じ作業ツリーを使うので、
    別のセッションの未コミットの変更まで自分のコミットに入れてしまう。返すのは見つけたコマンドの文面"""
    found = []
    for target, sub, args, seg in git_in_other_repos(command, cwd):
        if sub == "add":
            paths = [a for a in args if not a.startswith("-") or a in BULK_ADD]
            if (any(a in BULK_ADD for a in args)
                    or any(a.endswith("/") or os.path.isdir(os.path.join(target, a)) for a in paths)):
                found.append(seg)
        elif sub == "commit":
            if any(a == "--all" or re.match(r"^-[a-zA-Z]*a", a) for a in args if not a.startswith("--") or a == "--all"):
                found.append(seg)
    return found


def push_in_other_repo(command, cwd):
    """このリポジトリの外での git push（Cpp-HAR-032）。(行き先, ほかのコマンドとつないでいるか) を返す。なければ None。
    共有のリポジトリには、ほかのセッションがコミットして、まだ push していないコミットもある。push に出ていく
    コミットを確かめずに、ほかのセッションのコミットまで push した（2026-12-02）"""
    pushes = [(t, seg, a) for t, sub, a, seg in git_in_other_repos(command, cwd) if sub == "push"]
    if not pushes:
        return None
    others = [seg for seg, words in segments(command) if words[0] != "cd" and seg not in {p[1] for p in pushes}]
    return pushes[0][0], bool(others), pushes[0][2]


def unpinned_branch_push(target, args):
    """共有のリポジトリで、ブランチをコミットで名指ししない push（Cpp-HAR-040）。
    出ていくコミットを利用者に確かめたあと、push までの間に別のセッションがコミットを足すと、それも出ていく
    （2026-12-08。CppVisualizer のセッションの台帳の push で、こちらの 37c160b も出た）。`git push origin <コミット>:<ブランチ>` なら、
    名指ししたコミットまでしか出ない。タグの push（名前がタグ・refs/tags/・--tags）は中身が変わらないので通す"""
    if "--tags" in args:
        return False
    rest = [a for a in args if not a.startswith("-")]
    refspecs = rest[1:]   # 最初は行き先（origin）
    if not refspecs:
        return True       # 今のブランチを、その時の先頭まで出す
    for r in refspecs:
        src = r.lstrip("+").split(":")[0]
        if ":" in r and re.fullmatch(r"[0-9a-f]{7,40}", src):
            continue
        if r.startswith("refs/tags/") or (":" not in r and subprocess.run(
                ["git", "-C", target, "rev-parse", "-q", "--verify", f"refs/tags/{r}"], capture_output=True).returncode == 0):
            continue
        return True
    return False


def outgoing_commits(target):
    """push で出ていくコミット（上流より先のもの）の一覧。分からなければ空"""
    try:
        out = subprocess.run(["git", "-C", target, "log", "--oneline", "@{u}..HEAD"],
                             capture_output=True, text=True, timeout=10)
        return out.stdout.strip().splitlines() if out.returncode == 0 else []
    except Exception:
        return []


def pgrep_full_into_kill(command):
    """pgrep -f の結果を、番号を確かめずに kill に渡す形（$(pgrep -f …) と kill・pgrep -f … | xargs kill）。
    pgrep -f もコマンドの文面で探すので、自分のシェルに当たる（GoVisualizer の HAR-003。Cpp-HAR-034）。heredoc・単引用符の中は数えない"""
    body = re.sub(r"'[^']*'", "''", strip_heredocs(command))
    full = r"pgrep\s+(?:\S+\s+)*?-[a-zA-Z]*f"
    if re.search(r"\$\(\s*" + full, body) and re.search(r"(^|[\s;&|(`])kill\b", body):
        return True
    return bool(re.search(full + r"[^|;&\n]*\|\s*xargs\s+(?:-\S+\s+)*kill\b", body))


def pgrep_full_in_wait(command):
    """while・until の条件に pgrep -f を書いた待ち（GoVisualizer の HAR-009、台帳 XR-022。Cpp-HAR-034）。pgrep -f はコマンドの
    文面で探すので、待っているシェル自身（条件に同じ文字列を含む）に当たり、待つ相手が終わっても抜けない。
    パターンに [ ] を含む書き方（pgrep -f '[m]utation'）は自分に当たらないので通す。heredoc の中は数えない"""
    body = strip_heredocs(command)
    for m in re.finditer(r"(?:^|[\s;&|(])(?:while|until)\b(.*?)(?:;|\n)\s*do\b", body, re.S):
        for p in re.finditer(r"pgrep\s+((?:\S+\s+)*?-[a-zA-Z]*f[a-zA-Z]*\s+(\S+))", m.group(1)):
            if "[" not in p.group(2):
                return True
    return False


def main():
    data = json.load(sys.stdin)
    if data.get("tool_name") not in ("Bash", "Monitor"):   # Monitor も command をシェルで動かす（Cpp-HAR-034）
        return
    command = (data.get("tool_input") or {}).get("command", "")
    cwd = data.get("cwd") or os.getcwd()

    if any(w[0] == "killall" or (w[0] == "pkill" and any(re.match(r"^-[a-zA-Z]*f", a) or a == "--full" for a in w[1:]))
           for w in commands_of(command)):
        decide("deny", "pkill -f・killall は、コマンドの文面で探すので、このコマンドを動かしているシェルにも当たります"
                       "（Cpp-HAR-005）。pgrep -fa で番号を確かめてから kill <番号> で止めてください"
                       "（.claude/hooks/command-guard.py が止めています）。")
        return

    if pgrep_full_into_kill(command):
        decide("deny", "pgrep -f の結果をそのまま kill に渡すと、このコマンドを動かしているシェル（文面に同じ文字列を含む）"
                       "にも当たります（Cpp-HAR-034）。先に pgrep -fa で番号を確かめ、別のコマンドで kill <番号> としてください"
                       "（.claude/hooks/command-guard.py が止めています）。")
        return

    if pgrep_full_in_wait(command):
        decide("deny", "while・until の条件に pgrep -f を書くと、待っているシェル自身（文面に同じ文字列を含む）に当たり、"
                       "待つ相手が終わってもいつまでも抜けません（Cpp-HAR-034。GoVisualizer のループの回が 9〜18 分むだに待った）。"
                       "長いコマンドは run_in_background で流して終わりの知らせを待ってください（見張りは要りません）。"
                       "どうしても待つなら、結果のファイルの終わりの行（grep -q '印を書いた' など）で待つか、"
                       "pgrep -f '[m]utation-check' のようにパターンの 1 文字を [ ] で囲みます"
                       "（.claude/hooks/command-guard.py が止めています）。")
        return

    bulk = bulk_stage_in_other_repo(command, cwd)
    if bulk:
        decide("deny", f"このリポジトリの外で、ファイルを名指ししないでコミットに入れようとしています（{' / '.join(bulk)}）。"
                       "agentic-coding-notes・作業ブランチの worktree は共有のリポジトリで、ほかのセッションの"
                       "未コミットの変更も作業ツリーにあります。先に git -C <リポジトリ> status --short で、自分が変えた"
                       "ファイルだけを確かめ、git add <ファイル> で名指ししてください（台帳 XR-013・Cpp-HAR-029。"
                       ".claude/hooks/command-guard.py が止めています）。")
        return

    other_push = push_in_other_repo(command, cwd)
    if other_push and other_push[1]:
        decide("deny", "このリポジトリの外（共有のリポジトリ）の push を、ほかのコマンドとつないでいます。共有のリポジトリには、"
                       "ほかのセッションのまだ push していないコミットもあります。先に git -C <リポジトリ> log --oneline @{u}..HEAD "
                       "で出ていくコミットを確かめ、自分のものだけのときに、push だけのコマンドで実行してください（Cpp-HAR-032。"
                       ".claude/hooks/command-guard.py が止めています）。")
        return
    if other_push and unpinned_branch_push(other_push[0], other_push[2]):
        head = subprocess.run(["git", "-C", other_push[0], "rev-parse", "--short", "HEAD"], capture_output=True, text=True).stdout.strip()
        decide("deny", "共有のリポジトリのブランチの push は、確かめたコミットを名指ししてください："
                       f"git -C {other_push[0]} push origin <確かめた先頭のコミット>:main（今の先頭は {head or '?'}）。"
                       "名指ししないと、確かめたあとに別のセッションが足したコミットまで出ていきます（Cpp-HAR-040）。"
                       "名指しの前に、git -C <リポジトリ> log --oneline @{u}..HEAD の一覧を利用者に見せて確かめてください")
        return
    if other_push:
        commits = outgoing_commits(other_push[0])
        listing = "\n".join(commits) if commits else "（一覧を取れませんでした）"
        decide("ask", f"共有のリポジトリ（{os.path.basename(other_push[0])}）に push します。出ていくコミット：\n{listing}\n"
                      "ほかのセッションのコミットが入っていないかを確かめてください（Cpp-HAR-032。CLAUDE.md「確認を取ること」）。")
        return
    if "push" in git_subcommands(command):
        decide("ask", "push は、実行する前に利用者の確認を取ります（CLAUDE.md「確認を取ること」）。")
        return
    if re.search(r"(^|[;&|\s])gh\s+(workflow\s+run|release\s+(create|edit|delete|upload)|repo\s+(create|edit|delete|rename|archive))\b", command):
        decide("ask", "公開・リポジトリの設定につながる操作は、実行する前に利用者の確認を取ります（CLAUDE.md「確認を取ること」）。")
        return

    outside = outside_paths_of_rm(command, cwd)
    if outside:
        decide("ask", f"このリポジトリとセッションの一時ディレクトリの外を rm -r で消そうとしています（{', '.join(outside)}）。"
                      "消してよいかを利用者に確かめます。")


if __name__ == "__main__":
    main()
