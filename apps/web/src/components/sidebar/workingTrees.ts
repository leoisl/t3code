import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { adjacentGroupMembers } from "@t3tools/client-runtime/state/thread-groups";
import {
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@t3tools/client-runtime/state/thread-inbox";
import { hasUnseenPermissionDenial } from "@t3tools/client-runtime/state/thread-settled";

import { threadKeyOf } from "../../lib/threadKey";
import { asksInText, readAnswersAtom } from "../../state/plainQuestions";
import { useUiStateStore } from "../../uiStateStore";
import {
  orderItemsByPreferredIds,
  type resolveSidebarDropTarget,
  resolveThreadLastVisitedAt,
  type SidebarSection,
} from "../Sidebar.logic";
import type { SidebarThreadTree } from "./SidebarThreadTree";

type Thread = EnvironmentThreadShell;

interface WorkLists {
  readonly activeThreads: ReadonlyArray<Thread>;
  readonly workingThreads: ReadonlyArray<Thread>;
  readonly visibleThreads: ReadonlyArray<Thread>;
  readonly isWorking: (thread: Thread) => boolean;
  readonly inboxReturnAt: (thread: Thread) => number | undefined;
}

type Tree = Pick<SidebarThreadTree, "roots" | "descendantsOf" | "sleepers">;

interface Holds {
  /** The order of a drop in Active that has not landed yet. */
  readonly dropOrder: ReadonlyArray<string> | null;
  /** The row whose title the user edits, and where it was when that began. */
  readonly renamingRow: { readonly key: string; readonly section: SidebarSection } | null;
}

/**
 * Lists each thread with all below it in either Active or Working, also in a group, which can then
 * have a heading in both. In Working are those in which something goes on and nothing waits for the
 * user. T3 Code itself leaves the threads of a group in Active.
 */
function placeByWork<Lists extends WorkLists>(
  lists: Lists,
  tree: Tree,
  onlyWaits: (thread: Thread) => boolean,
  { dropOrder, renamingRow }: Holds,
): Lists {
  const { activeThreads, workingThreads, isWorking } = lists;
  // A done thread below another one is in Settled, which does not tell where its tree was.
  const held =
    renamingRow?.section === "active" || renamingRow?.section === "working" ? renamingRow : null;
  const isBusy = (root: Thread) => {
    const all = [root, ...tree.descendantsOf(root)];
    if (held && all.some((thread) => threadKeyOf(thread) === held.key))
      return held.section === "working";
    const open = all.filter((thread) => thread.settledOverride !== "settled");
    return open.some(isWorking) && open.every((thread) => isWorking(thread) || onlyWaits(thread));
  };
  // Threads below another one show in its row, whichever list they are in.
  const busy = new Set(tree.roots([...activeThreads, ...workingThreads]).filter(isBusy));
  const back = new Set(tree.roots(workingThreads).filter((thread) => !busy.has(thread)));
  const joining = activeThreads.filter((thread) => busy.has(thread));
  if (back.size === 0 && joining.length === 0) return lists;
  // Those that leave are sorted, too, because they still hold the place of their group.
  const active =
    back.size === 0
      ? activeThreads
      : orderItemsByPreferredIds({
          items: adjacentGroupMembers(
            sortInboxThreadsByReturn(
              [...activeThreads, ...back],
              lists.inboxReturnAt,
              lists.visibleThreads,
            ),
            true,
          ),
          preferredIds: dropOrder ?? [],
          getId: threadKeyOf,
        });
  const working = [...workingThreads.filter((thread) => !back.has(thread)), ...joining];
  return {
    ...lists,
    activeThreads: active.filter((thread) => !busy.has(thread)),
    workingThreads: adjacentGroupMembers(sortWorkingThreadsBySend(working), true),
  };
}

/** The lists with every tree in Active or Working as a whole. */
export function useTreesByWork<Lists extends WorkLists>(
  lists: Lists,
  tree: Tree,
  input: Holds & { readonly isOn: boolean },
): Lists {
  // As text, so that an answer or a visit renders the sidebar again only if it changes something here.
  const sleepersThat = (needTheUser: (key: string, thread: Thread) => boolean) =>
    [...tree.sleepers]
      .filter(([key, thread]) => needTheUser(key, thread))
      .map(([key]) => key)
      .join("\n");
  const asking = useAtomValue(readAnswersAtom, (answers) =>
    sleepersThat((key, thread) => asksInText(thread, answers[key])),
  );
  const blocked = useUiStateStore(({ threadLastVisitedAtById: visits }) =>
    sleepersThat((key, thread) => {
      const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, visits[key]);
      return hasUnseenPermissionDenial({ ...thread, lastVisitedAt });
    }),
  );
  if (!input.isOn) return lists;
  // A parent that sleeps for its children can still need the user itself.
  const needTheUser = new Set(`${asking}\n${blocked}`.split("\n"));
  const onlyWaits = (thread: Thread) =>
    tree.sleepers.has(threadKeyOf(thread)) && !needTheUser.has(threadKeyOf(thread));
  return placeByWork(lists, tree, onlyWaits, input);
}

type OrderKeys = ReadonlyMap<string, string | null>;
type DropTarget = NonNullable<ReturnType<typeof resolveSidebarDropTarget>>;

/** The rows of Active and Working in the order of their places. A group sits at its first one's. */
export function rowsByPlace(
  rows: ReadonlyArray<Thread>,
  orderKeys: OrderKeys,
): ReadonlyArray<Thread> {
  const placeOf = (thread: Thread) => orderKeys.get(threadKeyOf(thread)) ?? "";
  return [...rows].sort((left, right) => {
    const [a, b] = [placeOf(left), placeOf(right)];
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

/**
 * A drop in Active with the rows in Working in mind, from where they hold the place of their group:
 * - Beside another group, the bound is the first row of that group.
 * - On top of a group is above all of its rows, but not above another group that is all in Working.
 * - When the first row leaves its group, the next one takes the place over.
 */
export function dropBesideWorking(
  target: DropTarget,
  draggedKey: string,
  rows: ReturnType<typeof rowsByPlace>,
): DropTarget {
  const { bounds, heir: _listedHeir, ...rest } = target;
  const grouped = rows.filter((row) => row.group);
  const groupOf = (key: string | null) =>
    grouped.find((row) => threadKeyOf(row) === key)?.group?.id;
  const keysIn = (groupId: string | undefined) =>
    grouped.filter((row) => row.group?.id === groupId).map(threadKeyOf);
  const boundOf = (key: string | null) => {
    const groupId = groupOf(key);
    return groupId === undefined || groupId === target.group ? key : keysIn(groupId)[0]!;
  };
  const topOf = (groupId: string) => {
    const first = grouped.findIndex((row) => row.group?.id === groupId);
    const above = grouped[first - 1];
    return { before: above ? threadKeyOf(above) : null, after: threadKeyOf(grouped[first]!) };
  };
  const [first, next] = keysIn(groupOf(draggedKey));
  return {
    ...rest,
    ...(first === draggedKey && next !== undefined && { heir: next }),
    ...(bounds && {
      bounds:
        target.group !== null && target.above?.length === 0
          ? topOf(target.group)
          : { before: boundOf(bounds.before), after: boundOf(bounds.after) },
    }),
  };
}

/**
 * Whether the dragged row's own place fits the drop. If not, it needs a new one, also when the rows
 * in Active keep their order: one of those in Working can be in between.
 */
export function fitsDrop(
  { bounds }: DropTarget,
  draggedKey: string,
  rows: ReturnType<typeof rowsByPlace>,
): boolean {
  if (!bounds) return true;
  const indexOf = (key: string) => rows.findIndex((row) => threadKeyOf(row) === key);
  const { before, after } = bounds;
  const own = indexOf(draggedKey);
  return (before === null || indexOf(before) < own) && (after === null || own < indexOf(after));
}
