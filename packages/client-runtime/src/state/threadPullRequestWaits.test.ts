import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import type {
  ThreadPullRequestLink,
  ThreadPullRequestSnapshot,
} from "@t3tools/contracts/threadPullRequest";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { scopedThreadKey, scopeThreadRef } from "../environment/scoped.ts";
import { v2Now, v2ShellSnapshot, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import { CHILDREN_SNOOZE_UNTIL } from "./threadTree.ts";
import {
  pullRequestWaitUpdates,
  seenPullRequestNews,
  seeOpenPullRequests,
} from "./threadPullRequestWaits.ts";

const HERE = EnvironmentId.make("here");
const threadId = ThreadId.make("thread");
const key = scopedThreadKey(scopeThreadRef(HERE, threadId));
const SYNCED_AT = "2030-01-01T00:00:00.000Z";

type Snapshot = Partial<ThreadPullRequestSnapshot>;
type Row = Partial<OrchestrationV2ThreadShell>;

const link = (
  number: number,
  snapshot: Snapshot | null = {},
  overrides: Partial<ThreadPullRequestLink> = {},
): ThreadPullRequestLink => ({
  host: "github.com",
  repository: "acme/app",
  number,
  url: `https://github.com/acme/app/pull/${number}`,
  source: "manual",
  linkedAt: "2026-01-01T00:00:00.000Z",
  snapshot: snapshot && {
    state: "open",
    title: "Add things",
    headBranch: "feature",
    baseBranch: "main",
    isDraft: false,
    updatedAt: null,
    syncedAt: SYNCED_AT,
    reviewDecision: "review-required",
    checksState: "pending",
    mergeability: "mergeable",
    ...snapshot,
  },
  stack: null,
  ...overrides,
});

const shell = (row: Row | null, snapshotSequence: number) => ({
  ...v2ShellSnapshot,
  snapshotSequence,
  threads: row ? [{ ...v2ThreadShell, ...row, id: threadId }] : [],
});

const asleep: Row = { snoozedUntil: DateTime.makeUnsafe(INDEFINITE_SNOOZE_UNTIL) };

/** What each shell after the snooze does to the wait, until the thread wakes. */
function follow(
  before: ReadonlyArray<ThreadPullRequestLink>,
  ...after: ReadonlyArray<ReadonlyArray<ThreadPullRequestLink>>
) {
  let wait = { pullRequests: seeOpenPullRequests({ pullRequests: before }), sequence: 1 };
  return after.map((pullRequests, index) => {
    const [update] = pullRequestWaitUpdates(
      { [key]: wait },
      () => shell({ ...asleep, pullRequests }, index + 2),
      () => false,
    );
    if (update?.action === "see") wait = update.next;
    if (update?.action !== "wake") return "asleep";
    return update.news ? `#${update.news.number} ${update.news.change}` : "awake";
  });
}

describe("pullRequestWaitUpdates", () => {
  it.each([
    ["an approval", {}, { reviewDecision: "approved" }, "#1 approved"],
    ["requested changes", {}, { reviewDecision: "changes-requested" }, "#1 changes-requested"],
    ["failed checks", {}, { checksState: "failing" }, "#1 checks-failed"],
    ["passed checks", {}, { checksState: "passing" }, "#1 checks-passed"],
    [
      "checks that passed at last while the app was closed",
      { checksState: "failing" },
      { checksState: "passing" },
      "#1 checks-passed",
    ],
    ["a conflict", {}, { mergeability: "conflicting" }, "#1 conflicting"],
    ["a merge", {}, { state: "merged" }, "#1 merged"],
    ["a close", {}, { state: "closed" }, "#1 closed"],
    [
      "the most important of several changes",
      {},
      { checksState: "passing", reviewDecision: "changes-requested", mergeability: "conflicting" },
      "#1 changes-requested",
    ],
    ["a new title", {}, { title: "Renamed", updatedAt: SYNCED_AT }, "asleep"],
    ["a dismissed approval", { reviewDecision: "approved" }, {}, "asleep"],
    [
      "nothing new",
      { reviewDecision: "approved", checksState: "failing", mergeability: "conflicting" },
      { reviewDecision: "approved", checksState: "failing", mergeability: "conflicting" },
      "asleep",
    ],
  ] satisfies ReadonlyArray<[string, Snapshot, Snapshot, string]>)(
    "judges %s",
    (_, before, after, expected) => {
      expect(follow([link(1, before)], [link(1, after)])).toEqual([expected]);
    },
  );

  it("wakes for checks that run again after they had failed", () => {
    const failing = [link(1, { checksState: "failing" })];
    expect(follow(failing, [link(1)], failing)).toEqual(["asleep", "#1 checks-failed"]);
  });

  it("sleeps on while the host can't tell the checks or the mergeability", () => {
    const known = [link(1, { checksState: "failing", mergeability: "conflicting" })];
    const unknown = [link(1, { checksState: null, mergeability: "unknown" })];
    expect(follow(known, unknown, known)).toEqual(["asleep", "asleep"]);
  });

  it("waits for each open pull request, also one linked later", () => {
    const other = link(2, { state: "closed" });
    expect(
      follow(
        [link(1), other],
        [link(1), other],
        [link(1), other, link(3)],
        [link(1), other, link(3, { checksState: "failing" })],
      ),
    ).toEqual(["asleep", "asleep", "#3 checks-failed"]);
  });

  it("sleeps on when its pull request is replaced by one the server has not read yet", () => {
    expect(follow([link(1)], [link(2, null)], [link(2, { state: "closed" })])).toEqual([
      "asleep",
      "awake",
    ]);
  });

  it("wakes once the last link is removed", () => {
    const dismissed = link(2, {}, { source: "stack-dismissed" });
    expect(follow([link(1), link(2)], [link(2)], [dismissed])).toEqual(["asleep", "#2 unlinked"]);
    // Merged between the menu and the click.
    expect(follow([link(1, { state: "merged" })], [link(1, { state: "merged" })])).toEqual([
      "awake",
    ]);
  });

  const approved = [link(1, { reviewDecision: "approved" })];
  it.each<
    [
      string,
      Row | null,
      string | undefined,
      { changing?: boolean; sequence?: number; offline?: boolean }?,
    ]
  >([
    ["was woken", { snoozedUntil: null }, "forget"],
    ["was given a wake time", { snoozedUntil: DateTime.add(v2Now, { hours: 1 }) }, "forget"],
    [
      "sleeps for its children",
      { snoozedUntil: DateTime.makeUnsafe(CHILDREN_SNOOZE_UNTIL) },
      "forget",
    ],
    ["was settled, archived or deleted", null, "forget"],
    ["is still changed by this device", asleep, undefined, { changing: true }],
    ["has a shell older than the snooze", { snoozedUntil: null }, undefined, { sequence: 4 }],
    ["is on a machine that is offline", asleep, undefined, { offline: true }],
  ])("wakes no thread that %s", (_, row, expected, state = {}) => {
    const [update] = pullRequestWaitUpdates(
      { [key]: { pullRequests: seeOpenPullRequests({ pullRequests: [link(1)] }), sequence: 5 } },
      () =>
        state.offline
          ? null
          : shell(row && { pullRequests: approved, ...row }, state.sequence ?? 5),
      () => state.changing === true,
    );
    expect(update?.action).toBe(expected);
  });
});

describe("seenPullRequestNews", () => {
  const wake = (lastVisitedAt: string) => {
    const row: Row = {
      ...asleep,
      pullRequests: [link(1, { state: "merged" })],
      lastVisitedAt: DateTime.makeUnsafe(lastVisitedAt),
    };
    const [update] = pullRequestWaitUpdates(
      { [key]: { pullRequests: seeOpenPullRequests({ pullRequests: [link(1)] }), sequence: 1 } },
      () => shell(row, 2),
      () => false,
    );
    if (update?.action !== "wake" || !update.news) throw new Error("Expected news");
    return { row, news: { [key]: { ...update.news, sequence: 3 } } };
  };

  it.each(["2029-01-01T00:00:00.000Z", "2031-01-01T00:00:00.000Z"])(
    "keeps the news of a thread last opened at %s until it is opened again",
    (visitedAt) => {
      const { row, news } = wake(visitedAt);
      const seen = (changes: Row, sequence = 3) =>
        seenPullRequestNews(news, () => shell({ ...row, ...changes }, sequence));
      // The shell does not have the wake yet.
      expect(seen({}, 2)).toEqual([]);
      expect(seen({ snoozedUntil: null })).toEqual([]);
      const opened = DateTime.makeUnsafe("2032-01-01T00:00:00.000Z");
      expect(seen({ snoozedUntil: null, lastVisitedAt: opened })).toEqual([key]);
      expect(seen({ snoozedUntil: null, settledOverride: "settled" })).toEqual([key]);
    },
  );
});

describe("BUG HUNT: checks that ran again between two reads", () => {
  it.each(["passing", "failing"] as const)("wakes when they are %s again", (checksState) => {
    const before = [link(1, { checksState, updatedAt: "2030-01-01T00:00:00.000Z" })];
    // The agent pushed, CI ran for three minutes, and the server read the pull request after that.
    const after = [
      link(1, {
        checksState,
        updatedAt: "2030-01-01T00:10:00.000Z",
        syncedAt: "2030-01-01T00:14:00.000Z",
      }),
    ];
    expect(follow(before, after)[0]).toMatch(/^#1 checks/);
  });
});

describe("BUG HUNT: news of a pull request after the user replied from the card", () => {
  it("is over once the thread has a newer turn", () => {
    const news = { number: 1, change: "checks-failed" as const, at: SYNCED_AT, sequence: 1 };
    const row: Row = {
      snoozedUntil: null,
      lastVisitedAt: null,
      latestRunRequestedAt: DateTime.makeUnsafe("2030-01-01T00:05:00.000Z"),
      latestRunCompletedAt: DateTime.makeUnsafe("2030-01-01T00:06:00.000Z"),
    };
    expect(seenPullRequestNews({ [key]: news }, () => shell(row, 5))).toEqual([key]);
  });
});
