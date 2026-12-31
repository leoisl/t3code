import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { isChildrenSnooze, isTogether } from "@t3tools/client-runtime/state/thread-tree";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { isThreadChanging } from "./liveThreads";
import { environmentSession, sessionHasScope } from "./session";
import { liveShellEnvironmentIdsAtom } from "./shell";
import { environmentThreadShells, threadEnvironment } from "./threads";

const RETRY_MS = 30_000;

/**
 * Whether a snoozed thread took up work that nobody had asked for when it fell asleep. One that was
 * busy then finishes that in its sleep. A parent that sleeps for its children goes back to that by
 * itself, and one started in a sleeping group sleeps with the group.
 */
const hasNewWork = (thread: EnvironmentThreadShell): boolean => {
  const { createdAt, latestRun, snoozedAt, snoozedUntil } = thread;
  if (!snoozedUntil || !snoozedAt || !latestRun?.requestedAt || !latestRun.startedAt) return false;
  return (
    Date.parse(snoozedUntil) > Date.now() &&
    Date.parse(latestRun.requestedAt) > Date.parse(snoozedAt) &&
    !isChildrenSnooze(snoozedUntil) &&
    !isTogether(latestRun.requestedAt, createdAt)
  );
};

interface Dependencies {
  readonly threadsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly liveEnvironmentIdsAtom: Atom.Atom<ReadonlySet<EnvironmentId>>;
  readonly canOperate: (get: Atom.AtomContext, environmentId: EnvironmentId) => boolean;
  readonly threads: Pick<
    typeof threadEnvironment,
    "pendingSyncAtom" | "pendingThreadIdsAtom" | "unsnooze"
  >;
}
const dependencies: Dependencies = {
  threadsAtom: environmentThreadShells.quietThreadShellsAtom,
  liveEnvironmentIdsAtom: liveShellEnvironmentIdsAtom,
  canOperate: (get, environmentId) =>
    sessionHasScope(
      get(environmentSession.sessionStateAtom(environmentId)),
      AuthOrchestrationOperateScope,
    ),
  threads: threadEnvironment,
};

/** Ends the snooze of a thread that works again. T3 Code itself does so only for the user's messages. */
export function startWakingOnWork(
  registry = appAtomRegistry,
  { threadsAtom, liveEnvironmentIdsAtom, canOperate, threads } = dependencies,
): () => void {
  const wakingAtom = Atom.make((get) =>
    get(threadsAtom).filter(
      (thread) =>
        hasNewWork(thread) &&
        get(liveEnvironmentIdsAtom).has(thread.environmentId) &&
        canOperate(get, thread.environmentId) &&
        !isThreadChanging(get, threads, { ...thread, threadId: thread.id }),
    ),
  );
  // Once for each run: a second wake could end a snooze that the user has picked since.
  const handled = new Set<string>();
  const wake = async ({ environmentId, id, latestRun }: EnvironmentThreadShell) => {
    const run = `${environmentId}:${id}:${latestRun!.runId}`;
    if (handled.has(run)) return;
    handled.add(run);
    const target = { environmentId, input: { threadId: id, reason: "user" as const } };
    const result = await runAtomCommand(registry, threads.unsnooze, target);
    if (result._tag === "Success") return;
    setTimeout(() => {
      handled.delete(run);
      wakeAll();
    }, RETRY_MS);
  };
  const wakeAll = () => registry.get(wakingAtom).forEach((thread) => void wake(thread));
  return registry.subscribe(wakingAtom, wakeAll, { immediate: true });
}
