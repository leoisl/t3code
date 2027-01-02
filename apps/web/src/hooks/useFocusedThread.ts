import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { useFocusedBesideRef } from "../lib/besideFocus";
import { useQuietThreadShell } from "../state/entities";
import type { ThreadRouteTarget } from "../threadRoutes";

/** What `useHandleNewThread` tells, about the thread on the right while it has the keyboard. */
export function useFocusedThread<A extends { activeThread: EnvironmentThreadShell | null }>(
  main: A,
): A {
  const beside = useQuietThreadShell(useFocusedBesideRef());
  return beside ? { ...main, activeThread: beside } : main;
}

/** The route of the open thread, or of the one on the right while that has the keyboard. */
export function useFocusedRoute(
  main: ThreadRouteTarget | null,
): (ThreadRouteTarget & { readonly beside?: true }) | null {
  const beside = useQuietThreadShell(useFocusedBesideRef());
  return beside
    ? { kind: "server", threadRef: scopeThreadRef(beside.environmentId, beside.id), beside: true }
    : main;
}
