## Sidebar profiles (`profiles`)

- Files: `sidebarProfile`, `components/sidebar/SidebarProfiles`, `components/sidebar/useSidebarProfile`, `lib/newThreadProfile`, `lib/draftFollowsProfile`, `state/providerInstanceProfile`
- Commits: `bdc82288b4`, `9c67bda4b1`, `a0d02d7b9b`, `392339c807`, `60093494a1`, `bf46956508`, `95a3ed7442`, `cc262f192d`, `9a8bb09779`, `e40d1410cf`, `c82b0d3c82`, `0b44461453`, `cc967b603c`, `27a803e012`, `85c6bfb04f`, `408483b5ad`, `329ddcf7d4`, `1af8706353`, `2d5c734e70`, `3c212d3200`, `8ae7e7d920`, `6b626433c6`

## Profiles by key and swipe, with colors (`profile-keys`)

- Files: `components/sidebar/sidebarProfileOptions`, `components/sidebar/sidebarProfilePaletteItems`, `components/sidebar/sidebarProfileSwipe`, `components/sidebar/sidebarProfileControls`
- Commits: `997b9b35bb`

## Child threads (`child-threads`)

- Files: `state/threadTree*`, `state/startThreadTree`, `state/threadParentLookups`, `state/childHandoff`, `state/automaticMessage`, `components/sidebar/SidebarThreadTree`, `components/sidebar/threadTreeRow`, `components/chat/useChildrenSnoozeLabel`
- Names: `childrenWait`, `childrenWaitText`, `needsUser`, `countYields`, `isDoneChild`
- Commits: `e2678e1517`, `b772d9c133`, `7a389aadab`, `3a813cbbbe`, `798208dc5b`, `7dbd815ca2`, `ba68c58061`, `3cc0b7f973`, `830a05dc50`

## Needs me (`needs-me`)

- Files: `components/needsMe/*`, `components/sidebar/SidebarNeedsMeRow`, `shortcuts/needsMeShortcut`, `routes/_chat.needs-me`, `state/awayTime`, `state/needsMe`
- Names: `InboxIcon`
- Commits: `6c6f9310c7`, `a59d877d6b`, `85e88de376`, `7da4857760`, `64d9ff0c71`, `d7437daf5d`, `ebc1050ee1`, `1931e5d10a`, `cae17b63c9`, `96892015cd`, `4590c23943`, `778b537c29`, `f3f5ae7d9d`, `6ac376e2d4`, `c07f4e93df`, `87edeff7c9`, `694cdf9dd7`, `9bd082548a`, `73b710ecfc`, `b667e7c882`, `47fd4b971a`, `3ded568a2d`

## Asks you (`asks-you`)

- Files: `state/plainQuestions`, `state/lastAnswer`, `state/plainQuestion`
- Names: `input.asks`, `readonly asks?`
- Commits: `dc51858917`, `19c99eff62`, `8b6e608e7b`, `6d61c4de50`

## Answers outside of a thread's own chat (`answers`)

- Files: `components/needsMe/ThreadQuestion`, `components/needsMe/CannotAnswerNote`, `components/needsMe/useInputHold`, `components/needsMe/ReplyBox`
- Names: `isTitled`, `onAnswer`, `export function ChildApproval`, `data-decision`

## Managers hear about stuck children (`stuck-children`)

- Files: `state/stuckChildren*`, `state/stuckThread`, `components/settings/StuckChildrenSetting`, `components/chat/ChildThreadStrip`
- Commits: `98aed0287d`, `ce7453398b`, `aac0570368`, `4ba31a1a42`, `947fe3879c`, `04508a52b6`, `cc4985d08d`, `af6c70ccf2`, `47ee31e1c9`, `42f7ec3825`

## Quiet child threads (`quiet-children`)

- Files: `state/quietChildren`
- Names: `alertOf`, `watchFinished`, `alerts.onChange`, `unsubscribeAlerts`, `completionTitle`, `prior.alert`, `state.alert`, `alert === "asks"`, `ThreadAlert`
- Commits: `b5e7116064`

## Alerts (`alerts`)

- Files: `state/threadAlerts`, `state/threadMute`, `components/settings/ThreadAlertSettings`, `components/sidebar/ThreadMutedIcon`
- Names: `muteItems`, `readAlertsMuted`
- Commits: `fae8a36b1d`, `a1e6b7f267`, `47164ed727`

## Account limits in the model picker (`limits`)

- Files: `components/chat/ProviderUsageBars`, `components/chat/useFreshLimits`
- Commits: `77ff73de23`

## Snooze until the pull request changes (`snooze-pull-request`)

- Files: `state/pullRequestWaits`, `state/threadPullRequestWaits`, `components/pullRequestSnooze`, `hooks/useReadPullRequestsAgain`
- Commits: `82f95a73d4`, `b741538550`, `3bcef76b93`, `a3cacc6194`, `02d47bff18`

## Two threads side by side (`side-by-side`)

- Files: `components/chat/BesideThreadHeader`, `components/chat/besideThread`, `lib/besideFocus`, `lib/besideThreadTab`, `lib/openBeside`, `hooks/useFocusedThread`
- Commits: `f16f3650b8`, `69cb06ca00`

## Snooze until thread settles (`snooze-thread`)

- Files: `state/settleWaits`, `state/threadSettleWaits`, `hooks/rememberSleepers`
- Names: `liveEnvironments`, `putSleepersBack`, `blockerTitleSnapshot`, `snoozeCalls`, `reviewWait`
- Commits: `e78f4519bb`, `20ed99cec3`, `d6aea0fae8`, `a2c4d4b05a`, `9e718c4385`, `ad555d5b6a`, `b75b3536eb`, `ec0f8253d1`

## Reschedule (`reschedule`)

- Names: `rescheduleItems`
- Commits: `209664d167`

## Thread groups in the Boring sidebar (`groups`)

- Files: `components/sidebar/useFolderGroupMoves`
- Names: `threads in a thread group list under`
- Commits: `8532be8b45`

## Clearing the search closes Find (`search-find`)

- Files: `components/chat/sidebarThreadFind`
- Names: `fromSidebar`
- Commits: `f3b5cf85e8`

## Command summary (`command-summary`)

- Files: `state/approvalCommandSummary`
- Names: `commandSummary`, `PENDING_COMMAND`
- Commits: `f93f0795ad`

## Enter confirms (`multi-answer`)

- Commits: `9d3c7504d3`

## Skill file (`skill-file`)

- Files: `lib/openPanelFile`
- Commits: `1a8184ffe9`

## Account names (`account-names`)

- Commits: `534f03302e`

## Font picker (`font-picker`)

- Commits: `89182d2712`

## Address bar (`address-bar`)

- Commits: `80a53a5610`

## Device reasons (`device-reasons`)

- Commits: `ddcfbf4536`

## What both waits share (`waits`)

- Files: `state/threadWait`, `state/threadWaits`, `hooks/useThreadWaitActions`, `components/threadWaitPresets`
- Names: `waitOf`, `preset.wait`, `readonly wait?`, `const waits`, `messages, waits`, `snoozeOptions`, `storeWait`, `SnoozePreset`, `SnoozeChoice`, `waitItems`, `variantAction === "unsnooze"`
- Commits: `1aaf585d0d`, `98edd56c6f`

## Shared (`shared`)

- Files: `state/liveThreads`, `state/threadGroupMoves`, `components/sidebar/ThreadWakeLabel`, `state/storedValue`, `state/rememberedList`, `lib/threadKey`, `lib/projectGroupHolds`, `components/customMenuIcons`, `components/customThreadMenu*`, `components/sidebar/useThreadRowStatus`
- Names: `thread.row`, `readonly row?`, `wokeAt: props.wokeAt`
