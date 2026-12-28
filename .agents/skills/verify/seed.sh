#!/bin/bash
# seed.sh FOLDER: gives the dev server in FOLDER/home a work account, a personal account, two projects
# and some threads. The accounts replay recorded runs, so they cost nothing. The server has to be started with
# settings.json from this folder, which switches off every provider that could reach a real account.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
home=$1/home
repos=$1/repos
t3() { node apps/server/src/bin.ts "$@"; }

# Two accounts copy the "Replay (dev)" one that the dev server registers by itself. The other two run
# tree-agent.cjs, which starts real child threads.
node -e '
  const fs = require("node:fs");
  const file = `${process.argv[1]}/userdata/settings.json`;
  const settings = JSON.parse(fs.readFileSync(file, "utf8"));
  const accounts = settings.providerInstances;
  if (accounts.claudeAgent?.enabled !== false || accounts.codex?.enabled !== false)
    throw new Error("This server can use real accounts. Start one with settings.json, as in SKILL.md.");
  accounts.claude_work = { ...accounts.devReplay, displayName: "Claude" };
  accounts.claude_personal = { ...accounts.devReplay, displayName: "Personal Claude" };
  const commandArgs = [`${process.cwd()}/.claude/skills/verify/tree-agent.cjs`];
  const treeAgent = { ...accounts.devReplay, config: { ...accounts.devReplay.config, commandArgs } };
  accounts.tree_work = { ...treeAgent, displayName: "Tree" };
  accounts.tree_personal = { ...treeAgent, displayName: "Personal Tree" };
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
' "$home"

for project in storefront recipes; do
  git init -q -b main "$repos/$project"
  git -C "$repos/$project" -c user.name=Test -c user.email=test@example.com -c commit.gpgsign=false commit -q --allow-empty -m Start
  t3 project add --base-dir "$home" --title "$project" "$repos/$project"
done

start() { # project, account, recorded run, title
  local output
  # A new account lists its runs only after some seconds.
  for _ in {1..40}; do
    if output=$(t3 thread start --base-dir "$home" --provider "$2" --model "$3" --title "$4" "$repos/$1" "go" 2>&1); then
      echo "$4: $output"
      return
    fi
    sleep 1
  done
  echo "$4: $output" >&2
  return 1
}
start storefront claude_work todo-list "Fix checkout rounding"
start storefront claude_work multi-turn "Rotate signing keys"
start storefront claude_personal todo-list "Try the shop at home"
start recipes claude_personal todo-list "Scale the bread recipe"
start recipes claude_personal question "Pick a dashboard"
