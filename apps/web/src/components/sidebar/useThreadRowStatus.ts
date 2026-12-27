import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isChildrenSnooze } from "@t3tools/client-runtime/state/thread-tree";
import { useGT } from "gt-react";

import { asksInText, readAnswersAtom } from "../../state/plainQuestions";
import { usePullRequestNews } from "../pullRequestSnooze";
import { resolveSidebarThreadStatus } from "./SidebarThreadRow";
import { useChildrenWait } from "./SidebarThreadTree";

/** The status of a thread whose last answer ends with a question in plain text. */
export const asksYouStatus = (gt: ReturnType<typeof useGT>) => ({
  label: gt({
    context: "thread status: the agent's last answer ends with a question",
  })`Asks you`,
  icon: "input" as const,
  className: "text-indigo-600 dark:text-indigo-300",
});

/**
 * What a row says about its thread: upstream's status, and in our words a question in plain text,
 * why the pull request woke the thread, and what a parent waits for.
 */
export function useThreadRowStatus(
  thread: EnvironmentThreadShell,
  lastVisitedAt: string | undefined,
  row: { readonly wokeAt: string | null; readonly snoozedUntil: string | null },
) {
  const gt = useGT();
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const threadKey = scopedThreadKey(threadRef);
  const waitsForChildren = isChildrenSnooze(row.snoozedUntil);
  const lastAnswer = useAtomValue(readAnswersAtom, (answers) => answers[threadKey]);
  const news = usePullRequestNews(threadRef);
  const childrenWait = useChildrenWait(waitsForChildren ? thread : null);
  const latestWakeAt = news?.at ?? row.wokeAt;
  const resolved = resolveSidebarThreadStatus(thread, lastVisitedAt, latestWakeAt, gt);
  const { status, isWoke } = resolved;
  // A parent that sleeps for its children can ask about one of them.
  const asks = (row.snoozedUntil === null || waitsForChildren) && asksInText(thread, lastAnswer);
  const icon = resolved.topStatus?.icon;
  const topStatus =
    asks && (icon === undefined || icon === "done")
      ? asksYouStatus(gt)
      : news && resolved.topStatus && icon === "woke"
        ? { ...resolved.topStatus, label: news.label }
        : resolved.topStatus;
  // What a parent needs from the user comes before what it sleeps for.
  const needsUser = waitsForChildren && (asks || status === "action");
  return {
    status,
    isWoke,
    topStatus,
    isUnread: (asks || resolved.isUnread) && (!waitsForChildren || needsUser),
    latestWakeAt,
    newsLabel: news?.label,
    needsUser,
    childrenWait,
  };
}
