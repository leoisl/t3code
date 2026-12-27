import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { stuckMessageId } from "./automaticMessage.ts";
import { presentThreadShell } from "./models.ts";
import { judgeStuckCase, stuckCase, userWroteAt } from "./stuckThread.ts";

const at = (minute: number) => DateTime.makeUnsafe(`2026-12-27T10:${minute}:00Z`);

describe("stuckCase", () => {
  const request = { id: "request", kind: "user_input", createdAt: at(20), blocking: true };
  const card = { status: "waiting", activeRunId: "run", pendingRuntimeRequest: request };
  it.each<[string, string | null, object]>([
    ["a failed turn", "run:run", { status: "failed" }],
    ["a usage limit", null, { status: "failed", lastErrorClass: "usage_limit" }],
    ["a turn the user stopped", null, { status: "failed", latestRunStopRequested: true }],
    ["a failure the user put aside", null, { status: "failed", ...snoozed(21) }],
    ["a failure after it was put aside", "run:run", { status: "failed", ...snoozed(19) }],
    ["a settled thread", null, { status: "failed", settledOverride: "settled" }],
    ["a question card", "card:request", card],
    [
      "a card only the user can answer",
      null,
      { ...card, pendingRuntimeRequest: { ...request, userOnly: true } },
    ],
    ["an approval", null, { ...card, pendingRuntimeRequest: { ...request, kind: "command" } }],
    ["an answer that asks something", "run:run", { latestRunId: "run" }],
    ["an answer that asks nothing", null, { latestRunId: "other" }],
    [
      "a question about blocked actions",
      null,
      { latestRunId: "run", latestRunPermissionDenied: true },
    ],
    ["an answer while it works again", null, { status: "running", activeRunId: "run" }],
  ])("%s: %s", (_, expected, changes) => {
    const shell = {
      id: "child",
      title: "child",
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "child" },
      status: "completed",
      latestRunId: "run",
      latestRunRequestedAt: at(10),
      latestRunCompletedAt: at(20),
      activeRunId: null,
      pendingRuntimeRequest: null,
      latestUserMessageAt: null,
      createdAt: at(10),
      updatedAt: at(20),
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      deletedAt: null,
      ...changes,
    } as unknown as OrchestrationV2ThreadShell;
    const found = stuckCase(presentThreadShell(EnvironmentId.make("local"), shell), {
      now: "2026-12-27T10:30:00Z",
      endsWithQuestion: (runId) => runId === "run",
    });
    expect(found?.id ?? null).toBe(expected);
  });
});

function snoozed(minute: number) {
  return { snoozedAt: at(minute), snoozedUntil: at(59) };
}

describe("judgeStuckCase", () => {
  const message = (minute: number, id: string) => ({
    id: MessageId.make(id),
    role: "user" as const,
    createdBy: "user" as const,
    creationSource: "web" as const,
    createdAt: at(minute),
  });
  const failure = (run: number) => ({
    childKey: "local:child",
    caseId: `run:${RunId.make(`${run}`)}`,
  });
  const told = (minute: number, run: number) => ({
    requestedAt: at(minute),
    userMessageId: MessageId.make(
      stuckMessageId(ThreadId.make("p"), `sleep ${run}`, [failure(run)]),
    ),
  });
  const three = [told(11, 1), told(12, 2), told(13, 3)];

  it("tells each case once, and three about a child until the user writes", () => {
    const wrote = userWroteAt([
      message(10, "hello"),
      message(14, "thread-tree:continue:p:sleep"),
      // An agent's answer to a question card.
      { ...message(15, "async-answer:request"), creationSource: "server" },
    ]);
    expect(judgeStuckCase(three.slice(0, 2), failure(2), wrote)).toBe("told");
    expect(judgeStuckCase(three.slice(0, 2), failure(3), wrote)).toBe("untold");
    expect(judgeStuckCase(three, failure(4), wrote)).toBe("exhausted");
    expect(judgeStuckCase(three, { ...failure(4), childKey: "local:other" }, wrote)).toBe("untold");
    const again = userWroteAt([message(16, "again")]);
    expect(judgeStuckCase(three, failure(4), again)).toBe("untold");
    expect(judgeStuckCase(three, failure(3), again)).toBe("told");
  });
});
