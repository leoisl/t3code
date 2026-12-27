import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { NeedsMeEntry } from "@t3tools/client-runtime/state/needs-me";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import { isChildrenSnooze } from "@t3tools/client-runtime/state/thread-tree";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useMarkThreadVisited, useThreadActions } from "../../hooks/useThreadActions";
import { readThreadShell } from "../../state/entities";
import type { SnoozeChoice } from "../customSnoozeDialogStore";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { isAsShown } from "./NeedsMeAnswer";
import type { AnswerState } from "./ThreadQuestion";

// Undo is offered for 5 seconds.
const UNDO_MS = 6_000;

/** Settles and snoozes the thread of a card. Null for what can't be done to it now. */
export function useCardActions({
  entry,
  isClosed,
  isRead,
  onHandled,
  onAnswer,
}: {
  entry: NeedsMeEntry;
  /** Nothing can be done from here any more. */
  isClosed: boolean;
  /** Whether the card shows the last answer. */
  isRead: boolean;
  onHandled: (entry: NeedsMeEntry) => void;
  onAnswer: (state: AnswerState) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread } = entry;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const { settleThread, snoozeThread } = useThreadActions();
  const markVisited = useMarkThreadVisited();
  const [isBusy, setBusy] = useState(false);

  /** Runs an action on the thread, and goes on to the next card once it is done. */
  const act = async (
    failureTitle: string,
    run: () => Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    // A dialog can stay open while the thread moves on.
    if (isBusy || isClosed || !isAsShown(thread)) return;
    setBusy(true);
    // The list can know of the action before its answer is here.
    onAnswer("sending");
    const result = await run();
    setBusy(false);
    if (result._tag === "Success") {
      onHandled(entry);
      return;
    }
    onAnswer("failed");
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: failureTitle,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
        }),
      );
    }
  };
  const settle = () => {
    const readAt = new Date().toISOString();
    void act(gt`Failed to settle thread`, async () => {
      const result = await settleThread(threadRef);
      // An Undo in between has to find the thread as it was.
      if (result._tag === "Success" && isRead) {
        setTimeout(() => {
          if (readThreadShell(threadRef)?.settledOverride === "settled")
            markVisited(threadRef, readAt);
        }, UNDO_MS);
      }
      return result;
    });
  };
  const snooze = ({ snoozedUntil, wait }: SnoozeChoice) =>
    void act(gt`Failed to snooze thread`, () => snoozeThread(threadRef, snoozedUntil, { wait }));

  // A settled or sleeping thread cannot be blocked, and the server refuses both for one that is.
  const isBlocked = ["approval", "input", "action", "request"].includes(entry.kind);
  // Settling a parent that sleeps for its children would end the work it waits for.
  const isSleepingParent = isChildrenSnooze(thread.snoozedUntil);
  const canSleep = !isSleepingParent && canSnooze(thread, { now: entry.since });
  return {
    isBusy,
    settle: isBlocked || isSleepingParent ? null : settle,
    snooze: canSleep ? snooze : null,
  };
}
