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
import type { EnvironmentShellState } from "@t3tools/client-runtime/state/shell";
import {
  type ChildHistory,
  isChildrenSnooze,
  ReportedChildren,
  type ThreadParents,
} from "@t3tools/client-runtime/state/thread-tree";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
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
import { rememberedList } from "./rememberedList";

const SINCE_KEY = "t3code:thread-tree-since:v1";
const REPORTED_KEY = "t3code:thread-tree-reported:v1";
const REMOVED_KEY = "t3code:thread-tree-removed-machines:v1";
const SLEEPS_KEY = "t3code:thread-tree-sleeps:v1";
// The parents this browser put to sleep. It has seen what they wait for.
const OwnSleeps = Schema.Record(Schema.String, Schema.Boolean);
const NO_SLEEPS: typeof OwnSleeps.Type = {};
const NO_REPORTS: ReportedChildren = {};
const RemovedMachines = Schema.Array(Schema.String);
const NONE_REMOVED: typeof RemovedMachines.Type = [];
const MAX_ENTRIES = 2_000;
// By environment: the newest thread it had when this feature first saw it.
const Since = Schema.Record(Schema.String, Schema.String);
export type Since = typeof Since.Type;
const NO_SINCE: Since = {};

const keepNewest = <T>(entries: Record<string, T>) =>
  Object.fromEntries(Object.entries(entries).slice(-MAX_ENTRIES));

const update = <T, E>(
  key: string,
  change: (current: T) => T,
  initial: T,
  schema: Schema.Codec<T, E>,
) => writeLocalStorageValue(key, change, initial, schema, { keepRejected: true });

const parentsList = rememberedList("t3code:thread-parents:v1", Schema.NullOr(Schema.String));
export const threadParentsAtom = parentsList.atom;

export const noteParents = (
  registry: AtomRegistry.AtomRegistry,
  input: Dependencies,
  added: ThreadParents,
) => parentsList.add(registry, added, () => worthOfParent(registry, input), input.maxStored);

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
export type ChildHistories = Atom.Type<typeof childHistoryAtom>;

export const childHistoryOf = (history: ChildHistories, child: ScopedThreadRef): ChildHistory => ({
  since: history.since[child.environmentId],
  reported: history.reported[scopedThreadKey(child)],
});

export const noteReported = (added: ReportedChildren) => {
  if (Object.keys(added).length === 0) return;
  update(
    REPORTED_KEY,
    (reported) => {
      const kept = Object.entries(reported).filter(([key]) => !(key in added));
      return keepNewest({ ...Object.fromEntries(kept), ...added });
    },
    NO_REPORTS,
    ReportedChildren,
  );
};

/** The newest time on each machine this browser sees for the first time. All up to then is past. */
export function firstSights(
  registry: AtomRegistry.AtomRegistry,
  { catalogAtom, shellStateAtom }: Dependencies,
  since: Since,
  timeOf: (thread: OrchestrationV2ThreadShell) => DateTime.Utc,
): Since {
  const added = [...enabledEnvironmentIds(registry.get(catalogAtom))].flatMap((id) => {
    const shell = since[id] === undefined ? liveSnapshot(registry.get(shellStateAtom(id))) : null;
    if (!shell) return [];
    const times = shell.threads.map((thread) => DateTime.toEpochMillis(timeOf(thread)));
    return [[id, new Date(Math.max(0, ...times)).toISOString()] as const];
  });
  return Object.fromEntries(added);
}

/** Since when this feature knows each machine. */
export function readSince(registry: AtomRegistry.AtomRegistry, input: Dependencies): Since {
  const { since } = registry.get(childHistoryAtom);
  const added = firstSights(registry, input, since, (thread) => thread.createdAt);
  if (Object.keys(added).length === 0) return since;
  const next = { ...added, ...since };
  update(SINCE_KEY, () => next, NO_SINCE, Since);
  return next;
}

export const isOwnSleep = (parentKey: string): boolean =>
  readLocalStorageValue(SLEEPS_KEY, NO_SLEEPS, OwnSleeps)[parentKey] === true;

export const noteOwnSleep = (parentKey: string) =>
  update(
    SLEEPS_KEY,
    (sleeps) => keepNewest({ ...sleeps, [parentKey]: true }),
    NO_SLEEPS,
    OwnSleeps,
  );

const removedMachinesAtom = Atom.make((get) => {
  const read = () => readLocalStorageValue(REMOVED_KEY, NONE_REMOVED, RemovedMachines);
  get.addFinalizer(subscribeLocalStorageKey(REMOVED_KEY, () => get.setSelf(read())));
  return read();
});

export function forgetThreadTreeEnvironment(environmentId: EnvironmentId): void {
  update(
    REMOVED_KEY,
    (ids) => [...new Set([...ids, environmentId])],
    NONE_REMOVED,
    RemovedMachines,
  );
}

/** A machine that is back in the catalog can only go again without the user removing it. */
export function noteReturnedMachines(
  registry: AtomRegistry.AtomRegistry,
  { entries }: EnvironmentCatalogState,
): void {
  const removed = registry.get(removedMachinesAtom);
  if (![...entries.keys()].some((id) => removed.includes(id))) return;
  update(
    REMOVED_KEY,
    (ids) => ids.filter((id) => !entries.has(EnvironmentId.make(id))),
    NONE_REMOVED,
    RemovedMachines,
  );
}

export interface Dependencies {
  readonly catalogAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly shellStateAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
  /** How many answers the browser stores. Only tests set it. */
  readonly maxStored?: number;
}

export const liveSnapshot = (shell: EnvironmentShellState): OrchestrationV2ShellSnapshot | null =>
  shell.status === "live" ? Option.getOrNull(shell.snapshot) : null;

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

export const threadKeyOf = (
  environmentId: EnvironmentId,
  thread: Pick<OrchestrationV2ThreadShell, "id">,
) => scopedThreadKey(scopeThreadRef(environmentId, thread.id));

const isOpen = (thread: EnvironmentThreadShell) =>
  thread.archivedAt === null &&
  thread.settledOverride !== "settled" &&
  thread.handoff?.state !== "departed";

/**
 * How much it is worth to know a child's parent at the next start: most while the child is open or
 * the parent sleeps for it, and least when the child is gone.
 */
function worthOfParent(
  registry: AtomRegistry.AtomRegistry,
  { catalogAtom, shellStateAtom }: Dependencies,
) {
  const rows = new Map<string, OrchestrationV2ThreadShell>();
  const live = new Set<string>();
  for (const environmentId of enabledEnvironmentIds(registry.get(catalogAtom))) {
    const shell = liveSnapshot(registry.get(shellStateAtom(environmentId)));
    if (shell === null) continue;
    live.add(environmentId);
    for (const thread of shell.threads) rows.set(threadKeyOf(environmentId, thread), thread);
  }
  return (childKey: string, parentKey: string | null): number => {
    const child = rows.get(childKey);
    const { snoozedUntil } = (parentKey === null ? undefined : rows.get(parentKey)) ?? {};
    if (snoozedUntil && isChildrenSnooze(DateTime.formatIso(snoozedUntil))) return 2;
    if (child) return child.settledOverride === "settled" ? 1 : 2;
    return live.has(parseScopedThreadKey(childKey)?.environmentId ?? "") ? 0 : 1;
  };
}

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
          ? [threadKeyOf(environmentId, thread)]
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
        const key = threadKeyOf(environmentId, thread);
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
