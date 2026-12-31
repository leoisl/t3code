import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { CHILDREN_SNOOZE_UNTIL } from "@t3tools/client-runtime/state/thread-tree";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { startWakingOnWork } from "./wakeOnWork";

const environmentId = EnvironmentId.make("local");
const liveIds: ReadonlySet<EnvironmentId> = new Set([environmentId]);
const noThreads: ReadonlySet<ThreadId> = new Set();
const time = (clock: string) => `2026-01-02T${clock}:00.000Z`;
const run = (runId: string, requestedAt: string, startedAt: string | null = requestedAt) => ({
  latestRun: { runId, status: "running", requestedAt, startedAt, completedAt: null },
});
/** Snoozed at ten o'clock until tomorrow, after its work of nine o'clock. */
const row = (changes: object = {}, id = "thread") =>
  ({
    environmentId,
    id: ThreadId.make(id),
    createdAt: "2026-01-01T00:00:00.000Z",
    snoozedAt: time("10:00"),
    snoozedUntil: "2026-01-03T09:00:00.000Z",
    ...run("before", time("09:00")),
    ...changes,
  }) as EnvironmentThreadShell;

function watch(first: EnvironmentThreadShell, { refused = 0, canOperate = true } = {}) {
  const registry = AtomRegistry.make();
  const threadsAtom = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([first]);
  const liveAtom = Atom.make(liveIds);
  const changingAtom = Atom.make(noThreads);
  const queuedAtom = Atom.make(noThreads);
  const woken: Array<string> = [];
  const stop = startWakingOnWork(registry, {
    threadsAtom,
    liveEnvironmentIdsAtom: liveAtom,
    canOperate: () => canOperate,
    threads: {
      pendingSyncAtom: () => queuedAtom,
      pendingThreadIdsAtom: () => changingAtom,
      unsnooze: {
        label: "unsnooze",
        run: (_registry, target) =>
          Effect.suspend(() => {
            woken.push(target.input.threadId);
            return woken.length > refused ? Effect.succeed({ sequence: 2 }) : Effect.interrupt;
          }),
      },
    },
  });
  return {
    woken,
    show: (...threads: ReadonlyArray<EnvironmentThreadShell>) => registry.set(threadsAtom, threads),
    setLive: (isLive: boolean) => registry.set(liveAtom, isLive ? liveIds : new Set()),
    setChanging: (...ids: ReadonlyArray<string>) =>
      registry.set(changingAtom, new Set(ids.map((id) => ThreadId.make(id)))),
    [Symbol.dispose]: stop,
  };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe("startWakingOnWork", () => {
  beforeEach(() => vi.useFakeTimers({ now: Date.parse(time("12:00")) }));
  afterEach(() => vi.useRealTimers());

  it("wakes a snoozed thread once when it takes up new work", async () => {
    using window = watch(row());
    await settle();
    expect(window.woken).toEqual([]);
    window.show(row(run("queued", time("11:00"), null)));
    await settle();
    expect(window.woken).toEqual([]);
    const works = row(run("after", time("11:00")));
    window.show(works);
    await settle();
    // The list can change again before it shows the thread awake.
    window.show({ ...works });
    await settle();
    expect(window.woken).toEqual(["thread"]);
  });

  it("also wakes one that worked and was done while no window was open", async () => {
    const done = { ...run("after", time("11:00")).latestRun, status: "completed" };
    using window = watch(
      row({
        snoozedUntil: INDEFINITE_SNOOZE_UNTIL,
        latestRun: { ...done, completedAt: time("11:05") },
      }),
    );
    await settle();
    expect(window.woken).toEqual(["thread"]);
  });

  it.each([
    [
      "is not snoozed",
      row({ ...run("after", time("11:00")), snoozedAt: null, snoozedUntil: null }),
    ],
    ["has slept long enough", row({ ...run("after", time("11:00")), snoozedUntil: time("11:30") })],
    [
      "sleeps for its children",
      row({ ...run("a", time("11:00")), snoozedUntil: CHILDREN_SNOOZE_UNTIL }),
    ],
    [
      "was only started in a sleeping group",
      row({
        ...run("first", time("10:00")),
        createdAt: time("10:00"),
        snoozedAt: "2026-01-02T09:59:59.500Z",
      }),
    ],
  ])("leaves a thread alone that %s", async (_, thread) => {
    using window = watch(thread);
    await settle();
    expect(window.woken).toEqual([]);
  });

  it("waits for a live list and for the user's own change", async () => {
    using window = watch(row());
    window.setLive(false);
    window.show(row(run("after", time("11:00"))));
    await settle();
    window.setChanging("thread");
    window.setLive(true);
    await settle();
    expect(window.woken).toEqual([]);
    window.setChanging();
    await settle();
    expect(window.woken).toEqual(["thread"]);
  });

  it("tries again half a minute after a failure, and never without the permission", async () => {
    const works = row(run("after", time("11:00")));
    using window = watch(works, { refused: 1 });
    using guest = watch(works, { canOperate: false });
    await vi.advanceTimersByTimeAsync(29_000);
    expect(window.woken).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(window.woken).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([window.woken.length, guest.woken.length]).toEqual([2, 0]);
  });
});
