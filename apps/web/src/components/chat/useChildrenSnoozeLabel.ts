import { useAtomValue } from "@effect/atom-react";
import { isChildrenSnooze } from "@t3tools/client-runtime/state/thread-tree";
import { part, plural, useGT } from "gt-react";

import { openChildCountAtom } from "../../state/threadTreeService";

/** What a thread that sleeps for its children waits for, or null for any other snooze. */
export function useChildrenSnoozeLabel(threadKey: string | null, snoozedUntil: string | null) {
  const gt = useGT();
  const count = useAtomValue(openChildCountAtom(threadKey ?? ""));
  if (!isChildrenSnooze(snoozedUntil) || !count) return null;
  return gt`Snoozed until ${plural(
    { count },
    {
      one: part`${{ count }} child settles`,
      other: part`${{ count }} children settle`,
    },
  )}`;
}
