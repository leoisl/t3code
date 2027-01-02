import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  isListedThreadLineage,
  type OrchestrationV2AppThread,
  type OrchestrationV2ThreadShell,
  type ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";
import { graphemePrefix } from "@t3tools/shared/graphemes";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import * as Schema from "effect/Schema";

import { scopedThreadKey, scopeThreadRef } from "../environment/scoped.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { threadGroups } from "./threadGroups.ts";
import { canSnooze, effectiveSnoozed } from "./threadSettled.ts";
import { resolveThreadListStatus } from "./threadStatus.ts";

/**
 * The wake time of a thread that sleeps until the threads its agent started are settled. Every
 * client reads it as "Indefinitely". The server keeps it, so all windows agree on who sleeps for
 * what, and a wake or another time picked by the user replaces it.
 */
export const CHILDREN_SNOOZE_UNTIL = "9999-12-31T23:59:59.500Z";

export const isChildrenSnooze = (snoozedUntil: string | null | undefined): boolean =>
  snoozedUntil != null && Date.parse(snoozedUntil) === Date.parse(CHILDREN_SNOOZE_UNTIL);

/** Whether it sleeps for its children now. A question or a failure of its own ends the sleep. */
export const sleepsForChildren = (thread: Parameters<typeof effectiveSnoozed>[0]): boolean =>
  isChildrenSnooze(thread.snoozedUntil) &&
  effectiveSnoozed(thread, { now: thread.snoozedAt ?? "" });

/** The scoped key of the thread that started each thread, or null when none did. It never changes. */
export const ThreadParents = Schema.Record(Schema.String, Schema.NullOr(Schema.String));
export type ThreadParents = typeof ThreadParents.Type;

/** Whether another thread's agent may have started it, which only the thread's detail can tell. */
export const mayHaveParent = (
  thread: Pick<
    OrchestrationV2ThreadShell,
    "createdBy" | "creationSource" | "lineage" | "forkedFrom" | "delegatedFrom" | "workflowRun"
  >,
): boolean =>
  thread.createdBy === "agent" &&
  thread.creationSource === "mcp" &&
  isListedThreadLineage(thread.lineage) &&
  thread.lineage.parentThreadId === null &&
  thread.forkedFrom === null &&
  thread.delegatedFrom === undefined &&
  thread.workflowRun === undefined;

/**
 * Whether it left the thread that started it: it moved to another machine, or to a captain, who
 * hears of it from the server.
 */
export const hasLeftParent = (
  child: Pick<OrchestrationV2ThreadShell, "lineage"> & {
    readonly handoff?: OrchestrationV2ThreadShell["handoff"] | null;
    readonly delegatedFrom?: OrchestrationV2ThreadShell["delegatedFrom"] | null;
  },
): boolean =>
  child.handoff?.state === "departed" ||
  !isListedThreadLineage(child.lineage) ||
  child.delegatedFrom?.claimId !== undefined;

// Missing times sort before every real one.
const ms = (iso: string | null | undefined) =>
  iso == null ? Number.NEGATIVE_INFINITY : Date.parse(iso);

export type TreeParent = EnvironmentThreadShell & {
  /** Only on the thread's record: when its last snooze was ended by hand or by its time. */
  readonly lastSnoozeWakeAt?: string | null | undefined;
};

export type TreeChild = Pick<
  EnvironmentThreadShell,
  "createdAt" | "settledAt" | "settledOverride" | "unsettledAt" | "updatedAt"
>;

/**
 * For each child, when the work had started that its parent was told about. Or `owed:` and since
 * when the parent, by its own clock, works or sleeps while this browser sees the child open.
 */
export const ReportedChildren = Schema.Record(Schema.String, Schema.String);
export type ReportedChildren = typeof ReportedChildren.Type;

const OWED = "owed:";
/** The parent hears of such a child however the clocks of the machines date the settle. */
export const owedSince = (reported: string | undefined): string | null =>
  reported?.startsWith(OWED) ? reported.slice(OWED.length) : null;

/** What to note for the open children of a parent. Null while it neither works nor sleeps for them. */
export function owedToParent(
  parent: Pick<EnvironmentThreadShell, "snoozedUntil" | "snoozedAt" | "latestRun">,
): string | null {
  const run = parent.latestRun;
  const since = isChildrenSnooze(parent.snoozedUntil)
    ? parent.snoozedAt
    : run?.completedAt === null
      ? run.requestedAt
      : null;
  return since ? `${OWED}${since}` : null;
}

/** Reopening a child starts new work on it, which its parent is told about again. */
export const childWorkStartedAt = (child: Pick<TreeChild, "createdAt" | "unsettledAt">): string =>
  child.unsettledAt ?? child.createdAt;

/** What this browser knows about a child. `since` is when this feature first saw its machine. */
export interface ChildHistory {
  readonly since: string | undefined;
  readonly reported: string | undefined;
}

/**
 * Whether a child was done after its sleeping parent last started a turn. The server can date a
 * settle back to the last activity, so `updatedAt` has to say when it happened.
 */
const isDoneSinceTurn = (
  parent: Pick<EnvironmentThreadShell, "snoozedAt" | "latestRun">,
  child: Pick<TreeChild, "updatedAt">,
) => ms(child.updatedAt) >= Math.min(ms(parent.snoozedAt), ms(parent.latestRun?.requestedAt));

/** Whether a done child is news to its sleeping parent. */
export const isNewsToParent = (
  parent: Pick<EnvironmentThreadShell, "snoozedAt" | "latestRun">,
  child: Pick<TreeChild, "createdAt" | "unsettledAt" | "updatedAt">,
  { since, reported }: ChildHistory,
): boolean =>
  reported !== childWorkStartedAt(child) &&
  // What was reported before this feature is not known here.
  (owedSince(reported) !== null ||
    (since !== undefined && ms(child.createdAt) > ms(since)) ||
    isDoneSinceTurn(parent, child));

/** Nothing runs or is queued, and nothing waits for the user. */
export const isIdleParent = (parent: TreeParent, now: string): boolean =>
  parent.archivedAt === null &&
  parent.settledOverride !== "settled" &&
  parent.handoff?.state !== "departed" &&
  isListedThreadLineage(parent.lineage) &&
  resolveThreadListStatus(parent) === "ready" &&
  !parent.hasActionableProposedPlan &&
  canSnooze(parent, { now });

/**
 * Whether a parent that finished its turn falls asleep. Children from before this feature first
 * saw their machine never cause that.
 */
export function shouldSleepForChildren(
  parent: TreeParent,
  children: ReadonlyArray<TreeChild & ChildHistory>,
  now: string,
): boolean {
  const run = parent.latestRun;
  // A turn the user stopped is the user's to continue.
  if (run?.status !== "completed" || run.completedAt === null) return false;
  if (ms(parent.snoozedUntil) > ms(now) || !isIdleParent(parent, now)) return false;
  // The user took it out of a sleep or out of Settled. It stays awake until it gets something new.
  // The server also ends a sleep when the user pins the thread, which asks for no wake.
  const wokenAt = Math.max(
    ms(parent.lastSnoozeWakeAt === parent.pinnedAt ? null : parent.lastSnoozeWakeAt),
    ms(parent.unsettledAt),
  );
  return children.some((child) => {
    const isSettled = child.settledOverride === "settled";
    // After a time that the user picked, it goes back to sleep, but only for what is still open.
    const releasedAt = isSettled ? Math.max(wokenAt, ms(parent.snoozedUntil)) : wokenAt;
    // While it worked, that ended a snooze of the user and no wait for its children.
    const isReleasedInTurn = releasedAt > ms(run.requestedAt) && releasedAt <= ms(run.completedAt);
    const askedSince = isReleasedInTurn || ms(parent.latestUserAuthoredMessageAt) >= releasedAt;
    const owed = owedSince(child.reported);
    // Also news when it settled during the turn, or while the app was closed.
    const isUnheard =
      child.reported !== childWorkStartedAt(child) &&
      ((owed !== null && ms(owed) >= releasedAt) || ms(child.settledAt) >= ms(run.requestedAt));
    return (
      child.since !== undefined &&
      ms(child.createdAt) > ms(child.since) &&
      (askedSince || ms(child.createdAt) > releasedAt) &&
      // A child reopened after the turn is the user looking at it, not work the parent waits for.
      // One seen open during the turn is work, whatever its machine's clock says.
      (owed === run.requestedAt || ms(child.unsettledAt) <= ms(run.completedAt)) &&
      (!isSettled || isUnheard)
    );
  });
}

/** A child as its server has it at the moment of waking. Null when it was deleted. */
export type ChildRecord = {
  readonly ref: ScopedThreadRef;
  readonly history: ChildHistory;
  readonly thread:
    | (Pick<OrchestrationV2AppThread, "title" | "handoff" | "lineage" | "delegatedFrom"> &
        TreeChild & { readonly archivedAt: string | null })
    | null;
};

type DoneChild = ChildRecord & { readonly thread: NonNullable<ChildRecord["thread"]> };

/** What waking the parent takes: null while a child is open, no text when none was settled. */
export function planContinuation(
  parent: Pick<EnvironmentThreadShell, "environmentId" | "snoozedAt" | "latestRun">,
  children: ReadonlyArray<ChildRecord>,
): { readonly text: string | null; readonly news: ReadonlyArray<DoneChild> } | null {
  let settled = false;
  const news: Array<DoneChild> = [];
  const lines: Array<string> = [];
  for (const child of children) {
    const { ref, history, thread } = child;
    if (thread === null || hasLeftParent(thread)) continue;
    const isSettled = thread.archivedAt === null;
    if (isSettled && thread.settledOverride !== "settled") return null;
    if (!isNewsToParent(parent, thread, history)) continue;
    settled ||= isSettled;
    news.push({ ...child, thread });
    lines.push(
      `- ${formatThreadLink(ref, thread.title)} (thread id: ${ref.threadId}${
        ref.environmentId === parent.environmentId ? "" : `, environment: ${ref.environmentId}`
      }): ${isSettled ? "settled" : "archived"}`,
    );
  }
  if (!settled) return { text: null, news };
  return {
    news,
    text: [
      "Automatic message from T3 Code, not written by the user. All threads you started are done:",
      "",
      ...lines,
      "",
      "Read what you need from them with your T3 Code thread tools, then continue your work.",
    ].join("\n"),
  };
}

type TreeRow = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "projectId" | "group" | "pinnedAt"
>;

const rowKey = (thread: Pick<TreeRow, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

type GroupedRow = TreeRow &
  Pick<EnvironmentThreadShell, "title" | "archivedAt" | "settledOverride" | "snoozedUntil">;

/** Whether a group still has the name the server gives it when a thread without one starts a child. */
const isNamedAfter = (group: ThreadGroup, title: string): boolean =>
  !group.icon &&
  group.name === graphemePrefix(title.replace(/[\p{Cc}\s]+/gu, " ").trim(), 80).trim();

/**
 * The groups that need no heading: all they list is one tree, and they are named after its parent,
 * whose row says the same.
 */
export function groupsOfOneTree(input: {
  readonly parents: ThreadParents;
  readonly threads: ReadonlyArray<GroupedRow>;
  readonly byProject: boolean;
}): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const [groupId, group] of threadGroups(input.threads)) {
    const members = group.filter(
      (thread) => thread.archivedAt === null && thread.settledOverride !== "settled",
    );
    const keys = new Set(group.map(rowKey));
    const roots = members.filter((thread) => !keys.has(input.parents[rowKey(thread)] ?? ""));
    const root = roots[0];
    if (
      root?.group &&
      roots.length === 1 &&
      (root.snoozedUntil == null || isChildrenSnooze(root.snoozedUntil)) &&
      isNamedAfter(root.group, root.title) &&
      Object.values(input.parents).includes(rowKey(root)) &&
      // A folder lists one project, so a tree across projects needs the heading there.
      (!input.byProject ||
        members.every(
          (thread) =>
            thread.environmentId === root.environmentId && thread.projectId === root.projectId,
        ))
    )
      ids.add(groupId);
  }
  return ids;
}

/**
 * The listed children by their parent's key, to show below it instead of in their own place. A
 * child stays where it is when its parent has no row, when the user pinned it, or when it has a
 * group of its own.
 */
export function nestThreadChildren<T extends TreeRow>(input: {
  readonly parents: ThreadParents;
  /** Every listed thread that is neither snoozed nor settled. */
  readonly open: ReadonlyArray<T>;
  readonly settled: ReadonlyArray<T>;
  readonly keepsSettled: (parent: T, child: T) => boolean;
  readonly groupsOfOneTree: ReadonlySet<string>;
  /** Folders list each project apart, so only a group brings two projects together. */
  readonly byProject: boolean;
}): ReadonlyMap<string, ReadonlyArray<T>> {
  const open = new Map(input.open.map((thread) => [rowKey(thread), thread]));
  const parentOf = new Map<string, T>();
  const place = (child: T, isSettled: boolean) => {
    const parent = open.get(input.parents[rowKey(child)] ?? "");
    if (parent === undefined || child.pinnedAt != null) return;
    if (isSettled && !input.keepsSettled(parent, child)) return;
    if (
      child.group &&
      child.group.id !== parent.group?.id &&
      !input.groupsOfOneTree.has(child.group.id)
    )
      return;
    if (
      input.byProject &&
      !parent.group &&
      (child.environmentId !== parent.environmentId || child.projectId !== parent.projectId)
    )
      return;
    parentOf.set(rowKey(child), parent);
  };
  for (const child of input.open) place(child, false);
  for (const child of input.settled) place(child, true);
  /** Whether nobody above it is outermost, so that none of them would have a row. */
  const isInCircle = (child: T): boolean => {
    const visited = new Set<string>();
    for (let at: T | undefined = child; at; at = parentOf.get(rowKey(at))) {
      if (visited.has(rowKey(at))) return true;
      visited.add(rowKey(at));
    }
    return false;
  };
  const children = new Map<string, T[]>();
  for (const child of [...input.open, ...input.settled]) {
    const parent = parentOf.get(rowKey(child));
    if (parent === undefined || isInCircle(child)) continue;
    const siblings = children.get(rowKey(parent));
    if (siblings) siblings.push(child);
    else children.set(rowKey(parent), [child]);
  }
  return children;
}

/** What the user can do to a thread and to the ones below it at once. */
export type TreeAction = "snooze" | "wake" | "settle" | "reopen" | "archive" | "restore";

type Shell = EnvironmentThreadShell;

/** Nothing runs or is queued in it, nothing waits for the user, and it waits for no work of its own. */
export const isAtRest = (thread: Shell): boolean =>
  ["ready", "failed", "limited"].includes(resolveThreadListStatus(thread)) &&
  !backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks);

/** Whether the user took a thread out of the tree of one above it. */
const isOnItsOwn = (child: Shell, parent: Shell): boolean =>
  child.pinnedAt != null ||
  (child.group != null &&
    child.group.id !== parent.group?.id &&
    !isNamedAfter(child.group, child.title));

/**
 * The keys of all threads above one, nearest first. The list can lack some of them, which are archived,
 * deleted or were settled long ago.
 */
export function* keysAbove(key: string, parents: ThreadParents): Generator<string> {
  const visited = new Set([key]);
  for (let at = parents[key]; at && !visited.has(at); at = parents[at]) {
    yield at;
    visited.add(at);
  }
}

/** Those of them whose tree the thread is still in. */
function* treeAbove(
  thread: Shell,
  parents: ThreadParents,
  byKey: ReadonlyMap<string, Shell>,
): Generator<string> {
  let child = thread;
  for (const key of keysAbove(rowKey(thread), parents)) {
    const parent = byKey.get(key);
    if (parent && isOnItsOwn(child, parent)) return;
    yield key;
    child = parent ?? child;
  }
}

/** A settle or archive of a tree reaches its last thread by then, also on a slow connection. */
const TOGETHER_MS = 10_000;
export const isTogether = (left: string | null, right: string | null): boolean =>
  Math.abs(ms(left) - ms(right)) <= TOGETHER_MS;

const isAsleepByUser = ({ snoozedUntil }: Shell, now: string) =>
  ms(snoozedUntil) > ms(now) && !isChildrenSnooze(snoozedUntil);

function follows(action: TreeAction, thread: Shell, child: Shell, now: string): boolean {
  if (hasLeftParent(child)) return false;
  if ((child.archivedAt !== null) !== (action === "restore")) return false;
  const isSettled = child.settledOverride === "settled";
  switch (action) {
    case "snooze":
      // One that sleeps for its own children would no longer hear that they are done.
      return !isSettled && !sleepsForChildren(child);
    case "wake":
      return isAsleepByUser(thread, now) && isAsleepByUser(child, now);
    case "settle":
      return !isSettled;
    case "reopen":
      return isSettled && isTogether(child.settledAt, thread.settledAt);
    case "archive":
      return true;
    case "restore":
      return isTogether(child.archivedAt, thread.archivedAt);
  }
}

/** Whether one of them can go along now. Another one works, or waits for the user, and stays. */
export function canFollow(action: TreeAction, child: Shell, now: string): boolean {
  if (action === "snooze") return canSnooze(child, { now });
  return (action !== "settle" && action !== "archive") || isAtRest(child);
}

/** The nearest one of `keys` above a thread in its tree. */
export function nearestAbove(
  thread: Shell,
  keys: ReadonlySet<string>,
  input: { readonly threads: ReadonlyArray<Shell>; readonly parents: ThreadParents },
): string | undefined {
  const byKey = new Map(input.threads.map((each) => [rowKey(each), each]));
  return [...treeAbove(thread, input.parents, byKey)].find((key) => keys.has(key));
}

/**
 * The threads that go along with what the user does to the one that started them, at any depth. One
 * that they pinned or moved to another group is on its own, with all below it.
 */
export function threadsThatFollow(
  action: TreeAction,
  thread: Shell,
  input: {
    readonly threads: ReadonlyArray<Shell>;
    readonly parents: ThreadParents;
    /** These stay out, too, with all below them. */
    readonly except: ReadonlySet<string>;
    readonly now: string;
  },
): ReadonlyArray<Shell> {
  const { parents, except, now } = input;
  const byKey = new Map([...input.threads, thread].map((each) => [rowKey(each), each]));
  const isBelow = (child: Shell): boolean => {
    for (const key of treeAbove(child, parents, byKey)) {
      if (key === rowKey(thread)) return true;
      if (except.has(key)) return false;
    }
    return false;
  };
  return input.threads.filter(
    (child) =>
      rowKey(child) !== rowKey(thread) &&
      !except.has(rowKey(child)) &&
      follows(action, thread, child, now) &&
      isBelow(child),
  );
}

/**
 * The threads that sleep for their children while the user has put one above them to sleep. They keep
 * waiting, but have no place in the list until that one is back or something below them is awake.
 */
export function sleepersAwayWithParent(input: {
  readonly parents: ThreadParents;
  readonly threads: ReadonlyArray<Shell>;
  readonly awake: ReadonlyArray<Shell>;
  /** Those that sleep for their children. */
  readonly sleepers: Iterable<string>;
  /** Those that the user put to sleep. */
  readonly snoozed: ReadonlySet<string>;
}): ReadonlySet<string> {
  const { parents, snoozed } = input;
  /** Whether the user put one above it to sleep. Most sleepers have none, which their keys tell. */
  const hasSnoozedAbove = (sleeper: string) =>
    [...keysAbove(sleeper, parents)].some((key) => snoozed.has(key));
  const candidates = [...input.sleepers].filter(hasSnoozedAbove);
  if (candidates.length === 0) return new Set();
  const byKey = new Map(input.threads.map((thread) => [rowKey(thread), thread]));
  const needed = new Set(input.awake.flatMap((thread) => [...treeAbove(thread, parents, byKey)]));
  const isAway = (key: string): boolean => {
    const sleeper = byKey.get(key);
    return (
      sleeper !== undefined &&
      !needed.has(key) &&
      [...treeAbove(sleeper, parents, byKey)].some((at) => snoozed.has(at))
    );
  };
  return new Set(candidates.filter(isAway));
}
