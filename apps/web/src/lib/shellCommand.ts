import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { stripInlineContextReferences } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { terminalOutputText } from "@t3tools/client-runtime/state/terminal";
import { COMPOSER_CONTEXT_TERMINAL_TEXT_MAX_CHARS, type ScopedThreadRef } from "@t3tools/contracts";
import { sanitizeComposerContextLabel } from "@t3tools/shared/composerContextReferences";
import { parseShellCommand } from "@t3tools/shared/composerTrigger";
import { shellCommandTranscript } from "@t3tools/shared/terminalOutput";
import { flushSync } from "react-dom";

import {
  type ComposerThreadTarget,
  resolveLiveComposerDraftTarget,
  useComposerDraftStore,
} from "../composerDraftStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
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
  readonly focusComposer: () => void;
}

/** Resolves to why the command could not start, or null once it was typed into a terminal. */
export type RunComposerCommand = (
  run: Pick<ShellCommandRun, "command" | "draftTarget" | "focusComposer">,
) => Promise<string | null>;

/** The command of a `!command` draft, which can also hold the chips of earlier results. */
export function readShellCommand(prompt: string): string | null {
  return parseShellCommand(stripInlineContextReferences(prompt));
}

// How long the server can still list a terminal as idle after a command starts in it.
const BUSY_REPORT_DELAY_MS = 5_000;

const watches = new Map<string, { readonly startedAt: number; readonly abort: AbortController }>();

const watchKey = (threadRef: ScopedThreadRef, terminalId: string) =>
  `${scopedThreadKey(threadRef)}\u0000${terminalId}`;

/** Whether a `!command` just started in the terminal, which the server may not have noticed yet. */
export function isShellCommandStarting(threadRef: ScopedThreadRef, terminalId: string): boolean {
  const watch = watches.get(watchKey(threadRef, terminalId));
  return watch !== undefined && Date.now() - watch.startedAt < BUSY_REPORT_DELAY_MS;
}

/**
 * Puts a `!command` and its output in the draft once it ends. Outlives the chat that started it,
 * and gives up when the terminal ends or runs a newer one.
 */
export async function watchShellCommand(run: ShellCommandRun): Promise<void> {
  const { threadRef, terminalId, command, token } = run;
  const key = watchKey(threadRef, terminalId);
  watches.get(key)?.abort.abort();
  const watch = { startedAt: Date.now(), abort: new AbortController() };
  watches.set(key, watch);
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
      if (transcript !== null) return transcript;
      pid ??= terminal.pid;
      const alive = terminal.status === "starting" || terminal.status === "running";
      return alive && terminal.pid === pid ? undefined : "";
    },
    signal: watch.abort.signal,
  });
  if (watches.get(key) === watch) watches.delete(key);
  if (!text) return;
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
    // Not at the caret, which may be in the middle of a word by now. Rendered at once, so that a
    // returning focus lands behind the chip.
    flushSync(() => addTerminalContexts(target, [result], { insertAtCaret: false }));
  }
  releaseTerminalFocus(threadRef, terminalId, run.focusComposer);
}
