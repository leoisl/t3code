import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import {
  acceptPendingCommand,
  dispatchedCommands,
  ENVIRONMENT_ID,
  type FakeDriver,
  type FakeThread,
  installFakeEnvironment,
  rejectPendingCommand,
  threadWithHistory,
  updateThread,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useAttachmentUploadStore } from "../../lib/attachmentUploadQueue";
import { isMacPlatform } from "../../lib/utils";
import { questionAttachmentDraftId } from "../../questionAttachments";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentSession } from "../../state/session";
import { environmentThreadShells } from "../../state/threads";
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

/** The only key that approves a command. */
const APPROVE = isMacPlatform(navigator.platform)
  ? "{Meta>}{Enter}{/Meta}"
  : "{Control>}{Enter}{/Control}";

const option = (label: string) => ({ label, description: label });
const COLOR = {
  id: "color",
  header: "Color",
  question: "Which color?",
  options: [option("Red"), option("Blue")],
};
const SIZES = {
  id: "sizes",
  header: "Sizes",
  question: "Which sizes?",
  options: [option("Small"), option("Medium")],
  multiSelect: true,
};

/** A command to approve, or questions to answer. */
type Ask = { readonly id: string } & (
  | { readonly command: string }
  | { readonly questions: ReadonlyArray<object> }
);

/** A thread that waits for what it asks. The list only knows of the first. */
function waitingThread(name: string, ...asks: ReadonlyArray<Ask>): FakeThread {
  const thread = threadWithHistory(name, 1);
  const answer = thread.items[1]!;
  const createdAt = answer.startedAt!;
  const requests = asks.map((ask) => {
    const id = RuntimeRequestId.make(ask.id);
    const kind = "command" in ask ? ("command" as const) : ("user_input" as const);
    return { ask, id, kind };
  });
  const [first] = requests;
  return {
    ...thread,
    items: [
      ...thread.items,
      ...requests.map(
        ({ ask, id }, index) =>
          ({
            ...answer,
            id: `${id}-item`,
            status: "waiting",
            completedAt: null,
            ordinal: 2 + index,
            requestId: id,
            ...("command" in ask
              ? { type: "approval_request", requestKind: "command", prompt: ask.command }
              : { type: "user_input_request", questions: ask.questions }),
          }) as unknown as OrchestrationV2TurnItem,
      ),
    ],
    runtimeRequests: requests.map(
      ({ id, kind }) =>
        ({
          id,
          nodeId: `${id}-node`,
          providerTurnId: null,
          nativeRequestRef: null,
          kind,
          status: "pending",
          responseCapability: { type: "live", providerSessionId: "session" },
          createdAt,
          resolvedAt: null,
        }) as unknown as OrchestrationV2RuntimeRequest,
    ),
    ...(first
      ? {
          row: {
            status: "waiting" as const,
            pendingRuntimeRequest: { id: first.id, kind: first.kind, createdAt },
          },
        }
      : {}),
  };
}

/** A thread that waits for the answer to two questions, neither of which is required. */
const askingThread = (name: string) =>
  waitingThread(name, { id: `${name}-request`, questions: [COLOR, SIZES] });

/** Makes `parent` the thread that started these. */
const startedBy = (parent: string, ...names: ReadonlyArray<string>) =>
  localStorage.setItem(
    "t3code:thread-parents:v1",
    JSON.stringify(
      Object.fromEntries(
        names.map((name) => [`${ENVIRONMENT_ID}:${name}`, `${ENVIRONMENT_ID}:${parent}`]),
      ),
    ),
  );
const startedByManager = (...names: ReadonlyArray<string>) => startedBy("manager", ...names);

const inStrip = (name: string) =>
  page.getByRole("region", { name: `Question from Thread ${name}` });

/** Stops the clock that the pauses go by, so that a test says when one is over. */
function pauseClock() {
  let now = 1_000_000;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  return {
    pass: (ms = 1_000) => {
      now += ms;
    },
    [Symbol.dispose]: () => clock.mockRestore(),
  };
}

/** What the app sent, without the notes that a thread was opened. */
const sent = () => dispatchedCommands().filter(({ type }) => type !== "thread.visit");

/** Presses until it counts: a card ignores its first moment, which could be meant for the one before. */
const pressUntil = (isDone: () => boolean, press: () => Promise<void>) =>
  vi.waitFor(
    async () => {
      if (!isDone()) await press();
      // A choice moves on after 200 ms, which another press would start again.
      await vi.waitFor(() => expect(isDone()).toBe(true), { timeout: 600 });
    },
    { timeout: 10_000 },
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
  expect(sent()).toEqual([]);

  await userEvent.keyboard("2");
  await vi.waitFor(() => expect(isMedium()).toBe(true));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(sent()).toMatchObject([{ answers: { color: "Red", sizes: ["Medium"] } }]),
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
    () => sent().length > 1,
    () => page.getByRole("button", { name: "Implement plan" }).click(),
  );

  expect(sent()).toMatchObject([
    { interactionMode: "default" },
    { text: expect.stringContaining("1. Do it.") },
  ]);
});

it("keeps an answer typed above a manager's message box when an option is picked instead", async () => {
  const child = askingThread("child");
  startedByManager("child");
  using _environment = installFakeEnvironment([threadWithHistory("manager", 1), child]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/manager`);
  const strip = inStrip("child");
  await strip.getByRole("textbox").fill("Green, as before");

  await pressUntil(
    () => strip.getByText("Which sizes?").query() !== null,
    () => strip.getByRole("button", { name: /^Red/ }).click(),
  );

  const draft = { environmentId: ENVIRONMENT_ID, threadId: child.id };
  expect(useComposerDraftStore.getState().getComposerDraft(draft)?.prompt).toBe("Green, as before");
  await expect.element(page.getByText("Your typed text was set aside")).toBeVisible();
});

it("sends an answer typed above a manager's message box to the child that asked, and keeps it on an error", async () => {
  startedByManager("one", "two");
  const asks = (name: string) => waitingThread(name, { id: `${name}-request`, questions: [COLOR] });
  using _environment = installFakeEnvironment([
    threadWithHistory("manager", 1),
    asks("one"),
    asks("two"),
  ]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/manager`);
  using clock = pauseClock();
  const box = inStrip("two").getByRole("textbox");
  await expect.element(inStrip("one")).toBeVisible();
  await box.click();
  clock.pass();
  // Nothing is typed or chosen yet.
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("Dawn{Enter}{Enter}");

  const answer = { threadId: "two", requestId: "two-request", answers: { color: "Dawn" } };
  await vi.waitFor(() => expect(sent()).toMatchObject([answer]));
  await rejectPendingCommand("The machine is busy.");
  await expect.element(inStrip("two").getByRole("alert")).toHaveTextContent("The machine is busy.");
  await expect.element(box).toHaveValue("Dawn");

  await box.click();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sent()).toMatchObject([answer, answer]));
});

it("can send an answer from above a manager's message box when the child's chat has a file on it", async () => {
  startedByManager("filer");
  const request = { id: "filer-request", questions: [COLOR] };
  using _environment = installFakeEnvironment([
    threadWithHistory("manager", 1),
    waitingThread("filer", request),
  ]);
  const upload = { attachmentId: "uploaded", environmentId: ENVIRONMENT_ID };
  useAttachmentUploadStore.setState({ uploadsByImageId: { file: { status: "ready", ...upload } } });
  const threadId = ThreadId.make("filer");
  const answer = questionAttachmentDraftId(ENVIRONMENT_ID, threadId, request.id, COLOR.id);
  useComposerDraftStore.getState().addFiles(answer, [
    {
      type: "file",
      id: "file",
      name: "names.txt",
      mimeType: "text/plain",
      sizeBytes: 4,
      file: null,
    },
  ]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/manager`);

  await inStrip("filer").getByRole("textbox").fill("See the file");

  await expect.element(inStrip("filer").getByRole("button", { name: "Send answer" })).toBeEnabled();
});

it("does not take a double click on one child's answer for the answer to the next child", async () => {
  startedByManager("upper", "lower");
  const asks = (name: string) => waitingThread(name, { id: `${name}-request`, command: name });
  using _environment = installFakeEnvironment(
    [threadWithHistory("manager", 1), asks("upper"), asks("lower")],
    { acceptCommands: true },
  );
  await using _app = await openApp(`/${ENVIRONMENT_ID}/manager`);
  using clock = pauseClock();
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await expect.element(approve.nth(1)).toBeVisible();
  clock.pass();
  // The strip shrinks from above, so the upper one takes the place of the lower one.
  await approve.last().click();
  const first = { threadId: "lower", requestId: "lower-request", decision: "accept" };
  await vi.waitFor(() => expect(sent()).toMatchObject([first]));
  updateThread(threadWithHistory("lower", 1));
  await expect.element(approve).toHaveLength(1);

  await approve.click();
  // The command would have disabled its button.
  await expect.element(approve).toBeEnabled();
  expect(sent()).toHaveLength(1);

  clock.pass();
  await approve.click();
  await vi.waitFor(() =>
    expect(sent()).toMatchObject([
      first,
      { threadId: "upper", requestId: "upper-request", decision: "accept" },
    ]),
  );
});

it("does not take a click or key on one approval of a card for another", async () => {
  const command = (id: string) => ({ id, command: id });
  const waiting = (...ids: ReadonlyArray<string>) => waitingThread("runner", ...ids.map(command));
  using _environment = installFakeEnvironment([waiting("one", "two")], { acceptCommands: true });
  await using _app = await openApp("/needs-me");
  using clock = pauseClock();
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await expect.element(approve.nth(1)).toBeVisible();
  clock.pass();
  (approve.last().element() as HTMLElement).focus();
  await userEvent.keyboard(APPROVE);
  expect(sent()).toEqual([]);
  await approve.last().click();
  const second = { requestId: "two", decision: "accept" };
  await vi.waitFor(() => expect(sent()).toMatchObject([second]));

  updateThread(waiting("one"));
  await expect.element(approve).toHaveLength(1);
  await approve.click();
  await expect.element(approve).toBeEnabled();

  clock.pass();
  updateThread(waiting("one", "three"));
  await expect.element(approve).toHaveLength(2);
  await approve.last().click();
  await expect.element(approve.last()).toBeEnabled();
  expect(sent()).toMatchObject([second]);
});

it("does not press another button with a key that is still down", async () => {
  startedByManager("first", "next");
  const asks = (name: string) => waitingThread(name, { id: `${name}-request`, command: name });
  using _environment = installFakeEnvironment([
    threadWithHistory("manager", 1),
    asks("first"),
    asks("next"),
  ]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/manager`);
  using clock = pauseClock();
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await expect.element(approve.nth(1)).toBeVisible();
  clock.pass();
  /** Whether the browser may go on to press the button. */
  const press = (button: Element, repeat: boolean) =>
    button.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true }),
    );
  expect(press(approve.last().element(), false)).toBe(true);
  // The focus goes there by itself once the first one is gone, see workspaceFocus.ts.
  expect(press(approve.first().element(), true)).toBe(false);
  // Pressed somewhere else in the chat.
  press(document.body, false);
  expect(press(approve.first().element(), true)).toBe(false);
  expect(press(approve.first().element(), false)).toBe(true);
});

it("does not take the rest of a typed answer for keys, when its question is gone", async () => {
  const question = { id: "question", questions: [COLOR] };
  using _environment = installFakeEnvironment([waitingThread("asker", question)], {
    acceptCommands: true,
  });
  await using _app = await openApp("/needs-me");
  using clock = pauseClock();
  const box = page.getByRole("textbox", { name: "Your own answer" });
  await box.click();
  await userEvent.keyboard("Dawn, ");
  // Answered on the phone, while a command waits behind it.
  updateThread(waitingThread("asker", { id: "approval", command: "rm -rf build" }));
  await expect.element(page.getByText(/^This thread moved on/)).toBeVisible();

  // A look at the keyboard can take that long.
  clock.pass(1_500);
  for (const key of "and so on") {
    clock.pass(300);
    await userEvent.keyboard(key);
  }
  clock.pass(1_100);
  await expect.element(box).toHaveValue("Dawn,");
  expect(sent()).toEqual([]);

  await userEvent.keyboard("j");
  await expect.element(page.getByText("rm -rf build")).toBeVisible();
  clock.pass();
  await userEvent.keyboard(APPROVE);
  await vi.waitFor(() =>
    expect(sent()).toMatchObject([{ requestId: "approval", decision: "accept" }]),
  );
});

it.each(["Your own answer", "Search threads"])(
  "does not take the rest of a text in %j for keys, when the window reloads for a new build",
  async (name) => {
    // Wide enough for the sidebar with its search.
    await page.viewport(1_280, 900);
    using _environment = installFakeEnvironment(
      [
        waitingThread("builder", { id: "approval", command: "rm -rf build" }),
        waitingThread("writer", { id: "question", questions: [COLOR] }),
      ],
      { acceptCommands: true },
    );
    using clock = pauseClock();
    const command = page.getByText("rm -rf build");
    {
      await using _app = await openApp("/needs-me");
      await expect.element(command).toBeVisible();
      await userEvent.keyboard("j");
      await expect.element(page.getByText("Which color?")).toBeVisible();
      await page.getByLabelText(name).click();
      await userEvent.keyboard("Dawn, ");
      window.dispatchEvent(new Event("pagehide"));
    }

    await using _app = await openApp("/needs-me");
    await expect.element(command).toBeVisible();
    // A look at the keyboard can take that long.
    clock.pass(1_500);
    // Some send with the key that approves here.
    for (const key of [..."and so on", APPROVE]) {
      clock.pass(300);
      await userEvent.keyboard(key);
    }
    await expect.element(command).toBeVisible();
    expect(sent()).toEqual([]);

    clock.pass(1_100);
    await userEvent.keyboard("a");
    expect(sent()).toEqual([]);
    await userEvent.keyboard(APPROVE);
    await vi.waitFor(() =>
      expect(sent()).toMatchObject([{ requestId: "approval", decision: "accept" }]),
    );
  },
);

it("sends a reply under the same id after a lost answer and a reload, and another text under its own", async () => {
  const row = { latestRunCompletedAt: DateTime.makeUnsafe("2026-03-18T08:00:00.000Z") };
  using _environment = installFakeEnvironment([{ ...threadWithHistory("replier", 1), row }]);
  const box = page.getByRole("textbox", { name: "Reply" });
  /** Sends what is in the box, and loses the answer. */
  const send = async (count: number) => {
    await pressUntil(
      () => sent().length === count,
      () => page.getByRole("button", { name: "Send" }).click(),
    );
    await rejectPendingCommand("The connection was lost.");
    await expect.element(page.getByRole("alert")).toHaveTextContent("The connection was lost.");
  };
  {
    await using _app = await openApp("/needs-me");
    await box.fill("Go on");
    await send(1);
  }

  await using _app = await openApp("/needs-me");
  await expect.element(box).toHaveValue("Go on");
  await send(2);
  await box.fill("Go on, but slowly");
  await send(3);

  const [first, again, other] = sent().map(({ commandId }) => commandId);
  expect(again).toBe(first);
  expect(other).not.toBe(first);
});

it("sends no reply once its thread moved on, also before the card says so", async () => {
  const row = { latestRunCompletedAt: DateTime.makeUnsafe("2026-03-18T08:00:00.000Z") };
  using _environment = installFakeEnvironment([{ ...threadWithHistory("replier", 1), row }], {
    acceptCommands: true,
  });
  await using _app = await openApp("/needs-me");
  using clock = pauseClock();
  await page.getByRole("textbox", { name: "Reply" }).fill("Yes, do it");
  clock.pass();
  const send = page.getByRole("button", { name: "Send" }).element() as HTMLElement;
  // The first to hear of a change, so that nothing on screen has changed yet.
  const stop = appAtomRegistry.subscribe(
    environmentThreadShells.threadShellAtom({
      environmentId: ENVIRONMENT_ID,
      threadId: ThreadId.make("replier"),
    }),
    () => send.click(),
  );
  updateThread(waitingThread("replier", { id: "question", questions: [COLOR] }));
  await expect.element(page.getByText(/^This thread moved on/)).toBeVisible();
  stop();
  expect(sent()).toEqual([]);
});

describe("a child that goes along with its parent", () => {
  const latestRunCompletedAt = DateTime.makeUnsafe("2026-03-18T08:00:00.000Z");
  const finished = (name: string, row: FakeThread["row"] = {}): FakeThread => ({
    ...threadWithHistory(name, 1),
    row: { latestRunCompletedAt, ...row },
  });
  const card = (name: string) => page.getByRole("region", { name: `Thread ${name}` });
  /**
   * The card of a parent that failed, so its child waits for the answer to what is done to it. The
   * names are used once: a command without an answer holds all later ones on its thread.
   */
  const openParent = async (parent: string, child: FakeThread, isHeld: boolean) => {
    startedBy(parent, child.id);
    const environment = installFakeEnvironment([finished(parent, { status: "failed" }), child], {
      acceptCommands: true,
      holdCommand: ({ type, ...command }) =>
        isHeld && type !== "thread.visit" && "threadId" in command && command.threadId === parent,
    });
    const app = await openApp("/needs-me");
    await pressUntil(
      () => card(parent).query() !== null,
      () => userEvent.keyboard("j"),
    );
    return {
      [Symbol.asyncDispose]: async () => {
        await app[Symbol.asyncDispose]();
        environment[Symbol.dispose]();
      },
    };
  };
  /** A card that says that its thread moved on would stay for 2.5 seconds. */
  const isOver = () =>
    expect.element(page.getByText("Nothing needs you"), { timeout: 1_500 }).toBeVisible();

  it("is settled with it, and its card is no longer shown", async () => {
    await using _app = await openParent("leader", finished("helper"), false);
    await pressUntil(
      () => sent().length > 0,
      () => userEvent.keyboard("s"),
    );
    await vi.waitFor(() =>
      expect(sent()).toMatchObject([
        { type: "thread.settle", threadId: "leader" },
        { type: "thread.settle", threadId: "helper" },
      ]),
    );
    await isOver();
  });

  it("is snoozed with it while its card asks something", async () => {
    const asker = waitingThread("asker", { id: "asker-request", questions: [COLOR] });
    await using _app = await openParent("planner", asker, true);
    const hour = page.getByRole("menuitem", { name: /1 hour/ });
    await pressUntil(
      () => hour.query() !== null,
      () => userEvent.keyboard("z"),
    );
    await hour.click();
    await expect.element(card("asker")).toBeVisible();
    await acceptPendingCommand();
    await isOver();
  });

  it("keeps a reply that was typed meanwhile, and says that it was not sent", async () => {
    await using _app = await openParent("chief", finished("aide"), true);
    await pressUntil(
      () => card("aide").query() !== null,
      () => userEvent.keyboard("s"),
    );
    const reply = page.getByRole("textbox", { name: "Reply" });
    await reply.fill("Wait");
    await acceptPendingCommand();
    await expect.element(page.getByText(/^This thread moved on/)).toBeVisible();
    await expect.element(reply).toHaveValue("Wait");
  });
});

it("does not take the rest of an answer to a child for the manager or another child", async () => {
  startedByManager("child", "other");
  const asks = (name: string) => waitingThread(name, { id: `${name}-request`, questions: [COLOR] });
  using _environment = installFakeEnvironment(
    [threadWithHistory("manager", 1), asks("child"), asks("other")],
    { acceptCommands: true },
  );
  await using _app = await openApp(`/${ENVIRONMENT_ID}/manager`);
  using clock = pauseClock();
  const other = inStrip("other").getByRole("textbox");
  await inStrip("child").getByRole("textbox").click();
  await userEvent.keyboard("Dawn, ");
  updateThread(threadWithHistory("child", 1), true);
  await expect.element(inStrip("child")).not.toBeInTheDocument();
  const typeOn = async () => {
    for (const key of ["a", "n", "d", "{Enter}"]) {
      clock.pass(300);
      await userEvent.keyboard(key);
    }
  };

  // A look at the keyboard can take that long.
  clock.pass(1_500);
  await typeOn();
  // Where the focus goes by itself in a window that has it, see workspaceFocus.ts.
  (other.element() as HTMLElement).focus();
  await typeOn();
  // A click says where the next keys are meant to go, at once.
  await other.click();
  await userEvent.keyboard("Dusk");
  clock.pass();
  await userEvent.keyboard("{Enter}");

  // Nothing of the rest was sent before, to the manager or to the other child.
  const answer = { requestId: "other-request", answers: { color: "Dusk" } };
  await vi.waitFor(() => expect(sent()).toMatchObject([answer]));
});

it("does not show an older answer as the last one while the thread loads", async () => {
  /** A thread whose last turn finished after the user's last look. */
  const worker = (turns: number): FakeThread => ({
    ...threadWithHistory("worker", turns),
    row: { latestRunCompletedAt: DateTime.makeUnsafe("2026-03-18T08:00:00.000Z") },
  });
  using _environment = installFakeEnvironment([worker(1)]);
  await using _app = await openApp("/needs-me");
  const older = page.getByText("Answer 0 for worker.");
  await expect.element(older).toBeVisible();

  updateThread(worker(2), true);
  await expect
    .element(page.getByRole("status", { name: "Loading the thread" }))
    .toBeInTheDocument();
  await expect.element(older).not.toBeInTheDocument();

  updateThread(worker(2));
  await expect.element(page.getByText("Answer 1 for worker.")).toBeVisible();
});

it("keeps what the user typed for every question when the thread moves on", async () => {
  using _environment = installFakeEnvironment([askingThread("writer")]);
  await using _app = await openApp("/needs-me");
  const box = page.getByRole("textbox", { name: "Your own answer" });
  await box.fill("Teal");
  await pressUntil(
    () => page.getByText("Which sizes?").query() !== null,
    () => page.getByRole("button", { name: "Next question" }).click(),
  );
  await box.fill("Huge");

  updateThread(threadWithHistory("writer", 1));

  await expect.element(page.getByText(/^This thread moved on/)).toBeVisible();
  await expect.element(box).toHaveValue("Teal\n\nHuge");
});

// Last, because the app remembers for a while what this device may do.
it("says why a question can't be answered from a device that may not", async () => {
  using _environment = installFakeEnvironment([askingThread("reader")], {
    scopes: [AuthOrchestrationReadScope],
  });
  await using _app = await openApp("/needs-me");
  appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));

  await expect.element(page.getByText("This connection cannot change threads.")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Next question" })).toBeDisabled();
});
