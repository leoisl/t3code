import type { ThreadId } from "@t3tools/contracts";
import { msg } from "gt-react";
import {
  formatComposerContextReference,
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import type { MessageResolver } from "~/i18n/messages";

export interface TerminalContextSelection {
  terminalId: string;
  terminalLabel: string;
  lineStart: number;
  lineEnd: number;
  text: string;
}

export interface TerminalContextDraft extends TerminalContextSelection {
  id: string;
  threadId: ThreadId;
  createdAt: string;
}

const INLINE_TERMINAL_CONTEXT_PLACEHOLDER = "\uFFFC";

export interface TerminalContextReferenceSource {
  id: string;
  terminalLabel: string;
  lineStart: number;
  lineEnd: number;
}

export function formatTerminalContextReference(context: TerminalContextReferenceSource): string {
  return formatComposerContextReference({
    kind: "terminal",
    contextId: toKindScopedComposerContextId("terminal", context.id),
    label: formatTerminalContextLabel(context),
  });
}

export function normalizeTerminalContextText(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "");
}

function hasTerminalContextText(context: { text: string }): boolean {
  return normalizeTerminalContextText(context.text).length > 0;
}

export function isTerminalContextExpired(context: { text: string }): boolean {
  return !hasTerminalContextText(context);
}

export function filterTerminalContextsWithText<T extends { text: string }>(
  contexts: ReadonlyArray<T>,
): T[] {
  return contexts.filter((context) => hasTerminalContextText(context));
}

function formatTerminalContextRange(selection: { lineStart: number; lineEnd: number }): string {
  return selection.lineStart === selection.lineEnd
    ? `line ${selection.lineStart}`
    : `lines ${selection.lineStart}-${selection.lineEnd}`;
}

const SHELL_COMMAND_LABEL_PREFIX = "$";

export function shellCommandResultLabel(command: string): string {
  // Loading a saved draft would put a chip in place of the placeholder, inside this one's label.
  const shown = command.replaceAll(INLINE_TERMINAL_CONTEXT_PLACEHOLDER, "");
  return sanitizeComposerContextLabel(`${SHELL_COMMAND_LABEL_PREFIX} ${shown}`, "terminal");
}

/** A `!command` result, labeled `$ command`. It holds the whole run, so it shows no line range. */
export function isShellCommandResult({ terminalLabel }: { terminalLabel: string }): boolean {
  return (
    terminalLabel === SHELL_COMMAND_LABEL_PREFIX ||
    terminalLabel.startsWith(`${SHELL_COMMAND_LABEL_PREFIX} `)
  );
}

export function formatTerminalContextLabel(selection: {
  terminalLabel: string;
  lineStart: number;
  lineEnd: number;
}): string {
  // A backtick would pair up with one in the message and hide the chip once it is sent.
  if (isShellCommandResult(selection)) return selection.terminalLabel.replaceAll("`", "'");
  return `${selection.terminalLabel} ${formatTerminalContextRange(selection)}`;
}

export function terminalContextDisplayLabel(
  {
    terminalLabel,
    lineStart,
    lineEnd,
  }: Pick<TerminalContextSelection, "terminalLabel" | "lineStart" | "lineEnd">,
  resolve: MessageResolver,
): string {
  if (isShellCommandResult({ terminalLabel })) return terminalLabel;
  return lineStart === lineEnd
    ? resolve(msg`${{ terminalLabel }} line ${{ lineStart }}`)
    : resolve(msg`${{ terminalLabel }} lines ${{ lineStart }}-${{ lineEnd }}`);
}

export function terminalContextDisplayLabels(
  contexts: ReadonlyArray<TerminalContextReferenceSource>,
  resolve: MessageResolver,
): ReadonlyMap<string, string> {
  return new Map(
    contexts.map((context) => [
      toKindScopedComposerContextId("terminal", context.id),
      terminalContextDisplayLabel(context, resolve),
    ]),
  );
}

export function migrateLegacyTerminalContextPlaceholders(
  prompt: string,
  contexts: ReadonlyArray<TerminalContextReferenceSource>,
): string {
  if (!prompt.includes(INLINE_TERMINAL_CONTEXT_PLACEHOLDER)) return prompt;
  let index = 0;
  return prompt.replaceAll(INLINE_TERMINAL_CONTEXT_PLACEHOLDER, () => {
    const context = contexts[index];
    index += 1;
    return context ? formatTerminalContextReference(context) : "";
  });
}
