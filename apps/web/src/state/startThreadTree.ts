import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import type { createThreadTreeCommands } from "@t3tools/client-runtime/state/thread-tree-commands";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { liveSnapshot } from "./liveThreads";
import { createParentLookups } from "./threadParentLookups";
import {
  childHistoryAtom,
  type createThreadFamiliesAtom,
  type Dependencies,
  isOwnSleep,
  noteParents,
  noteReported,
  noteReturnedMachines,
  readSince,
  threadParentsAtom,
} from "./threadTree";
import { carryOut } from "./threadTreeActions";
import {
  bornAsleep,
  newlyOwed,
  parentsOfMoved,
  planForParent,
  type TreePlan,
} from "./threadTreePlan";
import { readThreadWait, saveThreadWait } from "./threadWait";

const EVALUATE_DELAY_MS = 250;
const UNDO_POLL_MS = 1_000;
const RETRY_MS = 30_000;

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
  const { catalogAtom, familiesAtom, shellStateAtom } = input;
  const tools = { ...input, registry, sends: new Map<string, number>() };
  const timers = new Map<string, { id: string; timer: ReturnType<typeof setTimeout> }>();
  const running = new Set<string>();
  /** Plans the server's own record of the thread spoke against. */
  const declined = new Map<string, string>();

  const lookUpParents = createParentLookups(registry, input, () => evaluate());
  const canAct = (thread: ScopedThreadRef) =>
    liveSnapshot(registry.get(shellStateAtom(thread.environmentId))) !== null &&
    input.canOperate(thread.environmentId) &&
    !input.isChanging(thread);
  const look = () => {
    const lookups = lookUpParents(readSince(registry, input));
    const families = registry.get(familiesAtom);
    const planFor = (parentKey: string) =>
      planForParent(families, parentKey, {
        now: new Date().toISOString(),
        history: registry.get(childHistoryAtom),
        lookups,
        canAct,
        isOwnSleep,
      });
    return { families, planFor, isLookingUp: lookups.pending };
  };

  const cancel = (parentKey: string) => {
    clearTimeout(timers.get(parentKey)?.timer);
    timers.delete(parentKey);
  };
  const run = async (parentKey: string, plan: TreePlan) => {
    running.add(parentKey);
    const outcome = await carryOut(tools, parentKey, plan, () => {
      const { families, planFor } = look();
      const family = families.get(parentKey);
      return family?.parent && planFor(parentKey)?.id === plan.id
        ? { family, parent: family.parent }
        : null;
    }).catch((error: unknown) => {
      console.error("[THREAD TREE] Could not finish a plan.", error);
      return "retry" as const;
    });
    running.delete(parentKey);
    if (outcome === "decline") declined.set(parentKey, plan.id);
    if (outcome === "retry") schedule(parentKey, plan, RETRY_MS);
    if (outcome === "undoable") schedule(parentKey, plan, UNDO_POLL_MS);
    evaluate();
  };
  const schedule = (parentKey: string, plan: TreePlan, delay = plan.delay) => {
    cancel(parentKey);
    const timer = setTimeout(() => {
      timers.delete(parentKey);
      void run(parentKey, plan);
    }, delay);
    timers.set(parentKey, { id: plan.id, timer });
  };

  const evaluate = () => {
    const catalog = registry.get(catalogAtom);
    noteReturnedMachines(registry, catalog);
    noteParents(
      registry,
      input,
      parentsOfMoved(
        registry.get(familiesAtom),
        registry.get(threadParentsAtom),
        new Set(enabledEnvironmentIds(catalog)),
      ),
    );
    const { families, planFor, isLookingUp } = look();
    noteReported(registry, input, newlyOwed(families, registry.get(childHistoryAtom).reported));
    for (const { ref, parent } of bornAsleep(families)) {
      if (readThreadWait(ref) !== undefined) continue;
      saveThreadWait(ref, {
        blocker: scopeThreadRef(parent.environmentId, parent.id),
        blockerTitleSnapshot: parent.title,
        wakesWithBlocker: true,
        sequence: 0,
      });
    }
    for (const parentKey of timers.keys()) if (!families.has(parentKey)) cancel(parentKey);
    for (const parentKey of families.keys()) {
      if (running.has(parentKey)) continue;
      const plan = planFor(parentKey);
      if (timers.get(parentKey)?.id === plan?.id) continue;
      // Planned again in a moment. Until then it stays, or agents that start threads would hold up others.
      if (plan === null && isLookingUp && timers.has(parentKey)) continue;
      cancel(parentKey);
      if (plan !== null && declined.get(parentKey) !== plan.id) schedule(parentKey, plan);
    }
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
    [...enabledEnvironmentIds(get(catalogAtom))].map((id) => get(shellStateAtom(id))),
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
