# Taking out a feature

Every feature of the custom frontend: what belongs to it, and how to take it out, for example
because T3 Code now has it itself. [The pull request](https://github.com/leoisl/t3code/pull/28) says
what each one does and which upstream changes would replace it.

`features.cjs` finds the places. This file tells it only what it can't find out by itself: a
feature's own files (without `src/` and endings), names that stand for it in upstream's files, and
its commits.

**After each merge**, also of a new nightly ([the daily check](daily.md)), run `node .agents/custom-frontend/features.cjs`. It names
the files and commits that belong to no feature yet. Add them to the lists below. It compares with the
nightly that was merged last; `--nightly=COMMIT` names another one.

**A new feature** gets a section like the others: a title with its key, its files and its commits. Run
the script with the key. If a place of the feature is missing, or shows up under another one, add a
name to `Names` that only that place has. Then write down what the script can't know: which features
have to go with it, what needs a hand, and what it stores.

## How to do it

Take ours out first, and merge the nightly that has upstream's version afterwards.

1. **Look.** `node .agents/custom-frontend/features.cjs KEY` lists the feature's files and places. If
   a recipe below names several keys, give them all: they go together.
2. **Take it out.** The same command with `remove` at the end deletes the files, and puts upstream's
   lines back wherever a place belongs to the feature alone. It then lists what is left for you. Keep
   that list, because it comes only once.
3. **Finish by hand.** In a place that several features share, take out only what belongs to this one.
   `git show NIGHTLY:FILE` shows upstream's version; the script says which commit the nightly is. The
   recipe says what else is worth knowing.
4. **Texts.** Take its sentences out of `docs/user/` and its cases out of tests of other features. The
   script takes a paragraph of the docs as a whole: put back what is still true. Then run
   `vp run i18n:generate` in `apps/web`, and `vp fmt apps/web/src/i18n/translations docs/user` in the
   root.
5. **Check.** `vp fmt` and `vp run check` with the changed files lead you to what you missed. Read the
   whole `git diff` as well: a value that is no longer passed on is no type error.
6. **Test.** `vp run check:changed <the nightly>` also names exports that nobody needs any more. Give it
   the nightly, not your last commit: it only runs the tests beside changed files, and a feature's cases
   can be in the tests of another one. Then run the app with the `verify` skill, and take the feature's
   cases out of its `parts/`.
7. Delete the feature here and in the pull request's description.

What a feature stored in the browser can stay there. Nobody reads it any more. Only sleeping threads
need care, as the recipes say: **the user has to wake them, in the build they use, before they update to
yours.** You can't do it for them, so ask before you hand over the build. The rows under **Snoozed**, and
the parents in the list, say what each one waits for.

Each recipe was carried out on a copy on 2026-12-27, up to a green `check:changed`. "Nothing by hand"
means that the script was enough.

## Sidebar profiles (`profiles`)

- Files: `sidebarProfile`, `components/sidebar/SidebarProfiles`, `components/sidebar/useSidebarProfile`, `lib/newThreadProfile`, `lib/draftFollowsProfile`, `components/chat/NoProfileAccount`, `state/providerInstanceProfile`
- Names: `newThreadProfile`, `offeredInstanceEntries`, `offeredEntries`, `missingProfile`, `awaitedProfile`, `waitsForProfile`, `noProfileAccount`, `offeredProfile`, `resolveNewThreadAccounts`, `offeredInSidebarProfile`, `openedInstanceId`, `isOffered`, `isNewThread`, `DraftFollowsProfile`
- Commits: `bdc82288b4`, `9c67bda4b1`, `a0d02d7b9b`, `392339c807`, `60093494a1`, `bf46956508`, `95a3ed7442`, `cc262f192d`, `9a8bb09779`, `e40d1410cf`, `c82b0d3c82`, `0b44461453`, `cc967b603c`, `27a803e012`, `85c6bfb04f`, `408483b5ad`, `329ddcf7d4`, `1af8706353`, `2d5c734e70`, `3c212d3200`, `8ae7e7d920`, `6b626433c6`, `475b643348`

Take out `profile-keys profiles` together.

By hand:

- `Sidebar.tsx`: `partitionSidebarThreads` gives the lists directly. `keepEmptyFolders` asks for the
  project only, as upstream's does, but keeps `ownFolder`, which dragging into folders needs.
- `useFolderGroupMoves.ts`, `useThreadActions.ts`: no thread is left out for its profile.
- Needs me: `useNeedsMe.ts` lists every thread, and `NeedsMePage.tsx` keeps one list of cards.
- Alerts: `threadAlerts.ts` keeps only the muted threads. **Alerts follow the sidebar profile** goes
  from `ThreadAlertSettings.tsx` and `settingsSearch.ts`.
- `Sidebar.browser.test.tsx`: the case about groups in folders ends before it picks a profile.

Stored: `t3code:sidebar-profile:v1` (also in the session storage), `t3code:alerts-follow-profile:v1`.

## Profiles by key and swipe, with colors (`profile-keys`)

- Files: `components/sidebar/sidebarProfileOptions`, `components/sidebar/sidebarProfilePaletteItems`, `components/sidebar/sidebarProfileSwipe`, `components/sidebar/sidebarProfileControls`
- Commits: `997b9b35bb`

By hand: `SidebarProfiles.tsx` loses the tint, the color of the icon, the shortcut in its name, the
right-click menu, and `useProfileControls`.

Stored: `t3code:sidebar-profile-colors:v1`.

## Child threads (`child-threads`)

- Files: `state/threadTree*`, `state/startThreadTree`, `state/threadParentLookups`, `state/childHandoff`, `state/automaticMessage`, `components/sidebar/SidebarThreadTree`, `components/sidebar/sleepingParents`, `components/sidebar/threadTreeRow`, `components/chat/useChildrenSnoozeLabel`, `hooks/threadFollowers`
- Names: `childrenWait`, `childrenWaitText`, `needsUser`, `countYields`, `isDoneChild`, `parkedKeys`, `leftKey`, `withoutWaiting`, `showUndo`, `onlyAtRest`, `keepsRequests`, `ThreadSettleBlockedError`, `acceptPendingCommand`, `openFamily`, `openGroup`, `startedBy`, `inProfile`, `knownThreads`
- Commits: `e2678e1517`, `b772d9c133`, `7a389aadab`, `3a813cbbbe`, `798208dc5b`, `7dbd815ca2`, `ba68c58061`, `3cc0b7f973`, `830a05dc50`, `81514f78eb`, `fbf05d1e67`, `794e0be516`, `07fc5cb3de`

Take out `stuck-children quiet-children child-threads` together. Muting and the profile rule for alerts
stay.

**First wake every parent that sleeps for its children.** Nobody else wakes them later. T3 Code itself
shows them as snoozed indefinitely.

By hand:

- `Sidebar.tsx`: `narrowListsToProfile` gives the lists directly. With project folders,
  `adjacentGroupMembers(…, true)` still has to bring the threads of a group together, which the tree
  did. Only the test about groups in folders notices.
- `SidebarThreadRow.tsx`, `useThreadRowStatus.ts`, `ThreadWakeLabel.tsx`: what a sleeping parent says.
- What the user does to a parent and its children at once, not tried out yet: `useThreadActions.ts`
  gives out its actions as they are, with `bulk` for several threads. `threadSettleWaits.ts` and
  `ThreadWakeLabel.tsx` lose `wakesWithBlocker`, and Needs me loses `onTakeAlong`.
- `threadMute.ts`: a thread's own choice is all that counts. `ThreadAlertSettings.tsx` and
  `settingsSearch.ts` lose **Quiet child threads**.
- Both kinds of wait: the check for `isChildrenSnooze`, and the parents in `settleWaitPresets`.
- Needs me: the kind `child`, the parents that sleep, **Started by**, and `isAutomaticMessageId`. In
  its browser test, the cases that call `startedBy` or `startedByManager`.
- `openBeside.ts` no longer lists a thread's parent and children first.
- `workingTrees.ts`: each thread stands for itself, and nobody sleeps for others.
- `Sidebar.browser.test.tsx`: the cases under "a parent that sleeps for a thread that the list does not
  show".

Stored: `t3code:thread-parents:v1`, `t3code:thread-tree-…:v1` (`since`, `sleeps`, `reported`,
`removed-machines`), `t3code:sidebar:folded-threads:v1`, and what the other two store.

## Working section for groups and families (`working`)

- Files: `components/sidebar/workingTrees`
- Names: `workingTrees`, `placeByWork`, `dropBesideWorking`, `fitsDrop`, `rowsByPlace`, `orderedRows`, `movableByKey`, `workingCount`, `workingKeys`, `writtenKeys`, `const found = resolveSidebarDropTarget`, `isWorking: inboxObservation`, `export const captainsFirst`
- Commits: `85fdc511cd`

T3 Code keeps the threads of a group in Active on purpose. It let them leave
[for ninety minutes](https://redirect.github.com/pingdotgg/t3code/pull/51374), took that
[back](https://redirect.github.com/pingdotgg/t3code/pull/56067), and closed
[an option for it](https://redirect.github.com/pingdotgg/t3code/pull/59958).

By hand, not tried out yet:

- `threadTree.ts`: while the child threads stay, `nestThreadChildren` needs `isInReach` back, which the
  commit above took out. Without it, a child that is done is hidden with its working parent as long as
  Working is folded. `Sidebar.tsx` then asks for `routeRowThreadKey` in `workingRouteThreadKey` again.
- `SidebarThreadGroup.tsx`: `collapseKey` as in upstream's version.
- `Sidebar.browser.test.tsx`: the cases under "threads that work in a group, or below the thread that
  started them", without those about a parent that sleeps for a thread that the list does not show. These
  need `open` and the other helpers there.

Stored: nothing of its own, but `t3code:sidebar:collapsed-groups` can have entries that start with
`working:`.

## Needs me (`needs-me`)

- Files: `components/needsMe/*`, `components/sidebar/SidebarNeedsMeRow`, `shortcuts/needsMeShortcut`, `routes/_chat.needs-me`, `state/awayTime`, `state/needsMe`
- Names: `InboxIcon`, `"Needs me" is one stop`
- Commits: `6c6f9310c7`, `a59d877d6b`, `85e88de376`, `7da4857760`, `64d9ff0c71`, `d7437daf5d`, `ebc1050ee1`, `1931e5d10a`, `cae17b63c9`, `96892015cd`, `4590c23943`, `778b537c29`, `f3f5ae7d9d`, `6ac376e2d4`, `c07f4e93df`, `87edeff7c9`, `694cdf9dd7`, `9bd082548a`, `73b710ecfc`, `b667e7c882`, `47fd4b971a`, `3ded568a2d`, `99e62d4ef0`

The files of `answers` stay, because the chats of managers use them.

By hand: `awaitedChildKeysAtom` in `threadTreeService.ts` was only for this page.

Stored: `t3code:needs-me-replies:v1`, `t3code:last-activity:v1`.

## Asks you (`asks-you`)

- Files: `state/plainQuestions`, `state/lastAnswer`, `state/plainQuestion`
- Names: `input.asks`, `readonly asks?`
- Commits: `dc51858917`, `19c99eff62`, `8b6e608e7b`, `6d61c4de50`

Take out `needs-me stuck-children answers asks-you` together: the page and the managers learn from it
that a thread asks something. Without them it would only be a label.

By hand:

- `useThreadRowStatus.ts`: `asks` and `asksYouStatus`. `SidebarThreadRow.tsx`: `input.asks`.
- `sleepingParents.ts`: `asksInText`.
- What `needs-me`, `stuck-children` and `answers` leave to do by hand.

Stored: `t3code:plain-questions:v1`, and what the others store.

## Answers outside of a thread's own chat (`answers`)

- Files: `components/needsMe/ThreadQuestion`, `components/needsMe/CannotAnswerNote`, `components/needsMe/useInputHold`, `components/needsMe/ReplyBox`
- Names: `isTitled`, `onAnswer`, `export function ChildApproval`, `data-decision`

The cards of Needs me and the list above a manager's message box share these files. They go with the
last of the two.

By hand: `isTitled` in `ChildThreadApprovals.tsx`. Its heading always shows, as in upstream's version.

## Managers hear about stuck children (`stuck-children`)

- Files: `state/stuckChildren*`, `state/stuckThread`, `components/settings/StuckChildrenSetting`, `components/chat/ChildThreadStrip`
- Commits: `98aed0287d`, `ce7453398b`, `aac0570368`, `4ba31a1a42`, `947fe3879c`, `04508a52b6`, `cc4985d08d`, `af6c70ccf2`, `47ee31e1c9`, `42f7ec3825`, `8872dd4f56`

Parents still sleep until their children are settled. They just hear of nothing in between.

By hand:

- `threadTreeService.ts` no longer starts it. `threadTreeCommands.ts` no longer treats its messages
  apart.
- `childHandoff.ts`: nobody sets `childHandoffAtom` any more. It also told the alerts that a child asks
  something in plain text, which then stays silent until all children are done. Let `quietChildren.ts`
  ask `answerReader` for that itself, if the quiet children stay.
- `NeedsMePage.browser.test.tsx`: the cases about the list above a manager's message box.
- `automaticMessage.ts` keeps the ids of the message that all children are settled.

Stored: `t3code:stuck-children-…:v1` (`handled`, `since`, `turns`, `wait`),
`t3code:tell-parents-about-stuck-children:v1`.

## Quiet child threads (`quiet-children`)

- Files: `state/quietChildren`
- Names: `alertOf`, `watchFinished`, `alerts.onChange`, `unsubscribeAlerts`, `completionTitle`, `prior.alert`, `state.alert`, `alert === "asks"`, `ThreadAlert`
- Commits: `b5e7116064`

Part of the alerts. It goes with them or with the child threads.

Stored: `t3code:quiet-child-threads:v1`, `t3code:finished-children-alerted:v1`.

## Alerts (`alerts`)

- Files: `state/threadAlerts`, `state/threadMute`, `components/settings/ThreadAlertSettings`, `components/sidebar/ThreadMutedIcon`
- Names: `muteItems`, `readAlertsMuted`
- Commits: `fae8a36b1d`, `a1e6b7f267`, `47164ed727`

Take out `quiet-children alerts` together.

By hand: **Mute alerts** in the menus: `muteItems` and `readAlertsMuted` in `customThreadMenu.ts`,
`customThreadMenuItems.ts` and the two files that build the menus.

Stored: `t3code:alerts-follow-profile:v1`, `t3code:muted-threads:v1`, and what the quiet children
store.

## Account limits in the model picker (`limits`)

- Files: `components/chat/ProviderUsageBars`, `components/chat/useFreshLimits`
- Names: `**In the model picker**`
- Commits: `77ff73de23`

Nothing by hand. Nothing is stored.

## Snooze until the pull request changes (`snooze-pull-request`)

- Files: `state/pullRequestWaits`, `state/threadPullRequestWaits`, `components/pullRequestSnooze`, `hooks/useReadPullRequestsAgain`
- Commits: `82f95a73d4`, `b741538550`, `3bcef76b93`, `a3cacc6194`, `02d47bff18`

**First wake every thread that sleeps until its pull request changes.** Nobody else wakes them later.
To take out both kinds of wait, see `waits`.

By hand:

- `threadWait.ts`, `threadWaits.ts`, `useThreadWaitActions.ts`: only the wait for a thread is left, so
  the news, the look before it sleeps and the time for the server to settle all go.
- `ThreadWakeLabel.tsx`, `useThreadRowStatus.ts`: why a pull request woke the thread.
- `threadWaitPresets.ts`, `customThreadMenuItems.ts`: the choice in the menu, and the parameters it
  needed.
- Needs me: `pullRequestWokeAt`, and `wokeBecause` on the card.

Stored: `t3code:pull-request-waits:v1`, `t3code:pull-request-news:v1`.

## Two threads side by side (`side-by-side`)

- Files: `components/chat/BesideThreadHeader`, `components/chat/besideThread`, `lib/besideFocus`, `lib/besideThreadTab`, `lib/openBeside`, `hooks/useFocusedThread`
- Commits: `f16f3650b8`, `69cb06ca00`

By hand:

- `customThreadMenu.ts` and the files that call it: **Open beside**, and the router it needed.
- `ChildThreadStrip.tsx`: Alt-click on a child.
- `ThreadQuestion.tsx`: upstream's `BackgroundThreadContext` in place of `HiddenThreadContext`.

Stored: nothing of its own, but the right panel remembers its open tabs. Close the threads there
first.

## Snooze until thread settles (`snooze-thread`)

- Files: `state/settleWaits`, `state/threadSettleWaits`, `hooks/rememberSleepers`
- Names: `liveEnvironments`, `putSleepersBack`, `blockerTitleSnapshot`, `snoozeCalls`, `reviewWait`
- Commits: `e78f4519bb`, `20ed99cec3`, `d6aea0fae8`, `a2c4d4b05a`, `9e718c4385`, `ad555d5b6a`, `b75b3536eb`, `ec0f8253d1`

**First wake every thread that sleeps until another one settles.** Nobody else wakes them later. To take
out both kinds of wait, see `waits`.

By hand:

- `threadWait.ts`, `threadWaits.ts`: only the wait for a pull request is left.
- `ThreadWakeLabel.tsx`, `threadWaitPresets.ts`, `customThreadMenuItems.ts`: the name of the other
  thread, and the choice in the menu.
- `useThreadActions.ts`: Undo no longer puts sleepers back (`rememberSleepers`).
- `threadTreeService.ts`: `clearSettleWaitsEnvironment`.

Stored: `t3code:settle-waits:v1`.

## Snooze until the next automation (`snooze-automation`)

- Files: `state/threadAutomations`
- Names: `nextAutomation`, `readAutomations`, `startThreadAutomations`, `snoozeWhenLabel`
- Commits: `415305c186`

It is a snooze with a time like any other, so no thread has to be woken first. Nothing is stored.

By hand: `resolveSnoozePresets` in `Sidebar.snooze.ts` loses `threadId`, and the four menus no longer
pass it.

## Snoozed threads wake when they work (`wake-on-work`)

- Files: `state/wakeOnWork`
- Names: `startWakingOnWork`
- Commits: `977f3dac0c`

T3 Code lets them work in their sleep on purpose, since its pull requests
[43139](https://redirect.github.com/pingdotgg/t3code/pull/43139) and
[44949](https://redirect.github.com/pingdotgg/t3code/pull/44949).

Nothing is stored, and nothing is left to do by hand.

## Reschedule (`reschedule`)

- Names: `rescheduleItems`
- Commits: `209664d167`

By hand: `rescheduleItems` in the menus, the option `bulk` of `snoozeThread`, which only chooses between
**Rescheduled** and **Snoozed**, and one case in each of two tests. Nothing is stored.

## Thread groups in the Boring sidebar (`groups`)

- Files: `components/sidebar/useFolderGroupMoves`
- Names: `threads in a thread group list under`
- Commits: `8532be8b45`

By hand: `Sidebar.tsx` lists the active threads of a group in their folders again (`activeListThreads`,
`ownFolder`). Nothing is stored.

## Clearing the search closes Find (`search-find`)

- Files: `components/chat/sidebarThreadFind`
- Names: `fromSidebar`
- Commits: `f3b5cf85e8`

Nothing by hand. Nothing is stored.

## Command summary (`command-summary`)

- Files: `state/approvalCommandSummary`
- Names: `commandSummary`, `PENDING_COMMAND`
- Commits: `f93f0795ad`

By hand: the summary in `ChildThreadApprovals.tsx`. Nothing is stored.

## Enter confirms (`multi-answer`)

- Names: `onSubmit={advance}`
- Commits: `9d3c7504d3`

By hand: `onSubmit`, which `ThreadQuestion.tsx`, `CaptainRequests.tsx` and
`besideFocus.browser.test.tsx` give to the answer panel. Enter then only ticks the option in focus, as in upstream's version. Nothing is stored.

## Skill file (`skill-file`)

- Files: `lib/openPanelFile`
- Commits: `1a8184ffe9`

Nothing by hand. Nothing is stored.

## Account names (`account-names`)

- Names: `resolveProviderInstanceDisplayName(provider, providers)`
- Commits: `534f03302e`

By hand: `providerInstanceProfile.ts`. The rule that sorts accounts into Work and Personal has to treat
upstream's own name for an account, such as "Claude Personal" for `claude_personal`, as no name that
the user chose. `providerInstances.test.ts` shows which names those are. Nothing is stored.

## Address bar (`address-bar`)

- Commits: `80a53a5610`

Nothing by hand. Nothing is stored.

## Device reasons (`device-reasons`)

- Commits: `ddcfbf4536`

Nothing by hand. Nothing is stored.

## What both waits share (`waits`)

- Files: `state/threadWait`, `state/threadWaits`, `hooks/useThreadWaitActions`, `components/threadWaitPresets`
- Names: `waitOf`, `preset.wait`, `readonly wait?`, `const options = snoozeOptions`, `storeWait`, `SnoozePreset`, `SnoozeChoice`, `waitItems`, `variantAction === "unsnooze"`
- Commits: `1aaf585d0d`, `98edd56c6f`

No feature of its own. Take out `snooze-pull-request snooze-thread waits` together if both kinds of wait
go, **after you have woken the threads that sleep for one**.

By hand:

- `ThreadWakeLabel.tsx` keeps only what a sleeping parent says, and `useWaitIds` goes.
- `threadGroupMoves.ts` keeps the order of the moves. `isWaitingGroup` and `unsnooze` go.
- `Sidebar.tsx`, `useThreadActions.ts`, `useCardActions.ts`: the option `wait` of a snooze.
- What the two recipes say about Needs me, `useThreadRowStatus.ts` and `threadTreeService.ts`.
- `useThreadActions.undo.test.ts`, `threadActionMenu.logic.test.ts`: the cases about waiting.

## Shared (`shared`)

- Files: `state/liveThreads`, `state/rememberedList`, `state/threadGroupMoves`, `components/sidebar/ThreadWakeLabel`, `state/storedValue`, `lib/threadKey`, `lib/projectGroupHolds`, `components/customMenuIcons`, `components/customThreadMenu*`, `components/sidebar/useThreadRowStatus`
- Names: `thread.row`, `readonly row?`, `wokeAt: props.wokeAt`

No feature of its own. What nothing uses any more, `check:changed` names.
