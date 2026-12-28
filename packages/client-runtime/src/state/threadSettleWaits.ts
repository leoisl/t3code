import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { parseScopedThreadKey, scopedThreadKey, scopeThreadRef } from "../environment/scoped.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { filterSearchableThreads } from "./threadSearch.ts";
import { isIndefiniteSnooze, type SnoozePreset } from "./threadSettled.ts";
import { sortThreads } from "./threadSort.ts";
import { isChildrenSnooze, type ThreadParents } from "./threadTree.ts";

const SettleWait = Schema.Struct({
  blocker: ScopedThreadRef,
  blockerTitleSnapshot: Schema.String,
  /** It fell asleep together with the blocker, its parent, and also wakes with it. */
  wakesWithBlocker: Schema.optionalKey(Schema.Boolean),
  /** The snooze's sequence: another window's shell can still be behind it. */
  sequence: Schema.Number,
});
export type SettleWait = typeof SettleWait.Type;

/** Indefinite snoozes that end once another thread settles, by the sleeping thread's scoped key. */
export const SettleWaits = Schema.Record(Schema.String, SettleWait);
export type SettleWaits = typeof SettleWaits.Type;

const MAX_PRESETS = 12;

/** The threads `thread` can sleep until: its group's first, then its project's, newest first. */
export function settleWaitPresets(
  thread: EnvironmentThreadShell,
  candidates: ReadonlyArray<EnvironmentThreadShell>,
  waits: SettleWaits,
  parents: ThreadParents,
  liveEnvironmentIds: ReadonlySet<EnvironmentId>,
): ReadonlyArray<SnoozePreset> {
  const refOf = (shell: EnvironmentThreadShell) => scopeThreadRef(shell.environmentId, shell.id);
  const isBelow = (key: string): boolean => {
    const visited = new Set<string>();
    for (let at = parents[key]; at && !visited.has(at); at = parents[at]) {
      if (at === scopedThreadKey(refOf(thread))) return true;
      visited.add(at);
    }
    return false;
  };
  // The thread and all that wait on it, also through others: the loop visits what it adds. What is
  // below it falls asleep with it, so nothing that waits for that would ever end this sleep.
  const waiting = new Set([scopedThreadKey(refOf(thread))]);
  for (const [waitingKey, wait] of Object.entries(waits))
    if (isBelow(scopedThreadKey(wait.blocker))) waiting.add(waitingKey);
  for (const key of waiting) {
    // A parent sleeps until its children are settled.
    const parentKey = parents[key];
    if (parentKey) waiting.add(parentKey);
    for (const [waitingKey, wait] of Object.entries(waits)) {
      if (scopedThreadKey(wait.blocker) === key) waiting.add(waitingKey);
    }
  }
  const open = sortThreads(
    filterSearchableThreads(candidates).filter(
      (shell) =>
        shell.settledOverride !== "settled" &&
        liveEnvironmentIds.has(shell.environmentId) &&
        !waiting.has(scopedThreadKey(refOf(shell))),
    ),
    "updated_at",
  );
  const inGroup = open.filter((shell) => thread.group && shell.group?.id === thread.group.id);
  const inProject = open.filter(
    (shell) => shell.environmentId === thread.environmentId && shell.projectId === thread.projectId,
  );
  return [...new Set([...inGroup, ...inProject])].slice(0, MAX_PRESETS).map((shell) => ({
    id: `until:${scopedThreadKey(refOf(shell))}`,
    label: shell.title,
    whenLabel: "",
    snoozedUntil: INDEFINITE_SNOOZE_UNTIL,
    wait: { blocker: refOf(shell), blockerTitleSnapshot: shell.title },
  }));
}

/** Asleep without a time, and not until its children settle. */
const sleepsIndefinitely = (row: OrchestrationV2ThreadShell | undefined): boolean => {
  const snoozedUntil = row?.snoozedUntil && DateTime.formatIso(row.snoozedUntil);
  return !!snoozedUntil && isIndefiniteSnooze(snoozedUntil) && !isChildrenSnooze(snoozedUntil);
};

/**
 * The waits that are over by the live shells, and whether their thread still has to be woken. One
 * that this device is still changing is left alone: its row is old, and a wake would undo a settle.
 */
export function endedSettleWaits(
  waits: SettleWaits,
  readShell: (environmentId: EnvironmentId) => OrchestrationV2ShellSnapshot | null,
  isChanging: (thread: ScopedThreadRef) => boolean,
) {
  return Object.entries(waits).flatMap(([key, wait]) => {
    const thread = parseScopedThreadKey(key);
    const shell = thread && readShell(thread.environmentId);
    if (!shell || shell.snapshotSequence < wait.sequence || isChanging(thread)) return [];
    if (!sleepsIndefinitely(shell.threads.find(({ id }) => id === thread.threadId))) {
      return [{ key, thread, wait, wake: false }];
    }
    const blockerShell = readShell(wait.blocker.environmentId);
    const blocker = blockerShell?.threads.find((row) => row.id === wait.blocker.threadId);
    const isAwake =
      wait.wakesWithBlocker && !isChanging(wait.blocker) && !sleepsIndefinitely(blocker);
    // A live shell leaves out archived, deleted and long settled threads. One that moved to
    // another machine settles there, not here.
    const done =
      isAwake ||
      !blocker ||
      blocker.settledOverride === "settled" ||
      blocker.handoff?.state === "departed";
    return blockerShell && done ? [{ key, thread, wait, wake: true }] : [];
  });
}

/**
 * The waits after the user removed a machine. Those of its own threads stay, because their server
 * keeps them asleep, and the machine can be added again.
 */
export function settleWaitsWithoutEnvironment(
  waits: SettleWaits,
  environmentId: EnvironmentId,
): SettleWaits {
  return Object.fromEntries(
    Object.entries(waits).map(([key, wait]) => {
      const thread = parseScopedThreadKey(key);
      if (
        !thread ||
        thread.environmentId === environmentId ||
        wait.blocker.environmentId !== environmentId
      )
        return [key, wait];
      // A removed machine is never live again. On the waiting thread's own machine the blocker is
      // missing from the live list, so the wait ends as for a deleted thread.
      const blocker = { ...wait.blocker, environmentId: thread.environmentId };
      return [key, { ...wait, blocker }];
    }),
  );
}
