import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { terminalOutputText } from "@t3tools/client-runtime/state/terminal";
import { COMPOSER_CONTEXT_TERMINAL_TEXT_MAX_CHARS, type ScopedThreadRef } from "@t3tools/contracts";
import { sanitizeComposerContextLabel } from "@t3tools/shared/composerContextReferences";
import { shellCommandTranscript } from "@t3tools/shared/terminalOutput";
import { getMessages, msg } from "gt-react";
import { flushSync } from "react-dom";

import { isComposerSendHeld } from "../components/chat/preparingComposerImages";
import { toastManager } from "../components/ui/toast";
import {
  composerTargetKey,
  type ComposerThreadTarget,
  resolveLiveComposerDraftTarget,
  useComposerDraftStore,
} from "../composerDraftStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { dictatedSendsReleased } from "../speech/voiceInputSession";
import { terminalEnvironment } from "../state/terminal";
import { waitForQuerySettled } from "../state/waitForQuerySettled";
import { releaseTerminalFocus } from "./terminalFocus";
import { randomUUID } from "./utils";

export interface ShellCommandRun {
  /** The thread whose terminal runs the command; a side chat borrows its host's. */
  readonly threadRef: ScopedThreadRef;
  readonly terminalId: string;
  readonly command: string;
  readonly token: string;
  /** The draft that gets the result. */
  readonly draftTarget: ComposerThreadTarget;
}

/**
 * Resolves to why the command could not start, or null once it was typed into a terminal. A lost
 * connection leaves that open: undefined.
 */
export type RunComposerCommand = (
  run: Pick<ShellCommandRun, "command" | "draftTarget">,
) => Promise<string | null | undefined>;

// How long the server can still list a terminal as idle after a command starts in it.
const BUSY_REPORT_DELAY_MS = 5_000;

// Longer than the startup files of a shell usually take.
const START_TIMEOUT_MS = 10_000;

const watches = new Map<string, AbortController>();
const startTimes = new Map<string, number>();

const terminalKey = (threadRef: ScopedThreadRef, terminalId: string) =>
  `${scopedThreadKey(threadRef)}\u0000${terminalId}`;

export function markTerminalStart(threadRef: ScopedThreadRef, terminalId: string): void {
  startTimes.set(terminalKey(threadRef, terminalId), Date.now());
}

/** Whether a command, or only a `!command`, just started there, which the server may not know yet. */
export function isTerminalStarting(
  threadRef: ScopedThreadRef,
  terminalId: string,
  shellCommandsOnly: boolean,
): boolean {
  const key = terminalKey(threadRef, terminalId);
  if (shellCommandsOnly && !watches.has(key)) return false;
  return Date.now() - (startTimes.get(key) ?? 0) < BUSY_REPORT_DELAY_MS;
}

const warn = async (title: string, description: string): Promise<void> => {
  const m = await getMessages();
  toastManager.add({ type: "warning", title: m(title), description: m(description) });
};

/** For when the terminal may not have taken a command, such as one that waits for a closing quote. */
export const reportUnconfirmedCommand = (): Promise<void> =>
  warn(
    msg("Command not confirmed"),
    msg("The terminal did not report that it started. Check there before you run it again."),
  );

/**
 * Puts a `!command` and its output in the draft once it ends. Outlives the chat that started it,
 * and gives up when the terminal ends or runs a newer one.
 */
export async function watchShellCommand(run: ShellCommandRun): Promise<void> {
  const { threadRef, terminalId, command, token } = run;
  const key = terminalKey(threadRef, terminalId);
  watches.get(key)?.abort();
  const watch = new AbortController();
  watches.set(key, watch);
  const startTimer = setTimeout(() => void reportUnconfirmedCommand(), START_TIMEOUT_MS);
  let pid: number | null = null;
  const text = await waitForQuerySettled({
    registry: appAtomRegistry,
    atom: terminalEnvironment.observe({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, terminalId },
    }),
    settle: (terminal) => {
      if (terminal === null || terminal.version === 0) return undefined;
      const transcript = shellCommandTranscript({
        terminalText: terminalOutputText(terminal.output),
        command,
        token,
        maxChars: COMPOSER_CONTEXT_TERMINAL_TEXT_MAX_CHARS,
      });
      if (transcript !== undefined) clearTimeout(startTimer);
      if (typeof transcript === "string") return transcript;
      pid ??= terminal.pid;
      const alive = terminal.status === "starting" || terminal.status === "running";
      return alive && terminal.pid === pid ? undefined : "";
    },
    signal: watch.signal,
  });
  if (watches.get(key) === watch) {
    watches.delete(key);
    startTimes.delete(key);
  } else clearTimeout(startTimer);
  if (!text) return;
  // A message that waits for its transcript would take the unseen output along.
  await dictatedSendsReleased();
  const target = resolveLiveComposerDraftTarget(run.draftTarget);
  if (target !== null) {
    const result = {
      id: randomUUID(),
      threadId: threadRef.threadId,
      createdAt: new Date().toISOString(),
      // The draft drops a chip that repeats another's terminal and text, so each run needs its own.
      terminalId: `${terminalId}:${token}`,
      terminalLabel: sanitizeComposerContextLabel(`$ ${command}`, "terminal"),
      lineStart: 1,
      lineEnd: text.split("\n").length,
      text,
    };
    const { addTerminalContexts } = useComposerDraftStore.getState();
    const cancelsSend = isComposerSendHeld(composerTargetKey(target));
    // Not at the caret, which may be in the middle of a word by now. Rendered at once, so that a
    // returning focus lands behind the chip.
    const atEnd = releaseTerminalFocus(threadRef, terminalId) ? "focus" : true;
    flushSync(() => addTerminalContexts(target, [result], { atEnd }));
    if (cancelsSend)
      void warn(
        msg("Message not sent"),
        msg("Draft changed while preparing this message. Review it and send again."),
      );
  }
}
