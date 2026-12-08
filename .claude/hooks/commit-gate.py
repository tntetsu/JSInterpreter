#!/usr/bin/env python3
"""コミット・タグの前に、重い確認の「印」を照らし合わせる PreToolUse フック（Bash 用。docs/harness-plan.md 3-3〜3-5）。

CLAUDE.md の「src/ を変えたら、コミットの前に coverage:check」「エンジン・言語プロファイルを変えたら test:dom」
「画面を変えたら、JS・Python・Java・C/C++・Go の画面が変わらないことを確かめてからタグを付ける」を、仕組みで強制する。
印は、確認が通ったときに scripts/harness-stamp.mjs が書く（確かめたファイルの中身のハッシュ）。

- このリポジトリ（JSInterpreter の feature/js-lezer の worktree）での git commit:
    変更（追跡中の変更・ステージした変更・未追跡のファイル）に src/・tests/・samples/ などがある
        → 印 coverage が今の中身と合わなければ止める（npm run coverage:check を流す）
    変更に src/engine/・src/lang/・samples/ がある（画面の回帰テスト scripts/capture-dom.mjs を作ってから。Phase 0）
        → 印 test-dom が合わなければ止める（npm run test:dom を流す）。表示が変わったサンプルがあるときは、
          コミットのメッセージに「test:dom」と、意図した違いであることを書く
    変更に、わざと壊す確認（mutation）の通りの「壊すファイル・テストのファイル」がある
        → その通りの印が今の中身と合わなければ止める（npm run mutation:check が、変わった通りだけを流す。Cpp-HAR-036、台帳 XR-034）
    変更に CLAUDE.md・docs/・README・manual/ がある
        → 文書のテスト（tests/docs.test.js・tests/manual.test.js。数秒）をその場で流し、失敗したら止める（Cpp-HAR-022）
- ../JSVisualizer-multilang での git tag（タグを作るとき）
        → 印 siblings が合わなければ止める（node scripts/check-siblings.mjs を流す）

テスト用の環境変数：HARNESS_CHANGED_FILES（変更のあるファイルの一覧。改行区切り）、HARNESS_STAMP_DIR（印の置き場所）、
HARNESS_DOCS_TESTS（文書のテストのファイル。空白区切り）
"""
import json
import os
import re
import shlex
import subprocess
import sys

ROOT = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
JSV = os.path.realpath(os.path.join(ROOT, "..", "JSVisualizer-multilang"))

COVERAGE_PATHS = ("src/", "tests/", "samples/", "scripts/coverage-check.mjs", "package.json")
TEST_DOM_PATHS = ("src/engine/", "src/lang/", "samples/")
DOCS_PATHS = ("CLAUDE.md", "docs/", "README.md", "README.ja.md", "manual/")
DOCS_TESTS = ("tests/docs.test.js", "tests/manual.test.js")


def docs_failures():
    """文書のテストを流し、失敗したテストの名前の列を返す（通れば空）。数秒で終わるので、印を使わずにその場で流す"""
    # まだないファイル（tests/manual.test.js はマニュアルを作るときに写す）は流さない（GoVisualizer と同じ）
    tests = os.environ.get("HARNESS_DOCS_TESTS") or " ".join(t for t in DOCS_TESTS if os.path.exists(os.path.join(ROOT, t)))
    tests = tests.split()
    # node --test の中から動いたとき（hook のテスト）、NODE_TEST_CONTEXT があると、子の node --test は結果を親に渡す形になり、
    # 失敗しても終了コードが 0 になる。外して流す
    env = {k: v for k, v in os.environ.items() if k != "NODE_TEST_CONTEXT"}
    r = subprocess.run(["node", "--test", *tests], cwd=ROOT, capture_output=True, text=True, timeout=50, env=env)
    if r.returncode == 0:
        return []
    return [m.group(1) for m in re.finditer(r"^not ok \d+ - (.+)$", r.stdout, re.M)] or ["（テストが失敗した）"]


def test_dom_ready():
    """画面の回帰テスト（scripts/capture-dom.mjs）があるか。Phase 0 で画面に載せるまでは求めない（HARNESS_TEST_DOM=1 で、ないときも求める。テスト用）"""
    return os.environ.get("HARNESS_TEST_DOM") == "1" or os.path.exists(os.path.join(ROOT, "scripts", "capture-dom.mjs"))


def deny(reason):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "deny",
        "permissionDecisionReason": reason + "（.claude/hooks/commit-gate.py。docs/harness/README.md）"}}, ensure_ascii=False))


def strip_heredocs(command):
    """heredoc（<<'EOF' … EOF）の中身を取り除く。中身は文書・データで、コマンドではない（Cpp-HAR-010 追記）"""
    lines = command.split("\n")
    out, end = [], None
    for line in lines:
        if end is not None:
            if line.strip() == end:
                end = None
            continue
        out.append(line)
        m = re.search(r"<<-?\s*['\"]?([A-Za-z_][A-Za-z0-9_]*)['\"]?", line)
        if m:
            end = m.group(1)
    return "\n".join(out)


def git_calls(command, cwd):
    """(git を実行するディレクトリ, サブコマンド, 残りの引数) の列。cd で移った先を追う"""
    eff = cwd
    out = []
    for seg in re.split(r"&&|\|\||;|\|", command):
        try:
            words = shlex.split(seg)
        except ValueError:
            continue
        while words and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[0]):
            words = words[1:]
        if not words:
            continue
        if words[0] == "cd":
            eff = os.path.join(eff, os.path.expanduser(words[1])) if len(words) > 1 else os.path.expanduser("~")
            continue
        if os.path.basename(words[0]) != "git":
            continue
        gdir, i, args = eff, 1, words
        while i < len(args) and args[i].startswith("-"):
            if args[i] == "-C" and i + 1 < len(args):
                gdir = os.path.join(eff, os.path.expanduser(args[i + 1]))
                i += 2
                continue
            i += 2 if args[i] in ("-c", "--git-dir", "--work-tree") else 1
        if i < len(args):
            out.append((os.path.realpath(gdir), args[i], args[i + 1:]))
    return out


# コミットの前に、同じコマンドの中で実行してよいもの（ファイルを書き換えない・ステージするだけ）
SAFE_BEFORE_COMMIT = {"cd", "git", "echo", "printf", "true", "pwd", "ls", "cat", "grep", "head", "tail", "wc", "sleep"}
SAFE_GIT = {"add", "status", "diff", "log", "show", "rm", "mv", "restore", "reset", "rev-parse", "branch"}


def writes_before_commit(command):
    """git commit より前に、ファイルを書き換えうるコマンドがあるか（リダイレクト・sed -i・スクリプトの実行など）"""
    for seg in re.split(r"&&|\|\||;|\|", command):
        try:
            words = shlex.split(seg)
        except ValueError:
            return True
        while words and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[0]):
            words = words[1:]
        if not words:
            continue
        cmd = os.path.basename(words[0])
        if cmd == "git":
            sub = next((w for w in words[1:] if not w.startswith("-")), "")
            if sub == "commit":
                return False
            if sub not in SAFE_GIT:
                return True
            continue
        if cmd not in SAFE_BEFORE_COMMIT or re.search(r"(?<![0-9&<>])>>?", seg):
            return True
    return False


def changed_files():
    env = os.environ.get("HARNESS_CHANGED_FILES")
    if env is not None:
        return [f for f in env.split("\n") if f]
    r = subprocess.run(["git", "-C", ROOT, "status", "--porcelain", "--untracked-files=all"], capture_output=True, text=True)
    files = []
    for line in r.stdout.splitlines():
        path = line[3:]
        if " -> " in path:
            path = path.split(" -> ", 1)[1]
        files.append(path.strip('"'))
    return files


def check(name):
    r = subprocess.run(["node", os.path.join(ROOT, "scripts", "harness-stamp.mjs"), "check", name],
                       capture_output=True, text=True, env=os.environ)
    try:
        return json.loads(r.stdout)
    except ValueError:
        return {"ok": False, "reason": "error", "detail": r.stderr.strip()[:300]}


def mutation_status(files):
    """変えたファイルに関わる、わざと壊す確認の通りのうち、まだ流していないもの（印は通りごと。Cpp-HAR-036）"""
    r = subprocess.run(["node", os.path.join(ROOT, "scripts", "mutation-check.mjs"), "--status", *files],
                       capture_output=True, text=True, env=os.environ)
    try:
        return json.loads(r.stdout)
    except ValueError:
        return {"ok": False, "stale": [], "detail": r.stderr.strip()[:300]}


def inside(path, root):
    return path == root or path.startswith(root + os.sep)


def main():
    data = json.load(sys.stdin)
    if data.get("tool_name") != "Bash":
        return
    raw = (data.get("tool_input") or {}).get("command", "")
    command = strip_heredocs(raw)
    cwd = data.get("cwd") or os.getcwd()
    calls = git_calls(command, cwd)
    if any(sub == "commit" and inside(gdir, ROOT) for gdir, sub, _ in calls) and writes_before_commit(command):
        # hook はコマンドを実行する前に動くので、同じコマンドの中で先に書き換えると、変更が見えない（Cpp-HAR-010）
        deny("ファイルを書き換えるコマンドと git commit を、1 つのコマンドにしないでください（hook は実行の前に変更を調べるので、"
             "同じコマンドの中の書き換えは確かめられません）。書き換えを先に実行し、コミットは別のコマンドで行ってください")
        return
    for gdir, sub, args in calls:
        if sub == "commit" and inside(gdir, ROOT):
            files = changed_files()
            if any(f.startswith(COVERAGE_PATHS) for f in files):
                r = check("coverage")
                if not r.get("ok"):
                    why = "まだ流していない" if r.get("reason") == "missing" else "流したあとでソースが変わった"
                    deny(f"src/・tests/ などを変えたコミットの前に、npm run coverage:check を通してください（{why}）。"
                         "通ると印（.harness/coverage.json）が書かれ、コミットできるようになります")
                    return
            if test_dom_ready() and any(f.startswith(TEST_DOM_PATHS) for f in files):
                r = check("test-dom")
                if not r.get("ok"):
                    why = "まだ流していない" if r.get("reason") == "missing" else "流したあとでソースが変わった"
                    deny(f"エンジン・言語プロファイル・サンプルを変えたコミットの前に、npm run test:dom（約 5 分）を流し、"
                         f"出た違いが意図どおりかを読んでください（{why}）。全サンプルを比べ終わると印（.harness/test-dom.json）が書かれます")
                    return
                n = (r.get("stamp") or {}).get("changedSamples", 0)
                # メッセージは heredoc（git commit -F - <<EOF）で書くことが多い。heredoc を取り除く前のコマンドで探す（Cpp-HAR-016）
                if n and "test:dom" not in raw:
                    deny(f"test:dom で {n} 本のサンプルの表示が変わっています。意図した違いなら、コミットのメッセージに"
                         f"「test:dom：意図した違い（{n} 本。何が変わったか）」と書いてください")
                    return
            if any(f.startswith(DOCS_PATHS) for f in files):
                failed = docs_failures()
                if failed:
                    # 文書だけのコミットでは coverage:check の印を求めないので、文書のテストが流れないまま push していた（Cpp-HAR-022）
                    deny("文書のテストが通りません（" + "、".join(failed[:3]) + "）。node --test tests/docs.test.js tests/manual.test.js で"
                         "中身を見て直してから、コミットしてください")
                    return
            r = mutation_status(files)
            if not r.get("ok"):
                stale = r.get("stale") or []
                what = "・".join(stale[:3]) + (f" ほか {len(stale) - 3} 通り" if len(stale) > 3 else "") if stale else r.get("detail", "")
                deny(f"このコミットで変えたファイルに関わる、わざと壊す確認（mutation）の通りを、まだ流していません（{what}）。"
                     "npm run mutation:check（前に通ってから変わった通りだけを流す）で、テストがわざと壊したコードを"
                     "見つけることを確かめてください（テストを弱めていないかの確認。Cpp-HAR-001・Cpp-HAR-010・Cpp-HAR-036）")
                return
        if sub == "tag" and inside(gdir, JSV):
            if tag_creates(args):
                r = check("siblings")
                if not r.get("ok"):
                    why = "まだ流していない" if r.get("reason") == "missing" else "流したあとで画面のソースが変わった"
                    deny("画面（JSVisualizer の作業ブランチ）にタグを付ける前に、node scripts/check-siblings.mjs で、"
                         f"JS 版・Python 版・Java 版・C/C++ 版・Go 版の画面が変わらないことを確かめてください（{why}。約 1 時間）")
                    return



# git tag の、値を次の引数に取る選択肢（その値はタグの名前ではない）
TAG_VALUE_OPTS = {"-m", "--message", "-F", "--file", "-u", "--local-user", "--cleanup",
                  "--contains", "--no-contains", "--points-at", "--merged", "--no-merged", "--sort", "--format"}
# 一覧・消す・確かめるの形にする選択肢（あれば、タグを作らない）
TAG_LIST_OPTS = ("-l", "--list", "-d", "--delete", "-v", "--verify", "-n", "--contains", "--no-contains",
                 "--points-at", "--merged", "--no-merged", "--sort", "--format", "--column")


def tag_creates(args):
    """git tag の引数が、タグを作る形か（Cpp-HAR-041。GoVisualizer の HAR-023、台帳 XR-042）。
    タグの名前（選択肢でない引数）があり、一覧の形の選択肢がないとき。選択肢の値（-m のメッセージなど）は名前とみなさない。
    以前は -l・-d・-v だけを一覧の形とみなし、git tag --sort=-creatordate（一覧を見るだけ）をタグを作る形として止めた（2026-12-08）"""
    if any(a.split("=")[0] in TAG_LIST_OPTS or (a.startswith("-n") and a[2:].isdigit()) for a in args):
        return False
    skip = False
    for a in args:
        if skip:
            skip = False
            continue
        if a in TAG_VALUE_OPTS:
            skip = True
            continue
        if not a.startswith("-"):
            return True
    return False

if __name__ == "__main__":
    main()
