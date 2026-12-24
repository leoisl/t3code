---
name: verify
description:
  "Check a change to T3 Code by running it and trying to break it. Use before shipping any
  change to what the app does, and for a new T3 Code version, but not for docs or tests alone."
---

Run everything from the repository root, with `T` as a new, empty folder outside it, never `~/.t3`.
A cloud container has no `vp`: run `container_setup.sh` from the `t3code-fix` skill first. For the
phone apps, use `test-t3-mobile` instead.

1. Build and start:

   ```bash
   vp i
   vp run dev --home-dir $T/home > $T/dev.log 2>&1      # in the background; ready at "pairingUrl"
   .claude/skills/verify/seed.sh $T                     # free stand-in accounts, projects, threads
   node apps/server/src/bin.ts pair --base-dir $T/home  # a link for Playwright; works once, loads slowly
   ```

2. Use the change, then try to break it: reload, Back, the same click twice, two tabs, a connection
   held back for seconds, an account switched off, a second server added in **Settings →
   Environments**. For the sidebar profiles, go through the scenarios in the description of
   https://github.com/leoisl/t3code/pull/28, all of them for a new version.
3. Stop the dev server and repeat the main cases in the official desktop app:

   ```bash
   (cd apps/web && vp build)
   .claude/skills/verify/desktop.sh $T <version>        # in the background; the version in About T3 Code
   ```

   Connect with `chromium.connectOverCDP("http://127.0.0.1:9333")`. The user gets `apps/web/dist` as a
   zip without the `*.map` files.

4. Say what you ran and what it showed. If it didn't build or start, give the error.

These look like bugs but aren't: threads from `seed.sh` count as an agent's, so "the account used last"
needs a message sent in the app first. Rows outside the visible part have `textContent` but no
`innerText`. A row that just moved by itself ignores clicks for half a second.
