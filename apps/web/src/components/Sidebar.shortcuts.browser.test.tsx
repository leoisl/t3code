import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { MessageId, ProjectId, RunId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useSidebarProfileStore } from "~/sidebarProfile";
import {
  answerRpc,
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  dispatchedCommands,
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+shift+]", command: "thread.next", when: "!previewFocus && !previewOpen" },
    { key: "mod+1", command: "thread.jump.1", when: "!previewFocus" },
    { key: "ctrl+e", command: "thread.next", when: "!terminalFocus" },
    { key: "ctrl+q", command: "thread.previous", when: "!terminalFocus" },
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});

it("keeps custom thread shortcuts working after the composer takes focus", async () => {
  const first = threadWithHistory("thread-a", 1);
  const second = threadWithHistory("thread-b", 1);
  const third = threadWithHistory("thread-c", 1);
  const threads = [first, second, third];
  using _environment = installFakeEnvironment(threads);
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  await page.viewport(1400, 900);
  const path = (id: string) => `/${ENVIRONMENT_ID}/${id}`;
  await using app = await openApp(path(first.id));
  const composer = page.getByTestId("composer-editor");
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}e{/Control}");
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe(path(second.id)));
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}e{/Control}");
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe(path(third.id)));
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}q{/Control}");
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe(path(second.id)));

  const input = document.createElement("input");
  document.body.append(input);
  using _input = { [Symbol.dispose]: () => input.remove() };
  for (const attribute of ["data-keybinding-capture", "data-terminal-owner"]) {
    input.setAttribute(attribute, attribute === "data-terminal-owner" ? "drawer" : "");
    input.focus();
    await userEvent.keyboard("{Control>}e{/Control}");
    expect(app.router.history.location.pathname).toBe(path(second.id));
    input.removeAttribute(attribute);
  }

  // A focused widget that claims a thread jump (the SSH host suggestions) keeps it.
  input.addEventListener("keydown", (event) => event.stopPropagation());
  input.focus();
  await userEvent.keyboard("{Meta>}1{/Meta}");
  expect(app.router.history.location.pathname).toBe(path(second.id));
});

describe("the account of a new thread in a sidebar profile", () => {
  const claude = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" };
  const PERSONAL_CLAUDE = { ...CLAUDE_PROVIDER, displayName: "Personal Claude" };
  const install = (
    threads: Parameters<typeof installFakeEnvironment>[0],
    options?: Parameters<typeof installFakeEnvironment>[1],
  ) =>
    installFakeEnvironment(threads, {
      providers: [CODEX_PROVIDER, PERSONAL_CLAUDE],
      extraProjects: [{ id: ProjectId.make("project-blog"), title: "blog" }],
      acceptCommands: true,
      ...options,
    });
  const pick = (profile: "Work" | "Personal" | "All projects") =>
    userEvent.click(page.getByRole("button", { name: new RegExp(`^${profile}`) }));
  const model = page.getByRole("button", { name: /^(GPT|Claude Opus)/ });
  const search = page.getByPlaceholder("Search models...");
  const accounts = page.getByRole("toolbar", { name: "Providers" }).getByRole("button");
  /** The accounts in the picker, and what a search finds that every model matches. */
  const offers = async () => {
    await model.click();
    await expect.element(search).toBeVisible();
    const tabs = accounts.elements().map((button) => button.getAttribute("aria-label")!);
    await search.fill("4");
    const found = page.getByRole("option", { name: /^(GPT|Claude Opus)/ });
    await expect.element(found.first()).toBeVisible();
    const names = found.elements().map((option) => /^(GPT|Claude)/.exec(option.textContent!)?.[0]);
    await userEvent.keyboard("{Escape}");
    await expect.element(search).not.toBeInTheDocument();
    return {
      tabs: tabs.filter((name) => /Codex|Claude/.test(name)),
      found: [...new Set(names)].toSorted(),
    };
  };
  const openDraft = async (name: string) => {
    const draftId = DraftId.make(name);
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId);
    return openApp(`/draft/${draftId}`);
  };
  const editor = page.getByTestId("composer-editor");
  const write = async (text: string) => {
    await userEvent.click(editor);
    await userEvent.keyboard(text);
  };
  const setup = async () => {
    await page.viewport(1400, 900);
    const { profile, setProfile } = useSidebarProfileStore.getState();
    setProfile("all");
    return { [Symbol.dispose]: () => setProfile(profile) };
  };

  it("is one of the picked profile, not of the open thread", async () => {
    using _setup = await setup();
    const work = threadWithHistory("thread-work", 1);
    using _environment = install([work, threadWithHistory("thread-personal", 1, claude)]);
    await using app = await openApp(`/${ENVIRONMENT_ID}/${work.id}`);
    await expect.element(model).toHaveAccessibleName(/^GPT/);

    await pick("Personal");
    await userEvent.click(page.getByRole("button", { name: "New thread", exact: true }), {
      modifiers: ["Shift"],
    });
    await vi.waitFor(() => expect(app.router.history.location.pathname).toMatch(/^\/draft\//));
    await expect.element(model).toHaveAccessibleName(/^Claude Opus/);
  });

  it("follows the profile until something is typed, and then stays through a project change", async () => {
    using _setup = await setup();
    using _environment = install([]);
    // Nothing decided its account yet, so the draft stores none.
    const draftId = DraftId.make("draft-without-account");
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId);
    await using app = await openApp(`/draft/${draftId}`);
    await expect.element(model).toHaveAccessibleName(/^GPT/);
    await pick("Personal");
    await expect.element(model).toHaveAccessibleName(/^Claude Opus/);

    await userEvent.click(page.getByTestId("composer-editor"));
    await userEvent.keyboard("private question");
    await pick("Work");
    await userEvent.click(page.getByRole("combobox", { name: "render" }));
    await userEvent.click(page.getByRole("option", { name: /blog/ }));
    await expect.element(page.getByRole("combobox", { name: "blog" })).toBeVisible();
    await expect.element(model).toHaveAccessibleName(/^Claude Opus/);
    expect(app.router.history.location.pathname).toBe(`/draft/${draftId}`);
  });

  it("is all that a new thread offers, but a started one offers every account", async () => {
    using _setup = await setup();
    const work = threadWithHistory("thread-started", 1);
    const queued = {
      ...work.runs[0]!,
      id: RunId.make("queued-run"),
      ordinal: 2,
      userMessageId: MessageId.make("queued-user"),
      status: "queued" as const,
      startedAt: null,
      completedAt: null,
    };
    using _environment = install([{ ...work, runs: [...work.runs, queued] }]);
    // Not a pick, so the thread's own account counts.
    useComposerDraftStore
      .getState()
      .setModelSelection(scopeThreadRef(ENVIRONMENT_ID, work.id), claude);
    {
      await using _app = await openApp(`/${ENVIRONMENT_ID}/${work.id}`);
      await expect.element(model).toHaveAccessibleName(/^GPT/);
      const offered = await offers();
      expect(offered.tabs).toHaveLength(2);
      await pick("Personal");
      expect(await offers()).toEqual(offered);
      await userEvent.click(page.getByLabelText("Edit queued message"));
      await expect.element(editor).toHaveTextContent("Queued message");
      // It starts a turn of its own, so the running one doesn't lock its account.
      expect(await offers()).toEqual({
        tabs: ["Codex", "Personal Claude"],
        found: ["Claude", "GPT"],
      });
    }
    await using _app = await openDraft("draft-that-offers");
    await expect.element(model).toHaveAccessibleName(/^Claude Opus/);
    expect(await offers()).toEqual({ tabs: ["Personal Claude"], found: ["Claude"] });

    await write("Ask @gpt");
    await expect.element(page.getByRole("option", { name: /GPT/ })).not.toBeInTheDocument();
    await userEvent.keyboard("{Backspace}{Backspace}{Backspace}opus");
    await expect.element(page.getByRole("option", { name: /Claude Opus/ })).toBeVisible();
    await userEvent.keyboard("{Escape}");

    await pick("All projects");
    expect(await offers()).toEqual({
      tabs: ["Codex", "Personal Claude"],
      found: ["Claude", "GPT"],
    });
  });

  // In All projects the thread stores no account, and shows the default one.
  it.each(["Work", "All projects"] as const)(
    "lets a text begun in %s change over only by a pick",
    async (begunIn) => {
      using _setup = await setup();
      using _environment = install([]);
      await using _app = await openDraft(`draft-begun-in-${begunIn}`);
      await pick(begunIn);
      await write("for work");
      await pick("Personal");
      await expect.element(model).toHaveAccessibleName(/^GPT/);
      await model.click();
      await expect.element(search).toBeVisible();
      // It opens on an account that it offers.
      await userEvent.click(page.getByRole("option", { name: /^Claude Opus/ }));
      await expect.element(model).toHaveAccessibleName(/^Claude Opus/);
    },
  );

  it("follows the profile again once a begun text is gone", async () => {
    using _setup = await setup();
    using _environment = install([]);
    await using _app = await openDraft("draft-emptied");
    await pick("Work");
    await write("x");
    await pick("Personal");
    await expect.element(model).toHaveAccessibleName(/^GPT/);
    await write("{Backspace}");
    await expect.element(model).toHaveAccessibleName(/^Claude Opus/);
    await write("y");
    await expect.element(editor).toHaveTextContent("y");
    await expect.element(model).toHaveAccessibleName(/^Claude Opus/);
  });

  it("stays the same while a text begun in the other profile is sent, and when that fails", async () => {
    using _setup = await setup();
    using _environment = install([]);
    const launch = Promise.withResolvers<never>();
    using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, () =>
      Effect.promise(() => launch.promise),
    );
    await using _app = await openDraft("draft-in-flight");
    await pick("Work");
    await write("for work");
    await pick("Personal");
    await write("{Enter}");
    await expect.element(editor).not.toHaveTextContent("for work");
    await expect.element(model).toHaveAccessibleName(/^GPT/);
    launch.reject(new Error("refused"));
    await expect.element(editor).toHaveTextContent("for work");
    await expect.element(model).toHaveAccessibleName(/^GPT/);
  });

  it("is one of the profile when a link asks for a provider", async () => {
    using _setup = await setup();
    using _environment = install([], {
      repositoryIdentity: {
        canonicalKey: "github.com/acme/app",
        locator: {
          source: "git-remote",
          remoteName: "origin",
          remoteUrl: "https://github.com/acme/app.git",
        },
      },
    });
    useSidebarProfileStore.getState().setProfile("work");
    await using _app = await openApp("/new?repo=acme/app&provider=claude&prompt=linked");
    await expect.element(editor).toHaveTextContent("linked");
    await expect.element(model).toHaveAccessibleName(/^GPT/);
  });

  it("can be picked in the other profile while its own has none", async () => {
    using _setup = await setup();
    using _environment = install([], { providers: [CODEX_PROVIDER] });
    useSidebarProfileStore.getState().setProfile("personal");
    await using _app = await openDraft("draft-that-changes-over");
    const missing = page.getByRole("button", { name: "No account in Personal" });
    await expect.element(missing).toBeVisible();
    await write("no longer private");
    await pick("Work");
    await model.click();
    await userEvent.click(page.getByRole("option", { name: /^GPT-5.4/ }));
    await expect.element(missing).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Submit message" })).toBeEnabled();
  });

  it("is missing when the profile has none, and then nothing is sent until one is on", async () => {
    using _setup = await setup();
    const notice = page.getByText("Codex is slow today");
    using _environment = install([], {
      providers: [{ ...CODEX_PROVIDER, status: "warning", message: "Codex is slow today" }],
    });
    await using _app = await openDraft("draft-without-any");
    await pick("Work");
    await expect.element(model).toHaveAccessibleName(/^GPT/);
    await expect.element(notice).toBeVisible();
    await pick("Personal");
    const missing = page.getByRole("button", { name: "No account in Personal" });
    await expect.element(missing).toBeVisible();
    await expect.element(notice).not.toBeInTheDocument();
    const reason = "Turn on an account for Personal in Settings to send a message";
    await expect.element(page.getByText(reason)).toBeVisible();
    await write("private question{Enter}");
    await expect.element(editor).toHaveTextContent("private question");
    await expect.element(page.getByRole("button", { name: reason })).toBeDisabled();
    const isSent = dispatchedCommands().some(({ type }) => type !== "thread.visit");
    expect(isSent).toBe(false);

    // The text must not go to the account that the empty thread came with, or that a look at Work shows.
    await pick("Work");
    await expect.element(model).toHaveAccessibleName(/^GPT/);
    await expect.element(missing).toBeVisible();
    await expect.element(page.getByRole("button", { name: reason })).toBeDisabled();
    await pick("Personal");
    await expect.element(missing).toBeVisible();
    using _withPersonal = install([]);
    await expect.element(model).toHaveAccessibleName(/^Claude Opus/);
    await expect.element(editor).toHaveTextContent("private question");
    await expect.element(page.getByRole("button", { name: "Submit message" })).toBeEnabled();
    await pick("Work");
    await expect.element(model).toHaveAccessibleName(/^Claude Opus/);
  });
});
