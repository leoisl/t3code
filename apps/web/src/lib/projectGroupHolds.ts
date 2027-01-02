import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";

export const projectGroupHolds = (
  group: SidebarProjectSnapshot,
  thread: Pick<EnvironmentThreadShell, "environmentId" | "projectId">,
): boolean =>
  group.memberProjectRefs.some(
    (ref) => ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
  );
