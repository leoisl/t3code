import { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  type FakeDriver,
  type FakeThread,
  installFakeEnvironment,
  threadWithHistory,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import { useComposerDraftStore } from "../../composerDraftStore";
// Loaded with their routes otherwise, which could take longer than a test may.
import "../ChatView";
import "./NeedsMePage";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the whole app runs, and its socket is the only fake layer
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const option = (label: string) => ({ label, description: label });

/** A thread that waits for the answer to two questions, neither of which is required. */
function askingThread(name: string): FakeThread {
  const thread = threadWithHistory(name, 1);
  const answer = thread.items[1]!;
  const id = RuntimeRequestId.make(`${name}-request`);
  const createdAt = answer.startedAt!;
  return {
    ...thread,
    items: [
      ...thread.items,
      {
        ...answer,
        id: `${name}-question`,
        type: "user_input_request",
        status: "waiting",
        completedAt: null,
        ordinal: 2,
        requestId: id,
        questions: [
          {
            id: "color",
            header: "Color",
            question: "Which color?",
            options: [option("Red"), option("Blue")],
          },
          {
            id: "sizes",
            header: "Sizes",
            question: "Which sizes?",
            options: [option("Small"), option("Medium")],
            multiSelect: true,
          },
        ],
      } as unknown as OrchestrationV2TurnItem,
    ],
    runtimeRequests: [
      {
        id,
        nodeId: `${name}-node`,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "live", providerSessionId: "session" },
        createdAt,
        resolvedAt: null,
      } as unknown as OrchestrationV2RuntimeRequest,
    ],
    row: { status: "waiting", pendingRuntimeRequest: { id, kind: "user_input", createdAt } },
  };
}

/** Presses until it counts: a card ignores its first moment, which could be meant for the one before. */
const pressUntil = (isDone: () => boolean, press: () => Promise<void>) =>
  vi.waitFor(
    async () => {
      if (!isDone()) await press();
      expect(isDone()).toBe(true);
    },
    // A choice moves on after 200 ms, which another press would start again.
    { timeout: 5_000, interval: 400 },
  );

it("sends no answer to a question that nobody has read or answered", async () => {
  using _environment = installFakeEnvironment([askingThread("asker")], { acceptCommands: true });
  await using _app = await openApp("/needs-me");
  await pressUntil(
    () => page.getByText("Which sizes?").query() !== null,
    // With the mouse, the focus moves on to the first option of the next question.
    () => page.getByRole("button", { name: /^Red/ }).click(),
  );
  await userEvent.keyboard("{Enter}");
  const medium = page.getByRole("button", { name: /^Medium/ });
  const isMedium = () => medium.element().getAttribute("aria-pressed") === "true";
  await pressUntil(isMedium, () => userEvent.keyboard("2"));
  // Takes the choice back.
  await userEvent.keyboard("2");
  await vi.waitFor(() => expect(isMedium()).toBe(false));

  await userEvent.keyboard("{Enter}");
  expect(dispatchedCommands()).toEqual([]);

  await userEvent.keyboard("2");
  await vi.waitFor(() => expect(isMedium()).toBe(true));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toMatchObject([{ answers: { color: "Red", sizes: ["Medium"] } }]),
  );
});

it("takes a thread out of plan mode before its agent carries the plan out", async () => {
  const planner = threadWithHistory("planner", 1);
  const plan = {
    ...planner.items[1]!,
    id: "planner-plan",
    type: "proposed_plan",
    planId: "plan",
    markdown: "1. Do it.",
    ordinal: 2,
  } as unknown as OrchestrationV2TurnItem;
  const row = { interactionMode: "plan", hasActionableProposedPlan: true } as const;
  using _environment = installFakeEnvironment(
    [{ ...planner, items: [...planner.items, plan], row }],
    { acceptCommands: true },
  );
  await using _app = await openApp("/needs-me");

  await pressUntil(
    () => dispatchedCommands().length > 1,
    () => page.getByRole("button", { name: "Implement plan" }).click(),
  );

  expect(dispatchedCommands()).toMatchObject([
    { interactionMode: "default" },
    { text: expect.stringContaining("1. Do it.") },
  ]);
});

it("keeps an answer typed above a manager's message box when an option is picked instead", async () => {
  const child = askingThread("child");
  localStorage.setItem(
    "t3code:thread-parents:v1",
    JSON.stringify({ [`${ENVIRONMENT_ID}:child`]: `${ENVIRONMENT_ID}:manager` }),
  );
  using _environment = installFakeEnvironment([threadWithHistory("manager", 1), child]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/manager`);
  const strip = page.getByRole("region", { name: "Question from Thread child" });
  await strip.getByRole("textbox", { name: "Your answer" }).fill("Green, as before");

  await pressUntil(
    () => strip.getByText("Which sizes?").query() !== null,
    () => strip.getByRole("button", { name: /^Red/ }).click(),
  );

  const draft = { environmentId: ENVIRONMENT_ID, threadId: child.id };
  expect(useComposerDraftStore.getState().getComposerDraft(draft)?.prompt).toBe("Green, as before");
});
