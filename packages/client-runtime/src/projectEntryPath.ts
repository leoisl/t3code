import { workspaceRelativeFilePath } from "@t3tools/shared/path";

// The server reads a leading `~/` (or `~\`) as the home directory, so a workspace entry inside a
// folder literally named `~` is opened as `./~/...` and listed as `~/...`.
export function projectPanelPath(path: string): string {
  return path.startsWith("~/") || path.startsWith("~\\") ? `./${path}` : path;
}

export function projectEntryPath(path: string): string {
  return path.startsWith("./~/") || path.startsWith("./~\\") ? path.slice(2) : path;
}

/**
 * File viewers treat an absolute path as a host file outside the project, so a file the server
 * names by absolute path, such as a skill's SKILL.md, opens by its path inside the workspace.
 */
export function workspaceFileOpenPath(
  path: string,
  workspaceRoot: string | null | undefined,
): string {
  const relativePath = workspaceRelativeFilePath(path, workspaceRoot);
  return relativePath === null || relativePath === "." ? path : projectPanelPath(relativePath);
}
