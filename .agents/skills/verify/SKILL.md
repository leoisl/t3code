---
name: verify
description:
  "Check a change to T3 Code by running it and trying to break it. Use before shipping any
  change to what the app does, and for a new T3 Code version, but not for docs or tests alone."
---

Run everything from the repository root, with `T` as a new, empty folder outside it, never `~/.t3`.
A cloud container has no `vp`: run `container_setup.sh` from the `t3code-fix` skill first. Any other
computer needs `vp exec playwright install chromium` in `apps/web`, once. For the phone apps, use
`test-t3-mobile` instead.

1. Build and start:

   ```bash
   vp i
   mkdir -p $T/home/userdata && cp .claude/skills/verify/settings.json $T/home/userdata/
   vp run dev --home-dir $T/home > $T/dev.log 2>&1      # in the background; ready at "pairingUrl"
   .claude/skills/verify/seed.sh $T                     # free stand-in accounts, projects, threads
   node .claude/skills/verify/check.cjs $T              # the custom frontend's own features, five minutes
   node .claude/skills/verify/check.cjs $T alerts away  # or only the parts that a change can affect
   node apps/server/src/bin.ts pair --base-dir $T/home  # a link for Playwright; works once, loads slowly
   ```

   `settings.json` switches off every provider that could use a real account, before the first start.
   Never leave it out: T3 Code asks one even for the title of a thread. `check.cjs` refuses to run
   without it, and is red if the server's log shows a call to one.

2. Use the change, then try to break it: reload, Back, the same click twice, two tabs, a connection
   held back for seconds, an account switched off, a second server added in **Settings →
   Environments**. The description of https://github.com/leoisl/t3code/pull/28 lists the custom
   frontend's features and scenarios. Go through those that a change can affect. For the thread tree,
   the account **Tree** starts real child threads: send it `start A, B` (see `tree-agent.cjs`).
3. Stop the dev server and repeat the main cases with the finished build, on Linux in the official
   desktop app, and on a Mac, where that would open a window and use the user's own settings, in the
   hidden browser. Port 3773 is the one of their real T3 Code:

   ```bash
   (cd apps/web && vp build)
   .claude/skills/verify/desktop.sh $T <version>        # Linux, in the background; the version in About T3 Code
   node .claude/skills/verify/check.cjs $T desktop      # takes the names of parts, too

   T3CODE_TELEMETRY_ENABLED=false node apps/server/src/bin.ts serve --base-dir $T/home \
     --host 127.0.0.1 --port 14773 --no-browser         # a Mac, in the background; serves apps/web/dist
   node .claude/skills/verify/check.cjs $T
   ```

   Connect to the app with `chromium.connectOverCDP("http://127.0.0.1:9333")`. Right-click menus are the
   system's there: use the command palette, or `xdotool` with `DISPLAY=:77`. The user pulls the finished
   build from their private repository `leoisl/t3code-custom-frontend`: `apps/web/dist` without the
   `*.map` files. Before you push one there, test that folder: it is the third argument of
   `desktop.sh`.

4. Say what you ran and what it showed. If it didn't build or start, give the error.

These look like bugs but aren't: threads from `seed.sh` count as an agent's, so "the account used last"
needs a message sent in the app first. Rows outside the visible part have `textContent` but no
`innerText`, and a click in the same instant as scrolling to one is lost. A row that just moved by
itself ignores clicks for half a second, and new rows are held back for some seconds. Only the twelve
latest threads are offered under "Until thread settles…". The stand-in accounts have no usage limits;
`parts/limits.cjs` makes some up. A thread that waits on a question can't be settled.

The desktop app loads in another order than the browser: what this device may do there arrives after the
threads. That once left a parent unaware of a stuck child, but only while nothing else changed. So the
part `start` counts most there.

A new case goes into its feature's file in `parts/`. Count what was sent in the database, wait for what
you expect, and break the feature on purpose once: a case that stays green then is worth nothing.
