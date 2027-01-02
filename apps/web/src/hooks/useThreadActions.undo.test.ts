import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EMPTY_SHELL_STATE, type EnvironmentShellState } from "@t3tools/client-runtime/state/shell";
import type { OrchestrationV2ShellSnapshot } from "@t3tools/contracts/orchestrationV2";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { archiveNote } from "./threadFollowers";
import { useThreadActions } from "./useThreadActions";
import { readSettleWaits, saveSettleWait } from "../state/settleWaits";
import { startThreadWaits } from "../state/threadWaits";
import { noteParents } from "../state/threadTree";
import { threadEnvironment } from "../state/threads";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { toastManager } from "../components/ui/toast";
import { useThreadUndoNotice } from "./showThreadUndoNotice";
import { announce } from "../lib/announce";

const commands = vi.hoisted(() => ({
  pin: vi.fn(),
  unpin: vi.fn(),
  archive: vi.fn(),
  unarchive: vi.fn(),
  delete: vi.fn(),
  settle: vi.fn(),
  unsettle: vi.fn(),
  snooze: vi.fn(),
  unsnooze: vi.fn(),
  reorderActive: vi.fn(),
}));
const router = vi.hoisted(() => {
  const listeners = new Set<(event: { action: { type: string } }) => void>();
  return {
    navigate: vi.fn(async () => {}),
    state: { location: { href: "/" }, matches: [{ params: {} as Record<string, string> }] },
    history: {
      listeners,
      subscribe: (listener: (event: { action: { type: string } }) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
});
vi.mock("gt-react", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react")>();
  return { ...gt, useMessages: () => gt.mSource };
});
vi.mock("../state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => vi.fn() }));
vi.mock("../state/session", async (original) => ({
  ...(await original<typeof import("../state/session")>()),
  readEnvironmentScope: () => true,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useMemo: (create: () => unknown) => create(),
  useRef: (value: unknown) => ({ current: value }),
}));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => router }));
vi.mock("./useSettings", () => ({ useClientSettings: () => false }));
vi.mock("./useHandleNewThread", () => ({
  useNewThreadHandler: () => async () => {
    router.state.location.href = "/draft/project";
  },
}));
vi.mock("../composerDraftStore", () => ({ useComposerDraftStore: () => vi.fn() }));
vi.mock("../lib/composerDraftUploads", () => ({ releaseComposerDraftUploads: vi.fn() }));
vi.mock("../terminalUiStateStore", () => ({ useTerminalUiStateStore: () => vi.fn() }));
vi.mock("../uiStateStore", () => ({ useUiStateStore: () => vi.fn() }));
vi.mock("../lib/announce", () => ({ announce: vi.fn(), cancelAnnouncement: vi.fn() }));
vi.mock("../lib/archivedThreadsState", () => ({
  refreshArchivedThreadsForEnvironment: vi.fn(),
  readArchivedThreadShell: ({ threadId }: { threadId: string }) => {
    const thread = others.get(threadId);
    return thread?.archivedAt ? thread : null;
  },
  readArchivedThreadShells: () =>
    [...others.values()].filter(({ archivedAt }) => archivedAt !== null),
  readArchivedProject: () => null,
  readArchivedProjects: () => [],
}));
const threadShell = vi.hoisted(() => ({
  title: "Thread",
  pinOrderKey: "a0" as string | null,
  pinnedAt: null as string | null,
  activeOrderKey: null as string | null,
  unsettledAt: null as string | null,
  snoozedUntil: null as string | null,
  projectId: "project",
  environmentId: "undo-env",
  session: null,
}));
// Archived rows have no loaded shell, so deleting one takes the unresolved path.
const shellLoaded = vi.hoisted(() => ({ current: true }));
/** Threads that some tests need besides that one, by id. */
const others = vi.hoisted(
  () => new Map<string, { readonly id: string; readonly archivedAt: string | null }>(),
);
const waitForThreadShell = vi.hoisted(() => vi.fn(async (_ref: unknown) => true));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  readEnvironmentServerConfigLoaded: () => true,
  readThreadShell: ({ threadId }: { threadId: string }) =>
    others.get(threadId) ?? (shellLoaded.current ? { ...threadShell } : null),
  readThreadShells: () => [...others.values()].filter(({ archivedAt }) => archivedAt === null),
  waitForThreadShell,
}));
const liveEnvironments = vi.hoisted(() => ({ current: new Set<string>() }));
vi.mock("../state/shell", async (original) => {
  const actual = await original<typeof import("../state/shell")>();
  const Atom = await import("effect/reactivity/Atom");
  return { ...actual, liveShellEnvironmentIdsAtom: Atom.make(() => liveEnvironments.current) };
});
vi.mock("../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => {
    switch (command) {
      case threadEnvironment.pin:
        return commands.pin;
      case threadEnvironment.unpin:
        return commands.unpin;
      case threadEnvironment.archive:
        return commands.archive;
      case threadEnvironment.unarchive:
        return commands.unarchive;
      case threadEnvironment.delete:
        return commands.delete;
      case threadEnvironment.settle:
        return commands.settle;
      case threadEnvironment.unsettle:
        return commands.unsettle;
      case threadEnvironment.snooze:
        return commands.snooze;
      case threadEnvironment.unsnooze:
        return commands.unsnooze;
      case threadEnvironment.reorderActive:
        return commands.reorderActive;
      default:
        return vi.fn();
    }
  },
}));

const target = {
  environmentId: EnvironmentId.make("undo-env"),
  threadId: ThreadId.make("thread"),
};
function currentUndo() {
  const notice = useThreadUndoNotice.getState().notice;
  expect(notice).not.toBeNull();
  return notice!.undo;
}

beforeEach(() => {
  vi.useFakeTimers();
  liveEnvironments.current = new Set([target.environmentId]);
  for (const command of Object.values(commands)) {
    command.mockReset().mockResolvedValue({ _tag: "Success", value: { sequence: 1 } });
  }
  router.navigate.mockClear();
  router.state.location.href = "/";
  router.state.matches[0]!.params = {};
  threadShell.pinOrderKey = "a0";
  threadShell.pinnedAt = null;
  threadShell.activeOrderKey = null;
  threadShell.unsettledAt = null;
  threadShell.snoozedUntil = null;
  shellLoaded.current = true;
  others.clear();
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("unpin Undo", () => {
  it("restores the original snooze after restoring the pin", async () => {
    threadShell.pinnedAt = "2026-01-01T00:00:00.000Z";
    threadShell.snoozedUntil = "2030-01-01T09:00:00.000Z";
    await useThreadActions().unpinThread(target);
    vi.mocked(announce).mockClear();
    await currentUndo()();
    expect(announce).not.toHaveBeenCalledWith("Pinned 1 thread");
    expect(commands.pin).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, orderKey: "a0" },
    });
    expect(commands.snooze).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, snoozedUntil: threadShell.snoozedUntil },
    });
    expect(commands.pin.mock.invocationCallOrder[0]).toBeLessThan(
      commands.snooze.mock.invocationCallOrder[0]!,
    );
  });
});

describe("archive Undo", () => {
  it.each([{ name: "returns to the thread when archiving left it", leaves: false }])(
    "unarchives and $name",
    async ({ leaves }) => {
      const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
      router.state.matches[0]!.params = {
        environmentId: target.environmentId,
        threadId: target.threadId,
      };
      const actions = useThreadActions();
      await actions.archiveThread(target);
      expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Archived", count: 1 });
      expect(add).not.toHaveBeenCalled();
      // The unarchive reply arrives before the shell stream lists the thread again.
      let listThread!: () => void;
      waitForThreadShell.mockReturnValueOnce(
        new Promise((resolve) => {
          listThread = () => resolve(true);
        }),
      );
      const undone = currentUndo()();
      await vi.advanceTimersByTimeAsync(0);
      expect(commands.unarchive).toHaveBeenCalledExactlyOnceWith({
        environmentId: target.environmentId,
        input: { threadId: target.threadId },
      });
      expect(router.navigate).not.toHaveBeenCalled();
      if (leaves) router.state.location.href = "/settings";
      listThread();
      await undone;
      if (leaves) {
        expect(router.navigate).not.toHaveBeenCalled();
      } else {
        expect(router.navigate).toHaveBeenCalledWith(
          expect.objectContaining({
            to: "/$environmentId/$threadId",
            params: { environmentId: target.environmentId, threadId: target.threadId },
          }),
        );
      }
    },
  );
});

describe("archive navigation", () => {
  it.each([{ type: "REPLACE", destination: "/", expected: "/draft/project" }])(
    "ends at $expected after a $type to $destination while archiving",
    async (route) => {
      router.state.location.href = "/undo-env/thread";
      router.state.matches[0]!.params = {
        environmentId: target.environmentId,
        threadId: target.threadId,
      };
      let finishArchive!: () => void;
      commands.archive.mockReturnValue(
        new Promise((resolve) => {
          finishArchive = () => resolve({ _tag: "Success", value: undefined });
        }),
      );
      const archived = useThreadActions().archiveThread(target);
      router.state.location.href = route.destination;
      for (const listener of router.history.listeners) listener({ action: { type: route.type } });
      finishArchive();
      expect((await archived)._tag).toBe("Success");
      expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Archived" });
      expect(router.state.location.href).toBe(route.expected);
    },
  );
});

describe("delete navigation", () => {
  it.each([{ type: "REPLACE", by: "the app's missing-thread redirect", fallsBack: true }])(
    "falls back: $fallsBack after $by while deleting",
    async ({ type, fallsBack }) => {
      router.state.matches[0]!.params = {
        environmentId: target.environmentId,
        threadId: target.threadId,
      };
      commands.delete.mockImplementation(async () => {
        for (const listener of router.history.listeners) listener({ action: { type } });
        return { _tag: "Success", value: undefined };
      });
      expect((await useThreadActions().deleteThread(target))._tag).toBe("Success");
      expect(router.navigate).toHaveBeenCalledTimes(fallsBack ? 1 : 0);
      expect(router.history.listeners.size).toBe(0);
    },
  );
});

describe("settle and snooze Undo", () => {
  it("re-pins and re-snoozes a thread that settling had cleared", async () => {
    const snoozedUntil = "2030-01-01T09:00:00.000Z";
    threadShell.pinnedAt = "2026-01-01T00:00:00.000Z";
    threadShell.snoozedUntil = snoozedUntil;
    const actions = useThreadActions();
    await actions.settleThread(target);
    await currentUndo()();
    expect(commands.unsettle).toHaveBeenCalledOnce();
    expect(commands.pin).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, orderKey: "a0" },
    });
    expect(commands.snooze).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, snoozedUntil },
    });
  });

  // regression: #12972 the sidebar undo notice must reverse a snooze
  it("wakes the thread from the snooze notice", async () => {
    const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
    const actions = useThreadActions();
    await actions.snoozeThread(target, "2100-01-01T00:00:00.000Z");
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Snoozed", count: 1 });
    expect(add).not.toHaveBeenCalled();
    await currentUndo()();
    expect(commands.unsnooze).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, reason: "user" },
    });
  });

  describe("after rescheduling", () => {
    const previousWake = "2026-04-08T10:00:02.000Z";

    const reschedule = async () => {
      vi.setSystemTime("2026-04-08T10:00:00.000Z");
      threadShell.snoozedUntil = previousWake;
      // The local shell shows the new wake time as soon as the command is sent.
      commands.snooze.mockImplementationOnce(async ({ input }) => {
        threadShell.snoozedUntil = input.snoozedUntil;
        return { _tag: "Success", value: { sequence: 1 } };
      });
      await useThreadActions().snoozeThread(target, "2026-04-08T13:00:00.000Z");
      expect(useThreadUndoNotice.getState().notice).toMatchObject({
        action: "Rescheduled",
        count: 1,
      });
      commands.snooze.mockClear();
    };

    it("restores the previous wake time", async () => {
      await reschedule();
      await currentUndo()();
      expect(commands.unsnooze).not.toHaveBeenCalled();
      expect(commands.snooze).toHaveBeenCalledExactlyOnceWith({
        environmentId: target.environmentId,
        input: { threadId: target.threadId, snoozedUntil: previousWake },
      });
    });

    it("wakes the thread once the previous wake time has passed", async () => {
      await reschedule();
      vi.setSystemTime("2026-04-08T10:00:03.000Z");
      await currentUndo()();
      expect(commands.snooze).not.toHaveBeenCalled();
      expect(commands.unsnooze).toHaveBeenCalledExactlyOnceWith({
        environmentId: target.environmentId,
        input: { threadId: target.threadId, reason: "user" },
      });
    });
  });
});

describe("Undo of a snooze that replaced an earlier wake time", () => {
  const earlierWake = "2100-01-08T00:00:00.000Z";
  const newWake = "2100-01-01T00:00:00.000Z";

  it("restores it, and wakes the selected thread that had none", async () => {
    const awake = { ...target, threadId: ThreadId.make("awake") };
    const { snoozeThread } = useThreadActions();
    threadShell.snoozedUntil = earlierWake;
    const batch = new Set([target, awake].map(scopedThreadKey));
    await snoozeThread(target, newWake, { batch });
    threadShell.snoozedUntil = null;
    await snoozeThread(awake, newWake, { batch });
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Snoozed", count: 2 });

    commands.snooze.mockClear();
    await currentUndo()();
    expect(commands.snooze).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, snoozedUntil: earlierWake },
    });
    expect(commands.unsnooze).toHaveBeenCalledExactlyOnceWith({
      environmentId: awake.environmentId,
      input: { threadId: awake.threadId, reason: "user" },
    });
  });

  it("wakes the thread when the server says the earlier time has passed", async () => {
    const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
    threadShell.snoozedUntil = earlierWake;
    await useThreadActions().snoozeThread(target, newWake);
    commands.snooze.mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(
          new Error(`Thread thread snooze wake time ${earlierWake} is not in the future.`),
        ),
      ),
    );
    await currentUndo()();
    expect(commands.unsnooze).toHaveBeenCalledExactlyOnceWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, reason: "user" },
    });
    expect(add).not.toHaveBeenCalled();
  });
});

describe("Undo with a wait for another thread to settle", () => {
  const waitFor = (id: string) => ({
    blocker: { ...target, threadId: ThreadId.make(id) },
    blockerTitleSnapshot: id,
  });
  const stored = (id: string, sequence: number) => ({
    [scopedThreadKey(target)]: { ...waitFor(id), sequence },
  });
  const sleeper = { ...target, threadId: ThreadId.make("sleeper") };

  beforeEach(() => {
    threadShell.snoozedUntil = INDEFINITE_SNOOZE_UNTIL;
    commands.snooze
      .mockResolvedValueOnce({ _tag: "Success", value: { sequence: 7 } })
      .mockResolvedValueOnce({ _tag: "Success", value: { sequence: 9 } });
    saveSettleWait(target, undefined);
    saveSettleWait(sleeper, undefined);
  });

  it("goes back to the wait that a reschedule replaced", async () => {
    saveSettleWait(target, { ...waitFor("earlier"), sequence: 1 });
    await useThreadActions().snoozeThread(target, INDEFINITE_SNOOZE_UNTIL, {
      wait: waitFor("later"),
    });
    expect(readSettleWaits()).toEqual(stored("later", 7));
    await currentUndo()();
    expect(readSettleWaits()).toEqual(stored("earlier", 9));
  });

  it("keeps the wait while a new time is only queued offline", async () => {
    liveEnvironments.current = new Set();
    saveSettleWait(target, { ...waitFor("earlier"), sequence: 1 });
    await useThreadActions().snoozeThread(target, "2999-01-01T00:00:00.000Z");
    expect(readSettleWaits()).toEqual(stored("earlier", 1));
  });

  it("goes back to the wake time that a wait replaced, and forgets the wait", async () => {
    const earlierWake = "2999-01-01T00:00:00.000Z";
    threadShell.snoozedUntil = earlierWake;
    await useThreadActions().snoozeThread(target, INDEFINITE_SNOOZE_UNTIL, {
      wait: waitFor("later"),
    });
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Rescheduled" });
    await currentUndo()();
    expect(commands.snooze).toHaveBeenLastCalledWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, snoozedUntil: earlierWake },
    });
    expect(readSettleWaits()).toEqual({});
  });

  it("goes back to an indefinite snooze that waited for nothing", async () => {
    await useThreadActions().snoozeThread(target, INDEFINITE_SNOOZE_UNTIL, {
      wait: waitFor("later"),
    });
    await currentUndo()();
    expect(readSettleWaits()).toEqual({});
  });

  it("clears the wait on a plain snooze, and Undo brings it back", async () => {
    saveSettleWait(target, { ...waitFor("earlier"), sequence: 1 });
    await useThreadActions().snoozeThread(target, INDEFINITE_SNOOZE_UNTIL);
    expect(readSettleWaits()).toEqual({});
    await currentUndo()();
    expect(readSettleWaits()).toEqual(stored("earlier", 9));
  });

  it("waits again when archiving the snoozed thread is undone", async () => {
    commands.unarchive.mockResolvedValue({ _tag: "Success", value: { sequence: 7 } });
    saveSettleWait(target, { ...waitFor("earlier"), sequence: 1 });
    await useThreadActions().archiveThread(target);
    // The archived row left the live list, so the watcher forgot the wait.
    saveSettleWait(target, undefined);
    await currentUndo()();
    expect(readSettleWaits()).toEqual(stored("earlier", 7));
  });

  it.each(["settleThread", "archiveThread"] as const)(
    "puts the threads back to sleep that %s woke",
    async (action) => {
      saveSettleWait(sleeper, { ...waitFor("thread"), sequence: 1 });
      threadShell.snoozedUntil = null;
      await useThreadActions()[action](target);
      // The watcher woke it and forgot the wait.
      saveSettleWait(sleeper, undefined);
      await currentUndo()();
      expect(commands.snooze).toHaveBeenCalledExactlyOnceWith({
        environmentId: sleeper.environmentId,
        input: { threadId: sleeper.threadId, snoozedUntil: INDEFINITE_SNOOZE_UNTIL },
      });
      expect(readSettleWaits()).toEqual({
        [scopedThreadKey(sleeper)]: { ...waitFor("thread"), sequence: 7 },
      });
    },
  );

  it("puts a thread back to sleep whose wake is still on its way", async () => {
    saveSettleWait(sleeper, { ...waitFor("thread"), sequence: 1 });
    threadShell.snoozedUntil = null;
    const rows = [
      { id: target.threadId, archivedAt: null, settledOverride: "settled" },
      {
        id: sleeper.threadId,
        archivedAt: null,
        settledOverride: null,
        snoozedUntil: DateTime.makeUnsafe(INDEFINITE_SNOOZE_UNTIL),
      },
    ] as unknown as OrchestrationV2ShellSnapshot["threads"];
    const snapshot = {
      schemaVersion: 1 as const,
      snapshotSequence: 1,
      projects: [],
      threads: rows,
      archivedThreads: [],
    };
    const shellAtom = Atom.make<EnvironmentShellState>({
      ...EMPTY_SHELL_STATE,
      status: "live",
      snapshot: Option.some(snapshot),
    });
    const noThreadsAtom = Atom.make<ReadonlySet<ThreadId>>(new Set<ThreadId>());
    const wakes: Array<(reply: { sequence: number }) => void> = [];
    const stop = startThreadWaits(AtomRegistry.make(), () => shellAtom, {
      pendingSyncAtom: () => noThreadsAtom,
      pendingThreadIdsAtom: () => noThreadsAtom,
      unsnooze: {
        label: "unsnooze",
        run: () => Effect.promise(() => new Promise((resolve) => wakes.push(resolve))),
      },
    });
    await useThreadActions().settleThread(target);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(wakes).toHaveLength(1);
    const undone = currentUndo()();
    await vi.advanceTimersByTimeAsync(1_000);
    wakes[0]!({ sequence: 5 });
    await undone;
    stop();
    expect(commands.snooze).toHaveBeenCalledOnce();
    expect(readSettleWaits()).toEqual({
      [scopedThreadKey(sleeper)]: { ...waitFor("thread"), sequence: 7 },
    });
  });

  it("waits again when settling the snoozed thread is undone", async () => {
    saveSettleWait(target, { ...waitFor("earlier"), sequence: 1 });
    await useThreadActions().settleThread(target);
    // Settling ended the snooze, so the watcher forgot the wait.
    saveSettleWait(target, undefined);
    await currentUndo()();
    expect(readSettleWaits()).toEqual(stored("earlier", 7));
  });
});

describe("an action on a thread whose agent started others", () => {
  const { environmentId } = target;
  const ref = (id: string) => ({ environmentId, threadId: ThreadId.make(id) });
  const keyOf = (id: string) => scopedThreadKey(ref(id));
  const [until, earlier] = ["2100-01-01T00:00:00.000Z", "2099-01-01T00:00:00.000Z"];
  const now = "2026-01-01T00:00:00.000Z";
  type Change = Record<string, unknown>;
  const all = ["child", "grandchild", "manager"];

  /** "manager" started "child", which started "grandchild". */
  const family = (changes: Partial<Record<string, Change>> = {}) => {
    for (const id of all)
      others.set(id, {
        ...threadShell,
        id,
        archivedAt: null,
        title: `The ${id}`,
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
        group: null,
        handoff: null,
        runtime: null,
        latestRun: null,
        pendingBackgroundTasks: [],
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        hasActionableProposedPlan: false,
        settledOverride: null,
        settledAt: null,
        ...changes[id],
      } as never);
    noteParents(appAtomRegistry, {} as Parameters<typeof noteParents>[1], {
      [keyOf("child")]: keyOf("manager"),
      [keyOf("grandchild")]: keyOf("child"),
    });
  };
  const each = (change: Change) => Object.fromEntries(all.map((id) => [id, change]));
  const snapshot = () => new Map(others);
  /** The rows in which these fields are set. */
  const which = (field: string, value?: unknown) =>
    all.filter((id) => {
      const row = others.get(id) as unknown as Change;
      return value === undefined ? row[field] != null : row[field] === value;
    });
  const sent = (command: keyof typeof commands) =>
    commands[command].mock.calls.map(([{ input }]) => input.threadId).toSorted();
  const refuse = (message: string) => AsyncResult.failure(Cause.fail(new Error(message)));
  /** What goes along is not waited for. */
  const settled = async (acting: Promise<{ readonly _tag: string }>) => {
    const { _tag } = await acting;
    await vi.advanceTimersByTimeAsync(0);
    return _tag;
  };

  beforeEach(() => {
    for (const thread of [target, ...all.map(ref)]) saveSettleWait(thread, undefined);
    // The list shows a change before the server answers.
    const shows = (command: keyof typeof commands, change: (input: Change) => Change) =>
      commands[command].mockImplementation(({ input }) => {
        others.set(input.threadId, { ...others.get(input.threadId)!, ...change(input) });
        return Promise.resolve({ _tag: "Success", value: { sequence: 1 } });
      });
    shows("snooze", ({ snoozedUntil }) => ({ snoozedUntil }));
    shows("unsnooze", () => ({ snoozedUntil: null }));
    shows("settle", () => ({ settledOverride: "settled", settledAt: now, snoozedUntil: null }));
    shows("unsettle", () => ({ settledOverride: null, settledAt: null }));
    shows("archive", () => ({ archivedAt: now }));
    shows("unarchive", () => ({ archivedAt: null }));
    shows("pin", () => ({ pinnedAt: now, snoozedUntil: null, settledOverride: null }));
  });

  it.each([
    ["snoozes", "Snoozed", "snoozedUntil"],
    ["settles", "Settled", "settledAt"],
    ["archives", "Archived", "archivedAt"],
  ] as const)(
    "%s all of them, and one Undo brings each back as it was",
    async (_, action, field) => {
      family({ child: { snoozedUntil: earlier } });
      const before = snapshot();
      const actions = useThreadActions();
      await settled(
        action === "Snoozed"
          ? actions.snoozeThread(ref("manager"), until)
          : actions[action === "Settled" ? "settleThread" : "archiveThread"](ref("manager")),
      );
      expect(which(field)).toEqual(all);
      expect(useThreadUndoNotice.getState().notice).toMatchObject({ action, count: 3 });
      await currentUndo()();
      expect(snapshot()).toEqual(before);
    },
  );

  it("wakes, reopens and restores what went along", async () => {
    const { unarchiveThread, unsettleThread, unsnoozeThread } = useThreadActions();
    family(each({ snoozedUntil: until }));
    await settled(unsnoozeThread(ref("manager")));
    expect(which("snoozedUntil")).toEqual([]);
    family(each({ settledOverride: "settled", settledAt: now }));
    await settled(unsettleThread(ref("manager")));
    expect(which("settledAt")).toEqual([]);
    family(each({ archivedAt: now }));
    await settled(unarchiveThread(ref("manager")));
    expect(which("archivedAt")).toEqual([]);
  });

  it("brings them back with a pin of the thread itself, but wakes none below one that is awake", async () => {
    const { pinThread } = useThreadActions();
    family(each({ snoozedUntil: until }));
    await settled(pinThread(ref("manager")));
    expect(which("snoozedUntil")).toEqual([]);
    family(each({ settledOverride: "settled", settledAt: now }));
    await settled(pinThread(ref("manager")));
    expect(which("settledOverride")).toEqual([]);
    family({ child: { snoozedUntil: until } });
    await settled(pinThread(ref("manager")));
    expect(which("snoozedUntil")).toEqual(["child"]);
    expect(sent("pin")).toEqual(["manager", "manager", "manager"]);
  });

  it("acts once on each when several of them are picked", async () => {
    family({ grandchild: { snoozedUntil: earlier } });
    const before = snapshot();
    const { snoozeThread } = useThreadActions();
    const batch = new Set([keyOf("manager"), keyOf("child")]);
    await Promise.all(
      ["manager", "child"].map((id) => settled(snoozeThread(ref(id), until, { batch }))),
    );
    expect(sent("snooze")).toEqual(all);
    await currentUndo()();
    expect(snapshot()).toEqual(before);
  });

  it("tells before an archive how many go along", () => {
    family();
    expect(archiveNote(ref("manager"), mSource)).toEqual(["This also archives 2 child threads."]);
    expect(archiveNote(ref("child"), mSource)).toEqual(["This also archives 1 child thread."]);
    expect(archiveNote(ref("grandchild"), mSource)).toEqual([]);
    family({ child: { runtime: { status: "running", activeRunId: "run" } } });
    expect(archiveNote(ref("manager"), mSource)).toEqual(["This also archives 1 child thread."]);
  });

  it.each([
    ["is known to work", { runtime: { status: "running", activeRunId: "run" } }, ["manager"]],
    ["looks idle", {}, all],
  ])(
    "changes none of them when the server refuses the thread itself, which %s",
    async (_, manager, asked) => {
      family({ manager, child: { snoozedUntil: earlier } });
      const before = snapshot();
      const settle = commands.settle.getMockImplementation()!;
      commands.settle.mockImplementation((command) =>
        command.input.threadId === "manager"
          ? Promise.resolve(refuse("The manager is still running."))
          : settle(command),
      );
      expect(await settled(useThreadActions().settleThread(ref("manager")))).toBe("Failure");
      expect(sent("settle")).toEqual(asked);
      expect(snapshot()).toEqual(before);
      expect(useThreadUndoNotice.getState().notice).toBeNull();
    },
  );

  it("changes none of them when the thread itself waits for the user", async () => {
    family({ manager: { hasPendingApprovals: true } });
    expect(await settled(useThreadActions().snoozeThread(ref("manager"), until))).toBe("Failure");
    expect(commands.snooze).not.toHaveBeenCalled();
  });

  it("also takes back what is still under way when Undo is pressed", async () => {
    family();
    const before = snapshot();
    let answer!: () => void;
    const settle = commands.settle.getMockImplementation()!;
    commands.settle.mockImplementation(async (command) => {
      if (command.input.threadId === "child")
        await new Promise<void>((resolve) => (answer = resolve));
      return settle(command);
    });
    await settled(useThreadActions().settleThread(ref("manager")));
    expect(which("settledAt")).toEqual(["grandchild", "manager"]);
    await currentUndo()();
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent("settle")).toEqual(all);
    expect(snapshot()).toEqual(before);
    expect(useThreadUndoNotice.getState().notice).toBeNull();
  });

  it("names the ones that stay, and takes the others along", async () => {
    const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
    const said = () => {
      const { title, description } = add.mock.lastCall![0] as { title: string; description: never };
      return [title, ...renderToStaticMarkup(description).replace(/<.*?>/g, "").split("\n")];
    };
    const { archiveThread, settleThread, snoozeThread } = useThreadActions();
    family({ child: { hasPendingApprovals: true } });
    expect(await settled(snoozeThread(ref("manager"), until))).toBe("Success");
    expect(which("snoozedUntil")).toEqual(["grandchild", "manager"]);
    expect(said()).toEqual([
      "1 child thread stayed as it was",
      "The child: This thread is waiting on you. Respond to the pending request before snoozing it.",
    ]);

    family({ child: { pendingBackgroundTasks: [{ kind: "command", awaited: true }] } });
    await settled(archiveThread(ref("manager")));
    expect(which("archivedAt")).toEqual(["grandchild", "manager"]);
    expect(said()).toEqual([
      "1 child thread stayed as it was",
      "The child: Cannot archive while the provider is active.",
    ]);

    // The server would settle it, and drop a question that it can no longer wait for.
    family({ child: { hasPendingUserInput: true } });
    await settled(settleThread(ref("manager")));
    expect(which("settledAt")).toEqual(["grandchild", "manager"]);
    expect(said()).toEqual([
      "1 child thread stayed as it was",
      "The child: This thread is waiting on you. Respond to the pending request before settling it.",
    ]);

    family();
    const settle = commands.settle.getMockImplementation()!;
    commands.settle.mockImplementation((command) => {
      const { threadId } = command.input;
      return threadId === "manager"
        ? settle(command)
        : Promise.resolve(refuse(`Thread ${threadId} is still running. Stop it before settling.`));
    });
    await settled(settleThread(ref("manager")));
    expect(said()).toEqual([
      "2 child threads stayed as they were",
      "The child is still running. Stop it before settling.",
      "The grandchild is still running. Stop it before settling.",
    ]);
    expect(add).toHaveBeenCalledTimes(4);
  });

  it("wakes them with the thread itself when it sleeps without a time", async () => {
    family();
    const wait = { blocker: target, blockerTitleSnapshot: "The blocker" };
    await settled(
      useThreadActions().snoozeThread(ref("manager"), INDEFINITE_SNOOZE_UNTIL, { wait }),
    );
    const withManager = {
      blocker: ref("manager"),
      blockerTitleSnapshot: "The manager",
      wakesWithBlocker: true,
      sequence: 1,
    };
    expect(readSettleWaits()).toEqual({
      [keyOf("manager")]: { ...wait, sequence: 1 },
      [keyOf("child")]: withManager,
      [keyOf("grandchild")]: withManager,
    });
  });

  it("also wakes one with the thread itself that was picked together with it", async () => {
    family();
    const { snoozeThread } = useThreadActions();
    const batch = new Set([keyOf("manager"), keyOf("grandchild")]);
    for (const id of ["manager", "grandchild"])
      await settled(snoozeThread(ref(id), INDEFINITE_SNOOZE_UNTIL, { batch }));
    expect(readSettleWaits()).toMatchObject({
      [keyOf("child")]: { blocker: ref("manager"), wakesWithBlocker: true },
      [keyOf("grandchild")]: { blocker: ref("manager"), wakesWithBlocker: true },
    });
    expect(readSettleWaits()[keyOf("manager")]).toBeUndefined();
  });

  it("takes them along when it gets another time", async () => {
    family(each({ snoozedUntil: until }));
    await settled(useThreadActions().snoozeThread(ref("manager"), earlier));
    expect(which("snoozedUntil", earlier)).toEqual(all);
  });

  it("leaves the thread that it waits for awake, with all below it", async () => {
    family();
    const wait = { blocker: ref("child"), blockerTitleSnapshot: "The child" };
    await settled(
      useThreadActions().snoozeThread(ref("manager"), INDEFINITE_SNOOZE_UNTIL, { wait }),
    );
    expect(which("snoozedUntil")).toEqual(["manager"]);
  });
});
