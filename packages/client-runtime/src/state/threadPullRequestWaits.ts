import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import {
  PullRequestChecksState,
  PullRequestReviewDecision,
  type PullRequestState,
} from "@t3tools/contracts/pullRequest";
import type {
  ThreadPullRequestLink,
  ThreadPullRequestSnapshot,
} from "@t3tools/contracts/threadPullRequest";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { parseScopedThreadKey } from "../environment/scoped.ts";
import { threadPullRequestKeyOf, visibleThreadPullRequests } from "../threadPullRequests.ts";
import { isIndefiniteSnooze } from "./threadSettled.ts";
import { isChildrenSnooze } from "./threadTree.ts";

const SeenPullRequest = Schema.Struct({
  number: Schema.Number,
  review: Schema.NullOr(PullRequestReviewDecision),
  checks: Schema.NullOr(PullRequestChecksState),
  conflicting: Schema.Boolean,
  /** How much the code changes that the checks are for. The host doesn't say which commit it is. */
  size: Schema.optionalKey(Schema.String),
});
type SeenPullRequest = typeof SeenPullRequest.Type;

const SeenPullRequests = Schema.Record(Schema.String, SeenPullRequest);
export type SeenPullRequests = typeof SeenPullRequests.Type;

const PullRequestWait = Schema.Struct({
  /** The open pull requests as last seen, by `threadPullRequestKeyOf`. A difference wakes the thread. */
  pullRequests: SeenPullRequests,
  /** The shell this was seen in, or the snooze itself: another window's shell can still be behind it. */
  sequence: Schema.Number,
});
export type PullRequestWait = typeof PullRequestWait.Type;

/** Indefinite snoozes that end once a pull request changes, by the sleeping thread's scoped key. */
export const PullRequestWaits = Schema.Record(Schema.String, PullRequestWait);
export type PullRequestWaits = typeof PullRequestWaits.Type;

/** What can wake a thread, the most important first. */
const PullRequestChange = Schema.Literals([
  "merged",
  "closed",
  "changes-requested",
  "conflicting",
  "checks-failed",
  "approved",
  "checks-passed",
  "unlinked",
]);
export type PullRequestChange = typeof PullRequestChange.Type;

const PullRequestNews = Schema.Struct({
  number: Schema.Number,
  change: PullRequestChange,
  /** On the server's clock and after the last visit, so that opening the thread ends it. */
  at: Schema.String,
  /** The wake's sequence: until the shell has it, the thread still looks asleep. */
  sequence: Schema.Number,
});
export type PullRequestNews = typeof PullRequestNews.Type;

/** Why threads woke, by their scoped key, until they are opened. */
export const PullRequestNewsByThread = Schema.Record(Schema.String, PullRequestNews);
export type PullRequestNewsByThread = typeof PullRequestNewsByThread.Type;

type LinkedThread = { readonly pullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined };

const readLinks = (thread: LinkedThread) =>
  visibleThreadPullRequests(thread.pullRequests ?? []).flatMap((link) =>
    link.snapshot ? [{ key: threadPullRequestKeyOf(link), link, snapshot: link.snapshot }] : [],
  );

/** What a host leaves out, or can't tell right now, stays as it was. */
const see = (
  number: number,
  snapshot: ThreadPullRequestSnapshot,
  before?: SeenPullRequest,
): SeenPullRequest => {
  const { additions, deletions, changedFiles } = snapshot;
  // A push shows before its checks do.
  const size =
    additions === undefined || snapshot.checksState == null
      ? before?.size
      : [additions, deletions, changedFiles].join();
  return {
    number,
    review:
      snapshot.reviewDecision === undefined ? (before?.review ?? null) : snapshot.reviewDecision,
    checks: snapshot.checksState ?? before?.checks ?? null,
    conflicting:
      snapshot.mergeability === undefined || snapshot.mergeability === "unknown"
        ? (before?.conflicting ?? false)
        : snapshot.mergeability === "conflicting",
    ...(size === undefined ? {} : { size }),
  };
};

/** The thread's open pull requests as they are now. Empty when it has none to wait for. */
export const seeOpenPullRequests = (thread: LinkedThread): SeenPullRequests =>
  Object.fromEntries(
    readLinks(thread).flatMap(({ key, link, snapshot }) =>
      snapshot.state === "open" ? [[key, see(link.number, snapshot)]] : [],
    ),
  );

function changesBetween(
  before: SeenPullRequest,
  after: SeenPullRequest,
  state: PullRequestState,
): ReadonlyArray<PullRequestChange> {
  if (state !== "open") return [state];
  const changes: PullRequestChange[] = [];
  if (after.review !== before.review) {
    if (after.review === "changes-requested") changes.push("changes-requested");
    if (after.review === "approved") changes.push("approved");
  }
  if (after.conflicting && !before.conflicting) changes.push("conflicting");
  const isPushed = before.size !== undefined && after.size !== before.size;
  if (after.checks !== before.checks || isPushed) {
    if (after.checks === "failing") changes.push("checks-failed");
    if (after.checks === "passing") changes.push("checks-passed");
  }
  return changes;
}

type Judgement =
  | {
      readonly action: "wake";
      readonly news: Omit<PullRequestNews, "sequence"> | null;
      /** Its last open pull request was merged or closed, which can make the server settle it. */
      readonly canSettle: boolean;
    }
  /** Nothing to wake for, but later changes count from here: checks that run again, a new link. */
  | { readonly action: "see"; readonly pullRequests: SeenPullRequests };

function judge(before: SeenPullRequests, thread: OrchestrationV2ThreadShell): Judgement {
  const links = new Map(
    visibleThreadPullRequests(thread.pullRequests ?? []).map((link) => [
      threadPullRequestKeyOf(link),
      link,
    ]),
  );
  const after: Record<string, SeenPullRequest> = { ...seeOpenPullRequests(thread) };
  const news: Array<{ number: number; change: PullRequestChange; at: string }> = [];
  const updatedAt = DateTime.formatIso(thread.updatedAt);
  for (const [key, seen] of Object.entries(before)) {
    const link = links.get(key);
    if (!link) {
      news.push({ number: seen.number, change: "unlinked", at: updatedAt });
      continue;
    }
    const { snapshot } = link;
    const now = snapshot ? see(seen.number, snapshot, seen) : seen;
    if (snapshot === null || snapshot.state === "open") after[key] = now;
    for (const change of snapshot ? changesBetween(seen, now, snapshot.state) : []) {
      news.push({ number: seen.number, change, at: snapshot!.syncedAt });
    }
  }
  // One the server has not read yet may be open.
  const isUnread = [...links.values()].some(({ snapshot }) => snapshot === null);
  const isWaiting = isUnread || Object.keys(after).length > 0;
  const rank = PullRequestChange.literals;
  const [first] = news
    // One link less is no news while the thread waits for another pull request.
    .filter(({ change }) => change !== "unlinked" || !isWaiting)
    .sort((a, b) => rank.indexOf(a.change) - rank.indexOf(b.change));
  if (!first && isWaiting) return { action: "see", pullRequests: after };
  const visitedAt = thread.lastVisitedAt ? DateTime.toEpochMillis(thread.lastVisitedAt) + 1 : 0;
  const at = Math.max(
    DateTime.toEpochMillis(DateTime.makeUnsafe(first?.at ?? updatedAt)),
    visitedAt,
  );
  return {
    action: "wake",
    canSettle: !isWaiting && (first?.change === "merged" || first?.change === "closed"),
    news: first ? { ...first, at: DateTime.formatIso(DateTime.makeUnsafe(at)) } : null,
  };
}

const isSameSight = (a: SeenPullRequests, b: SeenPullRequests) => {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => {
      const [left, right] = [a[key]!, b[key]];
      return (
        right !== undefined &&
        left.review === right.review &&
        left.checks === right.checks &&
        left.conflicting === right.conflicting &&
        left.size === right.size
      );
    })
  );
};

type PullRequestWaitUpdate = {
  readonly key: string;
  readonly thread: ScopedThreadRef;
  readonly wait: PullRequestWait;
} & (
  | Extract<Judgement, { action: "wake" }>
  | { readonly action: "see"; readonly next: PullRequestWait }
  | { readonly action: "forget" }
);

/**
 * What the live shells change about the waits. One whose thread this device is still changing is
 * left alone: its row is old, and a wake would undo a settle.
 */
export function pullRequestWaitUpdates(
  waits: PullRequestWaits,
  readShell: (environmentId: EnvironmentId) => OrchestrationV2ShellSnapshot | null,
  isChanging: (thread: ScopedThreadRef) => boolean,
): ReadonlyArray<PullRequestWaitUpdate> {
  return Object.entries(waits).flatMap(([key, wait]): ReadonlyArray<PullRequestWaitUpdate> => {
    const thread = parseScopedThreadKey(key);
    const shell = thread && readShell(thread.environmentId);
    if (!shell || shell.snapshotSequence < wait.sequence || isChanging(thread)) return [];
    const row = shell.threads.find(({ id }) => id === thread.threadId);
    const snoozedUntil = row?.snoozedUntil && DateTime.formatIso(row.snoozedUntil);
    if (!snoozedUntil || !isIndefiniteSnooze(snoozedUntil) || isChildrenSnooze(snoozedUntil)) {
      return [{ action: "forget", key, thread, wait }];
    }
    // The server always lists the links. At the start of the app the rows come before them.
    if (row.pullRequests === undefined) return [];
    const judgement = judge(wait.pullRequests, row);
    if (judgement.action === "wake") return [{ ...judgement, key, thread, wait }];
    if (isSameSight(wait.pullRequests, judgement.pullRequests)) return [];
    const next: PullRequestWait = {
      pullRequests: judgement.pullRequests,
      sequence: shell.snapshotSequence,
    };
    return [{ action: "see", key, thread, wait, next }];
  });
}

/** The threads whose news is over: opened or given a turn since, or no longer awake in the list. */
export const seenPullRequestNews = (
  newsByThread: PullRequestNewsByThread,
  readShell: (environmentId: EnvironmentId) => OrchestrationV2ShellSnapshot | null,
): ReadonlyArray<string> =>
  Object.entries(newsByThread).flatMap(([key, news]) => {
    const thread = parseScopedThreadKey(key);
    const shell = thread && readShell(thread.environmentId);
    if (!shell || shell.snapshotSequence < news.sequence) return [];
    const row = shell.threads.find(({ id }) => id === thread.threadId);
    const newsAt = DateTime.toEpochMillis(DateTime.makeUnsafe(news.at));
    const isShown =
      row &&
      row.settledOverride !== "settled" &&
      row.snoozedUntil == null &&
      ![row.lastVisitedAt, row.latestRunRequestedAt].some(
        (at) => at && DateTime.toEpochMillis(at) >= newsAt,
      );
    return isShown ? [] : [key];
  });
