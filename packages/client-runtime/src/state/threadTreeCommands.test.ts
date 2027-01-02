import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
} from "@t3tools/contracts/orchestrationV2";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { AVAILABLE_CONNECTION_STATE, BearerConnectionTarget } from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type { RpcSession } from "../rpc/session.ts";
import { runAtomCommand } from "./runtime.ts";
import { createThreadTreeCommands } from "./threadTreeCommands.ts";

const environmentId = EnvironmentId.make("local");
const threadId = ThreadId.make("parent");
const thread = { id: threadId, runtimeMode: "full-access", interactionMode: "default" } as const;

/** A window of its own. Only the server's side of the connection is not real. */
const openWindow = Effect.fn("TestThreadTreeCommands.openWindow")(function* (
  sent: Array<OrchestrationV2Command>,
  seed: number,
) {
  const client = {
    [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (command: OrchestrationV2Command) =>
      Effect.sync(() => ({ sequence: sent.push(command) })),
  };
  const supervisor = {
    target: new BearerConnectionTarget({ environmentId, label: "Test", connectionId: "test" }),
    session: yield* SubscriptionRef.make(Option.some({ client } as unknown as RpcSession)),
    state: yield* SubscriptionRef.make({
      ...AVAILABLE_CONNECTION_STATE,
      phase: "connected" as const,
    }),
  } as EnvironmentSupervisor.EnvironmentSupervisor["Service"];
  const runtime = Atom.runtime(
    Layer.merge(
      Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, {
        run: (_id, effect) =>
          Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
      } as EnvironmentRegistry.EnvironmentRegistry["Service"]),
      Layer.succeed(
        SecureRandom.SecureRandom,
        SecureRandom.make((size) => new Uint8Array(size).fill(seed)),
      ),
    ),
  );
  const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (made) =>
    Effect.sync(() => made.dispose()),
  );
  const commands = createThreadTreeCommands(runtime);
  /** Ends the sleep that began at `snoozedAt`, with a message of this window's own words. */
  return (snoozedAt: string) =>
    Effect.promise(async () => {
      const text = `From window ${seed}`;
      await runAtomCommand(registry, commands.continue, {
        environmentId,
        input: { thread, snoozedAt, text, messageId: text },
      });
      await runAtomCommand(registry, commands.wake, {
        environmentId,
        input: { threadId, snoozedAt },
      });
    });
});

it.effect(
  "ends each sleep under the same ids in every window, as the server takes an id once",
  () =>
    Effect.gen(function* () {
      const sent: Array<OrchestrationV2Command> = [];
      const endSleep = yield* openWindow(sent, 1);
      const endSleepElsewhere = yield* openWindow(sent, 2);
      yield* endSleep("2026-12-25T10:30:00.000Z");
      yield* endSleepElsewhere("2026-12-25T10:30:00.000Z");
      yield* endSleepElsewhere("2026-12-25T11:30:00.000Z");
      const ids = sent.map(({ commandId }) => commandId);
      expect(ids.slice(2, 4)).toEqual(ids.slice(0, 2));
      expect(new Set(ids).size).toBe(4);
    }),
);
