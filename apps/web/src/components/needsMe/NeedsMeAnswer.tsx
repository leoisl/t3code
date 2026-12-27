import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { NeedsMeEntry } from "@t3tools/client-runtime/state/needs-me";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { CommandId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { newMessageId } from "../../lib/utils";
import { PLAN_IMPLEMENTATION_PROMPT_PREFIX } from "../../proposedPlan";
import {
  readThreadShell,
  useChildThreadInputs,
  useQuietThreadProjection,
} from "../../state/entities";
import {
  environmentThreadDetails,
  startComposerTurn,
  threadEnvironment,
} from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { ChildApproval } from "../chat/ChildThreadApprovals";
import { ComposerPendingUserInputPanel } from "../chat/ComposerPendingUserInputPanel";
import {
  usePendingThreadRequests,
  usePendingUserInputDraft,
} from "../chat/usePendingThreadRequests";
import { Button } from "../ui/button";
import type { AnswerState } from "./NeedsMeCard";
import { ReplyBox } from "./ReplyBox";
import { questionKey, replyKey, setReplyDraft, useReplyDrafts } from "./replyDrafts";

type ProposedPlan = Extract<OrchestrationV2TurnItem, { readonly type: "proposed_plan" }>;

/** Whether the thread still stands where the card shows it. */
export function isAsShown(thread: EnvironmentThreadShell): boolean {
  const current = readThreadShell(scopeThreadRef(thread.environmentId, thread.id));
  return (
    current !== null &&
    current.latestRun?.runId === thread.latestRun?.runId &&
    current.latestRun?.status === thread.latestRun?.status &&
    current.source.pendingRuntimeRequest?.id === thread.source.pendingRuntimeRequest?.id
  );
}

/** What the card needs from the user: the open requests, or a box for the next message. */
export function NeedsMeAnswer({
  entry,
  plan,
  cwd,
  isClosed,
  onNewRequest,
  onNewQuestion,
  onAnswer,
  onReplied,
  onOpenThread,
}: {
  entry: NeedsMeEntry;
  plan: ProposedPlan | null;
  cwd: string | undefined;
  /** Nothing can be sent any more. */
  isClosed: boolean;
  onNewRequest: () => void;
  onNewQuestion: () => void;
  onAnswer: (state: AnswerState) => void;
  onReplied: () => void;
  onOpenThread: (ref?: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const { thread, kind } = entry;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const askingChildren = useChildThreadInputs(threadRef);
  const unsentAnswer = useReplyDrafts((drafts) => drafts[questionKey(entry.key)]);
  if (kind === "approval" || kind === "input" || kind === "action" || kind === "request") {
    // One thread at a time, so that no key or click can reach the request of another one.
    const asking =
      thread.source.pendingRuntimeRequest === null ? (askingChildren[0] ?? thread) : thread;
    return (
      <>
        <ThreadRequests
          key={`${asking.environmentId}:${asking.id}`}
          thread={asking}
          isOwn={asking === thread}
          cardKey={entry.key}
          cwd={cwd}
          isClosed={isClosed}
          onNewRequest={onNewRequest}
          onNewQuestion={onNewQuestion}
          onAnswer={onAnswer}
          onOpenThread={onOpenThread}
        />
        {isClosed && unsentAnswer ? (
          <ReplyBox
            text={unsentAnswer}
            onChange={() => {}}
            label={gt`Your own answer`}
            isReadOnly
            onSend={null}
          />
        ) : null}
      </>
    );
  }
  return (
    <>
      {(kind === "failed" || kind === "limited") && thread.runtime?.lastError ? (
        <p role="alert" className="max-h-32 overflow-y-auto text-sm text-destructive wrap-anywhere">
          {thread.runtime.lastError}
        </p>
      ) : null}
      <MessageReply
        entry={entry}
        plan={plan}
        isClosed={isClosed}
        onAnswer={onAnswer}
        onReplied={onReplied}
      />
    </>
  );
}

/** The open approvals and questions of one thread, with upstream's own cards for them. */
function ThreadRequests({
  thread,
  isOwn,
  cardKey,
  cwd,
  isClosed,
  onNewRequest,
  onNewQuestion,
  onAnswer,
  onOpenThread,
}: {
  thread: EnvironmentThreadShell;
  /** The card's own thread, and not a subagent's. */
  isOwn: boolean;
  cardKey: string;
  cwd: string | undefined;
  isClosed: boolean;
  onNewRequest: () => void;
  onNewQuestion: () => void;
  onAnswer: (state: AnswerState) => void;
  onOpenThread: (ref?: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const pendingRequests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef));
  const [error, setError] = useState<string | null>(null);
  const promptRef = useRef("");
  const composerRef = useRef(null);
  const requests = usePendingThreadRequests({
    environmentId: thread.environmentId,
    activeThreadId: thread.id,
    serverProjection: projection,
    pendingRequests,
    supportsQuestionAttachments: false,
    composerDraftTarget: threadRef,
    setComposerDraftPrompt: useComposerDraftStore((store) => store.setPrompt),
    promptRef,
    composerRef,
    setThreadError: (_threadId, message) => {
      setError(message);
      if (message !== null) onAnswer("failed");
    },
  });
  const { pendingApprovals, activePendingUserInput: question } = requests;
  const draft = usePendingUserInputDraft({
    environmentId: thread.environmentId,
    activeThreadId: thread.id,
    activePendingUserInput: question,
    supportsQuestionAttachments: false,
  });
  const requestId = pendingApprovals[0]?.requestId ?? question?.requestId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a key pressed for the request before must not answer this one
  useEffect(() => {
    if (requestId !== undefined) onNewRequest();
  }, [requestId, onNewRequest]);
  const questionId = draft.activePendingProgress?.activeQuestion?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- nor one for the question before, which a choice leaves by itself
  useEffect(() => {
    if (questionId !== undefined) onNewQuestion();
  }, [questionId, onNewQuestion]);

  if (pendingApprovals.length === 0 && question === null) {
    if (projection === null || isClosed) return null;
    return (
      <p className="text-sm text-muted-foreground">
        <T>What it waits for can only be done in the thread itself.</T>
      </p>
    );
  }
  const openAsked = (threadId: ThreadId, environmentId?: EnvironmentId) =>
    onOpenThread(scopeThreadRef(environmentId ?? thread.environmentId, threadId));
  const { activePendingProgress: progress } = draft;
  const isResponding = requests.activePendingIsResponding || isClosed;
  const canSubmit = !isResponding && progress?.canAdvance === true;
  // Nothing chosen can mean "none of these". Only a click on the button says so, never a key.
  const isAnswered =
    progress !== null && (progress.selectedOptionValues.length > 0 || progress.usingCustomAnswer);
  const keepUnsent = (text: string) => setReplyDraft(questionKey(cardKey), text);
  const submit = () => {
    if (!canSubmit) return;
    keepUnsent("");
    if (progress.isLastQuestion) {
      setError(null);
      onAnswer("sending");
    }
    requests.onAdvanceActivePendingUserInput();
  };
  const submitByKey = () => {
    if (isAnswered) submit();
  };
  const active = progress?.activeQuestion ?? null;
  return (
    <>
      {pendingApprovals.map((approval) => (
        <fieldset data-request key={approval.requestId} disabled={isClosed} className="min-w-0">
          <ChildApproval
            entry={{ thread: threadRef, title: thread.title, approval }}
            isTitled={!isOwn}
            onOpenThread={openAsked}
            onAnswer={onAnswer}
          />
        </fieldset>
      ))}
      {question ? (
        <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
          <ComposerPendingUserInputPanel
            pendingUserInputs={requests.pendingUserInputs}
            cwd={cwd}
            threadRef={threadRef}
            disabled={isClosed}
            respondingRequestIds={isResponding ? [question.requestId] : []}
            answers={draft.activePendingDraftAnswers}
            questionIndex={draft.activePendingQuestionIndex}
            onToggleOption={(questionId, value) => {
              keepUnsent("");
              return requests.onSelectActivePendingUserInputOption(questionId, value);
            }}
            onAdvance={submit}
            onSubmit={submitByKey}
            onDismiss={(id) => {
              onAnswer("sending");
              void requests.onDismissUserInput(id);
            }}
          />
          <div className="flex flex-col gap-2 px-3 pt-1 pb-3">
            {active && active.allowCustomAnswer !== false ? (
              <ReplyBox
                key={active.id}
                text={progress?.customAnswer ?? ""}
                onChange={(text) => {
                  keepUnsent(text);
                  requests.onChangeActivePendingUserInputCustomAnswer(active.id, text);
                }}
                label={gt`Your own answer`}
                isReadOnly={isResponding}
                onSend={canSubmit && isAnswered ? submitByKey : null}
              />
            ) : null}
            <div className="flex items-center gap-2">
              {draft.activePendingQuestionIndex > 0 ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={isResponding}
                  onClick={requests.onPreviousActivePendingUserInputQuestion}
                >
                  <T context="button: go to the question before">Back</T>
                </Button>
              ) : null}
              <Button
                size="sm"
                data-sends-answer={isAnswered || undefined}
                className="ms-auto"
                disabled={!canSubmit}
                onClick={submit}
              >
                {progress?.isLastQuestion ? (
                  <T context="button: send the answers">Send answer</T>
                ) : (
                  <T context="button: go to the next question">Next question</T>
                )}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {error !== null ? (
        <p role="alert" className="text-sm text-destructive wrap-anywhere">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** Sends the thread its next message, or its plan back to be carried out. */
function MessageReply({
  entry,
  plan,
  isClosed,
  onAnswer,
  onReplied,
}: {
  entry: NeedsMeEntry;
  plan: ProposedPlan | null;
  isClosed: boolean;
  onAnswer: (state: AnswerState) => void;
  onReplied: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread, kind } = entry;
  const startTurn = useOrchestrationCommand(startComposerTurn, { reportFailure: false });
  const setMode = useOrchestrationCommand(threadEnvironment.setInteractionMode, {
    reportFailure: false,
  });
  const [isSending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The server answers a repeated command from its receipt, so trying the same text again after a
  // lost answer does not send it twice.
  const attempt = useRef<{ readonly text: string; readonly messageId: MessageId } | null>(null);

  const text = useReplyDrafts((drafts) => drafts[replyKey(entry.key)]) ?? "";

  const send = async (text: string, implemented: ProposedPlan | null = null) => {
    if (isSending || isClosed || text.trim() === "") return;
    if (!isAsShown(thread)) {
      setError(gt`The thread moved on meanwhile. Your text was not sent.`);
      return;
    }
    if (attempt.current?.text !== text) attempt.current = { text, messageId: newMessageId() };
    const { messageId } = attempt.current;
    setSending(true);
    setError(null);
    onAnswer("sending");
    // A message doesn't change the mode of its thread, so an agent would only plan on.
    const mode =
      implemented !== null && thread.interactionMode !== "default"
        ? await setMode({
            environmentId: thread.environmentId,
            input: {
              threadId: thread.id,
              interactionMode: "default",
              createdAt: new Date().toISOString(),
            },
          })
        : null;
    const result =
      mode?._tag === "Failure"
        ? mode
        : await startTurn({
            environmentId: thread.environmentId,
            input: {
              threadId: thread.id,
              commandId: CommandId.make(`needs-me:reply:${messageId}`),
              message: { messageId, role: "user", text, attachments: [] },
              runtimeMode: thread.runtimeMode,
              interactionMode: implemented === null ? thread.interactionMode : "default",
              ...(implemented === null
                ? {}
                : { sourceProposedPlan: { threadId: thread.id, planId: implemented.planId } }),
            },
          });
    setSending(false);
    if (result._tag === "Success") {
      if (implemented === null) setReplyDraft(replyKey(entry.key), "");
      onReplied();
      return;
    }
    onAnswer("failed");
    if (!isAtomCommandInterrupted(result)) {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Failed to send the message.`,
      );
    }
  };

  return (
    <>
      {kind === "plan" && plan !== null ? (
        <Button
          size="sm"
          className="self-start"
          disabled={isSending || isClosed}
          onClick={() =>
            void send(`${PLAN_IMPLEMENTATION_PROMPT_PREFIX}${plan.markdown.trim()}`, plan)
          }
        >
          <T context="button: let the agent carry out its plan">Implement plan</T>
        </Button>
      ) : null}
      <ReplyBox
        text={text}
        onChange={(next) => setReplyDraft(replyKey(entry.key), next)}
        label={gt`Reply`}
        isReadOnly={isSending || isClosed}
        onSend={isSending || isClosed || text.trim() === "" ? null : () => void send(text)}
        hasSendButton
      />
      {error !== null ? (
        <p role="alert" className="text-sm text-destructive wrap-anywhere">
          {error}
        </p>
      ) : null}
    </>
  );
}
