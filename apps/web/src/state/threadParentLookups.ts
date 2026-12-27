import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  isChildrenSnooze,
  mayHaveParent,
  type ThreadParents,
} from "@t3tools/client-runtime/state/thread-tree";
import type { createThreadTreeCommands } from "@t3tools/client-runtime/state/thread-tree-commands";
import { threadReferenceRef } from "@t3tools/client-runtime/thread-origin";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { liveSnapshot } from "./liveThreads";
import {
  type createThreadFamiliesAtom,
  type Dependencies,
  noteParents,
  type Since,
  threadKeyOf,
  threadParentsAtom,
} from "./threadTree";

const MAX_LOOKUPS = 6;
const MAX_FAILURES = 3;
const RETRY_MS = 30_000;

export interface ParentLookups {
  /** Some answers are missing and will be here soon. */
  readonly pending: boolean;
  /** Some may take until a machine is back. */
  readonly inDoubt: boolean;
}

/** Asks the servers which thread started each thread. The shells don't say it. */
export function createParentLookups(
  registry: AtomRegistry.AtomRegistry,
  input: Dependencies & {
    readonly familiesAtom: ReturnType<typeof createThreadFamiliesAtom>;
    readonly commands: Pick<ReturnType<typeof createThreadTreeCommands>, "read">;
  },
  onAnswer: () => void,
) {
  const asking = new Set<string>();
  const failures = new Map<string, { readonly count: number; readonly at: number }>();
  // Stored together once all have answered, because every write is read by the whole sidebar.
  let found: ThreadParents = {};

  const ask = async (environmentId: EnvironmentId, { id }: OrchestrationV2ThreadShell) => {
    const key = threadKeyOf(environmentId, { id });
    asking.add(key);
    const result = await runAtomCommand(
      registry,
      input.commands.read,
      { environmentId, input: id },
      { reportFailure: false },
    );
    asking.delete(key);
    if (result._tag === "Success") {
      const launcher = result.value?.launchedFrom;
      const parent = launcher ? scopedThreadKey(threadReferenceRef(launcher, environmentId)) : null;
      found = { ...found, [key]: parent };
    } else failures.set(key, { count: (failures.get(key)?.count ?? 0) + 1, at: Date.now() });
    onAnswer();
    if (asking.size > 0 || Object.keys(found).length === 0) return;
    const added = found;
    found = {};
    noteParents(registry, input, added);
  };

  /** Starts the lookups that are due, a few at a time. */
  return (since: Since): ParentLookups => {
    const parents = registry.get(threadParentsAtom);
    let pending = asking.size > 0 || Object.keys(found).length > 0;
    let inDoubt = false;
    // A browser that is new to a sleeping parent also needs the children that are done.
    const hasSleepingParent = [...registry.get(input.familiesAtom).values()].some(({ parent }) =>
      isChildrenSnooze(parent?.snoozedUntil),
    );
    for (const environmentId of enabledEnvironmentIds(registry.get(input.catalogAtom))) {
      const shell = liveSnapshot(registry.get(input.shellStateAtom(environmentId)));
      // Never seen, so it can have children nobody here knows of.
      if (shell === null && since[environmentId] === undefined) inDoubt = true;
      for (const thread of shell?.threads ?? []) {
        const key = threadKeyOf(environmentId, thread);
        if (parents[key] !== undefined || key in found || !mayHaveParent(thread)) continue;
        // Older settled children have nothing left to show or to wait for.
        if (
          !hasSleepingParent &&
          thread.settledOverride === "settled" &&
          DateTime.formatIso(thread.createdAt) <= (since[environmentId] ?? "")
        )
          continue;
        const failure = failures.get(key);
        if (failure && failure.count >= MAX_FAILURES) inDoubt = true;
        else pending = true;
        if (asking.size >= MAX_LOOKUPS) return { pending, inDoubt };
        if (asking.has(key) || (failure && Date.now() - failure.at < RETRY_MS)) continue;
        void ask(environmentId, thread);
      }
    }
    return { pending, inDoubt };
  };
}
