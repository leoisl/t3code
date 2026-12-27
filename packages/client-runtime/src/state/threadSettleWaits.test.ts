import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { scopedThreadKey, scopeThreadRef } from "../environment/scoped.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { v2Now, v2ShellSnapshot, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import {
  endedSettleWaits,
  settleWaitPresets,
  type SettleWaits,
  settleWaitsWithoutEnvironment,
} from "./threadSettleWaits.ts";
import { CHILDREN_SNOOZE_UNTIL } from "./threadTree.ts";

const HERE = EnvironmentId.make("here");
const THERE = EnvironmentId.make("there");
const AWAY = EnvironmentId.make("away");

const ref = (id: string, environmentId = HERE) => scopeThreadRef(environmentId, ThreadId.make(id));
const key = (id: string) => scopedThreadKey(ref(id));
const waitOn = (id: string, environmentId = HERE) => ({
  blocker: ref(id, environmentId),
  blockerTitleSnapshot: id,
  sequence: 5,
});

describe("settleWaitPresets", () => {
  const group = { id: "group", name: "Group" };

  function shell(id: string, overrides: Partial<EnvironmentThreadShell> = {}) {
    const thread: Partial<EnvironmentThreadShell> = {
      id: ThreadId.make(id),
      environmentId: HERE,
      projectId: ProjectId.make("project"),
      title: id,
      updatedAt: "2026-04-10T00:00:00.000Z",
      archivedAt: null,
      settledOverride: null,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: ThreadId.make(id),
      },
      ...overrides,
    };
    return thread as EnvironmentThreadShell;
  }

  const offered = (candidates: ReadonlyArray<EnvironmentThreadShell>, waits: SettleWaits = {}) =>
    settleWaitPresets(shell("a", { group }), candidates, waits, new Set([HERE, THERE])).map(
      (preset) => preset.label,
    );

  it("offers open threads of the group, then of the project, newest first", () => {
    const newer = "2026-04-11T00:00:00.000Z";
    const elsewhere = ProjectId.make("elsewhere");
    expect(
      offered([
        shell("project-old"),
        shell("project-new", { updatedAt: newer }),
        shell("group-old", { group }),
        shell("group-new", { group, updatedAt: newer, environmentId: THERE, projectId: elsewhere }),
        shell("a", { group }),
        shell("settled", { group, settledOverride: "settled" }),
        shell("archived", { group, archivedAt: newer }),
        shell("disconnected", { group, environmentId: AWAY }),
        shell("other-project", { projectId: elsewhere }),
        shell("other-group", { projectId: elsewhere, group: { id: "other", name: "Group" } }),
      ]),
    ).toEqual(["group-new", "group-old", "project-new", "project-old"]);
    // Without a group, only the project's threads.
    const other = shell("other", { projectId: elsewhere });
    expect(settleWaitPresets(shell("a"), [shell("b"), other], {}, new Set([HERE]))).toMatchObject([
      {
        snoozedUntil: INDEFINITE_SNOOZE_UNTIL,
        wait: { blocker: ref("b"), blockerTitleSnapshot: "b" },
      },
    ]);
  });

  it("offers at most 12 threads and keeps the group's", () => {
    const labels = offered([
      ...Array.from({ length: 15 }, (_, index) => shell(`project-${index}`)),
      shell("grouped", { group, updatedAt: "2026-04-01T00:00:00.000Z" }),
    ]);
    expect(labels).toHaveLength(12);
    expect(labels[0]).toBe("grouped");
  });

  it("leaves out threads that wait on this one, directly or through others", () => {
    const waits = {
      [key("direct")]: waitOn("a"),
      [key("through")]: waitOn("direct"),
      [key("loop")]: waitOn("loop-back"),
      [key("loop-back")]: waitOn("loop"),
      [key("unrelated")]: waitOn("free"),
    };
    expect(
      offered(
        ["direct", "through", "loop", "unrelated", "free"].map((id) => shell(id)),
        waits,
      ),
    ).toEqual(["unrelated", "loop", "free"]);
  });

  it("BUG HUNT: does not offer a child its own sleeping parent, which waits for the child", () => {
    const parent = shell("parent", {
      group,
      snoozedUntil: CHILDREN_SNOOZE_UNTIL,
      snoozedAt: "2026-04-11T00:00:00.000Z",
    });
    expect(offered([parent])).toEqual([]);
  });
});

describe("endedSettleWaits", () => {
  type Row = Partial<OrchestrationV2ThreadShell>;
  const asleep: Row = { snoozedUntil: DateTime.makeUnsafe(INDEFINITE_SNOOZE_UNTIL) };
  const settled: Row = { settledOverride: "settled" };

  const snapshot = (id: string, row: Row | undefined, snapshotSequence: number) => ({
    ...v2ShellSnapshot,
    snapshotSequence,
    threads: row === undefined ? [] : [{ ...v2ThreadShell, ...row, id: ThreadId.make(id) }],
  });

  /** Whether the thread is woken, for each wait that ends. */
  const ended = (input: {
    readonly thread?: Row | undefined;
    readonly blocker?: Row | undefined;
    readonly sequence?: number;
    readonly offline?: EnvironmentId;
    readonly changing?: string;
  }) => {
    const rows = { thread: asleep, blocker: {}, ...input };
    return endedSettleWaits(
      { [key("a")]: waitOn("b", THERE) },
      (environmentId) => {
        if (environmentId === input.offline) return null;
        return environmentId === HERE
          ? snapshot("a", rows.thread, input.sequence ?? 5)
          : snapshot("b", rows.blocker, 0);
      },
      ({ threadId }) => threadId === input.changing,
    ).map(({ wake }) => wake);
  };

  it.each([
    ["settles", { blocker: settled }],
    ["is archived, deleted or left out as long settled", { blocker: undefined }],
    ["moves to another machine", { blocker: { handoff: { state: "departed" } as Row["handoff"] } }],
  ] satisfies ReadonlyArray<[string, Parameters<typeof ended>[0]]>)(
    "wakes the thread when its blocker %s",
    (_, input) => {
      expect(ended(input)).toEqual([true]);
    },
  );

  it.each([
    ["was woken", { snoozedUntil: null }],
    ["was given a wake time", { snoozedUntil: DateTime.add(v2Now, { hours: 1 }) }],
    ["was settled, archived or deleted", undefined],
  ] satisfies ReadonlyArray<[string, Row | undefined]>)(
    "ends the wait without a wake when the thread %s, even if its blocker settled",
    (_, thread) => {
      expect(ended({ thread, blocker: settled })).toEqual([false]);
    },
  );

  it.each([
    ["the blocker is open", {}],
    ["the blocker was un-settled", { blocker: { settledOverride: "active" } }],
    ["the blocker's machine is offline", { blocker: undefined, offline: THERE }],
    ["the thread's machine is offline", { thread: undefined, offline: HERE }],
    ["the shell is older than the snooze", { thread: { snoozedUntil: null }, sequence: 4 }],
    ["the snooze is still on this device", { thread: { snoozedUntil: null }, changing: "a" }],
    ["a settle of the thread is still on this device", { blocker: settled, changing: "a" }],
  ] satisfies ReadonlyArray<[string, Parameters<typeof ended>[0]]>)(
    "keeps waiting while %s",
    (_, input) => {
      expect(ended(input)).toEqual([]);
    },
  );

  it("BUG HUNT: leaves a thread asleep that by now sleeps for its children", () => {
    const thread: Row = { snoozedUntil: DateTime.makeUnsafe(CHILDREN_SNOOZE_UNTIL) };
    expect(ended({ thread, blocker: settled })).toEqual([false]);
  });
});

describe("BUG HUNT: settleWaitsWithoutEnvironment", () => {
  it("keeps the wait of a thread on the removed machine, for when it is added again", () => {
    const waits = { [key("a")]: waitOn("b") };
    expect(settleWaitsWithoutEnvironment(waits, HERE)).toEqual(waits);
  });
});
