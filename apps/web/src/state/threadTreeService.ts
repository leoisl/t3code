import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import { sleepsForChildren } from "@t3tools/client-runtime/state/thread-tree";
import { createThreadTreeCommands } from "@t3tools/client-runtime/state/thread-tree-commands";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { createParentCharge } from "./childHandoff";
import { answerReader } from "./plainQuestions";
import { environmentSession, readEnvironmentScope, sessionHasScope } from "./session";
import { clearSettleWaitsEnvironment } from "./settleWaits";
import { environmentShell } from "./shell";
import { startStuckChildren } from "./stuckChildren";
import { startThreadTree } from "./startThreadTree";
import {
  createAnsweredShellAtom,
  createThreadFamiliesAtom,
  forgetThreadTreeEnvironment,
} from "./threadTree";
import { threadEnvironment } from "./threads";

const isPermissionKnownAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const session = get(environmentSession.sessionStateAtom(environmentId));
    return (
      sessionHasScope(session, AuthOrchestrationOperateScope) ||
      sessionDeniesScope(session, AuthOrchestrationOperateScope)
    );
  }),
);
const dependencies = {
  catalogAtom: environmentCatalog.catalogValueAtom,
  shellStateAtom: createAnsweredShellAtom({
    shellStateAtom: environmentShell.stateValueAtom,
    isPermissionKnownAtom,
  }),
};
export const familiesAtom = createThreadFamiliesAtom(dependencies);
const canOperate = (environmentId: EnvironmentId) =>
  readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
export const parentCharge = createParentCharge({ ...dependencies, familiesAtom, canOperate });

/**
 * How many threads this one started are still open, in every profile and on every machine. Null
 * when this browser knows of none.
 */
export const openChildCountAtom = Atom.family((threadKey: string) =>
  Atom.make((get) => {
    const children = get(familiesAtom).get(threadKey)?.children ?? [];
    return children.length === 0 ? null : children.filter((child) => child.isOpen).length;
  }),
);

/** The open threads whose parent sleeps until they are settled. */
export const awaitedChildKeysAtom = Atom.make(
  (get): ReadonlySet<string> =>
    new Set(
      [...get(familiesAtom).values()].flatMap(({ parent, children }) =>
        parent !== null && sleepsForChildren(parent)
          ? children.flatMap(({ ref, isOpen }) => (isOpen ? [scopedThreadKey(ref)] : []))
          : [],
      ),
    ),
);

/** Only for a machine the user removes. The app itself also drops machines that come back later. */
export function forgetRemovedMachine(environmentId: EnvironmentId): void {
  clearSettleWaitsEnvironment(environmentId);
  forgetThreadTreeEnvironment(environmentId);
}

export function startThreadTreeService(): void {
  const input = {
    ...dependencies,
    familiesAtom,
    commands: createThreadTreeCommands(connectionAtomRuntime),
    isChanging: ({ environmentId, threadId }: ScopedThreadRef) =>
      appAtomRegistry.get(threadEnvironment.pendingSyncAtom(environmentId)).has(threadId) ||
      appAtomRegistry.get(threadEnvironment.pendingThreadIdsAtom(environmentId)).has(threadId),
    canOperate,
  };
  startThreadTree(appAtomRegistry, input);
  startStuckChildren(appAtomRegistry, { ...input, charge: parentCharge, answers: answerReader });
}
