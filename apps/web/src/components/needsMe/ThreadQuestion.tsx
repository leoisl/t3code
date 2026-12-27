import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { T, useGT } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { useThreadOutline } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { HiddenThreadContext } from "../chat/backgroundThread";
import { ComposerPendingUserInputPanel } from "../chat/ComposerPendingUserInputPanel";
import {
  usePendingThreadRequests,
  usePendingUserInputDraft,
} from "../chat/usePendingThreadRequests";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { ReplyBox } from "./ReplyBox";

export type AnswerState = "sending" | "failed";

/**
 * One request with its questions, to be answered outside of its thread's own chat. It hands that
 * chat's code this request alone, so nothing here can answer another one. What is chosen and typed
 * is the same in both. Needs `useInputHold` around it, and the request's id as its key.
 */
export function ThreadQuestion({
  thread,
  request,
  cwd,
  hasPageKeys = false,
  isClosed = false,
  onNewQuestion,
  onAnswer,
  onTextChange,
}: {
  thread: EnvironmentThreadShell;
  request: ThreadPendingUserInput;
  cwd: string | undefined;
  /** Whether the number keys and `R` are meant for it. Otherwise its text box keeps the focus. */
  hasPageKeys?: boolean;
  /** Nothing can be sent any more. */
  isClosed?: boolean;
  onNewQuestion: () => void;
  onAnswer?: (state: AnswerState) => void;
  /** Gets everything the user has typed for these questions, until it is sent. */
  onTextChange?: (text: string) => void;
}) {
  const gt = useGT();
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const [error, setError] = useState<string | null>(null);
  const canRespond = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const requests = usePendingThreadRequests({
    environmentId: thread.environmentId,
    activeThreadId: thread.id,
    serverProjection: useThreadOutline(threadRef)?.projection ?? null,
    pendingRequests: { approvals: [], userInputs: [request] },
    supportsQuestionAttachments: false,
    composerDraftTarget: threadRef,
    setComposerDraftPrompt: useComposerDraftStore((store) => store.setPrompt),
    promptRef: useRef(""),
    composerRef: useRef(null),
    setThreadError: (_threadId, message) => {
      setError(message);
      if (message === null) return;
      onAnswer?.("failed");
      reportText();
    },
  });
  const draft = usePendingUserInputDraft({
    environmentId: thread.environmentId,
    activeThreadId: thread.id,
    activePendingUserInput: requests.activePendingUserInput,
    supportsQuestionAttachments: false,
  });
  const { activePendingProgress: progress } = draft;
  const question = progress?.activeQuestion ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a key or click for the question before, which a choice leaves by itself, must not answer this one
  useLayoutEffect(onNewQuestion, [onNewQuestion, question?.id]);
  /** Tells of the typed answers to all questions, of which one has just changed. */
  const reportText = (changed?: { readonly id: string; readonly text: string }) => {
    const texts = request.questions.map(({ id, initialAnswer }) => {
      const text =
        id === changed?.id ? changed.text : draft.activePendingDraftAnswers[id]?.customAnswer;
      return text === initialAnswer ? "" : (text?.trim() ?? "");
    });
    onTextChange?.(texts.filter((text) => text !== "").join("\n\n"));
  };
  if (progress === null || question === null) return null;

  const isDisabled = isClosed || !canRespond;
  const isResponding = requests.activePendingIsResponding || isClosed;
  const canSubmit = !isDisabled && !isResponding && progress.canAdvance;
  // Nothing chosen can mean "none of these". Only a click on the button says so, never a key.
  const isAnswered = progress.selectedOptionValues.length > 0 || progress.usingCustomAnswer;
  const toggleOption = (questionId: string, value: string) => {
    const typed = draft.activePendingDraftAnswers[questionId]?.customAnswer?.trim();
    const isTaken = requests.onSelectActivePendingUserInputOption(questionId, value);
    // That chat's own notice shows only while its thread is open.
    if (isTaken && typed)
      toastManager.add({
        type: "info",
        title: gt`Your typed text was set aside`,
        description: gt`It will be back in the composer once the question is answered.`,
      });
    if (isTaken) reportText({ id: questionId, text: "" });
    return isTaken;
  };
  const submit = () => {
    if (!canSubmit) return;
    if (progress.isLastQuestion) {
      setError(null);
      onTextChange?.("");
      onAnswer?.("sending");
    }
    requests.onAdvanceActivePendingUserInput();
  };
  const submitByKey = () => {
    if (isAnswered) submit();
  };
  return (
    <>
      <HiddenThreadContext value={!hasPageKeys}>
        <ComposerPendingUserInputPanel
          pendingUserInputs={requests.pendingUserInputs}
          cwd={cwd}
          threadRef={threadRef}
          disabled={isDisabled}
          respondingRequestIds={isResponding ? [request.requestId] : []}
          answers={draft.activePendingDraftAnswers}
          questionIndex={draft.activePendingQuestionIndex}
          onToggleOption={toggleOption}
          onAdvance={submit}
          onSubmit={submitByKey}
          onDismiss={(requestId) => {
            onAnswer?.("sending");
            void requests.onDismissUserInput(requestId);
          }}
        />
      </HiddenThreadContext>
      <div className="flex flex-col gap-2 px-3 pt-1 pb-3">
        {question.allowCustomAnswer === false ? null : (
          <ReplyBox
            key={hasPageKeys ? question.id : undefined}
            text={progress.customAnswer}
            onChange={(text) => {
              reportText({ id: question.id, text });
              requests.onChangeActivePendingUserInputCustomAnswer(question.id, text);
            }}
            label={gt`Your own answer`}
            isReadOnly={isDisabled || isResponding}
            onSend={canSubmit && isAnswered ? submitByKey : null}
          />
        )}
        <div className="flex items-center gap-2">
          {draft.activePendingQuestionIndex > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={isDisabled || isResponding}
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
            {progress.isLastQuestion ? (
              <T context="button: send the answers">Send answer</T>
            ) : (
              <T context="button: go to the next question">Next question</T>
            )}
          </Button>
        </div>
        {error !== null ? (
          <p role="alert" className="text-sm text-destructive wrap-anywhere">
            {error}
          </p>
        ) : null}
      </div>
    </>
  );
}
