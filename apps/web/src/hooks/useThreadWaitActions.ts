import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import { isIndefiniteSnooze } from "@t3tools/client-runtime/state/thread-settled";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadUndoPlan } from "@t3tools/client-runtime/state/thread-undo";
import { visibleThreadPullRequests } from "@t3tools/client-runtime/thread-pull-requests";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";

import type { SnoozeChoice } from "../components/customSnoozeDialogStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  beginThreadWait,
  readThreadWait,
  saveThreadWait,
  type ThreadWait,
} from "../state/pullRequestWaits";
import { pullRequestEnvironment } from "../state/pullRequests";
import { readSettleWaits, readSettleWaitsFor } from "../state/settleWaits";
import { liveShellEnvironmentIdsAtom } from "../state/shell";
import { wakeUnderWay } from "../state/threadWaits";
import { useAtomCommand } from "../state/use-atom-command";

interface Accepted {
  readonly sequence: number;
}
type Snooze = (command: {
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly input: { readonly threadId: ScopedThreadRef["threadId"]; readonly snoozedUntil: string };
}) => Promise<AtomCommandResult<Accepted, unknown>>;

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

/** What snoozing, settling and undoing do to the threads that wait for something. */
export function useThreadWaitActions(snooze: Snooze) {
  const invalidatePullRequest = useAtomCommand(pullRequestEnvironment.invalidate, {
    reportFailure: false,
  });
  /**
   * Once for each wait. The server reads a quiet pull request only every five minutes, and a push
   * makes no difference until it has seen it. Checks that ran again meanwhile would look unchanged.
   */
  const readPullRequestsAgain = (
    thread: Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "pullRequests">,
  ) => {
    for (const link of visibleThreadPullRequests(thread.pullRequests)) {
      const { host, repository, number, snapshot } = link;
      if (snapshot?.state !== "open") continue;
      void invalidatePullRequest({
        environmentId: thread.environmentId,
        input: { reference: { projectId: thread.projectId, host, repository, number } },
      });
    }
  };
  return {
    /** Reads what a picked wait needs before the snooze. The result stores it once that is sent. */
    beginWait: (picked: SnoozeChoice["wait"], thread: EnvironmentThreadShell | undefined) => {
      const wait = beginThreadWait(picked, thread);
      return (target: ScopedThreadRef, snoozedUntil: string, accepted: Accepted) => {
        replaceWait(target, snoozedUntil, wait, accepted);
        if (thread && picked === "pull-request") readPullRequestsAgain(thread);
      };
    },
    /** Settling or archiving `target` wakes the threads that wait for it. Undo puts them back to sleep. */
    rememberSleepers: (target: ScopedThreadRef) => {
      const sleepers = readSettleWaitsFor(target);
      return async <R extends { readonly _tag: string }>(undoing: Promise<R>): Promise<R> => {
        const undone = await undoing;
        if (undone._tag !== "Success") return undone;
        for (const [key, wait] of sleepers) {
          const sleeper = parseScopedThreadKey(key);
          await wakeUnderWay(key);
          // Still stored: Undo was faster than the wake.
          if (!sleeper || readSettleWaits()[key]) continue;
          const result = await snooze({
            environmentId: sleeper.environmentId,
            input: { threadId: sleeper.threadId, snoozedUntil: INDEFINITE_SNOOZE_UNTIL },
          });
          if (result._tag === "Success") {
            saveThreadWait(sleeper, { ...wait, sequence: result.value.sequence });
          }
        }
        return undone;
      };
    },
  };
}
