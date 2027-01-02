import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { NeedsMeEntry } from "@t3tools/client-runtime/state/needs-me";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { AlarmClockIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { useProject } from "../../state/entities";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { usePullRequestNews } from "../pullRequestSnooze";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { LastAnswer, useLastAnswer } from "./LastAnswer";
import { NeedsMeAnswer } from "./NeedsMeAnswer";
import { NeedsMeKindLabel } from "./NeedsMeKindLabel";
import { NeedsMeSnoozeMenu } from "./NeedsMeSnoozeMenu";
import { ThreadOriginLine } from "./ThreadOriginLine";
import type { AnswerState } from "./ThreadQuestion";
import { type TakeAlong, useCardActions } from "./useCardActions";
import { useInputHold } from "./useInputHold";
import { isModEnter, usePageKeys } from "./usePageKeys";

export function NeedsMeCard({
  entry,
  hasMovedOn,
  position,
  canMove,
  onMove,
  onHandled,
  onAnswer,
  onTakeAlong,
  onLeaveForThread,
}: {
  entry: NeedsMeEntry;
  /** The thread no longer waits for what the card shows, but not because of the user's action here. */
  hasMovedOn: boolean;
  position: string | null;
  canMove: boolean;
  onMove: (step: 1 | -1) => void;
  onHandled: (entry: NeedsMeEntry) => void;
  onAnswer: (state: AnswerState) => void;
  onTakeAlong: TakeAlong;
  onLeaveForThread: () => void;
}) {
  const router = useRouter();
  const { thread } = entry;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const project = useProject({
    environmentId: thread.environmentId,
    projectId: thread.projectId,
  });
  const cwd = thread.worktreePath ?? project?.workspaceRoot;
  const { prompt, ...lastAnswer } = useLastAnswer(entry);
  const { isBusy, settle, snooze } = useCardActions({
    entry,
    isClosed: hasMovedOn,
    isRead: lastAnswer.isLoaded,
    onHandled,
    onAnswer,
    onTakeAlong,
  });
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const section = useRef<HTMLElement | null>(null);
  const answerBox = useRef<HTMLDivElement | null>(null);
  const openThread = (ref: ScopedThreadRef = threadRef) => {
    onLeaveForThread();
    void router.navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };

  const { hold, holdClick } = useInputHold(section, true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the hold starts when the card or what it asks comes on screen
  useLayoutEffect(hold, [hold, entry.signature]);
  const startOnRequest = useStableCallback(() => {
    hold();
    // What was sent before was for another request.
    onAnswer("failed");
  });

  /** Presses that button of the first approval, if the card has one. */
  const decide = (decision: "accept" | "decline") => {
    const button = answerBox.current
      ?.querySelector("[data-request]")
      ?.querySelector<HTMLButtonElement>(`button[data-decision="${decision}"]`);
    button?.click();
    return button != null;
  };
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
    const control = event.target instanceof Element ? event.target.closest("button, a") : null;
    if (isModEnter(event)) {
      // On a link it is that one's own key, and on the card's buttons, which can belong to another approval.
      const isTaken = control?.tagName === "A" || section.current?.contains(control);
      return !isTaken && decide("accept");
    }
    if (key === "enter") {
      // On a button or a link it is that one's own key.
      if (control !== null) return false;
      answerBox.current?.querySelector<HTMLButtonElement>("[data-sends-answer]")?.click();
      return true;
    }
    if (key === "s") settle?.();
    else if (key === "z") {
      if (snooze !== null) setSnoozeOpen(true);
    } else if (key === "d") decide("decline");
    else return false;
    return true;
  });

  return (
    <section
      ref={section}
      aria-label={thread.title}
      aria-busy={isBusy}
      className="mx-auto flex max-h-[max(40rem,75%)] min-h-0 w-full max-w-3xl flex-1 flex-col"
      onClickCapture={holdClick}
    >
      <CardHeader
        entry={entry}
        prompt={prompt}
        projectTitle={project?.title}
        position={position}
        canGoBack={canMove}
        canGoOn={canMove || hasMovedOn}
        onMove={onMove}
      />
      <LastAnswer entry={entry} cwd={cwd} {...lastAnswer} />
      <div className="flex max-h-[60%] min-h-0 flex-col gap-3 overflow-y-auto px-5 py-3 sm:px-6">
        {hasMovedOn ? (
          <div
            role="status"
            className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-2 text-sm"
          >
            <span className="min-w-0 flex-1">
              <T>This thread moved on without you. Nothing was sent from here.</T>
            </span>
            <Button data-moves size="sm" variant="outline" onClick={() => onMove(1)}>
              <T context="button: go to the next card">Go on</T>
            </Button>
          </div>
        ) : null}
        <div ref={answerBox} className="flex min-w-0 flex-col gap-3">
          <NeedsMeAnswer
            entry={entry}
            plan={lastAnswer.plan}
            cwd={cwd}
            isClosed={hasMovedOn}
            onNewRequest={startOnRequest}
            onHold={hold}
            onAnswer={onAnswer}
            onReplied={() => onHandled(entry)}
            onOpenThread={openThread}
          />
        </div>
        <CardFooter
          thread={thread}
          isOff={isBusy || hasMovedOn}
          onSettle={settle}
          onSnooze={snooze}
          snoozeOpen={snoozeOpen}
          onSnoozeOpenChange={setSnoozeOpen}
          onOpenThread={() => openThread()}
          onSkip={canMove || hasMovedOn ? () => onMove(1) : null}
        />
      </div>
    </section>
  );
}

function CardHeader({
  entry: { thread, kind, since },
  prompt,
  projectTitle,
  position,
  canGoBack,
  canGoOn,
  onMove,
}: {
  entry: NeedsMeEntry;
  prompt: string;
  projectTitle: string | undefined;
  position: string | null;
  canGoBack: boolean;
  canGoOn: boolean;
  onMove: (step: 1 | -1) => void;
}) {
  const gt = useGT();
  const pullRequestNews = usePullRequestNews(scopeThreadRef(thread.environmentId, thread.id));
  return (
    <header className="flex flex-col gap-1.5 px-5 pt-4 pb-3 sm:px-6">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <NeedsMeKindLabel kind={kind} wokeBecause={pullRequestNews?.label} />
        <span aria-hidden>{"·"}</span>
        <RelativeTime timestamp={since} />
        <span data-moves className="ms-auto flex items-center gap-1 tabular-nums">
          {position}
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Previous card`}
            disabled={!canGoBack}
            onClick={() => onMove(-1)}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Next card`}
            disabled={!canGoOn}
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
      {prompt === "" ? null : (
        <p className="truncate text-sm text-muted-foreground" dir={textDirection(prompt)}>
          <span className="sr-only">
            <T>You wrote:</T>{" "}
          </span>
          {prompt}
        </p>
      )}
      <ThreadOriginLine thread={thread} projectTitle={projectTitle} />
    </header>
  );
}

/** What can be done with the thread besides answering it. Null for what can't be done now. */
function CardFooter({
  thread,
  isOff,
  onSettle,
  onSnooze,
  snoozeOpen,
  onSnoozeOpenChange,
  onOpenThread,
  onSkip,
}: {
  thread: NeedsMeEntry["thread"];
  isOff: boolean;
  onSettle: (() => void) | null;
  onSnooze: ReturnType<typeof useCardActions>["snooze"];
  snoozeOpen: boolean;
  onSnoozeOpenChange: (open: boolean) => void;
  onOpenThread: () => void;
  onSkip: (() => void) | null;
}) {
  const gt = useGT();
  return (
    <footer className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={isOff || onSettle === null}
        title={onSettle === null ? gt`Answer it first` : undefined}
        onClick={() => onSettle?.()}
      >
        <CheckIcon />
        <T>Settle</T>
        <Kbd>{"S"}</Kbd>
      </Button>
      <NeedsMeSnoozeMenu
        thread={thread}
        open={snoozeOpen}
        onOpenChange={onSnoozeOpenChange}
        disabled={isOff || onSnooze === null}
        onSnooze={(choice) => onSnooze?.(choice)}
      >
        <AlarmClockIcon />
        <T>Snooze</T>
        <Kbd>{"Z"}</Kbd>
      </NeedsMeSnoozeMenu>
      <Button size="sm" variant="outline" onClick={onOpenThread}>
        <T>Open thread</T>
        <Kbd>{"O"}</Kbd>
      </Button>
      <Button
        size="sm"
        data-moves
        variant="ghost"
        className="ms-auto"
        disabled={onSkip === null}
        onClick={() => onSkip?.()}
      >
        <T context="button: leave this card for later">Skip</T>
        <Kbd>{"J"}</Kbd>
      </Button>
    </footer>
  );
}
