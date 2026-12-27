import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";

import { threadPanelRoot } from "../components/chat/ChatMarkdownMedia";
import { rightPanelHostRef, useRightPanelStore } from "../rightPanelStore";

/**
 * Opens a file that may be named by absolute path. The viewers treat such a path as a file outside
 * the project, so one inside the workspace opens by its path there, such as a skill's SKILL.md. A
 * draft has no thread to read the root from.
 */
export function openPanelFile(threadRef: ScopedThreadRef, path: string, draftRoot?: string | null) {
  const root = threadPanelRoot(rightPanelHostRef(threadRef)) ?? draftRoot;
  const inside = workspaceRelativeFilePath(path, root);
  useRightPanelStore
    .getState()
    .openFile(threadRef, inside === null || inside === "." ? path : projectPanelPath(inside));
}
