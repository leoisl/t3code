# Mobile device tests

The [Mobile Device Tests](../workflows/mobile-device-tests.yml) workflow installs both mobile apps on
an Android emulator and an iOS Simulator, pairs them with a throwaway server, and runs the flows in
[`flows`](flows). A scripted agent stands in for the model, so it needs no account and no secrets.

## Run it

In GitHub, open **Actions → Mobile Device Tests → Run workflow**. Leave "Use workflow from" on `main`
and enter the branch to test as `ref`. Or, from a terminal:

```bash
gh workflow run mobile-device-tests.yml -f ref=my-branch -f platform=android -f client=expo
```

`expo` is `apps/mobile` and `nitro` is `apps/mobile-nitro`. Each job uploads its screenshots, the
text every screen exposes to accessibility, and the server and Metro logs. The job log has the text
and a small base64 PNG of each screen too, and ends with the relevant logs when a step fails.

## Add a flow

Add a module to `flows` whose default export takes `{ app, environment, step }`, like
[`approval-card.mjs`](flows/approval-card.mjs). It runs on every app and platform.

## Before you wait for it

- The first run after a native change builds each app, which takes 10 to 30 minutes. Later runs reuse
  the build. Builds from runs started on `main` are shared with every branch.
- GitHub has few Macs with Xcode 27, and cancels a job that gets none within 15 minutes. **Re-run
  failed jobs** tries again and keeps the results that passed.
