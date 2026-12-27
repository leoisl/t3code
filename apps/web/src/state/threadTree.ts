import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  type EnvironmentCatalogState,
  enabledEnvironmentIds,
} from "@t3tools/client-runtime/state/connections";
import {
  type EnvironmentThreadShell,
  presentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  type AtomCommandResult,
  isAtomCommandOutcomeUnknown,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentShellState } from "@t3tools/client-runtime/state/shell";
import {
  type ChildRecord,
  childWorkStartedAt,
  isChildrenSnooze,
  isIdleParent,
  mayHaveParent,
  owedSince,
  owedToParent,
  planContinuation,
  ReportedChildren,
  shouldSleepForChildren,
  ThreadParents,
} from "@t3tools/client-runtime/state/thread-tree";
import { doneMessageId, wasToldDone } from "@t3tools/client-runtime/state/stuck-thread";
import type { createThreadTreeCommands } from "@t3tools/client-runtime/state/thread-tree-commands";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { threadReferenceRef } from "@t3tools/client-runtime/thread-origin";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";

const PARENTS_KEY = "t3code:thread-parents:v1";
const SINCE_KEY = "t3code:thread-tree-since:v1";
const REPORTED_KEY = "t3code:thread-tree-reported:v1";
const REMOVED_KEY = "t3code:thread-tree-removed-machines:v1";
const SLEEPS_KEY = "t3code:thread-tree-sleeps:v1";
// The parents this browser put to sleep. It has seen what they wait for.
const OwnSleeps = Schema.Record(Schema.String, Schema.Boolean);
const NO_SLEEPS: typeof OwnSleeps.Type = {};
const NO_PARENTS: ThreadParents = {};
const NO_REPORTS: ReportedChildren = {};
const RemovedMachines = Schema.Array(Schema.String);
const NONE_REMOVED: typeof RemovedMachines.Type = [];
const MAX_ENTRIES = 2_000;
// By environment: the newest thread it had when this feature first saw it.
const Since = Schema.Record(Schema.String, Schema.String);
const NO_SINCE: typeof Since.Type = {};

const MAX_LOOKUPS = 6;
const EVALUATE_DELAY_MS = 250;
const SLEEP_DELAY_MS = 1_500;
// Undo is offered for 5 seconds, in any window or app.
const WAKE_DELAY_MS = 6_000;
const UNDO_POLL_MS = 1_000;
const RETRY_MS = 30_000;
const MAX_SENDS = 3;
const MAX_LOOKUP_FAILURES = 3;

const readParents = () => readLocalStorageValue(PARENTS_KEY, NO_PARENTS, ThreadParents);

export const threadParentsAtom = Atom.make((get) => {
  get.addFinalizer(subscribeLocalStorageKey(PARENTS_KEY, () => get.setSelf(readParents())));
  return readParents();
});

/** What was reported, and since when this feature knows each machine. */
export const childHistoryAtom = Atom.make((get) => {
  const read = () => ({
    since: readLocalStorageValue(SINCE_KEY, NO_SINCE, Since),
    reported: readLocalStorageValue(REPORTED_KEY, NO_REPORTS, ReportedChildren),
  });
  for (const key of [SINCE_KEY, REPORTED_KEY]) {
    get.addFinalizer(subscribeLocalStorageKey(key, () => get.setSelf(read())));
  }
  return read();
});

export const childHistoryOf = (
  history: { readonly since: typeof Since.Type; readonly reported: ReportedChildren },
  child: ScopedThreadRef,
) => ({
  since: history.since[child.environmentId],
  reported: history.reported[scopedThreadKey(child)],
});

const removedMachinesAtom = Atom.make((get) => {
  const read = () => readLocalStorageValue(REMOVED_KEY, NONE_REMOVED, RemovedMachines);
  get.addFinalizer(subscribeLocalStorageKey(REMOVED_KEY, () => get.setSelf(read())));
  return read();
});

/** Only for a machine the user removes. The app itself also drops machines that come back later. */
export function forgetThreadTreeEnvironment(environmentId: EnvironmentId): void {
  writeLocalStorageValue(
    REMOVED_KEY,
    (ids: typeof RemovedMachines.Type) => [...new Set([...ids, environmentId])],
    NONE_REMOVED,
    RemovedMachines,
    { keepRejected: true },
  );
}

const keepNewest = <T>(entries: Record<string, T>) =>
  Object.fromEntries(Object.entries(entries).slice(-MAX_ENTRIES));

const noteReported = (added: ReportedChildren) => {
  if (Object.keys(added).length === 0) return;
  writeLocalStorageValue(
    REPORTED_KEY,
    (reported: ReportedChildren) => {
      const kept = Object.entries(reported).filter(([key]) => !(key in added));
      return keepNewest({ ...Object.fromEntries(kept), ...added });
    },
    NO_REPORTS,
    ReportedChildren,
    { keepRejected: true },
  );
};

interface Dependencies {
  readonly catalogAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly shellStateAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
}

/**
 * Live only once the machine has also said what this device may do there. In the desktop app that
 * comes after the threads, and in a quiet app nothing else would make anyone look again.
 */
export const createAnsweredShellAtom = (
  input: Pick<Dependencies, "shellStateAtom"> & {
    readonly isPermissionKnownAtom: (environmentId: EnvironmentId) => Atom.Atom<boolean>;
  },
) =>
  Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): EnvironmentShellState => {
      const shell = get(input.shellStateAtom(environmentId));
      return shell.status !== "live" || get(input.isPermissionKnownAtom(environmentId))
        ? shell
        : { ...shell, status: "synchronizing" };
    }),
  );

export interface ThreadFamily {
  /** Null while the thread is not loaded. */
  readonly parent: EnvironmentThreadShell | null;
  readonly children: ReadonlyArray<{
    readonly ref: ScopedThreadRef;
    /** Null for a thread its machine no longer lists. */
    readonly row: EnvironmentThreadShell | null;
    readonly isOpen: boolean;
    /** Its machine answers now, or the user removed it. */
    readonly isKnown: boolean;
  }>;
}

const keyOf = (environmentId: EnvironmentId, thread: Pick<OrchestrationV2ThreadShell, "id">) =>
  scopedThreadKey(scopeThreadRef(environmentId, thread.id));

const isOpen = (thread: EnvironmentThreadShell) =>
  thread.archivedAt === null &&
  thread.settledOverride !== "settled" &&
  thread.handoff?.state !== "departed";

// The shells keep the object of a thread that did not change, so most updates present one thread.
const presented = new WeakMap<OrchestrationV2ThreadShell, EnvironmentThreadShell>();
const present = (environmentId: EnvironmentId, thread: OrchestrationV2ThreadShell) => {
  let row = presented.get(thread);
  if (row === undefined) presented.set(thread, (row = presentThreadShell(environmentId, thread)));
  return row;
};

/** Every thread that started others or sleeps for them, by its scoped key. */
export function createThreadFamiliesAtom(input: Dependencies) {
  return Atom.make((get): ReadonlyMap<string, ThreadFamily> => {
    const catalog = get(input.catalogAtom);
    const shells = new Map(
      [...enabledEnvironmentIds(catalog)].map((environmentId) => {
        const { snapshot, status } = get(input.shellStateAtom(environmentId));
        const threads = Option.getOrNull(snapshot)?.threads ?? [];
        return [environmentId, { isLive: status === "live", threads }] as const;
      }),
    );
    const childrenOf = new Map<string, Array<ScopedThreadRef>>();
    for (const [childKey, parentKey] of Object.entries(get(threadParentsAtom))) {
      const child = parentKey === null ? null : parseScopedThreadKey(childKey);
      if (parentKey === null || child === null) continue;
      const siblings = childrenOf.get(parentKey);
      if (siblings) siblings.push(child);
      else childrenOf.set(parentKey, [child]);
    }
    const sleeping = [...shells].flatMap(([environmentId, { threads }]) =>
      threads.flatMap((thread) =>
        thread.snoozedUntil && isChildrenSnooze(DateTime.formatIso(thread.snoozedUntil))
          ? [keyOf(environmentId, thread)]
          : [],
      ),
    );
    if (childrenOf.size === 0 && sleeping.length === 0) return new Map();
    const wanted = new Set([...childrenOf.keys(), ...sleeping]);
    for (const refs of childrenOf.values()) {
      for (const ref of refs) wanted.add(scopedThreadKey(ref));
    }
    const rows = new Map<string, EnvironmentThreadShell>();
    for (const [environmentId, { threads }] of shells) {
      for (const thread of threads) {
        const key = keyOf(environmentId, thread);
        if (wanted.has(key)) rows.set(key, present(environmentId, thread));
      }
    }
    return new Map(
      [...new Set([...childrenOf.keys(), ...sleeping])].map((parentKey) => [
        parentKey,
        {
          parent: rows.get(parentKey) ?? null,
          children: (childrenOf.get(parentKey) ?? []).map((ref) => {
            const row = rows.get(scopedThreadKey(ref)) ?? null;
            const isKnown = catalog.entries.has(ref.environmentId)
              ? shells.get(ref.environmentId)?.isLive === true
              : get(removedMachinesAtom).includes(ref.environmentId);
            return { ref, row, isOpen: row !== null && isOpen(row), isKnown };
          }),
        },
      ]),
    );
  });
}

/**
 * Finds out who started which thread, puts an idle parent to sleep while it has open children, and
 * lets it continue once they are done.
 */
export function startThreadTree(
  registry: AtomRegistry.AtomRegistry,
  input: Dependencies & {
    readonly familiesAtom: ReturnType<typeof createThreadFamiliesAtom>;
    readonly commands: ReturnType<typeof createThreadTreeCommands>;
    /** This device is changing the thread, so its row is old. */
    readonly isChanging: (thread: ScopedThreadRef) => boolean;
    readonly canOperate: (environmentId: EnvironmentId) => boolean;
  },
): () => void {
  const { commands, familiesAtom } = input;
  const nowIso = () => new Date().toISOString();

  const readShell = (environmentId: EnvironmentId) => {
    const shell = registry.get(input.shellStateAtom(environmentId));
    return shell.status === "live" ? Option.getOrNull(shell.snapshot) : null;
  };

  const readSince = () => {
    const { since } = registry.get(childHistoryAtom);
    const added = [...enabledEnvironmentIds(registry.get(input.catalogAtom))].flatMap((id) => {
      const shell = since[id] === undefined ? readShell(id) : null;
      if (!shell) return [];
      const newest = Math.max(
        0,
        ...shell.threads.map((thread) => DateTime.toEpochMillis(thread.createdAt)),
      );
      return [[id, new Date(newest).toISOString()]];
    });
    if (added.length === 0) return since;
    const next = { ...Object.fromEntries(added), ...since };
    writeLocalStorageValue(SINCE_KEY, next, NO_SINCE, Since, { keepRejected: true });
    return next;
  };

  // Lookups. The answers are stored together, because every write is read by the whole sidebar.
  const lookingUp = new Set<string>();
  const lookupFailures = new Map<string, { readonly count: number; readonly at: number }>();
  let found: Record<string, string | null> = {};
  const saveFound = () => {
    if (Object.keys(found).length === 0) return;
    const added = found;
    found = {};
    writeLocalStorageValue(
      PARENTS_KEY,
      (parents: ThreadParents) => keepNewest({ ...parents, ...added }),
      NO_PARENTS,
      ThreadParents,
      { keepRejected: true },
    );
  };
  /**
   * Starts the lookups that are due. `pending` ones answer soon, and `inDoubt` is what may take
   * until a machine is back.
   */
  const lookUpParents = (since: typeof Since.Type) => {
    const parents = registry.get(threadParentsAtom);
    let pending = lookingUp.size > 0 || Object.keys(found).length > 0;
    let inDoubt = false;
    // A browser that is new to a sleeping parent also needs the children that are done.
    const hasSleepingParent = [...registry.get(familiesAtom).values()].some(({ parent }) =>
      isChildrenSnooze(parent?.snoozedUntil),
    );
    for (const environmentId of enabledEnvironmentIds(registry.get(input.catalogAtom))) {
      const shell = readShell(environmentId);
      // Never seen, so it can have children nobody here knows of.
      if (shell === null && since[environmentId] === undefined) inDoubt = true;
      for (const thread of shell?.threads ?? []) {
        const key = keyOf(environmentId, thread);
        if (parents[key] !== undefined || key in found || !mayHaveParent(thread)) continue;
        // Older settled children have nothing left to show or to wait for.
        if (
          !hasSleepingParent &&
          thread.settledOverride === "settled" &&
          DateTime.formatIso(thread.createdAt) <= (since[environmentId] ?? "")
        )
          continue;
        const failure = lookupFailures.get(key);
        if (failure && failure.count >= MAX_LOOKUP_FAILURES) inDoubt = true;
        else pending = true;
        if (lookingUp.size >= MAX_LOOKUPS) return { pending, inDoubt };
        if (lookingUp.has(key) || (failure && Date.now() - failure.at < RETRY_MS)) continue;
        lookingUp.add(key);
        void runAtomCommand(
          registry,
          commands.read,
          { environmentId, input: thread.id },
          { reportFailure: false },
        ).then((result) => {
          lookingUp.delete(key);
          if (result._tag === "Success") {
            const launcher = result.value?.launchedFrom;
            found[key] = launcher
              ? scopedThreadKey(threadReferenceRef(launcher, environmentId))
              : null;
          } else lookupFailures.set(key, { count: (failure?.count ?? 0) + 1, at: Date.now() });
          evaluate();
          if (lookingUp.size === 0) saveFound();
        });
      }
    }
    return { pending, inDoubt };
  };

  type Plan = { readonly kind: "sleep" | "wake"; readonly id: string; readonly delay: number };
  const childrenWithHistory = (family: ThreadFamily) => {
    const history = registry.get(childHistoryAtom);
    return family.children.flatMap(({ ref, row }) =>
      row === null ? [] : [{ ...row, ref, ...childHistoryOf(history, ref) }],
    );
  };
  const joinedSleepingGroup = (thread: EnvironmentThreadShell) =>
    [...registry.get(familiesAtom).values()].some(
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
  const planFor = (
    parentKey: string,
    family: ThreadFamily,
    { pending, inDoubt }: ReturnType<typeof lookUpParents>,
  ): Plan | null => {
    const { parent, children } = family;
    if (parent === null || readShell(parent.environmentId) === null) return null;
    if (!input.canOperate(parent.environmentId)) return null;
    if (input.isChanging(scopeThreadRef(parent.environmentId, parent.id))) return null;
    const now = nowIso();
    const childKeys = children.map(({ ref }) => scopedThreadKey(ref)).join();
    if (isChildrenSnooze(parent.snoozedUntil)) {
      // This browser may not know the children. But the server also puts a thread to sleep that joins
      // a group in which all others sleep, and one of those then slept before it.
      if (children.length === 0)
        return !pending && !inDoubt && joinedSleepingGroup(parent)
          ? { kind: "wake", id: `wake:${parent.snoozedAt}:`, delay: SLEEP_DELAY_MS }
          : null;
      const isComplete =
        !pending &&
        (!inDoubt || readLocalStorageValue(SLEEPS_KEY, NO_SLEEPS, OwnSleeps)[parentKey] === true);
      return isComplete &&
        isIdleParent(parent, now) &&
        children.every((child) => child.isKnown && !child.isOpen)
        ? { kind: "wake", id: `wake:${parent.snoozedAt}:${childKeys}`, delay: WAKE_DELAY_MS }
        : null;
    }
    return shouldSleepForChildren(parent, childrenWithHistory(family), now)
      ? {
          kind: "sleep",
          id: `sleep:${parent.latestRun?.runId}:${childKeys}`,
          delay: SLEEP_DELAY_MS,
        }
      : null;
  };

  const timers = new Map<string, { id: string; timer: ReturnType<typeof setTimeout> }>();
  const running = new Set<string>();
  /** Plans the server's own record of the thread spoke against. */
  const declined = new Map<string, string>();
  const sends = new Map<string, number>();

  const schedule = (parentKey: string, plan: Plan, delay = plan.delay) => {
    clearTimeout(timers.get(parentKey)?.timer);
    const timer = setTimeout(() => {
      timers.delete(parentKey);
      running.add(parentKey);
      void act(parentKey, plan)
        .catch((error: unknown) => {
          console.error("[THREAD TREE] Could not finish a plan.", error);
          return "retry" as const;
        })
        .then((outcome) => {
          running.delete(parentKey);
          if (outcome === "decline") declined.set(parentKey, plan.id);
          if (outcome === "retry") schedule(parentKey, plan, RETRY_MS);
          if (outcome === "undoable") schedule(parentKey, plan, UNDO_POLL_MS);
          evaluate();
        });
    }, delay);
    timers.set(parentKey, { id: plan.id, timer });
  };

  /** Each parent is owed news of the children that are open while it works or sleeps. */
  const noteOwed = (families: ReadonlyMap<string, ThreadFamily>) => {
    const { reported } = registry.get(childHistoryAtom);
    const owed = [...families.values()].flatMap(({ parent, children }) => {
      const note = parent && owedToParent(parent);
      if (!note) return [];
      return children.flatMap(({ ref, isOpen, isKnown }) => {
        const key = scopedThreadKey(ref);
        return isOpen && isKnown && reported[key] !== note ? [[key, note] as const] : [];
      });
    });
    noteReported(Object.fromEntries(owed));
  };

  /** A machine that is back in the catalog can only go again without the user removing it. */
  const refreshRemoved = () => {
    const { entries } = registry.get(input.catalogAtom);
    const removed = registry.get(removedMachinesAtom);
    if (![...entries.keys()].some((id) => removed.includes(id))) return;
    writeLocalStorageValue(
      REMOVED_KEY,
      (ids: typeof RemovedMachines.Type) =>
        ids.filter((id) => !entries.has(EnvironmentId.make(id))),
      NONE_REMOVED,
      RemovedMachines,
      { keepRejected: true },
    );
  };

  const evaluate = () => {
    refreshRemoved();
    const since = readSince();
    const lookups = lookUpParents(since);
    const families = registry.get(familiesAtom);
    noteOwed(families);
    for (const [parentKey, { timer }] of timers) {
      if (families.has(parentKey)) continue;
      clearTimeout(timer);
      timers.delete(parentKey);
    }
    for (const [parentKey, family] of families) {
      if (running.has(parentKey)) continue;
      const plan = planFor(parentKey, family, lookups);
      const current = timers.get(parentKey);
      if (current?.id === plan?.id) continue;
      if (current) {
        clearTimeout(current.timer);
        timers.delete(parentKey);
      }
      if (plan === null || declined.get(parentKey) === plan.id) continue;
      schedule(parentKey, plan);
    }
  };

  const readThread = (ref: ScopedThreadRef) =>
    runAtomCommand(
      registry,
      commands.read,
      { environmentId: ref.environmentId, input: ref.threadId },
      { reportFailure: false },
    );

  /** One piece of work on a child, as the messages to its parent name it. */
  const workOf = (ref: ScopedThreadRef, child: Parameters<typeof childWorkStartedAt>[0]) => ({
    childKey: scopedThreadKey(ref),
    caseId: childWorkStartedAt(child),
  });
  /** What the parent heard, from any browser, is only in its own turns. */
  const wasTold = (
    parentRuns: Parameters<typeof wasToldDone>[0],
    ref: ScopedThreadRef,
    child: Parameters<typeof childWorkStartedAt>[0],
    reported: string | undefined,
  ) => wasToldDone(parentRuns, workOf(ref, child), owedSince(reported));

  const act = async (
    parentKey: string,
    plan: Plan,
  ): Promise<"done" | "decline" | "retry" | "undoable"> => {
    /** The family, as long as the plan still holds for it. */
    const readCurrent = () => {
      const since = readSince();
      const family = registry.get(familiesAtom).get(parentKey);
      return family && planFor(parentKey, family, lookUpParents(since))?.id === plan.id
        ? { family, parent: family.parent! }
        : null;
    };
    const planned = readCurrent();
    if (planned === null) return "done";
    const { environmentId, id: threadId } = planned.parent;
    const record = await readThread({ environmentId, threadId });
    if (record._tag === "Failure") return "retry";
    if (record.value === null) return "done";
    const thread = record.value;
    const isoOf = (time: DateTime.Utc | null | undefined) =>
      time == null ? null : DateTime.formatIso(time);

    const readRuns = () =>
      runAtomCommand(
        registry,
        commands.readRecords,
        { environmentId, input: { threadId, fields: ["runs"] } },
        { reportFailure: false },
      );

    if (plan.kind === "sleep") {
      // The list can be behind another window, or behind the user on the phone.
      if ((isoOf(thread.snoozedUntil) ?? "") > nowIso()) return "done";
      const current = readCurrent();
      if (current === null) return "done";
      const parent = { ...current.parent, lastSnoozeWakeAt: isoOf(thread.lastSnoozeWakeAt) };
      const children = childrenWithHistory(current.family);
      const isReason = (some: typeof children) => shouldSleepForChildren(parent, some, nowIso());
      const runId = parent.latestRun?.runId;
      if (runId === undefined || !isReason(children)) return "decline";
      if (!isReason(children.filter(({ settledOverride }) => settledOverride !== "settled"))) {
        // It would only sleep to hear of what is done, unless it did.
        const turns = await readRuns();
        if (turns._tag === "Failure") return "retry";
        const told = children.filter((child) =>
          wasTold(turns.value.runs, child.ref, child, child.reported),
        );
        noteReported(
          Object.fromEntries(
            told.map((child) => [scopedThreadKey(child.ref), childWorkStartedAt(child)]),
          ),
        );
        if (!isReason(children.filter((child) => !told.includes(child)))) return "decline";
        if (readCurrent() === null) return "done";
      }
      const slept = await runAtomCommand(
        registry,
        commands.sleep,
        {
          environmentId,
          input: { threadId, runId, updatedAt: DateTime.formatIso(thread.updatedAt) },
        },
        { reportFailure: false },
      );
      if (slept._tag === "Success") {
        writeLocalStorageValue(
          SLEEPS_KEY,
          (sleeps: typeof OwnSleeps.Type) => keepNewest({ ...sleeps, [parentKey]: true }),
          NO_SLEEPS,
          OwnSleeps,
          { keepRejected: true },
        );
        return "done";
      }
      return isAtomCommandOutcomeUnknown(slept) ? "retry" : "decline";
    }

    const snoozedAt = isoOf(thread.snoozedAt);
    if (
      snoozedAt === null ||
      snoozedAt !== planned.parent.snoozedAt ||
      !isChildrenSnooze(isoOf(thread.snoozedUntil))
    )
      return "done";
    const turns = await readRuns();
    if (turns._tag === "Failure") return "retry";
    const children: Array<ChildRecord> = [];
    const history = registry.get(childHistoryAtom);
    const { entries } = registry.get(input.catalogAtom);
    const refs = planned.family.children.map(({ ref }) => ref);
    const removed = refs.filter((ref) => !entries.has(ref.environmentId));
    const asked = refs.filter((ref) => entries.has(ref.environmentId));
    for (let at = 0; at < asked.length; at += MAX_LOOKUPS) {
      const batch = asked.slice(at, at + MAX_LOOKUPS);
      const answers = await Promise.all(batch.map(readThread));
      for (const [index, answer] of answers.entries()) {
        if (answer._tag === "Failure") return "retry";
        const child = answer.value;
        const ref = batch[index]!;
        children.push({
          ref,
          history: childHistoryOf(history, ref),
          thread: child && {
            title: child.title,
            settledOverride: child.settledOverride,
            handoff: child.handoff,
            createdAt: DateTime.formatIso(child.createdAt),
            updatedAt: DateTime.formatIso(child.updatedAt),
            unsettledAt: isoOf(child.unsettledAt),
            settledAt: isoOf(child.settledAt),
            archivedAt: isoOf(child.archivedAt),
          },
        });
      }
    }
    children.push(
      ...removed.map((ref) => ({ ref, history: childHistoryOf(history, ref), thread: null })),
    );
    if (
      refs.some((ref) =>
        ["settle", "archive"].some((kind) => ThreadUndo.isUndoable(kind, scopedThreadKey(ref))),
      )
    )
      return "undoable";
    const current = readCurrent();
    const continuation =
      current &&
      planContinuation(
        current.parent,
        children.map((child) => {
          const { ref, thread, history } = child;
          return thread && wasTold(turns.value.runs, ref, thread, history.reported)
            ? { ...child, history: { ...history, reported: childWorkStartedAt(thread) } }
            : child;
        }),
      );
    if (current === null || continuation === null) return "done";
    const { text, news } = continuation;
    if (text !== null) {
      const sent: AtomCommandResult<unknown, unknown> = await runAtomCommand(
        registry,
        commands.continue,
        {
          environmentId,
          input: {
            thread,
            snoozedAt,
            text,
            messageId: doneMessageId(
              threadId,
              snoozedAt,
              news.map(({ ref, thread }) => workOf(ref, thread)),
            ),
          },
        },
        { reportFailure: false },
      );
      if (sent._tag === "Success") return "done";
      // A lost answer is asked for again under the same id. A refusal only wakes the parent.
      const sendCount = (sends.get(parentKey) ?? 0) + 1;
      sends.set(parentKey, sendCount);
      if (isAtomCommandOutcomeUnknown(sent) && sendCount < MAX_SENDS) return "retry";
      sends.delete(parentKey);
    }
    const woken = await runAtomCommand(
      registry,
      commands.wake,
      { environmentId, input: { threadId, snoozedAt } },
      { reportFailure: false },
    );
    return woken._tag === "Success" ? "done" : "retry";
  };

  // A turn changes the shells many times a second.
  let pending: ReturnType<typeof setTimeout> | undefined;
  const evaluateSoon = () => {
    pending ??= setTimeout(() => {
      pending = undefined;
      evaluate();
    }, EVALUATE_DELAY_MS);
  };
  const unsubscribe = registry.subscribe(familiesAtom, evaluateSoon);
  // Also a change that belongs to no family yet, such as a new child.
  const shellsAtom = Atom.make((get) =>
    [...enabledEnvironmentIds(get(input.catalogAtom))].map((id) => get(input.shellStateAtom(id))),
  );
  const unsubscribeShells = registry.subscribe(shellsAtom, evaluateSoon, { immediate: true });
  const interval = setInterval(evaluate, RETRY_MS);
  return () => {
    unsubscribe();
    unsubscribeShells();
    clearInterval(interval);
    clearTimeout(pending);
    for (const { timer } of timers.values()) clearTimeout(timer);
  };
}
