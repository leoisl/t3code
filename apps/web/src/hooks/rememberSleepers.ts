import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";

import { readSettleWaits, readSettleWaitsFor } from "../state/settleWaits";
import { saveThreadWait } from "../state/threadWait";
import { wakeUnderWay } from "../state/threadWaits";

type Snooze = (command: {
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly input: { readonly threadId: ScopedThreadRef["threadId"]; readonly snoozedUntil: string };
}) => Promise<AtomCommandResult<{ readonly sequence: number }, unknown>>;

/**
 * Settling or archiving `target` wakes the threads that wait for it. What this returns puts them
 * back to sleep after its Undo.
 */
export const rememberSleepers = (target: ScopedThreadRef, snooze: Snooze) => {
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
};
