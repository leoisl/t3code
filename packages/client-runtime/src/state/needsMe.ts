import * as DateTime from "effect/DateTime";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  effectiveSnoozed,
  hasUnseenPermissionDenial,
  hasUnseenRunFailure,
  isThreadWokeUnseen,
  threadWokeAt,
} from "./threadSettled.ts";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadRequest,
} from "./threadStatus.ts";
import { isChildrenSnooze } from "./threadTree.ts";

/** Why a thread needs the user, most urgent first. */
export type NeedsMeKind =
  | "approval"
  | "input"
  | "action"
  | "request"
  | "plan"
  | "failed"
  /** Its turn ended on actions that the provider blocked. */
  | "denied"
  | "limited"
  | "asks"
  | "done"
  | "woke"
  /** The user has seen its answer, but the thread that started it sleeps until it is settled. */
  | "child";

const RANK: Record<NeedsMeKind, number> = {
  approval: 0,
  input: 0,
  action: 0,
  request: 0,
  plan: 0,
  failed: 1,
  denied: 1,
  limited: 1,
  asks: 2,
  done: 3,
  woke: 3,
  child: 3,
};

export interface NeedsMeEntry {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly kind: NeedsMeKind;
  /** Since when it waits. */
  readonly since: string;
  /** Changes when the thread wants something new, such as the next request or another answer. */
  readonly signature: string;
}

export interface NeedsMeFacts {
  readonly lastVisitedAt: string | undefined;
  /** Its last answer ends with a question in plain text. */
  readonly asksInText: boolean;
  /** The thread that started it sleeps until it is settled. */
  readonly isAwaitedByParent: boolean;
  /** When a change of its pull request woke it, until the user opens it. */
  readonly pullRequestWokeAt: string | null;
  readonly now: string;
}

function resolveKind(
  thread: EnvironmentThreadShell,
  { lastVisitedAt, asksInText, isAwaitedByParent, pullRequestWokeAt, now }: NeedsMeFacts,
): NeedsMeKind | null {
  if (thread.archivedAt !== null || thread.settledOverride === "settled") return null;
  // A parent that sleeps for its children can ask about one it could not help.
  if (effectiveSnoozed(thread, { now })) {
    if (!isChildrenSnooze(thread.snoozedUntil)) return null;
    if (hasUnseenPermissionDenial({ ...thread, lastVisitedAt })) return "denied";
    return asksInText ? "asks" : null;
  }
  const request = resolveThreadRequest(thread);
  if (request !== null) return request;
  const status = resolveThreadListRowStatus({ ...thread, lastVisitedAt });
  if (status === "failed") return "failed";
  if (status === "action") return "denied";
  // It goes on by itself when the limit resets.
  if (status === "limited") return thread.limitRecovery?.autoResume === true ? null : "limited";
  if (status !== "ready" || thread.latestRun === null) return null;
  if (pullRequestWokeAt !== null) return "woke";
  if (thread.interactionMode === "plan" && thread.hasActionableProposedPlan) return "plan";
  if (asksInText) return "asks";
  if (hasUnseenCompletion({ ...thread, lastVisitedAt })) return "done";
  const woke = isThreadWokeUnseen({
    wokeAt: threadWokeAt(thread, { now }),
    settled: false,
    lastVisitedAt,
    latestRunCompletedAt: thread.latestRun.completedAt,
  });
  if (woke) return "woke";
  return isAwaitedByParent ? "child" : null;
}

/** Whether and why a thread needs the user. Null for one that works, sleeps or is settled. */
export function resolveNeedsMe(
  key: string,
  thread: EnvironmentThreadShell,
  facts: NeedsMeFacts,
): NeedsMeEntry | null {
  const kind = resolveKind(thread, facts);
  if (kind === null) return null;
  const run = thread.latestRun;
  const request = thread.source.pendingRuntimeRequest;
  const finishedAt = run?.completedAt ?? run?.startedAt ?? thread.updatedAt;
  const isBlocked = RANK[kind] === 0 && kind !== "plan";
  const since = isBlocked
    ? request
      ? DateTime.formatIso(request.createdAt)
      : (thread.pendingUserInputAt ?? run?.startedAt ?? thread.createdAt)
    : kind === "woke"
      ? (facts.pullRequestWokeAt ?? threadWokeAt(thread, { now: facts.now }) ?? finishedAt)
      : finishedAt;
  const signature = isBlocked
    ? `${kind}:${request?.id ?? since}`
    : kind === "woke"
      ? `woke:${since}`
      : `run:${run?.runId}`;
  return { key, thread, kind, since, signature };
}

/** Blocked threads, then failed ones, questions in plain text and finished ones. Longest wait first. */
export const sortNeedsMe = (entries: ReadonlyArray<NeedsMeEntry>): ReadonlyArray<NeedsMeEntry> =>
  [...entries].sort(
    (left, right) =>
      RANK[left.kind] - RANK[right.kind] ||
      Date.parse(left.since) - Date.parse(right.since) ||
      left.key.localeCompare(right.key),
  );

/** The cards in the order the user goes through them. It holds still while they do. */
export interface NeedsMeQueue {
  readonly order: ReadonlyArray<string>;
  readonly current: string | null;
  /**
   * What the user did something about, by its signature then. Such a card stays away until the
   * thread wants something new, also while the list does not know of the action yet.
   */
  readonly handled: ReadonlyMap<string, { readonly signature: string; readonly hasLeft: boolean }>;
}

export const EMPTY_NEEDS_ME_QUEUE: NeedsMeQueue = { order: [], current: null, handled: new Map() };

/** The key that takes the place of `key` when it goes, among `rest`. After the last comes the first. */
function successorOf(
  order: ReadonlyArray<string>,
  key: string | null,
  rest: ReadonlyArray<string>,
): string | null {
  const isLeft = new Set(rest);
  const at = key === null ? -1 : order.indexOf(key);
  return order.slice(at + 1).find((candidate) => isLeft.has(candidate)) ?? rest[0] ?? null;
}

/**
 * Brings the queue up to date with the threads that need the user, given in their order. Returns
 * the same queue when nothing changes. New ones join at the end, and so does a thread whose snooze
 * ended. `isUndone` tells whether a handled one is back because of Undo, which the user wants to
 * see again right away.
 */
export function syncNeedsMeQueue(
  queue: NeedsMeQueue,
  entries: ReadonlyArray<Pick<NeedsMeEntry, "key" | "signature">>,
  isUndone: (key: string) => boolean,
): NeedsMeQueue {
  const signatures = new Map(entries.map(({ key, signature }) => [key, signature]));
  const handled = new Map(queue.handled);
  const restored: string[] = [];
  let isChanged = false;
  for (const [key, action] of queue.handled) {
    const signature = signatures.get(key);
    if (signature === undefined) {
      if (action.hasLeft) continue;
      handled.set(key, { ...action, hasLeft: true });
    } else if (signature !== action.signature) handled.delete(key);
    else if (action.hasLeft) {
      handled.delete(key);
      if (isUndone(key)) restored.push(key);
    } else continue;
    isChanged = true;
  }
  const kept = queue.order.filter((key) => signatures.has(key) && !handled.has(key));
  const known = new Set([...kept, ...restored]);
  const added = entries.flatMap(({ key }) => (known.has(key) || handled.has(key) ? [] : [key]));
  if (
    !isChanged &&
    added.length === 0 &&
    restored.length === 0 &&
    kept.length === queue.order.length
  )
    return queue;
  const rest = [...kept, ...added];
  const next =
    queue.current !== null && rest.includes(queue.current)
      ? queue.current
      : successorOf(queue.order, queue.current, rest);
  const back = restored.filter((key) => !kept.includes(key));
  if (back.length === 0) return { order: rest, current: next, handled };
  const at = next === null ? 0 : rest.indexOf(next);
  return {
    order: [...rest.slice(0, at), ...back, ...rest.slice(at)],
    current: back[0]!,
    handled,
  };
}

/** The user did something about a card: it goes, and the next one comes. */
export function handleNeedsMe(
  queue: NeedsMeQueue,
  { key, signature }: Pick<NeedsMeEntry, "key" | "signature">,
): NeedsMeQueue {
  const order = queue.order.filter((candidate) => candidate !== key);
  return {
    order,
    current: queue.current === key ? successorOf(queue.order, key, order) : queue.current,
    handled: new Map(queue.handled).set(key, { signature, hasLeft: false }),
  };
}

/** Another card, without doing anything about this one. */
export function moveInNeedsMe(queue: NeedsMeQueue, step: 1 | -1): NeedsMeQueue {
  const { order, current } = queue;
  if (order.length < 2) return queue;
  const at = current === null ? 0 : order.indexOf(current);
  return { ...queue, current: order[(at + step + order.length) % order.length]! };
}

export interface AwaySections {
  readonly failed: ReadonlyArray<EnvironmentThreadShell>;
  readonly finished: ReadonlyArray<EnvironmentThreadShell>;
  /** Settled without the user having read the last answer. */
  readonly settledUnread: ReadonlyArray<EnvironmentThreadShell>;
  readonly pullRequests: ReadonlyArray<AwayPullRequest>;
}

export interface AwayPullRequest {
  readonly thread: EnvironmentThreadShell;
  readonly link: EnvironmentThreadShell["pullRequests"][number];
  readonly state: "merged" | "closed";
  readonly at: string;
}

/** What happened to these threads after `since`, newest first. Each thread is in one section. */
export function deriveAwaySections(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  since: number,
  lastVisitedAt: (thread: EnvironmentThreadShell) => string | undefined,
): AwaySections {
  const failed: EnvironmentThreadShell[] = [];
  const finished: EnvironmentThreadShell[] = [];
  const settledUnread: EnvironmentThreadShell[] = [];
  const pullRequests = new Map<string, AwayPullRequest>();
  for (const thread of threads) {
    for (const link of thread.pullRequests) {
      const { snapshot } = link;
      if (link.source === "stack-dismissed" || !snapshot) continue;
      const at = snapshot.mergedAt ?? snapshot.closedAt;
      if (at == null || !(Date.parse(at) > since) || snapshot.state === "open") continue;
      if (!pullRequests.has(link.url))
        pullRequests.set(link.url, { thread, link, state: snapshot.state, at });
    }
    const run = thread.latestRun;
    const seen = { ...thread, lastVisitedAt: lastVisitedAt(thread) };
    if (run?.completedAt == null) continue;
    const isSettled = thread.settledOverride === "settled";
    if (isSettled && run.status === "completed" && hasUnseenCompletion(seen)) {
      // The server dates its own settles back to the last activity.
      if (Math.max(Date.parse(thread.settledAt ?? ""), Date.parse(thread.updatedAt)) > since)
        settledUnread.push(thread);
      continue;
    }
    if (!(Date.parse(run.completedAt) > since)) continue;
    if (run.status === "failed") {
      if (!isSettled || hasUnseenRunFailure(seen)) failed.push(thread);
    } else if (run.status === "completed" && thread.source.latestRunQuiet !== true)
      finished.push(thread);
  }
  const byRun = (left: EnvironmentThreadShell, right: EnvironmentThreadShell) =>
    Date.parse(right.latestRun?.completedAt ?? "") - Date.parse(left.latestRun?.completedAt ?? "");
  return {
    failed: failed.sort(byRun),
    finished: finished.sort(byRun),
    settledUnread: settledUnread.sort(
      (left, right) => Date.parse(right.settledAt ?? "") - Date.parse(left.settledAt ?? ""),
    ),
    pullRequests: [...pullRequests.values()].sort(
      (left, right) => Date.parse(right.at) - Date.parse(left.at),
    ),
  };
}
