import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  type SettleWait,
  SettleWaits,
  settleWaitsWithoutEnvironment,
} from "@t3tools/client-runtime/state/thread-settle-waits";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { storedValue, withoutKeys } from "./storedValue";

const NO_WAITS: SettleWaits = {};
const stored = storedValue("t3code:settle-waits:v1", NO_WAITS, SettleWaits);

export const readSettleWaits = stored.read;
export const settleWaitsAtom = stored.atom;

export const readSettleWaitsFor = (blocker: ScopedThreadRef) =>
  Object.entries(readSettleWaits()).filter(
    ([, wait]) => scopedThreadKey(wait.blocker) === scopedThreadKey(blocker),
  );

export function saveSettleWait(thread: ScopedThreadRef, wait: SettleWait | undefined): void {
  const key = scopedThreadKey(thread);
  if (wait) stored.update((waits) => ({ ...waits, [key]: wait }));
  else if (readSettleWaits()[key]) stored.update((waits) => withoutKeys(waits, [key]));
}

export function clearSettleWaitsEnvironment(environmentId: EnvironmentId): void {
  stored.update((waits) => settleWaitsWithoutEnvironment(waits, environmentId));
}
