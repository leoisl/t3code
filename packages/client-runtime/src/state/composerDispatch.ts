import {
  isClearComposerCommand,
  isForkComposerCommand,
  parseShellCommand,
  parseSideChatCommand,
} from "@t3tools/shared/composerTrigger";
import { isUsageLimitsCommand } from "@t3tools/shared/usageLimits";
import { msg } from "gt-i18n";

import { stripInlineContextReferences } from "../composerEditor/inlineContextReferences.ts";
import { parseCodexFeedbackCommand } from "./threadFeedback.ts";

export const FORK_UNAVAILABLE = msg("Cannot fork from the last response.");

/** History can load after navigation or another edit. Only consume the original command. */
export type ForkLatest = (consumeCommand: () => boolean) => Promise<void>;

export type ComposerDispatchMode = "auto" | "queue" | "steer" | "restart";
export type ActiveTurnComposerAction = Exclude<ComposerDispatchMode, "auto">;

export function resolveComposerDispatchMode(input: {
  readonly running: boolean;
  readonly alternateModifier: boolean;
  readonly activeTurnDefault?: ActiveTurnComposerAction;
  /** False while the active turn cannot take steering input, such as an explicit /compact. */
  readonly canSteer?: boolean;
}): ComposerDispatchMode {
  if (!input.running) return "auto";
  if (input.canSteer === false) return "queue";
  const defaultAction = input.activeTurnDefault ?? "steer";
  if (input.alternateModifier) return defaultAction === "queue" ? "steer" : "queue";
  return defaultAction;
}

// Automatic compaction takes steers only where the provider says a steer leaves it running.
export function compactionBlocksSteering(input: {
  readonly compactCommandIsActive: boolean;
  readonly compactionRunning: boolean;
  readonly steersDuringCompaction: boolean;
  readonly run: { readonly userMessageId: string } | undefined;
  readonly messages:
    | ReadonlyArray<{
        readonly id: string;
        readonly text: string;
        readonly attachments?: ReadonlyArray<unknown>;
      }>
    | undefined;
}): boolean {
  if (input.compactCommandIsActive) return true;
  if (!input.compactionRunning) return false;
  if (!input.steersDuringCompaction) return true;
  if (input.run === undefined) return false;
  const message = input.messages?.find((message) => message.id === input.run?.userMessageId);
  return (
    (message?.attachments?.length ?? 0) === 0 &&
    /^\/compact(?:\s|$)/i.test(message?.text.trim() ?? "")
  );
}

export function alternateComposerDispatchAction(
  activeTurnDefault?: ActiveTurnComposerAction,
): ActiveTurnComposerAction {
  return resolveComposerDispatchMode({
    running: true,
    alternateModifier: true,
    ...(activeTurnDefault === undefined ? {} : { activeTurnDefault }),
  }) as ActiveTurnComposerAction;
}

/** The command of a `!command` draft, which can also hold the chips of earlier results. */
export function readShellCommand(prompt: string): string | null {
  const text = stripInlineContextReferences(prompt).replace(/^[\s\uFFFC]+/, "");
  const command = parseShellCommand(text);
  // Loading a saved draft drops the old chip placeholder U+FFFC, which can uncover a `!`.
  return command === null && prompt.includes("\uFFFC")
    ? readShellCommand(prompt.replaceAll("\uFFFC", ""))
    : command;
}

/** Without a leading `!`: Enter would run the text of whoever wrote the link in the terminal. */
export function linkedPromptText(text: string): string {
  let safe = text;
  for (let next: string | null = text; next !== null; next = readShellCommand(safe)) safe = next;
  return safe;
}

/** Adds text to a draft, but not behind a `!`, where Enter would run it in the terminal. */
export function appendToDraft(prompt: string, added: string): string {
  const joined = `${prompt}\n\n${added}`;
  return readShellCommand(joined) === null ? joined : `${added}\n\n${prompt}`;
}

/** The composer runs these drafts itself, so they never queue for or steer a running turn. */
export function composerRunsDraftLocally(input: {
  readonly text: string;
  /** The text a send reads commands from, when it strips more than `text`. */
  readonly commandText?: string;
  readonly holdsOnlyText: boolean;
  readonly sideChat: boolean;
  readonly usageLimits: boolean;
  readonly codexFeedback: boolean;
  readonly freshSession: boolean;
  readonly fork: boolean;
  readonly shellCommand?: boolean;
}): boolean {
  if (input.sideChat && parseSideChatCommand(input.text) !== null) return true;
  if (input.shellCommand && readShellCommand(input.text) !== null) return true;
  if (!input.holdsOnlyText) return false;
  const commandText = input.commandText ?? input.text;
  return (
    (input.usageLimits && isUsageLimitsCommand(input.text)) ||
    (input.codexFeedback && parseCodexFeedbackCommand(commandText) !== null) ||
    (input.fork && isForkComposerCommand(commandText)) ||
    (input.freshSession && isClearComposerCommand(commandText))
  );
}
