import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  endedSettleWaits,
  type SettleWait,
  SettleWaits,
  settleWaitsWithoutEnvironment,
} from "@t3tools/client-runtime/state/thread-settle-waits";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import type { environmentShell } from "./shell";
import type { threadEnvironment } from "./threads";

const STORAGE_KEY = "t3code:settle-waits:v1";
const NO_WAITS: SettleWaits = {};
const SHELL_CATCH_UP_MS = 100;
const WAKE_RETRY_MS = 30_000;

export const readSettleWaits = () => readLocalStorageValue(STORAGE_KEY, NO_WAITS, SettleWaits);

export const readSettleWaitsFor = (blocker: ScopedThreadRef) =>
  Object.entries(readSettleWaits()).filter(
    ([, wait]) => scopedThreadKey(wait.blocker) === scopedThreadKey(blocker),
  );

const updateSettleWaits = (update: (waits: SettleWaits) => SettleWaits) =>
  writeLocalStorageValue(STORAGE_KEY, update, NO_WAITS, SettleWaits, { keepRejected: true });

const omit = (waits: SettleWaits, keys: ReadonlyArray<string>): SettleWaits =>
  Object.fromEntries(Object.entries(waits).filter(([key]) => !keys.includes(key)));

export const settleWaitsAtom = Atom.make((get) => {
  get.addFinalizer(subscribeLocalStorageKey(STORAGE_KEY, () => get.setSelf(readSettleWaits())));
  return readSettleWaits();
});

export function saveSettleWait(thread: ScopedThreadRef, wait: SettleWait | undefined): void {
  const key = scopedThreadKey(thread);
  if (wait) updateSettleWaits((waits) => ({ ...waits, [key]: wait }));
  else if (readSettleWaits()[key]) updateSettleWaits((waits) => omit(waits, [key]));
}

/** Only for a machine the user removes. The app itself also drops machines that come back later. */
export function clearSettleWaitsEnvironment(environmentId: EnvironmentId): void {
  updateSettleWaits((waits) => settleWaitsWithoutEnvironment(waits, environmentId));
}

/** Wakes each waiting thread once its blocker is done, also one that settled before launch. */
export function startSettleWaits(
  registry: AtomRegistry.AtomRegistry,
  shellStateAtom: typeof environmentShell.stateValueAtom,
  threads: Pick<typeof threadEnvironment, "pendingSyncAtom" | "pendingThreadIdsAtom" | "unsnooze">,
): () => void {
  const endedAtom = Atom.make((get) =>
    endedSettleWaits(
      get(settleWaitsAtom),
      (environmentId) => {
        const shell = get(shellStateAtom(environmentId));
        return shell.status === "live" ? Option.getOrNull(shell.snapshot) : null;
      },
      ({ environmentId, threadId }) =>
        get(threads.pendingSyncAtom(environmentId)).has(threadId) ||
        get(threads.pendingThreadIdsAtom(environmentId)).has(threadId),
    ),
  );
  const resting = new Set<string>();
  const finish = () => {
    const ended = registry.get(endedAtom).filter(({ key }) => !resting.has(key));
    if (ended.length === 0) return;
    const keys = ended.map(({ key }) => key);
    // Forgotten before the wake, because this runs again on every shell change until it lands.
    updateSettleWaits((waits) => omit(waits, keys));
    for (const { key, thread, wait, wake } of ended) {
      if (!wake) continue;
      void runAtomCommand(registry, threads.unsnooze, {
        environmentId: thread.environmentId,
        input: { threadId: thread.threadId, reason: "user" },
      }).then((result) => {
        if (result._tag === "Success") return;
        // Stored again for the next launch, but not retried at once: that would loop.
        resting.add(key);
        updateSettleWaits((waits) => ({ [key]: wait, ...waits }));
        setTimeout(() => {
          resting.delete(key);
          finish();
        }, WAKE_RETRY_MS);
      });
    }
  };
  // Judged a moment later: this device's change counts as done just before its shell arrives.
  const judge = (ended: ReadonlyArray<unknown>) => {
    if (ended.length > 0) setTimeout(finish, SHELL_CATCH_UP_MS);
  };
  return registry.subscribe(endedAtom, judge, { immediate: true });
}
