import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  isListedThreadLineage,
  type OrchestrationV2AppThread,
  type OrchestrationV2ThreadShell,
  type ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";
import { graphemePrefix } from "@t3tools/shared/graphemes";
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
  const releasedAt = Math.max(
    ms(parent.lastSnoozeWakeAt === parent.pinnedAt ? null : parent.lastSnoozeWakeAt),
    ms(parent.snoozedUntil),
    ms(parent.unsettledAt),
  );
  const askedSince = ms(parent.latestUserAuthoredMessageAt) >= releasedAt;
  // Also news when it settled during the turn, or while the app was closed.
  const isUnheard = (child: TreeChild & ChildHistory) => {
    const owed = owedSince(child.reported);
    return (
      child.reported !== childWorkStartedAt(child) &&
      ((owed !== null && ms(owed) >= releasedAt) || ms(child.settledAt) >= ms(run.requestedAt))
    );
  };
  return children.some(
    (child) =>
      child.since !== undefined &&
      ms(child.createdAt) > ms(child.since) &&
      (askedSince || ms(child.createdAt) > releasedAt) &&
      // A child reopened after the turn is the user looking at it, not work the parent waits for.
      // One seen open during the turn is work, whatever its machine's clock says.
      (owedSince(child.reported) === run.requestedAt ||
        ms(child.unsettledAt) <= ms(run.completedAt)) &&
      (child.settledOverride !== "settled" || isUnheard(child)),
  );
}

/** A child as its server has it at the moment of waking. Null when it was deleted. */
export type ChildRecord = {
  readonly ref: ScopedThreadRef;
  readonly history: ChildHistory;
  readonly thread:
    | (Pick<OrchestrationV2AppThread, "title" | "handoff"> &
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
    if (thread === null || thread.handoff?.state === "departed") continue;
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
  /** Whether a row is on screen, or one click away under a heading. */
  readonly isInReach: (thread: T) => boolean;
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
  const isBelowRow = (child: T): boolean => {
    const visited = new Set<string>();
    let at = child;
    for (let up = parentOf.get(rowKey(at)); up; up = parentOf.get(rowKey(at))) {
      if (visited.has(rowKey(at))) return false;
      visited.add(rowKey(at));
      at = up;
    }
    return input.isInReach(at);
  };
  const children = new Map<string, T[]>();
  for (const child of [...input.open, ...input.settled]) {
    const parent = parentOf.get(rowKey(child));
    if (parent === undefined || !isBelowRow(child)) continue;
    const siblings = children.get(rowKey(parent));
    if (siblings) siblings.push(child);
    else children.set(rowKey(parent), [child]);
  }
  return children;
}
