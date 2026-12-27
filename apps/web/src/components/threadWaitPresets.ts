import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { settleWaitPresets } from "@t3tools/client-runtime/state/thread-settle-waits";
import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";

import type { MessageResolver } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readVisibleThreadShells } from "../state/entities";
import { readSettleWaits } from "../state/settleWaits";
import { liveShellEnvironmentIdsAtom } from "../state/shell";
import { threadParentsAtom } from "../state/threadTree";
import { pullRequestSnoozePresets } from "./pullRequestSnooze";

/** What a thread can sleep until besides a time: its pull request, or another thread. */
export const threadWaitPresets = (
  thread: EnvironmentThreadShell,
  resolve: MessageResolver,
): ReadonlyArray<SnoozePreset> => [
  ...pullRequestSnoozePresets([thread], resolve),
  ...settleWaitPresets(
    thread,
    readVisibleThreadShells(),
    readSettleWaits(),
    appAtomRegistry.get(threadParentsAtom),
    appAtomRegistry.get(liveShellEnvironmentIdsAtom),
  ),
];
