import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ConversationMessage,
} from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { request } from "../rpc/client.ts";
import { createEnvironmentCommand, createEnvironmentQueryAtomFamily } from "./runtime.ts";

interface LastAnswerInput {
  readonly threadId: ThreadId;
  /** The run it belongs to. Another run is another answer. */
  readonly runId: string;
}

/** What the agent wrote last in a run, or null when the run ended without text. */
export function lastAnswerIn(
  messages: ReadonlyArray<Pick<OrchestrationV2ConversationMessage, "role" | "text" | "runId">>,
  runId: string,
): string | null {
  const answer = messages.findLast(
    (message) => message.role === "assistant" && message.text.trim() !== "",
  );
  return answer?.runId === runId ? answer.text : null;
}

const readLastAnswer = Effect.fn("LastAnswer.read")(function* (input: LastAnswerInput) {
  const { messages } = yield* request(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, {
    threadId: input.threadId,
    fields: ["messages"],
    acceptPrunedOffWindowMessages: true,
  });
  return lastAnswerIn(messages, input.runId);
});

export function createLastAnswerAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    read: createEnvironmentCommand(runtime, { label: "last-answer:read", execute: readLastAnswer }),
    lineAtom: createEnvironmentQueryAtomFamily(runtime, {
      label: "last-answer:line",
      staleTimeMs: Number.POSITIVE_INFINITY,
      execute: (input: LastAnswerInput) => readLastAnswer(input).pipe(Effect.map(firstLine)),
    }),
  };
}

const MAX_LINE_LENGTH = 300;

/** The first line of prose, without its Markdown marks. */
function firstLine(text: string | null): string {
  let isCode = false;
  for (const line of (text ?? "").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      isCode = !isCode;
      continue;
    }
    const plain = line
      .replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)*/, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\*\*|__|`/g, "")
      .trim();
    if (!isCode && /[\p{L}\p{N}]/u.test(plain)) return plain.slice(0, MAX_LINE_LENGTH);
  }
  return "";
}
