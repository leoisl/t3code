import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { adjacentGroupMembers } from "@t3tools/client-runtime/state/thread-groups";
import { inboxActiveOrder } from "@t3tools/client-runtime/state/thread-inbox";
import {
  filterVisibleThreadListThreads,
  type VisibleThreadListThread,
} from "@t3tools/client-runtime/state/thread-list";
import {
  sortActiveThreadsByOrderKey,
  sortPinnedThreadsByOrderKey,
} from "@t3tools/client-runtime/state/thread-sort";
import { useMatches } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useState } from "react";

import type { DraftId } from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { showDraftInProfile } from "../../lib/draftFollowsProfile";
import {
  resolveSidebarProfile,
  resolveThreadSidebarProfile,
  type SidebarProfile,
  useSidebarProfileStore,
} from "../../sidebarProfile";
import type { useOlderSettledShelf } from "../../state/olderSettledShelf";
import { useThreadSelectionStore } from "../../threadSelectionStore";
import type { SidebarRouteReveal } from "./routeReveal";

type Thread = EnvironmentThreadShell;

/** Kept with the route reveal, which outlives a remount of the sidebar. */
interface ProfileRoute {
  // The route the sidebar's profile last saw, and whether the profile goes along with its thread.
  profileRoute?: string | null | undefined;
  profileFollows?: boolean;
}

/**
 * The profile to list. It goes along with the open thread, which stays listed when the user goes
 * to it and when it moves to another account. Picking a profile or reloading keeps the profile
 * instead, until the user goes elsewhere or the two agree again.
 */
export function resolveSidebarRouteProfile<T extends VisibleThreadListThread, Profile>(input: {
  readonly reveal: SidebarRouteReveal & ProfileRoute;
  // The open route itself: a subagent keeps it when its row becomes a listed parent. Undefined on
  // the index page. The app leaves that by itself for a draft or the current folder's thread, so
  // what opens next counts as the first route again.
  readonly route: string | null | undefined;
  readonly thread: T | undefined;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly chosenProfile: Profile;
  readonly profileOf: (thread: T) => Profile;
}): Profile {
  const { reveal, route, thread, delegatedUnderParent, chosenProfile } = input;
  const isFirstRoute = reveal.profileRoute === undefined;
  // The window can open on a page with no row. Later on, null is only Settings' gap.
  if (route !== reveal.profileRoute && (isFirstRoute || route !== null)) {
    reveal.profileRoute = route;
    reveal.profileFollows = !isFirstRoute;
  }
  if (
    thread === undefined ||
    filterVisibleThreadListThreads([thread], { delegatedUnderParent }).length === 0
  ) {
    return chosenProfile;
  }
  const threadProfile = input.profileOf(thread);
  if (threadProfile === chosenProfile) reveal.profileFollows = true;
  return reveal.profileFollows ? threadProfile : chosenProfile;
}

/** Lets go of the open thread, for a profile the user picks. */
export function releaseSidebarRouteProfile(reveal: SidebarRouteReveal & ProfileRoute): void {
  reveal.profileFollows = false;
}

/** The profile the sidebar lists, and what belongs to it. */
export function useSidebarProfile(input: {
  readonly reveal: SidebarRouteReveal;
  readonly routeKey: string | null;
  readonly routeDraftId: DraftId | null;
  /** The row of the open thread. Null while search results replace the list. */
  readonly routeRowKey: string | null;
  readonly threads: ReadonlyArray<Thread>;
  readonly providers: Parameters<typeof resolveSidebarProfile>[0];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly showAllProjects: () => void;
}) {
  const { providers, reveal, routeDraftId, routeRowKey } = input;
  const isIndexPage = useMatches({
    select: (matches) => matches.some((match) => match.routeId === "/_chat/"),
  });
  const chosenProfile = useSidebarProfileStore((store) => store.profile);
  const setProfile = useSidebarProfileStore((store) => store.setProfile);
  const clearSelection = useThreadSelectionStore((store) => store.clearSelection);
  const profileOf = (thread: Thread) => resolveThreadSidebarProfile(providers, thread);
  // Until its account names load a thread can look like the other profile's.
  const routeThread =
    routeRowKey === null
      ? undefined
      : input.threads.find(
          (candidate) =>
            scopedThreadKey(scopeThreadRef(candidate.environmentId, candidate.id)) ===
              routeRowKey && providers.has(candidate.environmentId),
        );
  const routeProfile = resolveSidebarRouteProfile({
    reveal,
    route: isIndexPage ? undefined : input.routeKey,
    thread: routeThread,
    delegatedUnderParent: input.delegatedUnderParent,
    chosenProfile,
    profileOf,
  });
  const profile: SidebarProfile = chosenProfile === "all" ? chosenProfile : routeProfile;
  // The profile's name covers all of its projects, so picking one also drops the project filter.
  const selectProfile = useStableCallback((next: SidebarProfile) => {
    // A pick lets go of the open thread, unless it lists that thread.
    if (routeThread === undefined || profileOf(routeThread) !== next) {
      releaseSidebarRouteProfile(reveal);
    }
    setProfile(next);
    input.showAllProjects();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the profile that went along with the open thread back to the persisted one and clears selection
  useEffect(() => {
    if (profile === chosenProfile) return;
    clearSelection();
    setProfile(profile);
  }, [chosenProfile, clearSelection, profile, setProfile]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an empty new thread goes along with the profile, also when it comes back on screen
  useLayoutEffect(() => {
    if (routeDraftId !== null) showDraftInProfile(routeDraftId, chosenProfile);
  }, [chosenProfile, routeDraftId]);
  return {
    profile,
    profileOf,
    selectProfile,
    /** Null lists every profile. */
    isInProfile: profile === "all" ? null : (thread: Thread) => profileOf(thread) === profile,
    /** Only a thread the profile lists has a row that the project filter could hide. */
    listsRouteThread:
      profile === "all" || (routeThread !== undefined && profileOf(routeThread) === profile),
    isDraftInProfile: (
      session: { readonly environmentId: string },
      composer: { readonly activeProvider: string | null } | null | undefined,
    ) =>
      profile === "all" ||
      // A draft whose account is not picked yet could end up in either.
      composer?.activeProvider == null ||
      resolveSidebarProfile(providers, session.environmentId, composer.activeProvider) === profile,
  };
}

interface ThreadLists {
  readonly pinnedThreads: readonly Thread[];
  readonly activeThreads: readonly Thread[];
  readonly workingThreads: readonly Thread[];
  readonly snoozedThreads: readonly Thread[];
  readonly settledThreads: readonly Thread[];
  readonly searchableThreads: readonly Thread[];
  readonly visibleThreads: readonly Thread[];
  readonly inboxReturnAt: Parameters<typeof inboxActiveOrder>[0];
}

/**
 * Leaves the profile's threads in the finished lists. They are made from every thread, which the
 * inbox tracker and the count of older settled threads need.
 */
export function narrowListsToProfile<Lists extends ThreadLists>(
  lists: Lists,
  isInProfile: ((thread: Thread) => boolean) | null,
  input: {
    readonly optimisticDrop: { readonly section: string; readonly order: unknown } | null;
    readonly sortActiveBySend: boolean;
    readonly workingShelfEnabled: boolean;
  },
): Lists {
  if (isInProfile === null) return lists;
  const pinned = lists.pinnedThreads.filter(isInProfile);
  const active = lists.activeThreads.filter(isInProfile);
  // An unpinned thread lists in Pinned for its group's pin. If only a hidden thread has that pin,
  // it still says where the group goes.
  const groupsWithPin = new Set(
    pinned.flatMap((thread) => (thread.group && thread.pinnedAt != null ? [thread.group.id] : [])),
  );
  const pinnedOrder = lists.pinnedThreads.filter(
    (thread) => isInProfile(thread) || (thread.group && !groupsWithPin.has(thread.group.id)),
  );
  const { optimisticDrop } = input;
  const droppedIn = optimisticDrop?.order ? optimisticDrop.section : null;
  // A group sits at its first member. One the profile hides must not hold the group in place, or
  // moving the group's heading in the profile would do nothing. A drop keeps its order until it lands.
  return {
    ...lists,
    pinnedThreads:
      droppedIn === "pinned"
        ? pinned
        : adjacentGroupMembers(sortPinnedThreadsByOrderKey(pinnedOrder)).filter(isInProfile),
    activeThreads:
      input.sortActiveBySend || droppedIn === "active"
        ? active
        : adjacentGroupMembers(
            sortActiveThreadsByOrderKey(
              active,
              input.workingShelfEnabled ? inboxActiveOrder(lists.inboxReturnAt) : undefined,
              lists.visibleThreads,
            ),
            true,
          ),
    workingThreads: lists.workingThreads.filter(isInProfile),
    snoozedThreads: lists.snoozedThreads.filter(isInProfile),
    settledThreads: lists.settledThreads.filter(isInProfile),
    searchableThreads: lists.searchableThreads.filter(isInProfile),
  };
}

const SETTLED_STEP_PAGES = 20;

/**
 * How far a profile reads the older settled threads. Few of them may be its own, so a step stops
 * after some pages instead of reading the whole history to fill the list.
 */
export function useProfileSettledPages(
  shelf: ReturnType<typeof useOlderSettledShelf>,
  input: {
    readonly isProfile: boolean;
    readonly scopeKey: string | null;
    readonly unloadedCount: number;
  },
) {
  const { isProfile, scopeKey } = input;
  const [limit, setLimit] = useState({ scopeKey, maxPages: SETTLED_STEP_PAGES });
  if (limit.scopeKey !== scopeKey) setLimit({ scopeKey, maxPages: SETTLED_STEP_PAGES });
  // Counted from the pages read, which outlive the limit across a profile switch.
  const pagesRead = Math.max(0, ...shelf.pages.values());
  const isAtLimit = isProfile && pagesRead >= limit.maxPages;
  return {
    shelf: isAtLimit ? { ...shelf, grow: () => {} } : shelf,
    isAtLimit,
    /**
     * There may be more than the list shows. The server counts older settled threads per project,
     * not per account, so a profile cannot tell how many of them are its own.
     */
    isPartial: isProfile && input.unloadedCount > 0,
    readOn: () => setLimit({ scopeKey, maxPages: pagesRead + SETTLED_STEP_PAGES }),
  };
}
