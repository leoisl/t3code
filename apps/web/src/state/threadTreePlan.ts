import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isIndefiniteSnooze } from "@t3tools/client-runtime/state/thread-settled";
import {
  isChildrenSnooze,
  isIdleParent,
  isTogether,
  owedToParent,
  type ReportedChildren,
  shouldSleepForChildren,
  type ThreadParents,
} from "@t3tools/client-runtime/state/thread-tree";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import type { ParentLookups } from "./threadParentLookups";
import { type ChildHistories, childHistoryOf, type ThreadFamily } from "./threadTree";

// The sidebar counts a thread as working for two more seconds. A parent that is not asleep by then
// would show up in Active for a moment, with its children.
const SLEEP_DELAY_MS = 1_000;
// Undo is offered for 5 seconds, in any window or app.
const WAKE_DELAY_MS = 6_000;
/** After this time all parents are looked at again, also when nothing changed. */
export const RETRY_MS = 30_000;

export interface TreePlan {
  readonly kind: "sleep" | "wake";
  /** Another id means that something changed which the plan rests on, so it starts over. */
  readonly id: string;
  readonly delay: number;
}

type Families = ReadonlyMap<string, ThreadFamily>;

interface Knowledge {
  readonly now: string;
  readonly history: ChildHistories;
  readonly lookups: ParentLookups;
  /** Its machine answers, and this device may act there and is not changing the thread itself. */
  readonly canAct: (thread: ScopedThreadRef) => boolean;
  readonly isOwnSleep: (parentKey: string) => boolean;
}

/**
 * The children a machine still lists, with what this browser knows about them. One that moved is
 * listed on its new machine.
 */
export const childrenWithHistory = (family: ThreadFamily, history: ChildHistories) =>
  family.children.flatMap(({ ref, row }) =>
    row === null || row.handoff?.state === "departed"
      ? []
      : [{ ...row, ref, ...childHistoryOf(history, ref) }],
  );

const joinedSleepingGroup = (families: Families, thread: EnvironmentThreadShell) =>
  [...families.values()].some(
    ({ parent: other }) =>
      other !== null &&
      other.environmentId === thread.environmentId &&
      other.id !== thread.id &&
      thread.group != null &&
      other.group?.id === thread.group.id &&
      other.settledOverride !== "settled" &&
      isChildrenSnooze(other.snoozedUntil) &&
      (other.snoozedAt ?? "") < (thread.snoozedAt ?? ""),
  );

const sleepsForEver = ({ snoozedUntil }: EnvironmentThreadShell) =>
  snoozedUntil != null && isIndefiniteSnooze(snoozedUntil) && !isChildrenSnooze(snoozedUntil);

/**
 * The children that the server put to sleep without a time as they started, because all others in the
 * group sleep. Nothing would wake them, so they have to wake with their parent.
 */
export const bornAsleep = (families: Families) =>
  [...families.values()].flatMap(({ parent, children }) =>
    parent !== null && sleepsForEver(parent)
      ? children.flatMap(({ ref, row }) =>
          row !== null && sleepsForEver(row) && isTogether(row.snoozedAt, row.createdAt)
            ? [{ ref, parent }]
            : [],
        )
      : [],
  );

/** Whether a parent should fall asleep now, or wake because its children are done. */
export function planForParent(
  families: Families,
  parentKey: string,
  { now, history, lookups, canAct, isOwnSleep }: Knowledge,
): TreePlan | null {
  const family = families.get(parentKey);
  if (!family?.parent) return null;
  const { parent, children } = family;
  if (!canAct(scopeThreadRef(parent.environmentId, parent.id))) return null;
  const childKeys = children.map(({ ref }) => scopedThreadKey(ref)).join();
  if (!isChildrenSnooze(parent.snoozedUntil)) {
    // Nothing changes when a time that the user picked is over, so that is planned ahead.
    const until = parent.snoozedUntil ?? now;
    const rest = Math.max(0, Date.parse(until) - Date.parse(now));
    const asOf = rest > 0 && rest <= RETRY_MS ? until : now;
    if (!shouldSleepForChildren(parent, childrenWithHistory(family, history), asOf)) return null;
    const id = `sleep:${parent.latestRun?.runId}:${childKeys}`;
    return { kind: "sleep", id, delay: rest || SLEEP_DELAY_MS };
  }
  const id = `wake:${parent.snoozedAt}:${childKeys}`;
  // This browser may not know the children. But the server also puts a thread to sleep that joins
  // a group in which all others sleep, and one of those then slept before it.
  if (children.length === 0)
    return !lookups.pending && !lookups.inDoubt && joinedSleepingGroup(families, parent)
      ? { kind: "wake", id, delay: SLEEP_DELAY_MS }
      : null;
  const isComplete = !lookups.pending && (!lookups.inDoubt || isOwnSleep(parentKey));
  return isComplete &&
    isIdleParent(parent, now) &&
    children.every((child) => child.isKnown && !child.isOpen)
    ? { kind: "wake", id, delay: WAKE_DELAY_MS }
    : null;
}

/**
 * The parents of children that moved to another machine. Such a child is a new thread there, and
 * only the row it leaves behind says which one.
 */
export function parentsOfMoved(
  families: Families,
  parents: ThreadParents,
  reachable: ReadonlySet<EnvironmentId>,
): ThreadParents {
  const moved = [...families].flatMap(([parentKey, { children }]) =>
    children.flatMap(({ row }) => {
      if (row?.handoff?.state !== "departed" || !reachable.has(row.handoff.environmentId))
        return [];
      const key = scopedThreadKey(row.handoff);
      return parents[key] === parentKey ? [] : [[key, parentKey] as const];
    }),
  );
  return Object.fromEntries(moved);
}

/** The news each parent is owed: of the children that are open while it works or sleeps. */
export function newlyOwed(families: Families, reported: ReportedChildren): ReportedChildren {
  const owed = [...families.values()].flatMap(({ parent, children }) => {
    const note = parent && owedToParent(parent);
    if (!note) return [];
    return children.flatMap(({ ref, isOpen, isKnown }) => {
      const key = scopedThreadKey(ref);
      return isOpen && isKnown && reported[key] !== note ? [[key, note] as const] : [];
    });
  });
  return Object.fromEntries(owed);
}
