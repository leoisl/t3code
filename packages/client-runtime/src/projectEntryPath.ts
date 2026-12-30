import { mediaFileReference } from "./mediaReference.ts";

// The server reads a leading `~/` (or `~\`) as the home directory, so a workspace entry inside a
// folder literally named `~` is opened as `./~/...` and listed as `~/...`.
export function projectPanelPath(path: string): string {
  return path.startsWith("~/") || path.startsWith("~\\") ? `./${path}` : path;
}

export function projectEntryPath(path: string): string {
  return path.startsWith("./~/") || path.startsWith("./~\\") ? path.slice(2) : path;
}

/** File viewers treat a full path as a host file, so a workspace file opens by its project path. */
export function projectOpenPath(path: string, workspaceRoot: string | null | undefined): string {
  const { relativePath } = mediaFileReference(path, workspaceRoot);
  return relativePath ? projectPanelPath(relativePath) : path;
}
