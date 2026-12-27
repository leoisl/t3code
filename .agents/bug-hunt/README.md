# Scripts of the bug hunt

Each script shows one finding of 2026-12-27 in the running app. This folder is only for the branch
`claude/cf-bug-hunt`, which is never merged.

1. Start the app and its data as `.claude/skills/verify/SKILL.md` says, in a folder `T`. In
   `T/home/userdata/settings.json`, set `threadGroupsEnabled` to `true` and switch every built-in
   provider off. Otherwise a message without a title makes the server use a real account for one.
2. Start Chromium with `--headless=new --remote-debugging-port=9444` and an own `--user-data-dir`, and
   open a pairing link in it.
3. `HUNT_FOLDER=T node .agents/bug-hunt/<script>`. The scripts read the results from the database.

- `told-twice.cjs` needs a second browser on port 9445 and a second server in `T/home2` whose clock
  is five minutes ahead (`faketime -f +5m`), linked with `t3 environment link`. `HUNT_B` is its id
  and `HUNT_B_PROJECT` a project there. `tree-agent.cjs` has to pass `environmentId` on, too.
- `desktop-pull.cjs` needs the desktop app from `desktop.sh` with the folder `T/pulled/dist`.
- `side-by-side.cjs` scripts need two finished threads, "Left one" and "Right one".
