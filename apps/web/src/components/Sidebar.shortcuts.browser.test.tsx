import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as Context from "effect/Context";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useSidebarProfileStore } from "~/sidebarProfile";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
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
  const install = (threads: Parameters<typeof installFakeEnvironment>[0]) =>
    installFakeEnvironment(threads, {
      providers: [CODEX_PROVIDER, { ...CLAUDE_PROVIDER, displayName: "Personal Claude" }],
      extraProjects: [{ id: ProjectId.make("project-blog"), title: "blog" }],
    });
  const pick = (profile: "Work" | "Personal") =>
    userEvent.click(page.getByRole("button", { name: new RegExp(`^${profile}`) }));
  const model = page.getByRole("button", { name: /^(GPT|Claude Opus)/ });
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
});
