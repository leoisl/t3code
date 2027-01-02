import type { AutoScrollOptions } from "@dnd-kit/core";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react";
import { useRef, type RefObject } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import type { useThreadActions } from "../../hooks/useThreadActions";
import { threadKeyOf as keyOf } from "../../lib/threadKey";
import { projectGroupHolds } from "../../lib/projectGroupHolds";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { readEnvironmentThreadGroupsEnabled, readThreadShell } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import type { SidebarSection } from "../Sidebar.logic";
import { useSetThreadGroups } from "../ThreadGroupDialog";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { sidebarFolderRowId } from "./SidebarProjectFolderHeader";
import type { useSidebarOutlines } from "./SidebarThreadGroup";

type Thread = EnvironmentThreadShell;
type Point = { readonly x: number; readonly y: number };

/** The project folder that a grouped thread leaves its group for. It lists during the drag only. */
export function ownFolderOfDragged(
  drag: { readonly activeKey: string; readonly activeSection: SidebarSection } | null,
  threads: ReadonlyArray<Thread>,
  projectGroups: ReadonlyArray<SidebarProjectSnapshot>,
): string | null {
  if (drag === null || (drag.activeSection !== "pinned" && drag.activeSection !== "active")) {
    return null;
  }
  const dragged = threads.find((thread) => keyOf(thread) === drag.activeKey);
  return dragged?.group
    ? (projectGroups.find((group) => projectGroupHolds(group, dragged))?.projectKey ?? null)
    : null;
}

/** A row below another one belongs where the outermost one does. */
function outermostRow(element: Element): Element | null {
  const row = element.closest("li");
  return (row?.parentElement && outermostRow(row.parentElement)) ?? row;
}

/**
 * Folders own the list's order below Pinned, so a drop there only changes the group: a group's
 * heading or rows take the threads in, and the threads' own folder takes them out.
 */
export function useFolderGroupMoves(input: {
  /** Null without folders, where the list sorts and a group takes a thread in at its place. */
  readonly folders: ReadonlyArray<{ readonly group: SidebarProjectSnapshot }> | null;
  readonly groupOutlines: ReturnType<typeof useSidebarOutlines>["groupOutlines"];
  readonly sectionByThreadKey: ReadonlyMap<string, SidebarSection>;
  readonly threadByKey: ReadonlyMap<string, Thread>;
  readonly isInProfile: ((thread: Thread) => boolean) | null;
  readonly listRef: RefObject<HTMLElement | null>;
  readonly setThreadGroups: ReturnType<typeof useSetThreadGroups>;
  readonly unpinThread: ReturnType<typeof useThreadActions>["unpinThread"];
}) {
  const gt = useGT();
  const m = useMessages();
  const { folders, groupOutlines, isInProfile, threadByKey } = input;
  const resolveGroupMove = useStableCallback(
    (point: Point, dragKey: string | null, dragged: ReadonlyArray<ScopedThreadRef>) => {
      const section = input.sectionByThreadKey.get(dragKey ?? "");
      if (dragKey === null || folders === null) return null;
      if (section !== "pinned" && section !== "active") return null;
      // A lifted pinned row lies between the pointer and what takes it.
      const lifted = `[data-sidebar-row="${CSS.escape(dragKey)}"]`;
      const item = document
        .elementsFromPoint(point.x, point.y)
        .map(outermostRow)
        .find((row) => row && !row.querySelector(lifted));
      const over = item?.querySelector<HTMLElement>("[data-sidebar-row]");
      const targetId = over?.dataset.sidebarParent ?? over?.dataset.sidebarRow ?? "";
      const row = input.listRef.current?.querySelector<HTMLElement>(
        `[data-sidebar-row="${CSS.escape(targetId)}"]`,
      );
      // A selected thread that moved to an account of another profile is no longer listed.
      const threads = dragged
        .flatMap((ref) => readThreadShell(ref) ?? [])
        .filter((thread) => isInProfile?.(thread) ?? true);
      const outline = groupOutlines.get(targetId);
      // The list itself sorts a pinned thread into and out of a pinned group. It moves only that one.
      if (section === "pinned" && outline?.section === "pinned" && dragged.length === 1)
        return null;
      const folder = folders.find(
        (candidate) => sidebarFolderRowId(candidate.group.projectKey) === targetId,
      )?.group;
      const accepts = outline
        ? outline.section === "pinned" || outline.section === "active"
        : folder !== undefined && threads.every((thread) => projectGroupHolds(folder, thread));
      const moved = threads.filter(
        (thread) => (threadByKey.get(keyOf(thread)) ?? thread).group?.id !== outline?.group.id,
      );
      if (
        !row ||
        !accepts ||
        moved.length === 0 ||
        !moved.every(
          (thread) =>
            readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope) &&
            readEnvironmentThreadGroupsEnabled(thread.environmentId),
        )
      ) {
        return null;
      }
      const draggedRef = parseScopedThreadKey(dragKey);
      const title =
        groupOutlines.get(dragKey)?.group.name ||
        (draggedRef && readThreadShell(draggedRef)?.title.trim()) ||
        gt`Thread`;
      return {
        row,
        ghost: { title, count: dragged.length },
        threads: moved,
        group: outline?.group ?? null,
        section: outline?.section,
      };
    },
  );
  const applyGroupMove = useStableCallback(
    async (move: NonNullable<ReturnType<typeof resolveGroupMove>>) => {
      void input.setThreadGroups(move.threads.map((thread) => ({ thread, group: move.group })));
      if (move.section === "pinned") return;
      // A pin would take the thread, and any group it joins, back to Pinned.
      const results = await Promise.all(
        move.threads
          .filter((thread) => thread.pinnedAt != null)
          .map((thread) => input.unpinThread(scopeThreadRef(thread.environmentId, thread.id))),
      );
      const failed = results.find((result) => result._tag === "Failure");
      if (!failed || isAtomCommandInterrupted(failed)) return;
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to unpin thread`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(failed), m) ?? gt`An error occurred.`,
        }),
      );
    },
  );
  return { resolveGroupMove, applyGroupMove };
}

/**
 * What folders change in the drag itself: the list still scrolls while a thread moves over it, and
 * then the last move is judged again, because another row is under the pointer.
 */
export function useFolderDrag(input: {
  readonly hasFolders: boolean;
  /** Pinned sorts also between folders, below a label that shows for the drag only. */
  readonly isSorting: boolean;
  readonly isOutsideList: boolean;
  readonly autoScroll: AutoScrollOptions;
  readonly onMove: (point: { x: number; y: number }) => boolean;
  readonly onFinish: (started: boolean) => void;
}) {
  const { hasFolders, isOutsideList, isSorting } = input;
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  return {
    onMove: useStableCallback((point: { x: number; y: number }) => {
      lastPointRef.current = point;
      return input.onMove(point);
    }),
    onFinish: useStableCallback((started: boolean) => {
      lastPointRef.current = null;
      input.onFinish(started);
    }),
    onScroll: useStableCallback(() => {
      if (hasFolders && lastPointRef.current) input.onMove(lastPointRef.current);
    }),
    /**
     * A folder can list for the drag only. The rows below it move back when it goes, so the scroll
     * stays.
     */
    autoScroll: hasFolders
      ? { ...input.autoScroll, layoutShiftCompensation: isSorting, enabled: !isOutsideList }
      : null,
  };
}
