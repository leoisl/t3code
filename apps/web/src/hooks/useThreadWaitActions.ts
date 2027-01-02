import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isIndefiniteSnooze } from "@t3tools/client-runtime/state/thread-settled";
import type { ThreadUndoPlan } from "@t3tools/client-runtime/state/thread-undo";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import type { SnoozeChoice } from "../components/customSnoozeDialogStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { liveShellEnvironmentIdsAtom } from "../state/shell";
import {
  beginThreadWait,
  readThreadWait,
  saveThreadWait,
  type ThreadWait,
} from "../state/threadWait";
import { useReadPullRequestsAgain } from "./useReadPullRequestsAgain";

interface Accepted {
  readonly sequence: number;
}

const waitBefore = new WeakMap<ThreadUndoPlan, ThreadWait>();

/** Notes with a plan to undo a change what the thread waits for before that change. */
export function withWait(target: ScopedThreadRef, plan: ThreadUndoPlan): ThreadUndoPlan {
  const wait = readThreadWait(target);
  if (wait) waitBefore.set(plan, wait);
  return plan;
}

function replaceWait(
  target: ScopedThreadRef,
  snoozedUntil: string,
  wait: ReturnType<typeof beginThreadWait>,
  accepted: Accepted,
) {
  // A new time queued offline can still be dropped on reconnect, and the thread then needs its
  // old wait. Once the server has the new time, the watcher forgets that wait by itself.
  const live = appAtomRegistry.get(liveShellEnvironmentIdsAtom).has(target.environmentId);
  if (!wait && !live && !isIndefiniteSnooze(snoozedUntil)) return;
  saveThreadWait(target, wait && { ...wait, sequence: accepted.sequence });
}

/** Puts back what the thread waited for before the change that `plan` undoes. */
export const restoreWait = (
  target: ScopedThreadRef,
  plan: ThreadUndoPlan,
  snoozedUntil: string,
  accepted: Accepted,
) => replaceWait(target, snoozedUntil, waitBefore.get(plan), accepted);

/** Reads what a picked wait needs before the snooze. The result stores it once that is sent. */
export function useBeginWait() {
  const readPullRequestsAgain = useReadPullRequestsAgain();
  return (picked: SnoozeChoice["wait"], thread: EnvironmentThreadShell | undefined) => {
    const wait = beginThreadWait(picked, thread);
    return (target: ScopedThreadRef, snoozedUntil: string, accepted: Accepted) => {
      replaceWait(target, snoozedUntil, wait, accepted);
      if (thread && picked === "pull-request") readPullRequestsAgain(thread);
    };
  };
}
