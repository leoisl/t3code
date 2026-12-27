import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  seedUserInputDraftAnswers,
  type ThreadPendingUserInput,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import { hasUnseenPermissionDenial } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { sleepsForChildren } from "@t3tools/client-runtime/state/thread-tree";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRouter } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useMessages, Var } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { openBeside } from "../../lib/openBeside";
import {
  carryDisplacedCustomAnswerIntoPrompt,
  derivePendingUserInputProgress,
} from "../../pendingUserInput";
import {
  usePendingUserInputAnswers,
  usePendingUserInputQuestionIndex,
} from "../../questionAttachments";
import { childHandoffAtom } from "../../state/childHandoff";
import { useEnvironmentScope } from "../../state/session";
import { familiesAtom } from "../../state/threadTreeService";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useInputHold } from "../needsMe/useInputHold";
import { ChildrenWaitLabel } from "../sidebar/SidebarThreadTree";
import { resolveThreadStatusPresentation, TopStatusIcon } from "../sidebar/SidebarThreadRow";
import { Button, InlineButton } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { HiddenThreadContext } from "./backgroundThread";
import { ChildApproval } from "./ChildThreadApprovals";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";

type Thread = EnvironmentThreadShell;
type OpenThread = (threadId: ThreadId, environmentId?: EnvironmentId) => void;

const refOf = (thread: Pick<Thread, "environmentId" | "id">) =>
  scopeThreadRef(thread.environmentId, thread.id);
const NO_THREADS: ReadonlyArray<Thread> = [];
const NO_DRAFTS: Record<string, PendingUserInputDraftAnswer> = {};
const HOLD_MS = 500;

// Rows keep their identity, so an answer streaming in some other thread changes nothing here.
const openChildrenAtom = Atom.family((parentKey: string) =>
  Atom.make((get): ReadonlyArray<Thread> => {
    const rows = (get(familiesAtom).get(parentKey)?.children ?? []).flatMap(({ row, isOpen }) =>
      row !== null && isOpen ? [row] : [],
    );
    return rows.length === 0 ? NO_THREADS : rows;
  }).pipe(
    Atom.withEquality(
      (left: ReadonlyArray<Thread>, right: ReadonlyArray<Thread>) =>
        left.length === right.length && left.every((row, index) => row === right[index]),
    ),
  ),
);

function ChildEntry(props: { readonly thread: Thread; readonly onOpenThread: OpenThread }) {
  const gt = useGT();
  const { thread, onOpenThread } = props;
  const router = useRouter();
  const handoff = useAtomValue(childHandoffAtom);
  const status = resolveThreadListStatus(thread);
  const newsFor = handoff.newsFor(scopedThreadKey(refOf(thread)));
  const failed = status === "failed" || thread.latestRun?.status === "failed";
  const shown = resolveThreadStatusPresentation(gt, {
    status:
      status !== "ready"
        ? status
        : failed
          ? "failed"
          : hasUnseenPermissionDenial(thread)
            ? "action"
            : status,
    goal: thread.goal?.status === "active",
    woke: false,
    asks: newsFor === "parent" || newsFor === "user",
    unread: thread.latestRun?.status === "completed",
  });
  return (
    <button
      type="button"
      onClick={(event) => {
        // As in the sidebar.
        if (event.altKey && openBeside(refOf(thread), router)) return;
        onOpenThread(thread.id, thread.environmentId);
      }}
      className="inline-flex h-6 max-w-64 min-w-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {status === "ready" && sleepsForChildren(thread) && newsFor === null ? (
        <span className="min-w-0 shrink-0 text-muted-foreground">
          <ChildrenWaitLabel thread={thread} />
        </span>
      ) : shown ? (
        <span
          className={cn("inline-flex shrink-0 items-center gap-1 font-medium", shown.className)}
        >
          <TopStatusIcon icon={shown.icon} />
          {shown.label}
        </span>
      ) : null}
      <span className="min-w-0 truncate">{thread.title}</span>
    </button>
  );
}

function ChildQuestion(props: {
  readonly thread: Thread;
  readonly request: ThreadPendingUserInput;
  readonly onOpenThread: OpenThread;
}) {
  const { thread, request, onOpenThread } = props;
  const gt = useGT();
  const m = useMessages();
  const canRespond = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The child's own chat keeps its answer here too, so both show the same one.
  const draftKey = userInputDraftKey(thread.environmentId, thread.id, request.requestId);
  const stored = usePendingUserInputAnswers((state) => state[draftKey] ?? NO_DRAFTS);
  const drafts = seedUserInputDraftAnswers(request.questions, stored);
  const index = usePendingUserInputQuestionIndex((state) => state[draftKey] ?? 0);
  const progress = derivePendingUserInputProgress(request.questions, drafts, index);
  const question = progress.activeQuestion;
  const disabled = !canRespond || responding || request.responseCapability === "not_resumable";
  // Nothing chosen can mean "none of these". Only a click on the button says so, never a key.
  const isAnswered = progress.selectedOptionValues.length > 0 || progress.usingCustomAnswer;
  const readyAt = useRef(Number.POSITIVE_INFINITY);
  const hold = useStableCallback(() => {
    readyAt.current = performance.now() + HOLD_MS;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the hold starts when the question comes on screen
  useLayoutEffect(hold, [hold, question?.id]);
  /** A second click or key was meant for the question before. */
  const isHeld = () => performance.now() < readyAt.current;
  const run = async (command: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    if (disabled) return;
    setResponding(true);
    setError(null);
    const result = await command();
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Failed to submit user input.`,
      );
    }
    setResponding(false);
  };
  const setDraft = (
    questionId: string,
    change: (draft: PendingUserInputDraftAnswer | undefined) => PendingUserInputDraftAnswer,
  ) =>
    usePendingUserInputAnswers.setState((state) => ({
      [draftKey]: { ...state[draftKey], [questionId]: change(state[draftKey]?.[questionId]) },
    }));
  /** As in the child's own chat, where an option sends a typed answer back to the message box. */
  const setTypedAnswerAside = (questionId: string) => {
    const { getComposerDraft, setPrompt } = useComposerDraftStore.getState();
    const prompt = getComposerDraft(refOf(thread))?.prompt ?? "";
    const withAnswer = carryDisplacedCustomAnswerIntoPrompt(
      prompt,
      readDrafts()[questionId]?.customAnswer,
    );
    if (withAnswer === prompt) return;
    setPrompt(refOf(thread), withAnswer);
    toastManager.add({
      type: "info",
      title: gt`Your typed text was set aside`,
      description: gt`It will be back in the composer once the question is answered.`,
    });
  };
  // An option submits a moment after the click, so the answer is read then.
  const readDrafts = () =>
    seedUserInputDraftAnswers(
      request.questions,
      usePendingUserInputAnswers.getState()[draftKey] ?? NO_DRAFTS,
    );
  const advance = () => {
    const now = derivePendingUserInputProgress(
      request.questions,
      readDrafts(),
      usePendingUserInputQuestionIndex.getState()[draftKey] ?? 0,
    );
    if (!now.canAdvance) return;
    if (!now.isLastQuestion) {
      usePendingUserInputQuestionIndex.setState({ [draftKey]: now.questionIndex + 1 });
      return;
    }
    const answers = buildPendingUserInputAnswers(request.questions, readDrafts());
    if (answers === null) return;
    void run(() =>
      respond({
        environmentId: thread.environmentId,
        input: { threadId: thread.id, requestId: request.requestId, answers },
      }),
    );
  };
  const childLink = (
    <InlineButton onClick={() => onOpenThread(thread.id, thread.environmentId)}>
      {thread.title}
    </InlineButton>
  );
  return (
    <section
      aria-label={gt`Question from ${{ title: thread.title }}`}
      className="rounded-lg border border-border bg-background text-xs [&_kbd]:hidden"
    >
      <p className="px-3 pt-3 font-medium">
        <T>
          Question from <Var>{childLink}</Var>
        </T>
      </p>
      {/* The number keys belong to the open thread. */}
      <HiddenThreadContext value={true}>
        <ComposerPendingUserInputPanel
          pendingUserInputs={[request]}
          cwd={thread.worktreePath ?? undefined}
          threadRef={refOf(thread)}
          disabled={!canRespond}
          respondingRequestIds={responding ? [request.requestId] : []}
          answers={drafts}
          questionIndex={progress.questionIndex}
          onToggleOption={(questionId, value) => {
            const target = request.questions.find(({ id }) => id === questionId);
            if (!target || isHeld()) return false;
            setTypedAnswerAside(questionId);
            setDraft(questionId, (draft) =>
              togglePendingUserInputOptionSelection(target, draft, value),
            );
            return true;
          }}
          onAdvance={advance}
          onSubmit={() => {
            if (isAnswered && !isHeld()) advance();
          }}
          onDismiss={(requestId) =>
            void run(() =>
              dismiss({
                environmentId: thread.environmentId,
                input: { threadId: thread.id, requestId },
              }),
            )
          }
        />
      </HiddenThreadContext>
      <form
        className="flex items-center gap-2 px-3 pt-1 pb-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!isHeld()) advance();
        }}
      >
        {question && question.allowCustomAnswer !== false ? (
          <Input
            size="sm"
            aria-label={gt`Your answer`}
            placeholder={gt`Your answer`}
            value={progress.customAnswer}
            disabled={disabled}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              if (event.repeat || !isAnswered) event.preventDefault();
            }}
            onChange={(event) => {
              const { value } = event.target;
              setDraft(question.id, (draft) =>
                setPendingUserInputCustomAnswer(question, draft, value),
              );
            }}
          />
        ) : null}
        <Button
          type="submit"
          size="compact"
          className="ms-auto"
          disabled={disabled || !progress.canAdvance}
        >
          {progress.isLastQuestion ? gt`Submit answer` : gt`Next question`}
        </Button>
      </form>
      {error !== null ? (
        <p role="alert" className="px-3 pb-3 text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function ChildRequests(props: {
  readonly thread: Thread;
  readonly onOpenThread: OpenThread;
  readonly onChange: () => void;
}) {
  const { thread, onOpenThread, onChange } = props;
  const ref = refOf(thread);
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const shown = [...(requests?.approvals ?? []), ...(requests?.userInputs ?? [])]
    .map(({ requestId }) => requestId)
    .join();
  const reportChange = useStableCallback(() => {
    onChange();
    return onChange;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a request that comes or goes moves the others under the pointer
  useLayoutEffect(reportChange, [reportChange, shown]);
  return (
    <>
      {requests?.approvals.map((approval) => (
        <ChildApproval
          key={approval.requestId}
          entry={{ thread: ref, title: thread.title, approval }}
          onOpenThread={onOpenThread}
        />
      ))}
      {requests?.userInputs.map((request) => (
        <ChildQuestion
          key={request.requestId}
          thread={thread}
          request={request}
          onOpenThread={onOpenThread}
        />
      ))}
    </>
  );
}

/** The open threads that this one started, with their status, and what they ask of the user. */
export function ChildThreadStrip(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly onOpenThread: OpenThread;
}) {
  const gt = useGT();
  const { threadRef, onOpenThread } = props;
  const children = useAtomValue(openChildrenAtom(threadRef ? scopedThreadKey(threadRef) : ""));
  const requests = useRef<HTMLDivElement | null>(null);
  const { hold, holdClick } = useInputHold(requests);
  if (children.length === 0) return null;
  // Only children that ask need their details loaded.
  const asking = children.filter(
    (thread) =>
      thread.hasPendingApprovals || thread.source.pendingRuntimeRequest?.kind === "user_input",
  );
  return (
    <div className="mb-2 flex flex-col gap-2">
      <nav aria-label={gt`Child threads`} className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
        {children.map((thread) => (
          <ChildEntry
            key={scopedThreadKey(refOf(thread))}
            thread={thread}
            onOpenThread={onOpenThread}
          />
        ))}
      </nav>
      {asking.length > 0 ? (
        <div
          ref={requests}
          onClickCapture={holdClick}
          className="flex max-h-80 flex-col gap-2 overflow-y-auto"
        >
          {asking.map((thread) => (
            <ChildRequests
              key={scopedThreadKey(refOf(thread))}
              thread={thread}
              onOpenThread={onOpenThread}
              onChange={hold}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
