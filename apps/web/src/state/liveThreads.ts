import type { EnvironmentShellState } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ShellSnapshot } from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import type * as Atom from "effect/reactivity/Atom";

import type { threadEnvironment } from "./threads";

export const liveSnapshot = (shell: EnvironmentShellState): OrchestrationV2ShellSnapshot | null =>
  shell.status === "live" ? Option.getOrNull(shell.snapshot) : null;

/** Whether this device sent, or still holds, a change to the thread that its shell may not show. */
export const isThreadChanging = (
  get: <A>(atom: Atom.Atom<A>) => A,
  threads: Pick<typeof threadEnvironment, "pendingSyncAtom" | "pendingThreadIdsAtom">,
  { environmentId, threadId }: ScopedThreadRef,
): boolean =>
  get(threads.pendingSyncAtom(environmentId)).has(threadId) ||
  get(threads.pendingThreadIdsAtom(environmentId)).has(threadId);
