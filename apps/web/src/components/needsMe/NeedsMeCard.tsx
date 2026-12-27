import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { NeedsMeEntry } from "@t3tools/client-runtime/state/needs-me";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import { isAutomaticMessageId } from "@t3tools/client-runtime/state/stuck-thread";
import { isChildrenSnooze } from "@t3tools/client-runtime/state/thread-tree";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRouter } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { AlarmClockIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { useMarkThreadVisited, useThreadActions } from "../../hooks/useThreadActions";
import { isEditableFocused } from "../../lib/editableFocus";
import {
  readThreadShell,
  useProject,
  useThreadStatus,
  useThreadVisibleTurnItems,
} from "../../state/entities";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import ChatMarkdown from "../ChatMarkdown";
import { usePullRequestNews } from "../pullRequestSnooze";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Skeleton } from "../ui/skeleton";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { isAsShown, NeedsMeAnswer } from "./NeedsMeAnswer";
import { NeedsMeKindLabel } from "./NeedsMeKindLabel";
import { NeedsMeSnoozeMenu } from "./NeedsMeSnoozeMenu";
import { ThreadOriginLine } from "./ThreadOriginLine";
import { usePageKeys } from "./usePageKeys";

export type AnswerState = "sending" | "failed";

// A key or click meant for the card before must not act on one that nobody has read.
const HOLD_MS = 500;
const HELD_KEYS = /^(?:[1-9asdz]|enter)$/;
// Undo is offered for 5 seconds.
const UNDO_MS = 6_000;
const MAX_PROMPT_LENGTH = 280;

export function NeedsMeCard({
  entry,
  hasMovedOn,
  position,
  canMove,
  onMove,
  onHandled,
  onAnswer,
  onLeaveForThread,
}: {
  entry: NeedsMeEntry;
  /** The thread no longer needs the user, but not because of what they did here. */
  hasMovedOn: boolean;
  position: string | null;
  canMove: boolean;
  onMove: (step: 1 | -1) => void;
  onHandled: (entry: NeedsMeEntry) => void;
  onAnswer: (state: AnswerState) => void;
  onLeaveForThread: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const { thread } = entry;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const project = useProject({
    environmentId: thread.environmentId,
    projectId: thread.projectId,
  });
  const cwd = thread.worktreePath ?? project?.workspaceRoot;
  const turnItems = useThreadVisibleTurnItems(threadRef);
  const detailStatus = useThreadStatus(threadRef);
  const { settleThread, snoozeThread } = useThreadActions();
  const markVisited = useMarkThreadVisited();
  const [busy, setBusy] = useState(false);
  const [isTabbed, setTabbed] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const answerBox = useRef<HTMLDivElement | null>(null);
  const section = useRef<HTMLElement | null>(null);
  const reading = useRef<HTMLDivElement | null>(null);

  const answerAt = turnItems.findLastIndex(
    ({ item }) => item.type === "assistant_message" && item.text.trim() !== "",
  );
  const planAt =
    entry.kind === "plan"
      ? turnItems.findLastIndex(({ item }) => item.type === "proposed_plan")
      : -1;
  const planItem = turnItems[planAt]?.item;
  const plan = planItem?.type === "proposed_plan" ? planItem : null;
  // What the agent wrote before its plan is only the way there.
  const answer = answerAt > planAt ? turnItems[answerAt]?.item : undefined;
  const texts = [plan?.markdown, answer?.type === "assistant_message" ? answer.text : undefined];
  const prompt = turnItems.findLast(
    ({ item }) =>
      item.type === "user_message" &&
      item.createdBy === "user" &&
      !isAutomaticMessageId(item.messageId),
  )?.item;
  const promptText =
    prompt?.type === "user_message"
      ? prompt.text.trim().replace(/\s+/g, " ").slice(0, MAX_PROMPT_LENGTH)
      : "";
  const isLoaded = texts.some((text) => text !== undefined) || detailStatus === "live";

  // A settled or sleeping thread cannot be blocked, and the server refuses both for one that is.
  const isBlocked = ["approval", "input", "action", "request"].includes(entry.kind);
  // Settling a parent that sleeps for its children would end the work it waits for.
  const isSleepingParent = isChildrenSnooze(thread.snoozedUntil);
  const mustAnswer = isBlocked || isSleepingParent;
  const canSleep = !isSleepingParent && canSnooze(thread, { now: entry.since });
  const pullRequestNews = usePullRequestNews(threadRef);

  /** Runs an action on the thread, and goes on to the next card once it is done. */
  const act = async (
    failureTitle: string,
    run: () => Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    // A dialog can stay open while the thread moves on.
    if (busy || hasMovedOn || !isAsShown(thread)) return;
    setBusy(true);
    // The list can know of the action before its answer is here.
    onAnswer("sending");
    const result = await run();
    setBusy(false);
    if (result._tag === "Success") {
      onHandled(entry);
      return;
    }
    onAnswer("failed");
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: failureTitle,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
        }),
      );
    }
  };
  const settle = () => {
    if (mustAnswer) return;
    const readAt = new Date().toISOString();
    void act(gt`Failed to settle thread`, async () => {
      const result = await settleThread(threadRef);
      // The card showed the last answer, so the thread counts as read. But an Undo in between has
      // to find it as it was.
      if (result._tag === "Success") {
        setTimeout(() => {
          if (readThreadShell(threadRef)?.settledOverride === "settled")
            markVisited(threadRef, readAt);
        }, UNDO_MS);
      }
      return result;
    });
  };
  const openThread = (ref: ScopedThreadRef = threadRef) => {
    onLeaveForThread();
    void router.navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };

  const readyAt = useRef(Number.POSITIVE_INFINITY);
  const holdInput = useStableCallback(() => {
    readyAt.current = performance.now() + HOLD_MS;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the hold starts when the card or what it asks comes on screen
  useLayoutEffect(holdInput, [holdInput, entry.signature]);
  const holdKey = useEffectEvent((event: KeyboardEvent) => {
    if (performance.now() >= readyAt.current || isEditableFocused(event.target)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (!HELD_KEYS.test(event.key.toLowerCase())) return;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- has to come before the question panel's own document listener
  useEffect(() => {
    const listener = (event: KeyboardEvent) => holdKey(event);
    document.addEventListener("keydown", listener, true);
    return () => document.removeEventListener("keydown", listener, true);
  }, []);
  const holdClick = (event: ReactMouseEvent) => {
    if (performance.now() >= readyAt.current) return;
    if (event.target instanceof Element && event.target.closest("[data-moves]")) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const startOnRequest = useStableCallback(() => {
    holdInput();
    // What was sent before was for another request.
    onAnswer("failed");
  });
  const takeFocus = useStableCallback(() => {
    if (isEditableFocused() || section.current?.contains(document.activeElement)) return;
    reading.current?.focus({ preventScroll: true });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the arrow keys scroll the answer at once, unless the user types elsewhere
  useEffect(takeFocus, [takeFocus, entry.signature]);

  usePageKeys((event) => {
    if (event.repeat) return false;
    const key = event.key.toLowerCase();
    if (key === "j" || key === "k") {
      if (canMove || hasMovedOn) onMove(key === "j" ? 1 : -1);
      return true;
    }
    if (key === "o") {
      openThread();
      return true;
    }
    if (hasMovedOn) return false;
    if (key === "r") {
      answerBox.current?.querySelector("textarea")?.focus();
      return true;
    }
    if (key === "enter") {
      // On a button or a link it is that one's own key.
      if (event.target instanceof Element && event.target.closest("button, a")) return false;
      answerBox.current?.querySelector<HTMLButtonElement>("[data-sends-answer]")?.click();
      return true;
    }
    if (key === "s") settle();
    else if (key === "z") {
      if (canSleep) setSnoozeOpen(true);
    } else if (key === "a" || key === "d") {
      const decision = key === "a" ? "accept" : "decline";
      answerBox.current
        ?.querySelector("[data-request]")
        ?.querySelector<HTMLButtonElement>(`button[data-decision="${decision}"]`)
        ?.click();
    } else return false;
    return true;
  });

  return (
    <section
      ref={section}
      aria-label={thread.title}
      aria-busy={busy}
      className="mx-auto flex max-h-[max(40rem,75%)] min-h-0 w-full max-w-3xl flex-1 flex-col"
      onClickCapture={holdClick}
    >
      <header className="flex flex-col gap-1.5 px-5 pt-4 pb-3 sm:px-6">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <NeedsMeKindLabel kind={entry.kind} wokeBecause={pullRequestNews?.label} />
          <span aria-hidden>{"·"}</span>
          <RelativeTime timestamp={entry.since} />
          <span data-moves className="ms-auto flex items-center gap-1 tabular-nums">
            {position}
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Previous card`}
              disabled={!canMove}
              onClick={() => onMove(-1)}
            >
              <ChevronLeftIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Next card`}
              disabled={!canMove && !hasMovedOn}
              onClick={() => onMove(1)}
            >
              <ChevronRightIcon />
            </Button>
          </span>
        </div>
        <h2
          className="line-clamp-2 text-base font-semibold wrap-anywhere"
          dir={textDirection(thread.title)}
        >
          {thread.title}
        </h2>
        {promptText === "" ? null : (
          <p className="truncate text-sm text-muted-foreground" dir={textDirection(promptText)}>
            <span className="sr-only">
              <T>You wrote:</T>{" "}
            </span>
            {promptText}
          </p>
        )}
        <ThreadOriginLine thread={thread} projectTitle={project?.title} />
      </header>
      <div
        ref={reading}
        tabIndex={0}
        role="region"
        aria-label={gt`Last answer`}
        // Each card focuses it for the arrow keys. Only who gets here with Tab has to see that.
        data-tabbed={isTabbed ? "" : undefined}
        onKeyUp={(event) => {
          if (event.key === "Tab" && event.target === event.currentTarget) setTabbed(true);
        }}
        onBlur={() => setTabbed(false)}
        className="min-h-24 flex-1 overflow-y-auto overscroll-contain border-y px-5 py-4 outline-none data-tabbed:ring-2 data-tabbed:ring-ring data-tabbed:ring-inset sm:px-6"
      >
        {texts.some((text) => text !== undefined) ? (
          texts.map((text, index) =>
            text === undefined ? null : (
              <ChatMarkdown
                key={index === 0 ? "plan" : "answer"}
                text={text}
                cwd={cwd}
                threadRef={threadRef}
                projectId={thread.projectId}
                environmentId={thread.environmentId}
              />
            ),
          )
        ) : isLoaded ? (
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
      <div className="flex max-h-[60%] min-h-0 flex-col gap-3 overflow-y-auto px-5 py-3 sm:px-6">
        {hasMovedOn ? (
          <div
            role="status"
            className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-2 text-sm"
          >
            <span className="min-w-0 flex-1">
              <T>This thread moved on and no longer waits for you. Nothing was sent from here.</T>
            </span>
            <Button data-moves size="sm" variant="outline" onClick={() => onMove(1)}>
              <T context="button: go to the next card">Go on</T>
            </Button>
          </div>
        ) : null}
        <div ref={answerBox} className="flex min-w-0 flex-col gap-3">
          <NeedsMeAnswer
            entry={entry}
            plan={plan}
            cwd={cwd}
            isClosed={hasMovedOn}
            onNewRequest={startOnRequest}
            onNewQuestion={holdInput}
            onAnswer={onAnswer}
            onReplied={() => onHandled(entry)}
            onOpenThread={openThread}
          />
        </div>
        <footer className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy || hasMovedOn || mustAnswer}
            title={mustAnswer ? gt`Answer it first` : undefined}
            onClick={settle}
          >
            <CheckIcon />
            <T>Settle</T>
            <Kbd>{"S"}</Kbd>
          </Button>
          <NeedsMeSnoozeMenu
            thread={thread}
            open={snoozeOpen}
            onOpenChange={setSnoozeOpen}
            disabled={busy || hasMovedOn || !canSleep}
            onSnooze={(choice) =>
              void act(gt`Failed to snooze thread`, () =>
                snoozeThread(threadRef, choice.snoozedUntil, { wait: choice.wait }),
              )
            }
          >
            <AlarmClockIcon />
            <T>Snooze</T>
            <Kbd>{"Z"}</Kbd>
          </NeedsMeSnoozeMenu>
          <Button size="sm" variant="outline" onClick={() => openThread()}>
            <T>Open thread</T>
            <Kbd>{"O"}</Kbd>
          </Button>
          <Button
            size="sm"
            data-moves
            variant="ghost"
            className="ms-auto"
            disabled={!canMove && !hasMovedOn}
            onClick={() => onMove(1)}
          >
            <T context="button: leave this card for later">Skip</T>
            <Kbd>{"J"}</Kbd>
          </Button>
        </footer>
      </div>
    </section>
  );
}
