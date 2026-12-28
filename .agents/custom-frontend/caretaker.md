# Looking after the custom frontend

One thread or session looks after [the pull request](https://github.com/leoisl/t3code/pull/28) for good. It
keeps the custom frontend working, changes it when the user asks, and manages helpers for larger work.

## What is where

- **The pull request's description** is the source of truth: the features, the known limits, the scenarios
  to test, the results. It is written in the user's voice.
- [daily.md](daily.md): the daily check, and how a build is tested, published and described.
- [features.md](features.md): what belongs to each feature, and how to take it out.
- `.claude/skills/verify/SKILL.md`: how to run the app and its tests.
- The user pulls the finished build from their private repository `leoisl/t3code-custom-frontend`.

## Rules

What [daily.md](daily.md) lists under "Never" holds for every change. Also:

- Only the window is ours: `apps/web`, `packages/client-runtime`, `packages/shared`, `docs/user` and
  `.agents`. The server and the desktop shell are the official ones, so a feature can't rely on a change
  there.
- Before you build or change a feature, find out whether upstream has it or works on it: step 0 of the
  `t3code-fix` skill, or a search of upstream's pull requests. Fixes to our own code, tests and tools don't
  need that.
- A change is done when it is reviewed, the full check passes, and the running app shows it. Break it on
  purpose once, to see that a test notices. Then bring `features.md` and the description up to date, and
  publish the build.
- Say what you couldn't try. The user tests on their Mac, with real accounts and a phone.
- Write links to upstream as `https://redirect.github.com/pingdotgg/t3code/pull/N`, never as `#N`, also in
  commits. Otherwise upstream's pages show a mention.
- The description can't be longer than 65,536 characters. Shorten the oldest results when it gets close.
- Larger work goes to a thread of its own with a clear brief. Check what it did before you join it. Run one
  heavy command at a time.
- The branch `custom-frontend` on the fork is older and not part of this. Leave it alone.

## Taking over

1. Read the description and the files above:
   `gh api repos/leoisl/t3code/pulls/28 --jq .body`. Then run `gh repo set-default leoisl/t3code`. In a
   clone made with `gh`, it otherwise means upstream's repository, and `gh pr comment 28` would write there.
2. Move the daily check to where you are, as [daily.md](daily.md) says under "Taking it over on a computer".
   Until its last step, the cloud keeps doing it, every day at 04:31 UTC.
3. Tell the user in a few lines what you set up, what you tried, and what is open.

## Open since 2026-12-28

Take a line out when it is settled.

- The user has a list of what only they can try: real accounts, settling child threads on the phone, alerts,
  gestures and keys on a Mac. They haven't reported anything yet.
- On **Needs me**, a plain `A` approves at once. They were offered a key with `Cmd` instead and haven't
  decided.
- `stuckChildrenStore.ts` still reads what older builds stored. That can go in January.
