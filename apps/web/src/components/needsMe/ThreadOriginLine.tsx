import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { T, Var } from "gt-react";
import { FolderIcon, LayersIcon } from "lucide-react";

import { useQuietThreadShell } from "../../state/entities";
import { threadParentsAtom } from "../../state/threadTree";
import { textDirection } from "../../textDirection";
import { sidebarProviderEntriesAtom } from "../Sidebar";
import { SidebarProviderStack } from "../sidebar/SidebarThreadRow";
import { threadKeyOf } from "./useNeedsMe";

/** Where a thread belongs: its project, its account, and the thread that started it or its group. */
export function ThreadOriginLine({
  thread,
  projectTitle,
}: {
  thread: EnvironmentThreadShell;
  projectTitle: string | undefined;
}) {
  const accounts = useAtomValue(sidebarProviderEntriesAtom).get(thread.environmentId);
  const account = accounts?.get(
    thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId,
  );
  const parentKey = useAtomValue(threadParentsAtom, (parents) => parents[threadKeyOf(thread)]);
  const parent = useQuietThreadShell(parentKey ? parseScopedThreadKey(parentKey) : null);
  const title = parent?.title ?? thread.group?.name;
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {projectTitle ? (
        <span className="inline-flex min-w-0 items-center gap-1">
          <FolderIcon aria-hidden className="size-3 shrink-0" />
          <bdi className="truncate">{projectTitle}</bdi>
        </span>
      ) : null}
      {accounts && account ? (
        <span className="inline-flex min-w-0 items-center gap-1">
          <SidebarProviderStack thread={thread} providerEntryByInstanceId={accounts} />
          <bdi className="truncate">{account.displayName}</bdi>
        </span>
      ) : null}
      {title ? (
        <span className="inline-flex min-w-0 items-center gap-1">
          <LayersIcon aria-hidden className="size-3 shrink-0" />
          {parent ? (
            <span className="min-w-0 truncate">
              <T>
                Started by{" "}
                <Var>
                  <bdi dir={textDirection(title)}>{title}</bdi>
                </Var>
              </T>
            </span>
          ) : (
            <bdi className="truncate">{title}</bdi>
          )}
        </span>
      ) : null}
    </p>
  );
}
