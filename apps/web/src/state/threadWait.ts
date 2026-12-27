import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  type PullRequestWait,
  seeOpenPullRequests,
} from "@t3tools/client-runtime/state/thread-pull-request-waits";
import type { SettleWait } from "@t3tools/client-runtime/state/thread-settle-waits";
import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { readPullRequestWaits, savePullRequestWait } from "./pullRequestWaits";
import { readSettleWaits, saveSettleWait } from "./settleWaits";

/** What ends a thread's indefinite snooze besides the user. A thread waits for one thing at most. */
export type ThreadWait = SettleWait | PullRequestWait;

/** A picked wait with what it needs to notice its end. The caller adds the snooze's sequence. */
export const beginThreadWait = (
  picked: SnoozePreset["wait"],
  thread: Parameters<typeof seeOpenPullRequests>[0] | undefined,
) => (picked === "pull-request" ? { pullRequests: seeOpenPullRequests(thread ?? {}) } : picked);

export const readThreadWait = (thread: ScopedThreadRef): ThreadWait | undefined => {
  const key = scopedThreadKey(thread);
  return readSettleWaits()[key] ?? readPullRequestWaits()[key];
};

export function saveThreadWait(thread: ScopedThreadRef, wait: ThreadWait | undefined): void {
  saveSettleWait(thread, wait && "blocker" in wait ? wait : undefined);
  savePullRequestWait(thread, wait && "pullRequests" in wait ? wait : undefined);
}
