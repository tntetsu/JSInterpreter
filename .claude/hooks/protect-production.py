#!/usr/bin/env python3
"""授業で運用中のリポジトリを守る PreToolUse フック（CppVisualizer の docs/harness-plan.md 3-2、Cpp-HAR-007。heredoc・git tag の一覧は Cpp-HAR-026。引用符の中の > ・区切りは Cpp-HAR-035）。

CLAUDE.md の「JSInterpreter・JSVisualizer・BhvVisualizer の main には触らない」を、文章でなく仕組みで強制する。

- 守るもの（兄弟ディレクトリ）:
    ../JSVisualizer   … JSVisualizer の main（push するとその日のうちに学生の画面が変わる）
    ../JSInterpreter  … JSInterpreter の master
    ../BhvVisualizer  … 授業の学習ログ（全体）
  作業ブランチの worktree（../JSVisualizer-multilang・../JSInterpreter-core・../JSInterpreter-lezer）は守らない（ここで作業する）
- 止めるもの:
    Edit・Write・MultiEdit・NotebookEdit … 守るリポジトリの中のファイル
    Bash … 守るリポジトリを書き換えるコマンド：その中での git の commit・push・checkout・merge など、
           書き込む先がその中の rm・mv・cp・sed -i・リダイレクト・tee、その中での npm install など
  読むだけのコマンド（cat・grep・git log・git diff・その中のファイルからのコピー）は通す
- 学期後（2027-01-20 以降）にマージするときは、利用者が自分で、このフックを外すか、手で操作する

入力（標準入力の JSON）: { tool_name, tool_input: { command | file_path | notebook_path }, cwd }
出力: 止めるとき { hookSpecificOutput: { hookEventName, permissionDecision: "deny", permissionDecisionReason } }
"""
import json
import os
import re
import shlex
import sys

PROTECTED = ("JSVisualizer", "JSInterpreter", "BhvVisualizer")
REASON = ("{name} は授業で運用中のリポジトリです（CLAUDE.md「授業で本番稼働中のリポジトリ」）。"
          "このセッションからは書き換えません。画面・共通コアに足すものは作業ブランチの worktree "
          "（../JSVisualizer-multilang・../JSInterpreter-core）に足してください。"
          "どうしても必要なら、利用者に確認を取ってください（.claude/hooks/protect-production.py が止めています）。")

# 書き換える git のサブコマンド（守るリポジトリの中で実行したときに止める）
GIT_WRITE = {"commit", "push", "checkout", "switch", "merge", "rebase", "reset", "tag", "stash", "cherry-pick",
             "revert", "clean", "am", "apply", "pull", "restore", "rm", "mv", "branch", "worktree", "gc", "prune"}
# 引数のどれかが守るリポジトリの中なら止めるコマンド
ANY_ARG = {"rm", "rmdir", "touch", "mkdir", "truncate", "chmod", "chown", "tee", "unlink"}
# 最後の引数（書き込む先）が守るリポジトリの中なら止めるコマンド
DEST_ARG = {"cp", "mv", "ln", "install", "rsync"}
NPM_WRITE = {"install", "i", "ci", "uninstall", "update", "version", "publish", "link"}

def projects_dir():
    """兄弟リポジトリの親（このリポジトリの 1 つ上）"""
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.realpath(os.path.join(here, "..", "..", ".."))


def own_root():
    """この hook のあるリポジトリ（.claude/hooks/ の 2 つ上）"""
    return os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))


def protected_roots():
    """守るリポジトリ。自分のリポジトリは入れない（HAR-001：CI では /home/runner/work/JSInterpreter/JSInterpreter に取り出され、
    兄弟の ../JSInterpreter（master）の場所が自分自身になって、自分の Edit・コミットを止めた）"""
    base = projects_dir()
    own = own_root()
    return {name: os.path.join(base, name) for name in PROTECTED if os.path.realpath(os.path.join(base, name)) != own}


def inside(path, root):
    path = os.path.realpath(path)
    return path == root or path.startswith(root + os.sep)


def protected_of_path(path, cwd):
    if not path:
        return None
    p = path if os.path.isabs(path) else os.path.join(cwd, path)
    for name, root in protected_roots().items():
        if inside(p, root):
            return name
    return None


def strip_heredocs(command):
    """heredoc（<<'EOF' … EOF）の中身を取り除く。中身はファイルに書くデータで、コマンドではない
    （Cpp-HAR-026。PyVisualizer の HAR-005 で見つかった：テストのファイルに書き足す文字列の「tee ../BhvVisualizer/x.txt」を、
    コマンドと読んで止めた。commit-gate.py の同じ名前の関数と同じ。Cpp-HAR-010 の追記）。heredoc で書く先（cat > ../JSVisualizer/x <<EOF）は最初の行に残る"""
    out, end = [], None
    for line in command.split("\n"):
        if end is not None:
            if line.strip() == end:
                end = None
            continue
        out.append(line)
        m = re.search(r"<<-?\s*['\"]?([A-Za-z_][A-Za-z0-9_]*)['\"]?", line)
        if m:
            end = m.group(1)
    return "\n".join(out)


def mask_quotes(s):
    """引用符（'…'・"…"）の中の文字を _ に置き換えた、同じ長さの文字列。引用符の中の > ・ | ・ ; は、リダイレクト・区切りではない
    （GoVisualizer の HAR-010・台帳 XR-023。Cpp-HAR-035：node -e "…filter(c=>/^(maybe|run):/…)" の => と / を、/^(maybe への書き込みと読んで止めた）"""
    out, q, esc = [], None, False
    for ch in s:
        if esc:
            out.append("_" if q else ch)
            esc = False
        elif ch == "\\" and q != "'":
            out.append(ch)
            esc = True
        elif q:
            if ch == q:
                q = None
                out.append(ch)
            else:
                out.append("_")
        else:
            if ch in ("'", '"'):
                q = ch
            out.append(ch)
    return "".join(out)


REDIRECT = r"(?<![0-9&<>])>>?\s*([^\s;&|<>]+)"


def split_segments(command):
    """&& ・ || ・ ; ・ | ・改行で区切る（引用符の中では区切らない。Cpp-HAR-035）"""
    masked, out, start = mask_quotes(command), [], 0
    for m in re.finditer(r"&&|\|\||;|\||\n", masked):
        out.append(command[start:m.start()])
        start = m.end()
    out.append(command[start:])
    return out


def bash_target(command, cwd):
    """コマンドが守るリポジトリを書き換えるなら、その名前（読むだけなら None）。
    && ・ || ・ ; ・ | で区切り、cd で移った先を追う。区切れない書き方（bash -c の中など）は調べない"""
    eff = cwd
    for seg in split_segments(strip_heredocs(command)):
        # リダイレクトの書き込み先（2> などの番号つき・<・>& は除く。引用符の中の > は数えない。Cpp-HAR-035）
        masked, spans = mask_quotes(seg), []
        for m in re.finditer(REDIRECT, masked):
            spans.append(m.span())
            target = seg[m.start(1):m.end(1)].strip("'\"")
            name = protected_of_path(os.path.expanduser(target), eff)
            if name:
                return name
        for a, b in reversed(spans):
            seg = seg[:a] + " " + seg[b:]
        try:
            words = shlex.split(seg)
        except ValueError:
            continue
        while words and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[0]):
            words = words[1:]   # 先頭の環境変数の代入
        if not words:
            continue
        cmd, args = os.path.basename(words[0]), words[1:]
        path_of = lambda w: protected_of_path(os.path.expanduser(w), eff)
        if cmd == "cd":
            eff = os.path.join(eff, os.path.expanduser(args[0])) if args else os.path.expanduser("~")
            continue
        if cmd == "git":
            gdir = eff
            i = 0
            while i < len(args) and args[i].startswith("-"):
                if args[i] in ("-C", "--git-dir", "--work-tree") and i + 1 < len(args):
                    gdir = os.path.join(eff, os.path.expanduser(args[i + 1]))
                    i += 2
                    continue
                i += 1
            sub = args[i] if i < len(args) else ""
            name = protected_of_path(gdir, eff)
            if name and sub in GIT_WRITE:
                # git branch・worktree は、一覧を見るだけなら通す
                rest = args[i + 1:]
                if sub == "branch" and all(a.startswith("-") and a not in ("-d", "-D", "-m", "-M", "-c", "-C", "-f", "--delete", "--move", "--force") for a in rest):
                    continue
                if sub == "worktree" and rest[:1] == ["list"]:
                    continue
                # git tag は、一覧（引数なし・-l・--list）と中身を見るだけ（-v）なら通す（Cpp-HAR-026。PyVisualizer の HAR-005：
                # 兄弟のタグを調べる git -C ../JSInterpreter tag -l を止めていた）
                if sub == "tag" and (not rest or rest[0] in ("-l", "--list", "-v", "--verify", "-n") or rest[0].startswith("--contains") or rest[0].startswith("--points-at")):
                    continue
                return name
            continue
        plain = [a for a in args if not a.startswith("-")]
        if cmd in ANY_ARG:
            for w in plain:
                if path_of(w):
                    return path_of(w)
        if cmd in DEST_ARG and plain:
            if path_of(plain[-1]):
                return path_of(plain[-1])
        if cmd == "sed" and any(a == "--in-place" or re.match(r"^-[a-zA-Z]*i", a) for a in args):
            for w in plain[1:]:
                if path_of(w):
                    return path_of(w)
        if cmd in ("npm", "npx") and args and args[0] in NPM_WRITE:
            name = protected_of_path(eff, eff)
            if name:
                return name
    return None


def deny(reason):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "deny",
        "permissionDecisionReason": reason}}, ensure_ascii=False))


def main():
    data = json.load(sys.stdin)
    tool = data.get("tool_name", "")
    inp = data.get("tool_input") or {}
    cwd = data.get("cwd") or os.getcwd()
    if tool in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
        name = protected_of_path(inp.get("file_path") or inp.get("notebook_path"), cwd)
        if name:
            deny(REASON.format(name=name))
        return
    if tool == "Bash":
        name = bash_target(inp.get("command", ""), cwd)
        if name:
            deny(REASON.format(name=name))


if __name__ == "__main__":
    main()
