import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { filterSearchableThreads } from "@t3tools/client-runtime/state/thread-search";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuItem, ContextMenuSource, LocalApi } from "@t3tools/contracts/ipc";
import type { AnyRouter } from "@tanstack/react-router";
import { msg } from "gt-react";

import { joinMenuGroups } from "../components/threadActionMenu.logic";
import type { MessageResolver } from "../i18n/messages";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readVisibleThreadShells } from "../state/entities";
import { threadParentsAtom } from "../state/threadTree";
import { isThreadPoppedOut } from "../threadPopoutStore";
import { buildThreadRouteParams, resolveThreadRouteRef } from "../threadRoutes";
import { besideComposerSelector } from "./besideFocus";
import { canOpenThreadInPanel } from "./sideChatPane";
import { requestWorkspaceFocus } from "./workspaceFocus";

export type OpenBesideMenuId = "beside" | "beside:main" | `beside:thread:${string}`;

const MAX_CHOICES = 12;

/** The thread in the main view, read when it is needed: a new thread or another page has none. */
const readMainRef = (router: AnyRouter): ScopedThreadRef | null =>
  resolveThreadRouteRef(router.state.matches.at(-1)?.params ?? {});

/** The thread that `mainRef`'s panel shows right now. */
function isShownBeside(threadRef: ScopedThreadRef, mainRef: ScopedThreadRef): boolean {
  const surface = selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, mainRef);
  return (
    surface?.kind === "thread" &&
    surface.threadId === threadRef.threadId &&
    mainRef.environmentId === threadRef.environmentId
  );
}

/** Shows a thread to the right of the open one and focuses it. False where that isn't possible. */
export function openBeside(threadRef: ScopedThreadRef, router: AnyRouter): boolean {
  const mainRef = readMainRef(router);
  if (!canOpenThreadInPanel(threadRef, mainRef)) return false;
  useRightPanelStore.getState().openThread(mainRef, threadRef.threadId);
  requestWorkspaceFocus({ area: "panel", selector: besideComposerSelector(threadRef.threadId) });
  return true;
}

/** The threads to offer beside the open one: its parent and children, its group, then the newest. */
function choicesBeside(mainRef: ScopedThreadRef) {
  const shells = readVisibleThreadShells();
  const main = shells.find(
    (shell) => shell.id === mainRef.threadId && shell.environmentId === mainRef.environmentId,
  );
  const parents = appAtomRegistry.get(threadParentsAtom);
  const mainKey = scopedThreadKey(mainRef);
  const rank = (shell: (typeof shells)[number]) => {
    const key = scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id));
    if (parents[mainKey] === key || parents[key] === mainKey) return 0;
    return main?.group && shell.group?.id === main.group.id ? 1 : 2;
  };
  const open = sortThreads(
    filterSearchableThreads(shells).filter((shell) => {
      const ref = scopeThreadRef(shell.environmentId, shell.id);
      return (
        shell.settledOverride !== "settled" &&
        canOpenThreadInPanel(ref, mainRef) &&
        !isShownBeside(ref, mainRef)
      );
    }),
    "updated_at",
  );
  return open.toSorted((left, right) => rank(left) - rank(right)).slice(0, MAX_CHOICES);
}

/**
 * What a thread's menu offers: to open it beside the open thread or, from there, in the main view.
 * The open thread's own menu lists the threads to put beside it.
 */
export function openBesideMenuItems(
  threadRef: ScopedThreadRef,
  resolve: MessageResolver,
  router: AnyRouter,
): ReadonlyArray<ContextMenuItem<OpenBesideMenuId>> {
  const mainRef = readMainRef(router);
  if (mainRef === null || isThreadPoppedOut(threadRef)) return [];
  if (isShownBeside(threadRef, mainRef)) {
    return [
      { id: "beside:main", label: resolve(msg("Open in main view")), icon: "arrow-up-right" },
    ];
  }
  const label = resolve(msg({ context: "open the thread next to the open one" })`Open beside`);
  if (scopedThreadKey(threadRef) !== scopedThreadKey(mainRef)) {
    return canOpenThreadInPanel(threadRef, mainRef)
      ? [{ id: "beside", label, icon: "columns-2" }]
      : [];
  }
  const children = choicesBeside(mainRef).map((shell) => ({
    id: `beside:thread:${shell.id}` as const,
    label: shell.title,
  }));
  return children.length === 0 ? [] : [{ id: "beside", label, icon: "columns-2", children }];
}

/** Runs a choice of `openBesideMenuItems`. False for any other menu id. */
export function runOpenBesideMenuItem(
  id: string,
  threadRef: ScopedThreadRef,
  router: AnyRouter,
): boolean {
  if (id !== "beside" && !id.startsWith("beside:")) return false;
  if (id === "beside:main") {
    const mainRef = readMainRef(router);
    if (mainRef !== null) {
      useRightPanelStore.getState().closeSurface(mainRef, `thread:${threadRef.threadId}`);
    }
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
    return true;
  }
  const threadId = id.slice("beside:thread:".length) as ScopedThreadRef["threadId"];
  openBeside(id === "beside" ? threadRef : { ...threadRef, threadId }, router);
  return true;
}

/** The app's context menu with the choices above on top. It runs those itself and returns null. */
export function besideContextMenu(
  api: Pick<LocalApi, "contextMenu">,
  threadRef: ScopedThreadRef,
  resolve: MessageResolver,
  router: AnyRouter,
) {
  return {
    show: async <T extends string>(
      items: ReadonlyArray<ContextMenuItem<T>>,
      ...rest: [
        position?: { x: number; y: number },
        source?: ContextMenuSource,
        options?: { minWidth: number },
      ]
    ): Promise<T | null> => {
      const beside = openBesideMenuItems(threadRef, resolve, router);
      const clicked = await api.contextMenu.show(
        joinMenuGroups<T | OpenBesideMenuId>([beside, items]),
        ...rest,
      );
      if (clicked === null || runOpenBesideMenuItem(clicked, threadRef, router)) return null;
      return clicked as T;
    },
  };
}
