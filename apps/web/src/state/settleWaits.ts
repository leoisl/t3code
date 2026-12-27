import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  type SettleWait,
  SettleWaits,
  settleWaitsWithoutEnvironment,
} from "@t3tools/client-runtime/state/thread-settle-waits";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";

const STORAGE_KEY = "t3code:settle-waits:v1";
const NO_WAITS: SettleWaits = {};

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
