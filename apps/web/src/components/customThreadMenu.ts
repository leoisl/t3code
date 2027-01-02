import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuItem, ContextMenuSource, LocalApi } from "@t3tools/contracts/ipc";
import type { AnyRouter } from "@tanstack/react-router";

import type { MessageResolver } from "../i18n/messages";
import {
  type OpenBesideMenuId,
  openBesideMenuItems,
  runOpenBesideMenuItem,
} from "../lib/openBeside";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { setThreadMuted, threadMutedAtom } from "../state/threadMute";
import { joinMenuGroups } from "./threadActionMenu.logic";

export const readAlertsMuted = (threadRef: ScopedThreadRef): boolean =>
  appAtomRegistry.get(threadMutedAtom(scopedThreadKey(threadRef)));

/** Runs a `CustomThreadMenuId`. False for any other menu id. */
export function runCustomThreadMenuItem(
  id: string,
  threadRef: ScopedThreadRef,
  router: AnyRouter,
): boolean {
  if (id === "mute" || id === "unmute") {
    setThreadMuted(appAtomRegistry, threadRef, id === "mute");
    return true;
  }
  return runOpenBesideMenuItem(id, threadRef, router);
}

/** A thread's menu with Open beside on top. */
export const withOpenBeside = <T extends string>(
  items: ReadonlyArray<ContextMenuItem<T>>,
  threadRef: ScopedThreadRef,
  resolve: MessageResolver,
  router: AnyRouter,
) => joinMenuGroups<T | OpenBesideMenuId>([openBesideMenuItems(threadRef, resolve, router), items]);

/** The app's context menu with Open beside on top. It runs our own choices itself and returns null. */
export function customThreadMenu(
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
      const clicked = await api.contextMenu.show(
        withOpenBeside(items, threadRef, resolve, router),
        ...rest,
      );
      if (clicked === null || runCustomThreadMenuItem(clicked, threadRef, router)) return null;
      return clicked as T;
    },
  };
}
