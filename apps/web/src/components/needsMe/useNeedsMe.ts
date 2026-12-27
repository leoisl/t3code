import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  type NeedsMeEntry,
  resolveNeedsMe,
  sortNeedsMe,
} from "@t3tools/client-runtime/state/needs-me";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";

import { resolveThreadSidebarProfile, useSidebarProfileStore } from "../../sidebarProfile";
import { useDelegatedUnderParent, useQuietThreadShells } from "../../state/entities";
import { asksInText, readAnswersAtom } from "../../state/plainQuestions";
import { pullRequestNewsAtom } from "../../state/pullRequestWaits";
import { awaitedChildKeysAtom } from "../../state/threadTreeService";
import { useUiStateStore } from "../../uiStateStore";
import { sidebarProviderEntriesAtom } from "../Sidebar";
import { resolveThreadLastVisitedAt, useSnoozeWakeClock } from "../Sidebar.logic";

export const threadKeyOf = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

/** The threads the sidebar lists in the chosen profile, and when the user last saw each. */
export function useProfileThreads() {
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const providers = useAtomValue(sidebarProviderEntriesAtom);
  const profile = useSidebarProfileStore((store) => store.profile);
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById);
  return {
    profile,
    threads: filterVisibleThreadListThreads(threads, { delegatedUnderParent }).filter(
      (thread) => profile === "all" || resolveThreadSidebarProfile(providers, thread) === profile,
    ),
    lastVisitedAt: (thread: EnvironmentThreadShell) =>
      resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt[threadKeyOf(thread)]),
  };
}

/** The threads of the chosen profile that need the user, most urgent first. */
export function useNeedsMe({
  threads,
  lastVisitedAt,
}: Pick<
  ReturnType<typeof useProfileThreads>,
  "threads" | "lastVisitedAt"
>): ReadonlyArray<NeedsMeEntry> {
  const answers = useAtomValue(readAnswersAtom);
  const awaitedChildren = useAtomValue(awaitedChildKeysAtom);
  const pullRequestNews = useAtomValue(pullRequestNewsAtom);
  const now = new Date(useSnoozeWakeClock(threads)).toISOString();
  return sortNeedsMe(
    threads.flatMap((thread) => {
      // Most threads are settled, so they leave before anything is worked out for them.
      if (thread.settledOverride === "settled") return [];
      const key = threadKeyOf(thread);
      const entry = resolveNeedsMe(key, thread, {
        lastVisitedAt: lastVisitedAt(thread),
        asksInText: asksInText(thread, answers[key]),
        isAwaitedByParent: awaitedChildren.has(key),
        pullRequestWokeAt: pullRequestNews[key]?.at ?? null,
        now,
      });
      return entry === null ? [] : [entry];
    }),
  );
}
