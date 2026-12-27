import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2AppThread,
  type OrchestrationV2GetThreadProjectionInput,
} from "@t3tools/contracts/orchestrationV2";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { snoozeThread, startThreadTurn, unsnoozeThread } from "../operations/commands.ts";
import { request } from "../rpc/client.ts";
import { createEnvironmentCommand } from "./runtime.ts";
import { isStuckMessageId } from "./stuckThread.ts";
import { CHILDREN_SNOOZE_UNTIL } from "./threadTree.ts";

type Thread = Pick<OrchestrationV2AppThread, "id" | "runtimeMode" | "interactionMode">;

const readThread = Effect.fn("ThreadTree.readThread")(function* (threadId: ThreadId) {
  return yield* request(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, {
    threadId,
    fields: [],
  }).pipe(
    Effect.map(({ thread }): OrchestrationV2AppThread | null => thread),
    // A deleted thread and a server error fail alike. Only a deleted one has no title.
    Effect.catchTags({
      OrchestrationV2GetThreadProjectionError: (error) =>
        request(ORCHESTRATION_V2_WS_METHODS.getThreadTitles, { threadIds: [threadId] }).pipe(
          Effect.flatMap((titles) =>
            threadId in titles ? Effect.fail(error) : Effect.succeed(null),
          ),
        ),
    }),
  );
});

/**
 * The server answers a repeated command id from its receipt. So each id names the one time its
 * command may happen: a sleep once for each turn and wake, and a continuation or a wake once for
 * each sleep.
 */
export function createThreadTreeCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | SecureRandom.SecureRandom | R, E>,
) {
  return {
    /** The thread as its server has it now, without its messages. Null when it was deleted. */
    read: createEnvironmentCommand(runtime, {
      label: "thread-tree:read",
      execute: readThread,
    }),
    /** The thread with the records named in `fields`, or as the chat loads it. Fails when deleted. */
    readRecords: createEnvironmentCommand(runtime, {
      label: "thread-tree:read-records",
      execute: (input: Pick<OrchestrationV2GetThreadProjectionInput, "threadId" | "fields">) =>
        request(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, input),
    }),
    sleep: createEnvironmentCommand(runtime, {
      label: "thread-tree:sleep",
      execute: (input: {
        readonly threadId: ThreadId;
        readonly runId: string;
        readonly lastSnoozeWakeAt: string | null;
      }) =>
        snoozeThread({
          threadId: input.threadId,
          commandId: CommandId.make(
            `thread-tree:sleep:${input.threadId}:${input.runId}:${input.lastSnoozeWakeAt ?? ""}`,
          ),
          snoozedUntil: CHILDREN_SNOOZE_UNTIL,
        }),
    }),
    /**
     * Starts the parent's next turn. The server ends its sleep in the same transaction. One sleep
     * ends with one message, whatever it says.
     */
    continue: createEnvironmentCommand(runtime, {
      label: "thread-tree:continue",
      execute: (input: {
        readonly thread: Thread;
        readonly snoozedAt: string;
        readonly text: string;
        readonly messageId: string;
      }) => {
        return startThreadTurn({
          threadId: input.thread.id,
          commandId: CommandId.make(`thread-tree:continue:${input.thread.id}:${input.snoozedAt}`),
          message: {
            messageId: MessageId.make(input.messageId),
            role: "user",
            text: input.text,
            attachments: [],
          },
          runtimeMode: input.thread.runtimeMode,
          interactionMode: input.thread.interactionMode,
          dispatchMode: "start",
          // After a lost connection the child can be fine again, so that is checked first.
          ...(isStuckMessageId(input.messageId) ? { resendAfterSocketLoss: false } : {}),
        });
      },
    }),
    wake: createEnvironmentCommand(runtime, {
      label: "thread-tree:wake",
      execute: (input: { readonly threadId: ThreadId; readonly snoozedAt: string }) =>
        unsnoozeThread({
          threadId: input.threadId,
          commandId: CommandId.make(`thread-tree:wake:${input.threadId}:${input.snoozedAt}`),
          reason: "user",
        }),
    }),
  };
}
