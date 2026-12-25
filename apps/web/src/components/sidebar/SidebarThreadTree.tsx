import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import {
  groupsOfOneTree,
  isNewsToParent,
  nestThreadChildren,
  sleepsForChildren,
} from "@t3tools/client-runtime/state/thread-tree";
import * as Schema from "effect/Schema";
import { part, plural, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { childHistoryAtom, childHistoryOf, threadParentsAtom } from "../../state/threadTree";
import { openChildCountAtom } from "../../state/threadTreeService";
import { useUiStateStore } from "../../uiStateStore";
import { cn } from "~/lib/utils";
import { resolveHeadingStatus } from "./SidebarThreadGroup";
import { resolveThreadStatusPresentation, TopStatusIcon } from "./SidebarThreadRow";

type Thread = EnvironmentThreadShell;

const FOLDED_KEY = "t3code:sidebar:folded-threads:v1";
const FoldedKeys = Schema.Array(Schema.String);
const NOTHING_FOLDED: ReadonlyArray<string> = [];
const MAX_FOLDED = 200;
const NO_THREADS: ReadonlyArray<Thread> = [];

const keyOf = (thread: Pick<Thread, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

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

/** Threads that sleep until their children settle keep their place, so the lists see them awake. */
export function keepSleepingParentsListed(threads: ReadonlyArray<Thread>) {
  const sleepingKeys = new Set(threads.filter(sleepsForChildren).map(keyOf));
  return {
    sleepingKeys,
    threads:
      sleepingKeys.size === 0
        ? threads
        : threads.map((thread) =>
            sleepingKeys.has(keyOf(thread)) ? { ...thread, snoozedUntil: null } : thread,
          ),
  };
}

export type SidebarThreadTree = ReturnType<typeof useSidebarThreadTree>;

/** Which rows show below which, and which of them a fold hides. */
export function useSidebarThreadTree(input: {
  readonly pinnedThreads: ReadonlyArray<Thread>;
  readonly activeThreads: ReadonlyArray<Thread>;
  readonly workingThreads: ReadonlyArray<Thread>;
  readonly settledThreads: ReadonlyArray<Thread>;
  readonly workingShelfExpanded: boolean;
  readonly sleepingKeys: ReadonlySet<string>;
  readonly groupsOfOneTree: ReadonlySet<string>;
  readonly byProject: boolean;
  readonly routeKey: string | null;
}) {
  const parents = useAtomValue(threadParentsAtom);
  const history = useAtomValue(childHistoryAtom);
  const [storedFolds, setStoredFolds] = useLocalStorage(FOLDED_KEY, NOTHING_FOLDED, FoldedKeys);
  const folds = new Set(storedFolds);
  const workingKeys = new Set(input.workingThreads.map(keyOf));
  const childrenByKey = nestThreadChildren({
    parents,
    open: [...input.pinnedThreads, ...input.activeThreads, ...input.workingThreads],
    settled: input.settledThreads,
    isInReach: (thread) => input.workingShelfExpanded || !workingKeys.has(keyOf(thread)),
    keepsSettled: (parent, child) =>
      input.sleepingKeys.has(keyOf(parent)) &&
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
  return {
    sleepingKeys: input.sleepingKeys,
    routeRootKey,
    isNested: (thread: Thread) => parentKeyOf.has(keyOf(thread)),
    /** A list without the threads that show below another one. */
    roots: (threads: ReadonlyArray<Thread>) =>
      parentKeyOf.size === 0
        ? threads
        : threads.filter((thread) => !parentKeyOf.has(keyOf(thread))),
    childrenOf,
    visibleChildrenOf,
    descendantsOf,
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
export const showsChildrenWait = (tree: SidebarThreadTree, thread: Thread) =>
  tree.sleepingKeys.has(keyOf(thread)) && resolveThreadListStatus(thread) === "ready";

export function ThreadFoldButton(props: {
  readonly thread: Thread;
  readonly folded: boolean;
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
      className="-ms-1 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-icon-muted outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <ChevronDownIcon
        aria-hidden
        className={cn("size-3", props.folded && "-rotate-90 rtl:rotate-90")}
      />
    </button>
  );
}

/** How many threads are below, and while they are folded away, their most urgent status. */
export function ThreadChildCount(props: {
  readonly compact: boolean;
  readonly childCount: number;
  readonly settledCount: number;
  readonly foldedThreads: ReadonlyArray<Thread> | null;
}) {
  const gt = useGT();
  const localLastVisitedAtById = useUiStateStore((state) =>
    props.foldedThreads ? state.threadLastVisitedAtById : null,
  );
  const heading =
    props.foldedThreads && localLastVisitedAtById
      ? resolveHeadingStatus(props.foldedThreads, localLastVisitedAtById)
      : null;
  const status = heading ? resolveThreadStatusPresentation(gt, { ...heading, woke: false }) : null;
  const { childCount, settledCount } = props;
  return (
    <span className="me-auto inline-flex shrink-0 items-center gap-1 text-xs font-normal text-secondary-label tabular-nums">
      {props.compact
        ? null
        : settledCount > 0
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
      {status ? (
        <>
          <TopStatusIcon icon={status.icon} className={status.className} />
          <span className="sr-only">{status.label}</span>
        </>
      ) : null}
    </span>
  );
}

/** What a thread that sleeps for its children waits for. */
export function ChildrenWaitLabel(props: {
  readonly thread: Pick<Thread, "environmentId" | "id">;
}) {
  const gt = useGT();
  const count = useAtomValue(openChildCountAtom(keyOf(props.thread)));
  return (
    <span className="truncate">
      {count === null
        ? "∞"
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
            )}`}
    </span>
  );
}
