import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { NeedsMeEntry } from "@t3tools/client-runtime/state/needs-me";
import { isAutomaticMessageId } from "@t3tools/client-runtime/state/automatic-message";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { isEditableFocused } from "../../lib/editableFocus";
import { useThreadOutline, useThreadStatus, useThreadVisibleTurnItems } from "../../state/entities";
import ChatMarkdown from "../ChatMarkdown";
import { Skeleton } from "../ui/skeleton";

const MAX_PROMPT_LENGTH = 280;

/** What the user last wrote to the thread of a card, and what its agent last wrote back. */
export function useLastAnswer({ thread, kind }: NeedsMeEntry) {
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const { latestRun } = thread;
  const runs = useThreadOutline(threadRef)?.projection.runs;
  // The row is often first to know of a new turn, and a resumed thread counts as live all the while.
  const isCurrent =
    latestRun === null ||
    runs?.some(
      (run) =>
        run.id === latestRun.runId && (latestRun.completedAt === null || run.completedAt !== null),
    ) === true;
  const loadedItems = useThreadVisibleTurnItems(threadRef);
  const isLive = useThreadStatus(threadRef) === "live";
  const items = isCurrent ? loadedItems : [];

  const answerAt = items.findLastIndex(
    ({ item }) => item.type === "assistant_message" && item.text.trim() !== "",
  );
  const planAt =
    kind === "plan" ? items.findLastIndex(({ item }) => item.type === "proposed_plan") : -1;
  const planItem = items[planAt]?.item;
  const plan = planItem?.type === "proposed_plan" ? planItem : null;
  // What the agent wrote before its plan is only the way there.
  const answerItem = answerAt > planAt ? items[answerAt]?.item : undefined;
  const answer = answerItem?.type === "assistant_message" ? answerItem.text : null;
  const promptItem = items.findLast(
    ({ item }) =>
      item.type === "user_message" &&
      item.createdBy === "user" &&
      !isAutomaticMessageId(item.messageId),
  )?.item;
  const prompt =
    promptItem?.type === "user_message"
      ? promptItem.text.trim().replace(/\s+/g, " ").slice(0, MAX_PROMPT_LENGTH)
      : "";
  return {
    prompt,
    plan,
    answer,
    isLoaded: plan !== null || answer !== null || (isCurrent && isLive),
  };
}

/** The part of a card to read. Each new one gets the focus, so that the arrow keys scroll it. */
export function LastAnswer({
  entry: { thread, signature },
  plan,
  answer,
  isLoaded,
  cwd,
}: Omit<ReturnType<typeof useLastAnswer>, "prompt"> & {
  entry: NeedsMeEntry;
  cwd: string | undefined;
}) {
  const gt = useGT();
  const region = useRef<HTMLDivElement | null>(null);
  const [isTabbed, setTabbed] = useState(false);
  const takeFocus = useStableCallback(() => {
    if (isEditableFocused()) return;
    if (region.current?.closest("section")?.contains(document.activeElement)) return;
    region.current?.focus({ preventScroll: true });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the arrow keys scroll the answer at once, unless the user types elsewhere
  useEffect(takeFocus, [takeFocus, signature]);
  const renderText = (text: string) => (
    <ChatMarkdown
      text={text}
      cwd={cwd}
      threadRef={scopeThreadRef(thread.environmentId, thread.id)}
      projectId={thread.projectId}
      environmentId={thread.environmentId}
    />
  );
  return (
    <div
      ref={region}
      tabIndex={0}
      role="region"
      aria-label={gt`Last answer`}
      // Only who gets here with Tab has to see that it has the focus.
      data-tabbed={isTabbed ? "" : undefined}
      onKeyUp={(event) => {
        if (event.key === "Tab" && event.target === event.currentTarget) setTabbed(true);
      }}
      onBlur={() => setTabbed(false)}
      className="min-h-24 flex-1 overflow-y-auto overscroll-contain border-y px-5 py-4 outline-none data-tabbed:ring-2 data-tabbed:ring-ring data-tabbed:ring-inset sm:px-6"
    >
      {plan === null ? null : renderText(plan.markdown)}
      {answer === null ? null : renderText(answer)}
      {plan !== null || answer !== null ? null : isLoaded ? (
        <p className="text-sm text-muted-foreground">
          <T>The agent has not written anything yet.</T>
        </p>
      ) : (
        <div role="status" aria-label={gt`Loading the thread`} className="flex flex-col gap-2.5">
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      )}
    </div>
  );
}
