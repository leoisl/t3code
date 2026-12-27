import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isCaseIn,
  runCaseId,
  type StuckCase,
  stuckCase,
  unreadAnswerRun,
} from "@t3tools/client-runtime/state/stuck-thread";
import {
  isChildrenSnooze,
  isIdleParent,
  type ThreadParents,
} from "@t3tools/client-runtime/state/thread-tree";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import type { NewsFor, ParentCharge } from "./childHandoff";
import { automaticTurn, type Strings } from "./stuckChildrenStore";
import type { ThreadFamily } from "./threadTree";

/** What this browser knows at one moment. */
export interface Knowledge {
  readonly now: string;
  /** Whether parents are told at all. */
  readonly isOn: boolean;
  readonly families: ReadonlyMap<string, ThreadFamily>;
  readonly parents: ThreadParents;
  readonly since: Strings;
  readonly handled: Strings;
  readonly turns: Strings;
  /** The answer when it asks something, null when it does not, undefined until it is read. */
  readonly answerOf: (threadKey: string, runId: string) => string | null | undefined;
  readonly chargeOf: (parentKey: string) => ReturnType<ParentCharge["isInCharge"]>;
}

export interface Stuck {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly row: EnvironmentThreadShell;
  readonly case: StuckCase;
}
export const seenKey = (stuck: Pick<Stuck, "key" | "case">) => `${stuck.key} ${stuck.case.id}`;

const isPast = ({ since }: Knowledge, environmentId: string, at: string) =>
  since[environmentId] === undefined || Date.parse(at) <= Date.parse(since[environmentId]);

/** Whether its last answer still has to be read to know if it asks something. */
export const isUnread = (known: Knowledge, threadKey: string, row: EnvironmentThreadShell) => {
  const runId = unreadAnswerRun(row);
  return (
    runId !== null &&
    known.answerOf(threadKey, runId) === undefined &&
    !isPast(known, row.environmentId, row.latestRun?.completedAt ?? "")
  );
};

const caseOf = (known: Knowledge, key: string, row: EnvironmentThreadShell) =>
  stuckCase(row, {
    now: known.now,
    endsWithQuestion: (runId) =>
      known.answerOf(key, runId) != null || known.handled[key] === runCaseId(runId),
  });

export const stuckIn = (known: Knowledge, family: ThreadFamily): ReadonlyArray<Stuck> =>
  family.children.flatMap(({ ref, row, isOpen, isKnown }) => {
    if (row === null || !isOpen || !isKnown) return [];
    const key = scopedThreadKey(ref);
    const found = caseOf(known, key, row);
    return found === null ? [] : [{ key, ref, row, case: found }];
  });

/** Those the parent was not told about, and that are not the user's. */
export const withoutHandled = (known: Knowledge, stuck: ReadonlyArray<Stuck>) =>
  stuck.filter(
    (entry) =>
      known.handled[entry.key] !== entry.case.id &&
      !isPast(known, entry.ref.environmentId, entry.case.at),
  );

/** The children to tell a parent about now or later. Null when it can't be told. */
export function childrenToTell(
  known: Knowledge,
  parentKey: string,
  /** Its machine answers, and this device may act there and is not changing the thread itself. */
  canAct: (thread: ScopedThreadRef) => boolean,
) {
  const family = known.families.get(parentKey);
  if (!known.isOn || !family?.parent) return null;
  const { parent } = family;
  if (
    parent.snoozedAt === null ||
    !isChildrenSnooze(parent.snoozedUntil) ||
    !canAct(scopeThreadRef(parent.environmentId, parent.id)) ||
    !isIdleParent(parent, known.now)
  )
    return null;
  const stuck = withoutHandled(known, stuckIn(known, family));
  return stuck.length === 0 ? null : { parent, snoozedAt: parent.snoozedAt, stuck };
}

function newsOfChild(known: Knowledge, childKey: string, parentKey: string): NewsFor {
  const family = known.families.get(parentKey);
  const child = family?.children.find(({ ref }) => scopedThreadKey(ref) === childKey);
  if (!child?.row || !child.isOpen) return null;
  const inCharge = known.isOn && known.chargeOf(parentKey) !== "no";
  const found = caseOf(known, childKey, child.row);
  if (found === null) return inCharge && isUnread(known, childKey, child.row) ? "reading" : null;
  const isHandled = known.handled[childKey] === found.id;
  // A question in plain text is a finished turn, unless the parent could not answer it.
  const elsewhere = found.kind === "text" && !isHandled ? null : "user";
  if (!inCharge || isPast(known, child.row.environmentId, found.at)) return elsewhere;
  // What the parent was told is read once its turn is over. From then on it is the user's.
  return isHandled ? "user" : "parent";
}

/** An automatic turn is news only when it ends with a question about none of its children. */
export function newsOfTurn(known: Knowledge, parentKey: string): NewsFor {
  const family = known.families.get(parentKey);
  const runId = family?.parent ? unreadAnswerRun(family.parent) : null;
  const turn = automaticTurn(known.turns, parentKey);
  if (!family?.parent || runId === null || turn === null) return null;
  if ("after" in turn)
    return (family.parent.latestRun?.requestedAt ?? "") > turn.after ? "reading" : null;
  if (turn.runId !== runId) return null;
  // The user had its question before, maybe in an earlier session.
  if (known.handled[parentKey] === runCaseId(runId)) return "user";
  const inCharge = known.chargeOf(parentKey);
  if (inCharge === "no") return null;
  // It may still stay awake, and then its answer is for the user.
  if (inCharge === "maybe") return "reading";
  // The children it could not help alert for themselves.
  const isUnsolved = stuckIn(known, family).some((entry) =>
    isCaseIn(turn.messageId, { childKey: entry.key, caseId: entry.case.id }),
  );
  if (isUnsolved) return "parent";
  if (isUnread(known, parentKey, family.parent)) return "reading";
  return known.answerOf(parentKey, runId) != null ? "user" : "parent";
}

export function newsFor(known: Knowledge, threadKey: string): NewsFor {
  const parentKey = known.parents[threadKey];
  return (
    (parentKey ? newsOfChild(known, threadKey, parentKey) : null) ?? newsOfTurn(known, threadKey)
  );
}
