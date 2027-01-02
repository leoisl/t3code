import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { adjacentGroupMembers } from "@t3tools/client-runtime/state/thread-groups";
import { hasUnseenPermissionDenial } from "@t3tools/client-runtime/state/thread-settled";
import { keysAbove } from "@t3tools/client-runtime/state/thread-tree";

import { threadKeyOf } from "../../lib/threadKey";
import { asksInText, readAnswersAtom } from "../../state/plainQuestions";
import { isOpen, threadParentsAtom } from "../../state/threadTree";
import { useUiStateStore } from "../../uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";

type Thread = EnvironmentThreadShell;
/** The threads that sleep until their children settle, by key. */
type Sleepers = ReadonlyMap<string, Thread>;

/** Those of them that need the user themselves. */
export function useSleepersInNeed(sleepers: Sleepers): ReadonlySet<string> {
  // As text, so that an answer or a visit renders the sidebar again only if it changes something here.
  const keysOfThose = (inNeed: (key: string, thread: Thread) => boolean) =>
    [...sleepers]
      .filter(([key, thread]) => inNeed(key, thread))
      .map(([key]) => key)
      .join("\n");
  const asking = useAtomValue(readAnswersAtom, (answers) =>
    keysOfThose((key, thread) => asksInText(thread, answers[key])),
  );
  const blocked = useUiStateStore(({ threadLastVisitedAtById: visits }) =>
    keysOfThose((key, thread) => {
      const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, visits[key]);
      return hasUnseenPermissionDenial({ ...thread, lastVisitedAt });
    }),
  );
  return new Set(`${asking}\n${blocked}`.split("\n"));
}

interface Lists {
  readonly pinnedThreads: ReadonlyArray<Thread>;
  readonly activeThreads: ReadonlyArray<Thread>;
  readonly workingThreads: ReadonlyArray<Thread>;
  readonly snoozedThreads: ReadonlyArray<Thread>;
  readonly isWorking: (thread: Thread) => boolean;
}

/**
 * Moves those of them from Active to Snoozed that only wait for threads which are not in the list.
 * The profile or a filter hides these, or the user has put them to sleep as well.
 */
export function useLoneSleepersAway<All extends Lists>(
  lists: All,
  input: {
    readonly sleepers: Sleepers;
    readonly inNeed: ReadonlySet<string>;
    /** Also the threads that a filter hides. */
    readonly knownThreads: ReadonlyArray<Thread>;
    /** The threads that a drop or a rename keeps where they are. */
    readonly heldKeys: ReadonlyArray<string | undefined>;
  },
): All {
  const parents = useAtomValue(threadParentsAtom);
  const { sleepers, inNeed, knownThreads, heldKeys } = input;
  if (sleepers.size === 0) return lists;
  const awaiting = new Set(
    knownThreads.filter(isOpen).map((thread) => parents[threadKeyOf(thread)] ?? null),
  );
  const canLeave = (thread: Thread) => {
    const key = threadKeyOf(thread);
    const isHeld = inNeed.has(key) || heldKeys.includes(key) || lists.isWorking(thread);
    // One with no open thread left to wait for continues in a moment.
    return sleepers.has(key) && awaiting.has(key) && !isHeld;
  };
  const staying = [
    ...lists.pinnedThreads,
    ...lists.activeThreads.filter((thread) => !canLeave(thread)),
    ...lists.workingThreads,
  ];
  const aboveThose = new Set(
    staying.flatMap((thread) => [...keysAbove(threadKeyOf(thread), parents)]),
  );
  const isAway = (thread: Thread) => canLeave(thread) && !aboveThose.has(threadKeyOf(thread));
  const away = lists.activeThreads.filter(isAway);
  if (away.length === 0) return lists;
  return {
    ...lists,
    activeThreads: lists.activeThreads.filter((thread) => !isAway(thread)),
    snoozedThreads: adjacentGroupMembers(
      [...lists.snoozedThreads, ...away.map((thread) => sleepers.get(threadKeyOf(thread))!)],
      true,
    ),
  };
}
