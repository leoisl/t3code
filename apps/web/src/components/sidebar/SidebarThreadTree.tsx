import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { adjacentGroupMembers } from "@t3tools/client-runtime/state/thread-groups";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import {
  CHILDREN_SNOOZE_UNTIL,
  groupsOfOneTree,
  isNewsToParent,
  nestThreadChildren,
  sleepersAwayWithParent,
  sleepsForChildren,
} from "@t3tools/client-runtime/state/thread-tree";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { part, plural, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { threadKeyOf as keyOf } from "../../lib/threadKey";
import { readThreadShell } from "../../state/entities";
import { childHistoryAtom, childHistoryOf, threadParentsAtom } from "../../state/threadTree";
import { openChildCountAtom } from "../../state/threadTreeService";
import { useUiStateStore } from "../../uiStateStore";
import { cn } from "~/lib/utils";
import type { SidebarSection } from "../Sidebar.logic";
import { resolveHeadingStatus } from "./SidebarThreadGroup";
import {
  resolveThreadStatusPresentation,
  type SortableThreadRow,
  TopStatusIcon,
} from "./SidebarThreadRow";

type Thread = EnvironmentThreadShell;

const FOLDED_KEY = "t3code:sidebar:folded-threads:v1";
const FoldedKeys = Schema.Array(Schema.String);
const NOTHING_FOLDED: ReadonlyArray<string> = [];
const MAX_FOLDED = 200;
const NO_THREADS: ReadonlyArray<Thread> = [];

// Kept, so that a row renders again only when its thread changes.
const ungroupedThreads = new WeakMap<Thread, Thread>();
const withoutGroup = (thread: Thread): Thread => {
  let ungrouped = ungroupedThreads.get(thread);
  if (!ungrouped) ungroupedThreads.set(thread, (ungrouped = { ...thread, group: null }));
  return ungrouped;
};

/** Lists a tree that is all its group holds as if it had no group, so its name shows once. */
export function useTreesWithoutHeading(threads: ReadonlyArray<Thread>, byProject: boolean) {
  const parents = useAtomValue(threadParentsAtom);
  const groupIds = groupsOfOneTree({ parents, threads, byProject });
  return {
    groupIds,
    threads:
      groupIds.size === 0
        ? threads
        : threads.map((thread) =>
            thread.group && groupIds.has(thread.group.id) && thread.settledOverride !== "settled"
              ? withoutGroup(thread)
              : thread,
          ),
  };
}

/** The thread with its group, which its menu and moves need although the list leaves it out. */
export const withStoredGroup = <T extends Thread | undefined>(thread: T): T =>
  thread && {
    ...thread,
    group: readThreadShell(scopeThreadRef(thread.environmentId, thread.id))?.group ?? null,
  };

/** What a group's Snooze puts to sleep: not the settled threads below a parent in the group. */
export const membersToSnooze = (group: {
  readonly section: SidebarSection;
  readonly members: ReadonlyArray<Thread>;
}) =>
  group.members.filter(
    (member) => group.section === "settled" || member.settledOverride !== "settled",
  );

/** Threads that sleep until their children settle keep their place, so the lists see them awake. */
export function keepSleepingParentsListed(threads: ReadonlyArray<Thread>) {
  const sleepers = new Map(
    threads.filter(sleepsForChildren).map((thread) => [keyOf(thread), thread] as const),
  );
  return {
    /** The same threads asleep, by key. */
    sleepers,
    threads:
      sleepers.size === 0
        ? threads
        : threads.map((thread) =>
            sleepers.has(keyOf(thread)) ? { ...thread, snoozedUntil: null } : thread,
          ),
  };
}

/** Moves those of them to Snoozed that are below a thread which the user put to sleep. */
export function useSleepersAway<Lists extends SidebarLists>(
  lists: Lists,
  sleepers: ReadonlyMap<string, Thread>,
): Lists {
  const parents = useAtomValue(threadParentsAtom);
  if (sleepers.size === 0 || lists.snoozedThreads.length === 0) return lists;
  const listed = [...lists.pinnedThreads, ...lists.activeThreads, ...lists.workingThreads];
  const awayKeys = sleepersAwayWithParent({
    parents,
    threads: [...listed, ...lists.snoozedThreads, ...lists.settledThreads],
    awake: listed.filter((thread) => !sleepers.has(keyOf(thread))),
    sleepers: sleepers.keys(),
    snoozed: new Set(lists.snoozedThreads.map(keyOf)),
  });
  if (awayKeys.size === 0) return lists;
  const stays = (thread: Thread) => !awayKeys.has(keyOf(thread));
  return {
    ...lists,
    activeThreads: lists.activeThreads.filter(stays),
    workingThreads: lists.workingThreads.filter(stays),
    snoozedThreads: adjacentGroupMembers(
      [...lists.snoozedThreads, ...[...sleepers.values()].filter((thread) => !stays(thread))],
      true,
    ),
  };
}

export type SidebarThreadTree = ReturnType<typeof useSidebarThreadTree>;

interface ThreadLists {
  readonly pinnedThreads: ReadonlyArray<Thread>;
  readonly activeThreads: ReadonlyArray<Thread>;
  readonly workingThreads: ReadonlyArray<Thread>;
  readonly settledThreads: ReadonlyArray<Thread>;
}
interface SidebarLists extends ThreadLists {
  readonly snoozedThreads: ReadonlyArray<Thread>;
}

/** Which rows show below which, and which of them a fold hides. */
export function useSidebarThreadTree(
  lists: ThreadLists,
  input: {
    readonly workingShelfExpanded: boolean;
    readonly sleepers: ReadonlyMap<string, Thread>;
    readonly groupsOfOneTree: ReadonlySet<string>;
    readonly byProject: boolean;
    readonly routeKey: string | null;
  },
) {
  const parents = useAtomValue(threadParentsAtom);
  const history = useAtomValue(childHistoryAtom);
  const [storedFolds, setStoredFolds] = useLocalStorage(FOLDED_KEY, NOTHING_FOLDED, FoldedKeys);
  const folds = new Set(storedFolds);
  const workingKeys = new Set(lists.workingThreads.map(keyOf));
  const childrenByKey = nestThreadChildren({
    parents,
    open: [...lists.pinnedThreads, ...lists.activeThreads, ...lists.workingThreads],
    settled: lists.settledThreads,
    isInReach: (thread) => input.workingShelfExpanded || !workingKeys.has(keyOf(thread)),
    keepsSettled: (parent, child) =>
      input.sleepers.has(keyOf(parent)) &&
      isNewsToParent(
        parent,
        child,
        childHistoryOf(history, scopeThreadRef(child.environmentId, child.id)),
      ),
    groupsOfOneTree: input.groupsOfOneTree,
    byProject: input.byProject,
  });
  const parentKeyOf = new Map(
    [...childrenByKey].flatMap(([parentKey, children]) =>
      children.map((child) => [keyOf(child), parentKey] as const),
    ),
  );
  // The open thread and the rows it sits below stay in sight.
  const routePath = new Set<string>();
  let routeRootKey = input.routeKey;
  for (let at = input.routeKey ?? undefined; at !== undefined; at = parentKeyOf.get(at)) {
    routePath.add(at);
    routeRootKey = at;
  }
  const childrenOf = (thread: Thread) => childrenByKey.get(keyOf(thread)) ?? NO_THREADS;
  const visibleChildrenOf = (thread: Thread) =>
    folds.has(keyOf(thread))
      ? childrenOf(thread).filter((child) => routePath.has(keyOf(child)))
      : childrenOf(thread);
  const descendantsOf = (thread: Thread): ReadonlyArray<Thread> =>
    childrenOf(thread).flatMap((child) => [child, ...descendantsOf(child)]);
  const withVisibleRows = (thread: Thread): ReadonlyArray<Thread> => [
    thread,
    ...visibleChildrenOf(thread).flatMap(withVisibleRows),
  ];
  const visibleKeysFrom = (key: string): ReadonlyArray<string> => [
    key,
    ...(childrenByKey.get(key) ?? NO_THREADS)
      .map(keyOf)
      .filter((childKey) => !folds.has(key) || routePath.has(childKey))
      .flatMap(visibleKeysFrom),
  ];
  /** A list without the threads that show below another one. */
  const roots = (threads: ReadonlyArray<Thread>) =>
    parentKeyOf.size === 0 ? threads : threads.filter((thread) => !parentKeyOf.has(keyOf(thread)));
  return {
    sleepers: input.sleepers,
    routeRootKey,
    /** The open thread and all rows around it in its tree. */
    routeRowKeys: new Set(routeRootKey === null ? [] : visibleKeysFrom(routeRootKey)),
    roots,
    /** The lists with only the threads that have a row of their own. */
    rowsOf: <Lists extends ThreadLists>(all: Lists): Lists => {
      const activeThreads = roots(all.activeThreads);
      return {
        ...all,
        pinnedThreads: roots(all.pinnedThreads),
        // The order of folders can alternate between groups, but each group lists under one heading.
        activeThreads: input.byProject ? adjacentGroupMembers(activeThreads, true) : activeThreads,
        workingThreads: roots(all.workingThreads),
        settledThreads: roots(all.settledThreads),
      };
    },
    /** The section of each thread that shows below another one: its own if it is settled. */
    sectionsBelow: (sections: ReadonlyMap<string, SidebarSection>) => {
      const settledKeys = new Set(lists.settledThreads.map(keyOf));
      return [...parentKeyOf.keys()].flatMap((key) => {
        let root = key;
        for (let up = parentKeyOf.get(root); up !== undefined; up = parentKeyOf.get(up)) root = up;
        const section = settledKeys.has(key) ? "settled" : sections.get(root);
        return section === undefined ? [] : [[key, section] as const];
      });
    },
    /**
     * Leaves out those that wait for their children below another one of these. They are away and back
     * with that one, and what is done to themselves would end the wait.
     */
    withoutWaiting: (threads: ReadonlyArray<Thread>) => {
      const keys = threads.map(keyOf);
      const awayKeys = sleepersAwayWithParent({
        parents,
        threads: [
          ...lists.pinnedThreads,
          ...lists.activeThreads,
          ...lists.workingThreads,
          ...threads,
        ],
        awake: NO_THREADS,
        sleepers: keys.filter((key) => input.sleepers.has(key)),
        snoozed: new Set(keys),
      });
      return awayKeys.size === 0 ? threads : threads.filter((each) => !awayKeys.has(keyOf(each)));
    },
    childrenOf,
    visibleChildrenOf,
    descendantsOf,
    withDescendants: (threads: ReadonlyArray<Thread>) =>
      parentKeyOf.size === 0
        ? threads
        : threads.flatMap((thread) => [thread, ...descendantsOf(thread)]),
    withVisibleRows,
    /** A thread group holds what shows under its heading. */
    asGroupMembers: (threads: ReadonlyArray<Thread>) =>
      parentKeyOf.size === 0
        ? threads
        : threads.flatMap((thread) => {
            const { group } = thread;
            return group
              ? [thread, ...descendantsOf(thread).map((child) => ({ ...child, group }))]
              : [thread];
          }),
    /** Changes when a row appears below another one or leaves it. */
    layoutKey: [...childrenByKey]
      .map(
        ([key, children]) => `${key}${folds.has(key) ? "-" : "+"}${children.map(keyOf).join(",")}`,
      )
      .join("\n"),
    isFolded: (thread: Thread) => folds.has(keyOf(thread)),
    toggleFold: (thread: Thread) => {
      const key = keyOf(thread);
      setStoredFolds((keys) =>
        keys.includes(key) ? keys.filter((id) => id !== key) : [...keys, key].slice(-MAX_FOLDED),
      );
    },
  };
}

/** Whether the row says what it waits for. Work and requests of its own come first. */
const showsChildrenWait = (tree: SidebarThreadTree, thread: Thread) =>
  tree.sleepers.has(keyOf(thread)) && resolveThreadListStatus(thread) === "ready";

/** Set for a row below the thread that started it. */
export interface PlaceBelowThread {
  readonly parentKey: string;
  readonly isLast: boolean;
}

/** What the tree adds to a thread's row or decides otherwise. Goes after the row's own props. */
export function threadTreeRowProps(
  tree: SidebarThreadTree,
  thread: Thread,
  input: {
    readonly variant: ComponentProps<typeof SortableThreadRow>["variant"];
    readonly group:
      | { readonly collapsed: boolean; readonly members: ReadonlyArray<Thread> }
      | undefined;
    readonly below: PlaceBelowThread | undefined;
    readonly settledKeys: ReadonlySet<string>;
    readonly renderBelow: (child: Thread, below: PlaceBelowThread) => ReactNode;
  },
): Partial<ComponentProps<typeof SortableThreadRow>> {
  const { below, group, settledKeys } = input;
  const variant = below ? "outline" : input.variant;
  const waitsForChildren = showsChildrenWait(tree, thread);
  const isDoneChild = below !== undefined && settledKeys.has(keyOf(thread));
  const children = tree.childrenOf(thread);
  const visibleChildren = tree.visibleChildrenOf(thread);
  const isFolded = tree.isFolded(thread);
  return {
    variant,
    ...(below ? { lastInGroup: below.isLast, navigationParent: below.parentKey } : {}),
    ...(group && !group.collapsed
      ? { lastInGroup: tree.roots(group.members).at(-1) === thread }
      : {}),
    ...(isDoneChild ? { variantAction: "unsettle" } : {}),
    ...(waitsForChildren ? { snoozedUntil: CHILDREN_SNOOZE_UNTIL } : {}),
    ...(waitsForChildren && variant !== "card" ? { variantAction: "unsnooze" } : {}),
    ...(children.length === 0
      ? {}
      : {
          fold: (
            <ThreadFoldButton
              thread={thread}
              folded={isFolded}
              place={
                variant === "card" ? "line-start" : variant === "outline" ? "after-icon" : "indent"
              }
              onToggle={() => tree.toggleFold(thread)}
            />
          ),
          childCount:
            // The wait says the number too.
            waitsForChildren && variant !== "card" ? null : (
              <ThreadChildCount
                childCount={children.length}
                settledCount={children.filter((child) => settledKeys.has(keyOf(child))).length}
              />
            ),
          foldedStatus: isFolded ? (
            <FoldedThreadsStatus
              threads={tree
                .descendantsOf(thread)
                .filter((child) => !showsChildrenWait(tree, child))}
            />
          ) : null,
          below:
            visibleChildren.length === 0 ? null : (
              <ul role="presentation" className="flex flex-col gap-px pt-px">
                {visibleChildren.map((child) =>
                  input.renderBelow(child, {
                    parentKey: keyOf(thread),
                    isLast: child === visibleChildren.at(-1),
                  }),
                )}
              </ul>
            ),
        }),
  };
}

function ThreadFoldButton(props: {
  readonly thread: Thread;
  readonly folded: boolean;
  readonly place: "line-start" | "after-icon" | "indent";
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <button
      type="button"
      data-sidebar-fold
      aria-expanded={!props.folded}
      aria-label={
        props.folded
          ? gt`Show the threads that ${{ title: props.thread.title }} started`
          : gt`Hide the threads that ${{ title: props.thread.title }} started`
      }
      onClick={(event) => {
        event.stopPropagation();
        props.onToggle();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className={cn(
        "inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-icon-muted outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        // Takes most of the line's gaps, which leaves the title that room.
        {
          "line-start": "-ms-1 -me-1",
          "after-icon": "-ms-2 -me-2.5",
          // Hangs in the empty indent, so the title lines up with the others.
          indent: "-ms-5 -me-2.5",
        }[props.place],
      )}
    >
      <ChevronDownIcon
        aria-hidden
        className={cn("size-3", props.folded && "-rotate-90 rtl:rotate-90")}
      />
    </button>
  );
}

/** How many threads are below. */
function ThreadChildCount(props: { readonly childCount: number; readonly settledCount: number }) {
  const gt = useGT();
  const { childCount, settledCount } = props;
  return (
    <span className="shrink-0 text-xs font-normal text-secondary-label tabular-nums">
      {settledCount > 0
        ? gt({
            context: "threads that a thread started",
          })`${{ settled: settledCount }} of ${{ total: childCount }} settled`
        : gt`${plural(
            { count: childCount },
            {
              one: part`${{ count: childCount }} child`,
              other: part`${{ count: childCount }} children`,
            },
          )}`}
    </span>
  );
}

/** The most urgent status of the threads that are folded away. */
function FoldedThreadsStatus(props: { readonly threads: ReadonlyArray<Thread> }) {
  const gt = useGT();
  const heading = resolveHeadingStatus(
    props.threads,
    useUiStateStore((state) => state.threadLastVisitedAtById),
  );
  if (!heading) return null;
  const status = resolveThreadStatusPresentation(gt, { ...heading, woke: false });
  if (!status) return null;
  return (
    <span className="inline-flex shrink-0 items-center">
      <TopStatusIcon icon={status.icon} className={status.className} />
      <span className="sr-only">{status.label}</span>
    </span>
  );
}

const NO_CHILD_COUNT = Atom.make(null);

/** What a thread that sleeps for its children waits for. Null for one that does not. */
export function useChildrenWait(thread: Pick<Thread, "environmentId" | "id"> | null) {
  const gt = useGT();
  const count = useAtomValue<number | null>(
    thread === null ? NO_CHILD_COUNT : openChildCountAtom(keyOf(thread)),
  );
  if (thread === null) return null;
  const text =
    count === null
      ? gt({ context: "snooze until woken by hand" })`Indefinitely`
      : count === 0
        ? gt({ context: "a sleeping thread starts to work again in a moment" })`Continues soon`
        : gt({
            context: "a sleeping thread wakes once the threads it started are settled",
          })`${plural(
            { count },
            {
              one: part`Until ${{ count }} child settles`,
              other: part`Until ${{ count }} children settle`,
            },
          )}`;
  return { count, text };
}

export function ChildrenWaitLabel(props: {
  readonly thread: Pick<Thread, "environmentId" | "id">;
}) {
  return <span className="truncate">{useChildrenWait(props.thread)?.text}</span>;
}
