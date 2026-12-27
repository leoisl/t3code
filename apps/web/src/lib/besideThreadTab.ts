import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { sideThreadComposer, sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import type { RightPanelSurface } from "../rightPanelStore";
import { readThreadShell } from "../state/entities";
import { isThreadPoppedOut } from "../threadPopoutStore";

/** Whether the open tab is a thread the user may be typing in, which an offer must not cover. */
export function isThreadTabInUse(ref: ScopedThreadRef, tab: RightPanelSurface | null): boolean {
  // A pop-out shows no conversation tabs, and a child in its own window leaves a placeholder here.
  if (tab?.kind !== "thread" || isThreadPoppedOut(ref)) return false;
  const tabRef = scopeThreadRef(ref.environmentId, tab.threadId);
  const kind = sideThreadKindOf(readThreadShell(tabRef)?.source ?? null);
  return !isThreadPoppedOut(tabRef) && (kind === null || sideThreadComposer(kind) !== "read-only");
}
