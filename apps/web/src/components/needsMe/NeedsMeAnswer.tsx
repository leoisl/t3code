import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { NeedsMeEntry } from "@t3tools/client-runtime/state/needs-me";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import { CommandId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { newMessageId } from "../../lib/utils";
import { PLAN_IMPLEMENTATION_PROMPT_PREFIX } from "../../proposedPlan";
import { readThreadShell, useChildThreadInputs } from "../../state/entities";
import {
  environmentThreadDetails,
  startComposerTurn,
  threadEnvironment,
} from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { ChildApproval } from "../chat/ChildThreadApprovals";
import { Button } from "../ui/button";
import { CannotAnswerNote } from "./CannotAnswerNote";
import { ReplyBox } from "./ReplyBox";
import {
  forgetReplyId,
  questionKey,
  replyKey,
  replyMessageId,
  setReplyDraft,
  useReplyDrafts,
} from "./replyDrafts";
import { type AnswerState, ThreadQuestion } from "./ThreadQuestion";
import { useHoldOnChange } from "./useInputHold";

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
  onHold,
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
  /** Keys and clicks pause, because something else is on screen. */
  onHold: () => void;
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
          onHold={onHold}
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

/** The open approvals and questions of one thread. */
function ThreadRequests({
  thread,
  isOwn,
  cardKey,
  cwd,
  isClosed,
  onNewRequest,
  onHold,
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
  onHold: () => void;
  onAnswer: (state: AnswerState) => void;
  onOpenThread: (ref?: ScopedThreadRef) => void;
}) {
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef));
  useHoldOnChange(requests, onHold);
  const approvals = requests?.approvals ?? [];
  const question = requests?.userInputs[0];
  const requestId = approvals[0]?.requestId ?? question?.requestId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a key pressed for the request before must not answer this one
  useEffect(() => {
    if (requestId !== undefined) onNewRequest();
  }, [requestId, onNewRequest]);

  if (isClosed && requestId === undefined) return null;
  if (requests !== null && requestId === undefined)
    return (
      <p className="text-sm text-muted-foreground">
        <T>What it waits for can only be done in the thread itself.</T>
      </p>
    );
  return (
    <>
      {approvals.map((approval) => (
        <fieldset data-request key={approval.requestId} disabled={isClosed} className="min-w-0">
          <ChildApproval
            entry={{ thread: threadRef, title: thread.title, approval }}
            isTitled={!isOwn}
            onOpenThread={(threadId, environmentId) =>
              onOpenThread(scopeThreadRef(environmentId ?? thread.environmentId, threadId))
            }
            onAnswer={onAnswer}
          />
        </fieldset>
      ))}
      {question ? (
        <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
          <ThreadQuestion
            key={question.requestId}
            thread={thread}
            request={question}
            cwd={cwd}
            hasPageKeys
            isClosed={isClosed}
            onNewQuestion={onHold}
            onAnswer={onAnswer}
            onTextChange={(text) => setReplyDraft(questionKey(cardKey), text)}
          />
        </div>
      ) : null}
      {isClosed ? null : <CannotAnswerNote thread={thread} />}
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
  // As for a reply: the plan does not go out twice after a lost answer.
  const planMessageId = useRef<MessageId | null>(null);

  const text = useReplyDrafts((drafts) => drafts[replyKey(entry.key)]) ?? "";

  const send = async (text: string, implemented: ProposedPlan | null = null) => {
    if (isSending || isClosed || text.trim() === "") return;
    if (!isAsShown(thread)) {
      setError(gt`The thread moved on meanwhile. Your text was not sent.`);
      return;
    }
    const messageId =
      implemented === null ? replyMessageId(entry.key) : (planMessageId.current ??= newMessageId());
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
    if (!isAtomCommandOutcomeUnknown(result)) {
      planMessageId.current = null;
      forgetReplyId(entry.key);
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
