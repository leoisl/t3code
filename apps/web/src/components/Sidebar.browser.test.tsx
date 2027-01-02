import { RegistryContext } from "@effect/atom-react";
import appCss from "../index.css?inline";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { CHILDREN_SNOOZE_UNTIL } from "@t3tools/client-runtime/state/thread-tree";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { sortSettledThreads } from "@t3tools/client-runtime/state/thread-sort";
import * as shelfHooks from "../state/olderSettledShelf";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { IssueTrackerKind } from "@t3tools/contracts/issue";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS, INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { resolveSidebarRowLayout } from "./sidebar/sidebarRowLayout";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useState, type ReactNode } from "react";

import { act, fakeTimers, render, stubGlobal } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { makeThreadFixture } from "../test-fixtures";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useNowMinute } from "../hooks/useNowMinute";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { I18nProvider } from "../i18n/I18nProvider";
import { threadKeyOf as threadShellKey } from "../lib/threadKey";
import { readLocalApi } from "../localApi";
import {
  readEnvironmentServerConfigLoaded,
  readEnvironmentThreadGroupsEnabled,
  readThreadShell,
  readThreadShells,
  useProjects,
  useQuietThreadShells,
  useServerConfigEnvironmentIds,
} from "../state/entities";
import { projectFaviconUrlAtom } from "../state/assets";
import { useThreadUndoNotice } from "../hooks/showThreadUndoNotice";
import { saveSettleWait } from "../state/settleWaits";
import { noteParents } from "../state/threadTree";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentsWithScope,
} from "../state/session";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../state/environments";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useThreadRunningTerminalIds } from "../state/terminalSessions";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { useSidebarProfileStore } from "../sidebarProfile";
import { useUiStateStore } from "../uiStateStore";
import type { Project } from "../types";
import Sidebar, { sidebarProviderEntriesAtom } from "./Sidebar";
import { THREAD_JUMP_HINT_SHOW_DELAY_MS } from "./Sidebar.logic";
import { SortableThreadRow } from "./sidebar/SidebarThreadRow";
import { SharedTooltipProvider } from "./ui/shared-tooltip";
import { SidebarProvider } from "./ui/sidebar";

vi.mock(import("../state/olderSettledShelf"), async (original) => {
  const actual = await original();
  return { ...actual, useOlderSettledShelf: vi.fn(actual.useOlderSettledShelf) };
});
vi.mock("../state/assets", { spy: true });
vi.mock("@t3tools/client-runtime/state/thread-sort", { spy: true });
vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useNowMinute", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("./sidebar/SidebarThreadRow", { spy: true });
vi.mock("../state/session", { spy: true });
vi.mock("../state/use-orchestration-command", { spy: true });
vi.mock("../localApi", { spy: true });
vi.mock("../state/terminalSessions", { spy: true });
vi.mock(import("../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  // The desktop defaults: holding Mod alone already matches a thread jump.
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+1", command: "thread.jump.1" },
    { key: "mod+2", command: "thread.jump.2" },
    { key: "mod+shift+[", command: "thread.previous" },
  ]);
  return { ...(await original()), primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: (props: { children?: ReactNode }) => props.children ?? null,
}));

function project(id: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title: id,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("sidebar header new thread", () => {
  it.each([
    { mode: "normal", count: 2, shift: false, picker: true },
    { mode: "boring", count: 1, shift: false, picker: false },
  ] as const)("$mode sidebar, $count projects, shift=$shift: picker=$picker", async (scenario) => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: scenario.mode === "boring",
    });
    const projects = [project("active"), project("idle")].slice(0, scenario.count);
    const currentProjectRef = {
      environmentId: projects[0]!.environmentId,
      projectId: projects[0]!.id,
    };
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: currentProjectRef,
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: null,
    });
    vi.mocked(openCommandPalette).mockClear();
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "New thread", exact: true }), {
      modifiers: scenario.shift ? ["Shift"] : [],
    });

    if (scenario.picker) {
      expect(openCommandPalette).toHaveBeenCalledExactlyOnceWith({ open: "new-thread-in" });
      expect(startThread).not.toHaveBeenCalled();
    } else {
      expect(openCommandPalette).not.toHaveBeenCalled();
      expect(startThread).toHaveBeenCalledExactlyOnceWith(currentProjectRef);
    }
  });
});

it("hides and restores an environment's threads and drafts from the project picker", async () => {
  using stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const ui = useUiStateStore.getState();
  const drafts = useComposerDraftStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  stack.defer(() => useComposerDraftStore.setState(drafts, true));
  useUiStateStore.setState({ sidebarProjectScopeKeys: [], sidebarExcludedEnvironmentIds: [] });
  const local = project("web");
  const remote = { ...project("api"), environmentId: EnvironmentId.make("remote") };
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: local.environmentId, label: "Laptop" },
    { environmentId: remote.environmentId, label: "Studio" },
  ]);
  vi.mocked(useProjects).mockReturnValue([local, remote]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(local.id, 0),
    { ...threadShell(remote.id, 1), environmentId: remote.environmentId },
  ]);
  stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
  stack.defer(() => vi.mocked(useProjects).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());
  const draftId = DraftId.make("studio-draft");
  drafts.setProjectDraftThreadId(scopeProjectRef(remote.environmentId, remote.id), draftId, {
    threadId: ThreadId.make("studio-thread"),
  });
  drafts.setPrompt(draftId, "Unsent on Studio");

  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const draft = screen.getByTestId("sidebar-draft-row");
  const remoteThread = screen.getByText("Thread 1").first();
  await expect.element(draft).toBeInTheDocument();
  await expect.element(remoteThread).toBeInTheDocument();
  await screen.getByRole("combobox", { name: "Projects", exact: true }).click();
  await page.getByRole("button", { name: "All environments" }).click();
  await page.getByRole("checkbox", { name: "Studio" }).click();
  await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
  await expect.element(remoteThread).not.toBeInTheDocument();
  await expect.element(draft).not.toBeInTheDocument();
  await page.getByRole("checkbox", { name: "All environments" }).click();
  await expect.element(remoteThread).toBeInTheDocument();
  await expect.element(draft).toBeInTheDocument();
});

it("offers a way back when the environment filter hides every thread", async () => {
  using stack = new DisposableStack();
  const ui = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  const local = project("web");
  const remote = { ...project("api"), environmentId: EnvironmentId.make("remote") };
  useUiStateStore.setState({
    sidebarProjectScopeKeys: [],
    sidebarExcludedEnvironmentIds: [local.environmentId],
  });
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: local.environmentId, label: "Laptop" },
    { environmentId: remote.environmentId, label: "Studio" },
  ]);
  vi.mocked(useProjects).mockReturnValue([local, remote]);
  vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(local.id, 0)]);
  stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
  stack.defer(() => vi.mocked(useProjects).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());

  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByText("No threads in the selected environments"))
    .toBeInTheDocument();
  await screen.getByRole("button", { name: "Show all environments" }).click();
  await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
  expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([]);
});

it("lists one profile's threads, and changes profile only for a click or a newly opened thread", async () => {
  using stack = new DisposableStack();
  const previousProfile = useSidebarProfileStore.getState().profile;
  stack.defer(() => useSidebarProfileStore.getState().setProfile(previousProfile));
  useSidebarProfileStore.getState().setProfile("personal");
  const web = project("web");
  const blog = project("blog");
  const account = (instanceId: string) => ({
    modelSelection: { instanceId: ProviderInstanceId.make(instanceId), model: "model" },
    runtime: null,
  });
  vi.mocked(useProjects).mockReturnValue([web, blog]);
  // The list never updates, so nothing but the clicks and the route can change what it shows.
  vi.mocked(useQuietThreadShells).mockReturnValue([
    { ...threadShell(web.id, 0), ...account("claudeAgent") },
    { ...threadShell(blog.id, 1), ...account("claudeAgent_personal_claude") },
  ]);
  const previousScopeKeys = useUiStateStore.getState().sidebarProjectScopeKeys;
  stack.defer(() => useUiStateStore.getState().setSidebarProjectScopeKeys(previousScopeKeys));
  const blogScope = ["local:/projects/blog"];
  useUiStateStore.getState().setSidebarProjectScopeKeys(blogScope);
  const open = (id: string) =>
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: scopeThreadRef(web.environmentId, ThreadId.make(id)),
    });
  stack.defer(() => vi.mocked(useProjects).mockReset());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockReset());
  stack.defer(() => vi.mocked(useThreadRouteTarget).mockReset());
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(sidebarProviderEntriesAtom, new Map([[web.environmentId, new Map()]])),
    ],
  });
  stack.defer(() => registry.dispose());
  registry.mount(sidebarProviderEntriesAtom);
  const routeReveal = { observedKey: null, pendingKey: null };
  const sidebar = () => (
    <RegistryContext value={registry}>
      <SidebarProvider>
        <Sidebar routeReveal={routeReveal} />
      </SidebarProvider>
    </RegistryContext>
  );

  // A reload can open on a thread of another profile.
  open("thread-0");
  await using screen = await render(sidebar());
  const work = screen.getByText("Thread 0", { exact: true });
  const personal = screen.getByText("Thread 1", { exact: true });
  await expect.element(personal).toBeInTheDocument();
  await expect.element(work).not.toBeInTheDocument();
  // Only a thread the profile lists may widen the project filter to show its row.
  expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual(blogScope);

  await screen.getByRole("button", { name: /^All projects/ }).click();
  await expect.element(work).toBeInTheDocument();
  await expect.element(personal).toBeInTheDocument();
  await screen.getByRole("button", { name: /^Personal/ }).click();
  await expect.element(work).not.toBeInTheDocument();

  open("thread-1");
  await screen.rerender(sidebar());
  open("thread-0");
  await screen.rerender(sidebar());
  await expect.element(work).toBeInTheDocument();
  await expect.element(personal).not.toBeInTheDocument();
  await vi.waitFor(() => expect(useSidebarProfileStore.getState().profile).toBe("work"));

  await screen.getByRole("button", { name: /^Personal/ }).click();
  await expect.element(personal).toBeInTheDocument();
  await expect.element(work).not.toBeInTheDocument();
  expect(useSidebarProfileStore.getState().profile).toBe("personal");
});

it("places a group by the threads the profile lists", async () => {
  using stack = new DisposableStack();
  const previousProfile = useSidebarProfileStore.getState().profile;
  stack.defer(() => useSidebarProfileStore.getState().setProfile(previousProfile));
  useSidebarProfileStore.getState().setProfile("work");
  const workspace = project("inbox");
  const thread = (id: string, instanceId: string, groupId: string, activeOrderKey: string) =>
    makeThreadFixture({
      environmentId: workspace.environmentId,
      projectId: workspace.id,
      id: ThreadId.make(id),
      title: id,
      modelSelection: { instanceId: ProviderInstanceId.make(instanceId), model: "model" },
      group: { id: groupId, name: groupId },
      activeOrderKey,
    });
  const pin = (pinOrderKey: string) => ({ pinnedAt: "2026-01-02T00:00:00.000Z", pinOrderKey });
  vi.mocked(useProjects).mockReturnValue([workspace]);
  // The user moved "mixed" below "work" in this profile, which leaves its hidden thread on top.
  vi.mocked(useQuietThreadShells).mockReturnValue([
    thread("hidden", "claudeAgent_personal_claude", "mixed", "a"),
    thread("moved", "claudeAgent", "mixed", "z"),
    thread("other", "claudeAgent", "work", "m"),
    // The hidden thread's pin keeps this group in Pinned, at the pin's place.
    { ...thread("hidden-pin", "claudeAgent_personal_claude", "kept", "b"), ...pin("c") },
    thread("follower", "claudeAgent", "kept", "c"),
    { ...thread("lone-pin", "claudeAgent", "", "d"), group: null, ...pin("m") },
  ]);
  vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([workspace.environmentId]));
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const headings = () =>
    Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-sidebar-row^="group:"]'),
      (row) => row.dataset.sidebarRow,
    );
  await expect.element(screen.getByText("moved", { exact: true })).toBeVisible();
  expect(headings()).toEqual(["group:pinned:kept", "group:active:work", "group:active:mixed"]);
  const follower = screen.getByText("follower", { exact: true }).element();
  const lonePin = screen.getByText("lone-pin", { exact: true }).element();
  expect(follower.compareDocumentPosition(lonePin)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

  await screen.getByRole("button", { name: /^All projects/ }).click();
  await vi.waitFor(() =>
    expect(headings()).toEqual(["group:pinned:kept", "group:active:mixed", "group:active:work"]),
  );
});

// regression: #33251 opening a thread outside the project filter reset it to All projects
it("keeps unrelated projects filtered out when a thread outside the filter opens", async () => {
  using stack = new DisposableStack();
  const ui = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  const [filtered, opened, unrelated] = [project("web"), project("api"), project("docs")];
  useUiStateStore.setState({
    sidebarProjectScopeKeys: [`local:${filtered.workspaceRoot}`],
    sidebarExcludedEnvironmentIds: [],
  });
  const openedThread = threadShell(opened.id, 1);
  vi.mocked(useProjects).mockReturnValue([filtered, opened, unrelated]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(filtered.id, 0),
    openedThread,
    threadShell(unrelated.id, 2),
  ]);
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  stack.defer(() => vi.mocked(useProjects).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());
  stack.defer(() => vi.mocked(useThreadRouteTarget).mockRestore());
  const routeReveal = { observedKey: null, pendingKey: null };
  const sidebar = () => (
    <SidebarProvider>
      <Sidebar routeReveal={routeReveal} />
    </SidebarProvider>
  );

  await using screen = await render(sidebar());
  await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
  await expect.element(screen.getByText("Thread 1")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Thread 2")).not.toBeInTheDocument();

  vi.mocked(useThreadRouteTarget).mockReturnValue({
    kind: "server",
    threadRef: scopeThreadRef(openedThread.environmentId, openedThread.id),
  });
  await screen.rerender(sidebar());
  await expect.element(screen.getByText("Thread 1").first()).toBeInTheDocument();
  expect(useUiStateStore.getState().sidebarProjectScopeKeys).not.toEqual([]);
  await expect.element(screen.getByText("Thread 2")).not.toBeInTheDocument();
});

// regression: #38623 unsent drafts are listed above threads but mod+1..9 skipped them
describe("sidebar numbered jumps", () => {
  it("numbers the unsent draft at the top before the threads below it", async () => {
    const initial = useComposerDraftStore.getState();
    using stack = new DisposableStack();
    stack.defer(() => useComposerDraftStore.setState(initial, true));
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const web = project("web");
    vi.mocked(useProjects).mockReturnValue([web]);
    const thread = threadShell(web.id, 0);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    const draftId = DraftId.make("unsent-draft");
    initial.setProjectDraftThreadId(scopeProjectRef(web.environmentId, web.id), draftId, {
      threadId: ThreadId.make("unsent-draft-thread"),
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    initial.setPrompt(draftId, "Unsent prompt");

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const draftRow = screen.getByTestId("sidebar-draft-row");
    await expect.element(draftRow).toBeInTheDocument();
    await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
    await userEvent.keyboard("{Control>}");
    await expect.element(screen.getByText("Ctrl+1")).toBeVisible();
    await expect.element(draftRow.getByText("Ctrl+1")).toBeVisible();
    await expect.element(screen.getByText("Ctrl+2")).toBeVisible();
    await userEvent.keyboard("{/Control}");

    // Previous thread from the open thread steps up to the draft above it.
    await userEvent.keyboard("{Control>}{Shift>}{BracketLeft}{/Shift}{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}2{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).not.toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}1{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
  });
});

function threadShell(projectId: ProjectId, index: number): EnvironmentThreadShell {
  return makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    id: ThreadId.make(`thread-${index}`),
    projectId,
    title: `Thread ${index}`,
  });
}

describe("sidebar render isolation", () => {
  // regression: #33100 Cmd+J re-rendered every sidebar row, which took hundreds of ms with many threads
  it("does not re-render thread rows when a quick Mod shortcut opens and focuses the terminal", async () => {
    using stack = new DisposableStack();
    const activeProject = project("active");
    const threads = Array.from({ length: 5 }, (_, index) => threadShell(activeProject.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    threads.unshift(threadShell(activeProject.id, 100));
    // A real wall-clock minute tick mid-test re-renders every row and reads as a leak.
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    const terminal = document.createElement("div");
    terminal.dataset.terminalOwner = "drawer";
    const terminalInput = document.createElement("textarea");
    terminal.append(terminalInput);
    document.body.append(terminal);
    stack.defer(() => terminal.remove());
    stack.defer(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, false));
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 4").first()).toBeInTheDocument();
    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;

    using _timers = fakeTimers();
    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    const beforeShortcut = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, true));
    await act(() => terminalInput.focus());
    await userEvent.keyboard(`{/${modifier}}`);
    await act(() => terminalInput.blur());
    expect(
      rowRenders() - beforeShortcut,
      "thread rows re-rendered while opening the terminal with a quick Mod shortcut",
    ).toBe(0);

    const jumpLabelsSince = (start: number) =>
      vi
        .mocked(SortableThreadRow)
        .mock.calls.slice(start)
        .map(([props]) => props.jumpLabel)
        .filter((label) => label !== null);
    const beforeHold = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => vi.advanceTimersByTime(THREAD_JUMP_HINT_SHOW_DELAY_MS));
    expect(jumpLabelsSince(beforeHold), "holding Mod showed no jump hints").toHaveLength(2);
    expect(rowRenders() - beforeHold, "rows without a jump hint re-rendered").toBe(2);
    const beforeRelease = rowRenders();
    await userEvent.keyboard(`{/${modifier}}`);
    expect(rowRenders()).toBeGreaterThan(beforeRelease);
    expect(jumpLabelsSince(beforeRelease)).toEqual([]);
  });

  it("reuses the sorted Settled shelf while only an active thread changes", async () => {
    const activeProject = project("active");
    const active = threadShell(activeProject.id, 0);
    const settled = Array.from({ length: 40 }, (_, index) => ({
      ...threadShell(activeProject.id, index + 1),
      settledOverride: "settled" as const,
      settledAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    }));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([active, ...settled]);
    await using _restore = {
      [Symbol.asyncDispose]: async () => {
        vi.mocked(useNowMinute).mockReset();
        vi.mocked(useProjects).mockReset();
        vi.mocked(useQuietThreadShells).mockReset();
      },
    };
    const ui = () => (
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    );
    await using screen = await render(ui());
    await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();

    const sortsBefore = vi.mocked(sortSettledThreads).mock.calls.length;
    const readsBefore = vi.mocked(useQuietThreadShells).mock.calls.length;
    for (let tick = 1; tick <= 5; tick += 1) {
      vi.mocked(useQuietThreadShells).mockReturnValue([
        { ...active, runningSubagentCount: tick },
        ...settled,
      ]);
      await screen.rerender(ui());
    }
    expect(vi.mocked(useQuietThreadShells).mock.calls.length - readsBefore).toBeGreaterThan(4);
    expect(
      vi.mocked(sortSettledThreads).mock.calls.length - sortsBefore,
      "redundant settled sorts while only an active thread changed",
    ).toBe(0);

    const resettled = { ...settled[0]!, settledAt: "2026-01-02T00:00:00.000Z" };
    vi.mocked(useQuietThreadShells).mockReturnValue([active, resettled, ...settled.slice(1)]);
    await screen.rerender(ui());
    const resorts = vi.mocked(sortSettledThreads).mock.results.slice(sortsBefore);
    expect(resorts).toHaveLength(1);
    expect(resorts[0]?.value[0]).toBe(resettled);
  });

  it("virtualizes a large projects menu, isolates thread rows, and defers offscreen and flyby favicons", async () => {
    using stack = new DisposableStack();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());

    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarProjectSortOrder: "manual" });

    const previousScopeKeys = useUiStateStore.getState().sidebarProjectScopeKeys;
    useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    stack.defer(() => useUiStateStore.getState().setSidebarProjectScopeKeys(previousScopeKeys));

    const projects = Array.from({ length: 120 }, (_, index) =>
      project(`project-${String(index).padStart(3, "0")}`),
    );
    const threads = Array.from({ length: 4 }, (_, index) => threadShell(projects[0]!.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: projects[0]!.environmentId,
      threadId: threads[0]!.id,
    };

    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: projects[0]!.environmentId,
        projectId: projects[0]!.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    vi.mocked(projectFaviconUrlAtom).mockClear();
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useThreadRouteTarget).mockReset();
      vi.mocked(useHandleNewThread).mockReset();
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex h-[640px] w-72 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 3").first()).toBeInTheDocument();

    const requestedMenuProjectCwds = () =>
      new Set(
        vi
          .mocked(projectFaviconUrlAtom)
          .mock.calls.map(([target]) => target.cwd)
          .filter((cwd) => cwd !== projects[0]!.workspaceRoot),
      );
    expect(requestedMenuProjectCwds().size).toBe(0);

    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;
    const beforeOpen = rowRenders();
    await userEvent.click(screen.getByRole("combobox", { name: "Projects", exact: true }));
    const searchInput = page.getByPlaceholder("Search projects...");
    await expect.element(searchInput).toBeVisible();

    await vi.waitFor(() => {
      const items = document.querySelectorAll('[data-slot="combobox-item"]');
      expect(items.length).toBeGreaterThan(0);
      expect(items.length).toBeLessThan(35);
      expect(requestedMenuProjectCwds().size).toBeGreaterThan(0);
    });
    expect(rowRenders() - beforeOpen, "opening Projects menu re-rendered thread rows").toBe(0);

    const mountedOnOpen = document.querySelectorAll('[data-slot="combobox-item"]');
    expect(mountedOnOpen[0]?.getAttribute("aria-setsize")).toBe("122");
    expect(requestedMenuProjectCwds().size).toBeLessThan(mountedOnOpen.length);

    // Highlight an early option via keyboard before manually scrolling far away;
    // aria-activedescendant must keep resolving to that same mounted option.
    const searchInputEl = searchInput.element() as HTMLInputElement;
    await userEvent.keyboard("{ArrowDown}");
    let activeIdBeforeScroll = "";
    await vi.waitFor(() => {
      const activeId = searchInputEl.getAttribute("aria-activedescendant");
      expect(activeId).toBeTruthy();
      const activeOption = document.getElementById(activeId!);
      expect(activeOption?.textContent).toContain("project-000");
      activeIdBeforeScroll = activeId!;
    });

    // Jumping past middle rows settles on the destination without fetching skipped rows.
    const listRoot = document.querySelector<HTMLElement>('[data-slot="combobox-list"]')!;
    const scrollEl = Array.from(listRoot.querySelectorAll<HTMLElement>("*")).find(
      (element) => element.scrollHeight > element.clientHeight,
    )!;
    await act(() => {
      scrollEl.scrollTop = 960;
      scrollEl.dispatchEvent(new Event("scroll"));
      scrollEl.scrollTop = 2560;
      scrollEl.dispatchEvent(new Event("scroll"));
    });

    await vi.waitFor(() => {
      const hasDeepLoaded = Array.from(requestedMenuProjectCwds()).some((cwd) => {
        const match = /^\/projects\/project-(\d+)$/.exec(cwd);
        return match !== null && Number(match[1]) >= 65;
      });
      expect(hasDeepLoaded).toBe(true);
    });
    expect(requestedMenuProjectCwds().has("/projects/project-030")).toBe(false);
    expect(searchInputEl.getAttribute("aria-activedescendant")).toBe(activeIdBeforeScroll);
    const activeOptionAfterScroll = document.getElementById(activeIdBeforeScroll);
    expect(activeOptionAfterScroll).not.toBeNull();
    expect(activeOptionAfterScroll?.textContent).toContain("project-000");
    // Only the active row stays pinned offscreen; neighboring top rows still unmount.
    expect(
      Array.from(document.querySelectorAll('[data-slot="combobox-item"]')).some((item) =>
        item.textContent?.includes("project-002"),
      ),
    ).toBe(false);

    // Search stays isolated from thread rows, commits via Enter, and deep reopen skips row 0..5.
    const beforeSearch = rowRenders();
    await userEvent.type(searchInput, "project-095");
    await expect.element(page.getByText("project-095")).toBeVisible();
    expect(rowRenders() - beforeSearch, "searching projects re-rendered thread rows").toBe(0);
    await userEvent.keyboard("{Enter}");
    await expect.element(searchInput).not.toBeInTheDocument();
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([
      "local:/projects/project-095",
    ]);

    vi.mocked(projectFaviconUrlAtom).mockClear();
    await userEvent.click(screen.getByRole("combobox", { name: "Projects: project-095" }));
    const reopenedSearch = page.getByPlaceholder("Search projects...");
    await expect.element(page.getByText("project-095")).toBeVisible();
    await vi.waitFor(() => expect(requestedMenuProjectCwds().size).toBeGreaterThan(0));
    expect(requestedMenuProjectCwds().has("/projects/project-002")).toBe(false);

    await userEvent.type(reopenedSearch, "project-001");
    await expect.element(page.getByText("project-001")).toBeVisible();
    await userEvent.clear(reopenedSearch);
    await expect.element(page.getByText("project-095")).toBeVisible();

    await userEvent.keyboard("{ArrowDown}{Shift>}{Enter}{/Shift}");
    await vi.waitFor(() =>
      expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([
        "local:/projects/project-095",
        "local:/projects/project-096",
      ]),
    );
    await expect.element(reopenedSearch).toBeVisible();
  });

  it("only re-renders affected thread rows when switching threads", async () => {
    // Keep visibility subscriptions fixed while counting route-driven renders.
    using _observer = stubGlobal("IntersectionObserver", undefined);
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const activeProject = project("active");
    const threads = ["aa", "ba", "ca", "da"].map((activeOrderKey, index) => ({
      ...threadShell(activeProject.id, index),
      activeOrderKey,
    }));
    const keys = threads.map((thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    );
    const settledThread = threads[1]!;
    const selection = useThreadSelectionStore.getState();
    selection.clearSelection();
    stack.defer(() => selection.clearSelection());
    stack.defer(() => ThreadUndo.invalidate("settle", keys[1]!));

    const settle = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReset();
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    vi.mocked(readThreadShell).mockImplementation((ref) =>
      ref.threadId === settledThread.id && settle.mock.calls.length > 0
        ? { ...settledThread, settledOverride: "settled", settledAt: settledThread.createdAt }
        : (threads.find((thread) => thread.id === ref.threadId) ?? null),
    );
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useServerConfigEnvironmentIds).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
      vi.mocked(readThreadShell).mockReset();
    });

    const root = createRootRoute({
      component: () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/" }),
        createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/local/thread-0"] }),
      disableGlobalCatchBoundary: true,
    });
    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await using screen = await render(
      <I18nProvider>
        <RouterProvider router={router} />
      </I18nProvider>,
      {
        // The sidebar needs real route params for each navigation.
        router: false,
      },
    );
    const row = (index: number) =>
      page.elementLocator(screen.container.querySelector(`[data-sidebar-row="${keys[index]}"]`)!);
    const unaffectedRowRenders = () =>
      vi.mocked(useThreadRunningTerminalIds).mock.calls.filter(([ref]) => {
        return ref.threadId === threads[2]!.id || ref.threadId === threads[3]!.id;
      }).length;
    await expect.element(row(0)).toHaveAttribute("aria-current", "page");
    const beforeSwitch = unaffectedRowRenders();
    expect(beforeSwitch).toBeGreaterThan(0);

    await userEvent.click(screen.getByText("Thread 1", { exact: true }));
    await expect.element(row(1)).toHaveAttribute("aria-current", "page");
    expect(unaffectedRowRenders() - beforeSwitch, "unaffected row renders").toBe(0);

    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    await userEvent.click(screen.getByText("Thread 3", { exact: true }), { modifiers: [modifier] });
    expect(useThreadSelectionStore.getState().selectedThreadKeys).toEqual(
      new Set([keys[1], keys[3]]),
    );
    expect(router.state.location.pathname).toBe("/local/thread-1");

    await act(() => selection.clearSelection());
    await userEvent.click(row(1).getByRole("button", { name: "Settle thread", exact: true }));
    expect(settle).toHaveBeenCalledExactlyOnceWith({
      environmentId: settledThread.environmentId,
      input: { threadId: settledThread.id },
    });
    await expect.element(row(2)).toHaveAttribute("aria-current", "page");
  });

  it("only re-renders the search results whose highlight changes", async () => {
    // Keep visibility subscriptions fixed while counting highlight-driven renders.
    using _observer = stubGlobal("IntersectionObserver", undefined);
    using stack = new DisposableStack();
    const activeProject = project("active");
    const threads = Array.from({ length: 6 }, (_, index) => threadShell(activeProject.id, index));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    using _timers = fakeTimers();
    const search = screen.getByRole("combobox", { name: "Search threads" });
    await userEvent.fill(search, "Threa");
    const results = screen
      .getByRole("listbox", { name: "Thread search results" })
      .getByRole("option");
    await expect.element(results).toHaveLength(6);
    await expect.element(results.nth(0)).toHaveAttribute("aria-selected", "true");
    // The message search debounce renders the sidebar once; polling assertions advance fake
    // timers, so finish it before counting.
    vi.advanceTimersByTime(1_000);
    const untouched = new Set(threads.slice(4).map((thread) => thread.id));
    const rendersOfUntouched = () =>
      vi
        .mocked(useThreadRunningTerminalIds)
        .mock.calls.filter(([ref]) => ref.threadId !== null && untouched.has(ref.threadId)).length;

    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(results.nth(1)).toHaveAttribute("aria-selected", "true");
    // The first move renders the sidebar once, to lock the message order.
    vi.mocked(useQuietThreadShells).mockClear();
    await userEvent.hover(results.nth(2));
    await expect.element(results.nth(2)).toHaveAttribute("aria-selected", "true");
    expect(
      rendersOfUntouched(),
      "redundant search result renders while the highlight moved between other rows",
    ).toBe(0);

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(results.nth(3)).toHaveAttribute("aria-selected", "true");
    expect(useQuietThreadShells, "sidebar renders while the highlight moved").toHaveBeenCalledTimes(
      0,
    );

    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await userEvent.fill(search, "Thread");
    await expect.element(results.nth(0)).toHaveAttribute("aria-selected", "true");
    expect(rendersOfUntouched(), "redundant search result renders while typing").toBe(0);
  });
});

describe("sidebar settle sweep", () => {
  // regression: #53960 dragging off the Settle button into the chat pane settled every row the cursor's y crossed
  it("settles nothing when the press is released outside the sidebar", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const activeProject = project("active");
    const threads = ["aa", "ba", "ca", "da"].map((activeOrderKey, index) => ({
      ...threadShell(activeProject.id, index),
      activeOrderKey,
    }));
    const keys = threads.map((thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    );
    stack.defer(() => {
      for (const key of keys) ThreadUndo.invalidate("settle", key);
    });
    const settle = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    stack.defer(() => {
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useServerConfigEnvironmentIds).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/" },
    );
    const rowAt = (index: number) =>
      screen.container.querySelector<HTMLElement>(`[data-sidebar-row="${keys[index]}"]`)!;
    await expect.element(page.elementLocator(rowAt(3))).toBeInTheDocument();
    const button = rowAt(0).querySelector<HTMLElement>('button[aria-label="Settle thread"]')!;
    const start = button.getBoundingClientRect();
    const outsideX = rowAt(0).getBoundingClientRect().right + 400;
    const pointer = (type: string, x: number, y: number, buttons: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerId: 1,
        button: 0,
        buttons,
        clientX: x,
        clientY: y,
      });

    await act(() => {
      button.dispatchEvent(pointer("pointerdown", start.x + 4, start.y + 4, 1));
      document.dispatchEvent(pointer("pointermove", outsideX, start.y + 4, 1));
      const below = rowAt(2).getBoundingClientRect();
      document.dispatchEvent(pointer("pointermove", outsideX, below.y + 10, 1));
      document.dispatchEvent(pointer("pointerup", outsideX, below.y + 10, 0));
    });

    expect(settle).not.toHaveBeenCalled();
  });
});

/** Notes which thread's agent started which thread. */
const startedBy = (parents: Readonly<Record<string, string>>) =>
  noteParents(appAtomRegistry, {} as Parameters<typeof noteParents>[1], parents);

describe("settling a thread and those that its agent started", () => {
  /**
   * The agent of thread 200 started thread 201, whose change the list can show late, or which waits
   * for a command. 202 is on its own.
   */
  const openFamily = async (
    stack: DisposableStack,
    { open = 200, isLate = false, isBusy = false } = {},
  ) => {
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarWorkingShelfEnabled: false,
      confirmThreadArchive: true,
    });
    const activeProject = project("active");
    const threads = [200, 201, 202].map((index) => ({
      ...threadShell(activeProject.id, index),
      activeOrderKey: `a${index}`,
      pendingBackgroundTasks:
        isBusy && index === 201
          ? [
              {
                taskId: "build",
                kind: "command" as const,
                awaited: true as const,
                description: "Builds",
              },
            ]
          : [],
    }));
    const keys = threads.map(threadShellKey);
    startedBy({ [keys[1]!]: keys[0]! });
    const settle = vi.fn().mockResolvedValue(AsyncResult.success({ sequence: 1 }));
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(readThreadShells).mockReturnValue(threads);
    vi.mocked(readThreadShell).mockImplementation((ref) => {
      const thread = threads.find(({ id }) => id === ref.threadId) ?? null;
      const isSent = settle.mock.calls.some(([{ input }]) => input.threadId === ref.threadId);
      return thread && isSent && !(isLate && thread === threads[1])
        ? { ...thread, settledOverride: "settled", settledAt: thread.createdAt }
        : thread;
    });
    vi.mocked(useThreadRouteTarget).mockReset();
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    stack.defer(() => {
      localStorage.removeItem("t3code:thread-parents:v1");
      useThreadSelectionStore.getState().clearSelection();
      for (const key of keys) ThreadUndo.invalidate("settle", key);
      for (const mocked of [
        useProjects,
        useQuietThreadShells,
        readThreadShells,
        readThreadShell,
        useServerConfigEnvironmentIds,
        readEnvironmentServerConfigLoaded,
        useOrchestrationCommand,
        readLocalApi,
      ])
        vi.mocked(mocked as () => unknown).mockReset();
    });
    const root = createRootRoute({
      component: () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" }),
      ]),
      history: createMemoryHistory({ initialEntries: [`/local/thread-${open}`] }),
    });
    const screen = await render(
      <I18nProvider>
        <RouterProvider router={router} />
      </I18nProvider>,
      // The sidebar needs real route params for each navigation.
      { router: false },
    );
    const row = (index: number) =>
      page.elementLocator(screen.container.querySelector(`[data-sidebar-row="${keys[index]}"]`)!);
    await expect.element(row(open - 200)).toHaveAttribute("aria-current", "page");
    const openMenu = (index: number) =>
      userEvent.click(screen.getByText(`Thread ${index}`, { exact: true }), { button: "right" });
    return {
      screen,
      router,
      row,
      keys,
      openMenu,
      settled: () => settle.mock.calls.map(([{ input }]) => input.threadId),
    };
  };

  it.each([
    ["the thread is open", { open: 200, isLate: true }],
    ["one that goes along is open", { open: 201 }],
  ])("goes on to a thread that is not one of them when %s", async (_, options) => {
    using stack = new DisposableStack();
    const { router, row, screen, settled } = await openFamily(stack, options);
    await using _screen = screen;
    await userEvent.click(
      row(0).getByRole("button", { name: "Settle thread", exact: true }).first(),
    );
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/local/thread-202"));
    expect(settled()).toEqual(["thread-200", "thread-201"]);
  });

  it("stays with an open one that has to stay", async () => {
    using stack = new DisposableStack();
    const { router, row, screen, settled } = await openFamily(stack, { open: 201, isBusy: true });
    await using _screen = screen;
    const navigate = vi.spyOn(router, "navigate");
    await userEvent.click(
      row(0).getByRole("button", { name: "Settle thread", exact: true }).first(),
    );
    await vi.waitFor(() => expect(useThreadUndoNotice.getState().notice).not.toBeNull());
    expect(settled()).toContain("thread-200");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("asks before it archives them all", async () => {
    using stack = new DisposableStack();
    const { openMenu, row, screen } = await openFamily(stack);
    await using _screen = screen;
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    stack.defer(() => vi.mocked(readEnvironmentScope).mockReset());
    const confirm = vi.fn(async (_question: string) => false);
    vi.mocked(readLocalApi).mockReturnValue({
      contextMenu: { show: async () => "archive" },
      dialogs: { confirm },
    } as never);
    await openMenu(200);
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(confirm.mock.lastCall![0]).toBe(
      'Archive thread "Thread 200"?\nThis also archives 1 child thread.',
    );
    await expect.element(row(0)).toBeVisible();
  });

  it("settles each of them once when all are selected", async () => {
    using stack = new DisposableStack();
    const { keys, openMenu, screen, settled } = await openFamily(stack);
    await using _screen = screen;
    vi.mocked(readLocalApi).mockReturnValue({
      contextMenu: { show: async () => "settle" },
    } as never);
    await act(() => useThreadSelectionStore.setState({ selectedThreadKeys: new Set(keys) }));
    await openMenu(202);
    await vi.waitFor(() => expect(settled()).toHaveLength(3));
    expect(settled().toSorted()).toEqual(["thread-200", "thread-201", "thread-202"]);
  });
});

describe("a thread group in which one waits for its own children", () => {
  /**
   * The agent of "manager" started "middle", whose agent started "worker". "other" is not in the group,
   * and "kept" is only there to pin it.
   */
  const openGroup = async (
    stack: DisposableStack,
    snoozes: { readonly manager: string; readonly worker: string | null },
    isPinned = false,
  ) => {
    const workspace = project("release");
    const group = { id: "release", name: "Release" };
    const thread = (id: string, snoozedUntil: string | null, isGrouped = true) => ({
      ...makeThreadFixture({
        environmentId: workspace.environmentId,
        projectId: workspace.id,
        id: ThreadId.make(id),
        title: id,
        group: isGrouped ? group : null,
      }),
      snoozedUntil,
      snoozedAt: snoozedUntil && "2026-01-01T00:00:00.000Z",
    });
    const threads = [
      thread("manager", snoozes.manager),
      thread("middle", CHILDREN_SNOOZE_UNTIL),
      thread("worker", snoozes.worker),
      thread("other", "2100-01-02T00:00:00.000Z", false),
      ...(isPinned ? [{ ...thread("kept", null), pinnedAt: "2026-01-02T00:00:00.000Z" }] : []),
    ];
    const stored = {
      "t3code:sidebar:snoozed-expanded": true,
      "t3code:sidebar:collapsed-groups": ["snoozed:release"],
    };
    for (const [key, value] of Object.entries(stored))
      localStorage.setItem(key, JSON.stringify(value));
    startedBy({ "local:middle": "local:manager", "local:worker": "local:middle" });
    const command = vi.fn().mockResolvedValue(AsyncResult.success({ sequence: 1 }));
    const mocks = [
      [useProjects, [workspace]],
      [useQuietThreadShells, threads],
      [readThreadShells, threads],
      [useServerConfigEnvironmentIds, new Set([workspace.environmentId])],
      [readEnvironmentServerConfigLoaded, true],
      [readEnvironmentThreadGroupsEnabled, true],
      [useThreadRouteTarget, null],
      [useOrchestrationCommand, command],
    ] as const;
    for (const [mocked, value] of mocks) vi.mocked(mocked as () => unknown).mockReturnValue(value);
    vi.mocked(readThreadShell).mockImplementation(
      (ref) => threads.find(({ id }) => id === ref.threadId) ?? null,
    );
    stack.defer(() => {
      for (const key of Object.keys(stored)) localStorage.removeItem(key);
      for (const [mocked] of mocks) vi.mocked(mocked as () => unknown).mockReset();
      vi.mocked(readThreadShell).mockReset();
      for (const { id } of threads) ThreadUndo.invalidate("snooze", `local:${id}`);
    });
    const screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/" },
    );
    const heading = screen.getByRole("button", { name: /^Release/ }).first();
    await userEvent.click(heading, { button: "right" });
    return {
      screen,
      [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
      rows: () =>
        Array.from(
          screen.container.querySelectorAll<HTMLElement>("[data-sidebar-row]"),
          (row) => row.dataset.sidebarRow,
        ),
      acted: () => [...new Set(command.mock.calls.map(([{ input }]) => input.threadId))].toSorted(),
    };
  };

  const snoozedRows = [
    "shelf:snoozed",
    "group:snoozed:release",
    "local:manager",
    "local:worker",
    "local:middle",
    "local:other",
  ];

  it("keeps that wait when the group wakes, and lists it with the group", async () => {
    using stack = new DisposableStack();
    const later = "2100-01-01T00:00:00.000Z";
    await using group = await openGroup(stack, { manager: later, worker: later });
    expect(group.rows()).toEqual(snoozedRows);
    await page.getByRole("menuitem", { name: "Wake group" }).click();
    expect(group.acted()).toEqual(["manager", "worker"]);
  });

  it("lists it only there, too, when a pin keeps the rest of the group on top", async () => {
    using stack = new DisposableStack();
    const later = "2100-01-01T00:00:00.000Z";
    await using group = await openGroup(stack, { manager: later, worker: later }, true);
    expect(group.rows()).toEqual(["group:pinned:release", "local:kept", ...snoozedRows]);
  });

  it("says on its heading what the manager waits for, because the others wake with it", async () => {
    using stack = new DisposableStack();
    const { environmentId } = project("release");
    const ref = (id: string) => ({ environmentId, threadId: ThreadId.make(id) });
    const waitFor = (id: string) => ({ blocker: ref(id), blockerTitleSnapshot: id, sequence: 1 });
    saveSettleWait(ref("manager"), waitFor("other"));
    saveSettleWait(ref("worker"), { ...waitFor("manager"), wakesWithBlocker: true });
    stack.defer(() => {
      for (const id of ["manager", "worker"]) saveSettleWait(ref(id), undefined);
    });
    const waits = { manager: INDEFINITE_SNOOZE_UNTIL, worker: INDEFINITE_SNOOZE_UNTIL };
    await using group = await openGroup(stack, waits);
    const heading = group.screen.container.querySelector(
      '[data-sidebar-row="group:snoozed:release"]',
    )!;
    expect(heading.textContent).toContain("Until other");
  });

  it("keeps that wait when the pointer sweeps over the buttons", async () => {
    using stack = new DisposableStack();
    const later = "2100-01-01T00:00:00.000Z";
    await using group = await openGroup(stack, { manager: later, worker: later });
    await userEvent.keyboard("{Escape}");
    const buttonOf = (id: string) =>
      group.screen.container.querySelector<HTMLElement>(
        `[data-sidebar-row="local:${id}"] button[aria-label="Wake thread now"]`,
      )!;
    const point = (type: string, id: string) => {
      const { x, y } = buttonOf(id).getBoundingClientRect();
      const [clientX, clientY] = [x + 4, y + 4];
      const options = { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, button: 0 };
      const buttons = type === "pointerup" ? 0 : 1;
      return new PointerEvent(type, { ...options, buttons, clientX, clientY });
    };
    await act(() => {
      buttonOf("manager").dispatchEvent(point("pointerdown", "manager"));
      document.dispatchEvent(point("pointermove", "worker"));
      document.dispatchEvent(point("pointermove", "middle"));
      document.dispatchEvent(point("pointerup", "middle"));
    });
    expect(group.acted()).toEqual(["manager", "worker"]);
  });

  it("keeps that wait when the group is snoozed", async () => {
    using stack = new DisposableStack();
    const waits = { manager: CHILDREN_SNOOZE_UNTIL, worker: null };
    await using group = await openGroup(stack, waits);
    await page.getByRole("menuitem", { name: "Snooze group" }).click();
    await page.getByRole("menuitem", { name: /^In 1 hour/ }).click();
    expect(group.acted()).toEqual(["manager", "worker"]);
  });
});

describe("threads that work in a group, or below the thread that started them", () => {
  const { environmentId, id: projectId } = project("release");
  const works = {
    runtime: {
      status: "running" as const,
      activeRunId: RunId.make("run"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: null,
      lastError: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  };
  const sleeps = { snoozedUntil: CHILDREN_SNOOZE_UNTIL, snoozedAt: "2026-01-01T00:00:00.000Z" };
  const personal = {
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent_personal_claude"),
      model: "model",
    },
  };
  const thread = (
    id: string,
    group: string | null,
    changes: Partial<EnvironmentThreadShell> = {},
  ): EnvironmentThreadShell => ({
    ...makeThreadFixture({ environmentId, projectId, id: ThreadId.make(id), title: id }),
    group: group === null ? null : { id: group, name: group },
    ...changes,
  });
  const open = async (
    stack: DisposableStack,
    threads: ReadonlyArray<EnvironmentThreadShell>,
    isFolded = false,
  ) => {
    const previousSettings = getClientSettings();
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    const previousProfile = useSidebarProfileStore.getState().profile;
    useSidebarProfileStore.getState().setProfile("all");
    const isExpanded = "t3code:sidebar:working-expanded";
    localStorage.setItem(isExpanded, String(!isFolded));
    localStorage.setItem("t3code:sidebar:snoozed-expanded", "true");
    localStorage.removeItem("t3code:sidebar:collapsed-groups");
    const command = vi.fn().mockResolvedValue(AsyncResult.success({ sequence: 1 }));
    const mocks = [
      [useProjects, [project("release")]],
      [useQuietThreadShells, threads],
      [useServerConfigEnvironmentIds, new Set([environmentId])],
      [useConnectedEnvironmentIds, [environmentId]],
      [useEnvironmentScope, true],
      [useEnvironmentsWithScope, new Set([environmentId])],
      [readEnvironmentServerConfigLoaded, true],
      [readEnvironmentScope, true],
      [useThreadRouteTarget, null],
      [useOrchestrationCommand, command],
    ] as const;
    for (const [mocked, value] of mocks) vi.mocked(mocked as () => unknown).mockReturnValue(value);
    stack.defer(() => {
      __setClientSettingsForTests(previousSettings);
      useSidebarProfileStore.getState().setProfile(previousProfile);
      localStorage.removeItem(isExpanded);
      localStorage.removeItem("t3code:sidebar:snoozed-expanded");
      localStorage.removeItem("t3code:sidebar:collapsed-groups");
      localStorage.removeItem("t3code:thread-parents:v1");
      for (const [mocked] of mocks) vi.mocked(mocked as () => unknown).mockReset();
    });
    const ui = () => (
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    );
    const screen = await render(ui());
    return {
      screen,
      [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
      /** Each row with the heading or the row that it is below. */
      rows: () =>
        Array.from(
          screen.container.querySelectorAll<HTMLElement>("[data-sidebar-row]"),
          ({ dataset }) => `${dataset.sidebarParent ?? "top"} > ${dataset.sidebarRow}`,
        ).filter((row) => !row.startsWith("top > shelf:")),
      update: (changed: ReadonlyArray<EnvironmentThreadShell>) => {
        vi.mocked(useQuietThreadShells).mockReturnValue(changed);
        return screen.rerender(ui());
      },
      moves: () =>
        command.mock.calls.flatMap(([{ input }]) =>
          input.orderKey === undefined ? [] : [[input.threadId, input.orderKey] as const],
        ),
    };
  };

  /** Drags rows, and lets the server have the keys that this sends. */
  const dragIn = (
    sidebar: Awaited<ReturnType<typeof open>>,
    threads: ReadonlyArray<EnvironmentThreadShell>,
  ) => {
    let current = threads;
    let seen = 0;
    const row = (id: string) =>
      sidebar.screen.container.querySelector<HTMLElement>(`[data-sidebar-row="${id}"]`)!;
    const change = (id: string, changes: Partial<EnvironmentThreadShell>) => {
      current = current.map((each) => (each.id === id ? { ...each, ...changes } : each));
    };
    return {
      change,
      boxOf: (id: string) => row(id).getBoundingClientRect(),
      drag: async (id: string, toY: number) => {
        const { left, top } = row(id).getBoundingClientRect();
        const start = top + 10;
        const pointer = (type: string, clientY: number) =>
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            isPrimary: true,
            pointerId: 1,
            buttons: type === "pointerup" ? 0 : 1,
            clientX: left + 40,
            clientY,
          });
        await act(() => row(id).dispatchEvent(pointer("pointerdown", start)));
        for (const y of [start + Math.sign(toY - start) * 20, (start + toY) / 2, toY]) {
          await act(() => document.dispatchEvent(pointer("pointermove", y)));
        }
        await act(() => document.dispatchEvent(pointer("pointerup", toY)));
      },
      /** Where `drag` has to go so that the row ends up right over another one. */
      over: (id: string, other: string) => {
        const [from, to] = [row(id).getBoundingClientRect(), row(other).getBoundingClientRect()];
        return from.top + 10 + (to.top + to.bottom - from.top - from.bottom) / 2;
      },
      /** The keys that the last drop sent, by thread, once there are as many. */
      sent: async (count: number) => {
        await vi.waitFor(() => expect(sidebar.moves()).toHaveLength(seen + count));
        const keys: Record<string, string> = Object.fromEntries(sidebar.moves().slice(seen));
        seen += count;
        return keys;
      },
      land: async (keys: Readonly<Record<string, string>>) => {
        for (const [id, activeOrderKey] of Object.entries(keys))
          change(id, { activeOrderKey, activeOrderAt: "2026-01-10T00:00:00.000Z" });
        await sidebar.update(current);
        // The next drag starts from where the rows then are.
        const { container } = sidebar.screen;
        await vi.waitFor(() => expect(container.getAnimations({ subtree: true })).toEqual([]));
      },
    };
  };

  it("leaves captains on top of Active while they and their children work", async () => {
    using stack = new DisposableStack();
    startedBy({ "local:launched": "local:captain" });
    const captain = { captain: { promotedAt: "2026-01-01T00:00:00.000Z" } };
    const before = [
      thread("busy", null, works),
      thread("quiet", null),
      thread("captain", null, { ...works, ...captain }),
      thread("launched", null, works),
    ];
    await using sidebar = await open(stack, before);
    await expect.element(sidebar.screen.getByText("busy", { exact: true })).toBeVisible();
    const top = ["top > local:captain", "local:captain > local:launched"];
    expect(sidebar.rows()).toEqual([...top, "top > local:quiet", "shelf:working > local:busy"]);
    // Now it works below one that does not, so it comes back to Active, which is sorted anew.
    startedBy({ "local:launched": "local:captain", "local:busy": "local:quiet" });
    await sidebar.update([...before]);
    const all = [...top, "top > local:quiet", "local:quiet > local:busy"];
    await vi.waitFor(() => expect(sidebar.rows()).toEqual(all));
  });

  it("lists each of them in Working, but a family only as a whole", async () => {
    using stack = new DisposableStack();
    startedBy({
      "local:worker": "local:manager",
      "local:done": "local:boss",
      "local:busy": "local:boss",
      "local:answered": "local:lead",
    });
    const before = [
      thread("idle", "release", personal),
      thread("builds", "release", works),
      // Named after its first thread, so the family stands for its group and there is no heading.
      thread("manager", "manager", sleeps),
      thread("worker", "manager", works),
      thread("boss", "boss", sleeps),
      thread("done", "boss"),
      thread("busy", "boss", works),
      thread("lead", null, works),
      thread("answered", null),
      thread("alone", null, works),
      thread("kept", "pinned", { ...works, pinnedAt: "2026-01-02T00:00:00.000Z" }),
      thread("along", "pinned", works),
    ];
    await using sidebar = await open(stack, before);
    await expect.element(sidebar.screen.getByText("builds", { exact: true })).toBeVisible();
    const pinned = [
      "top > group:pinned:pinned",
      "group:pinned:pinned > local:along",
      "group:pinned:pinned > local:kept",
    ];
    expect(sidebar.rows()).toEqual([
      ...pinned,
      "top > group:active:release",
      "group:active:release > local:idle",
      "top > local:boss",
      "local:boss > local:done",
      "local:boss > local:busy",
      "top > local:lead",
      "local:lead > local:answered",
      "shelf:working > group:working:release",
      "group:working:release > local:builds",
      "shelf:working > local:alone",
      "shelf:working > local:manager",
      "local:manager > local:worker",
    ]);

    // The worker is done, and the user has settled what "boss" and "lead" still showed as done.
    const settled = { settledOverride: "settled" as const, settledAt: "2026-01-01T00:00:00.000Z" };
    const after = before.map((each) =>
      each.id === "worker"
        ? thread("worker", "manager")
        : each.id === "done" || each.id === "answered"
          ? { ...each, ...settled }
          : each,
    );
    const { id: threadId } = after.find(({ id }) => id === "busy")!;
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: { environmentId, threadId },
    });
    await sidebar.update(after);
    const active = [
      "top > group:active:release",
      "group:active:release > local:idle",
      "top > local:manager",
      "local:manager > local:worker",
    ];
    const family = [
      "shelf:working > local:boss",
      "local:boss > local:busy",
      "local:boss > local:done",
    ];
    // A thread that stops counts as working for two more seconds.
    await vi.waitFor(
      () =>
        expect(sidebar.rows()).toEqual([
          ...pinned,
          ...active,
          "shelf:working > group:working:release",
          "group:working:release > local:builds",
          "shelf:working > local:alone",
          ...family,
          "shelf:working > local:lead",
        ]),
      { timeout: 4000 },
    );

    // Folded, the section still shows the open thread, with its family.
    const toggle = sidebar.screen.getByRole("button", { name: /^Working/ });
    // Clicks count again half a second after the last row moved by itself.
    await vi.waitFor(
      async () => {
        if (toggle.element().getAttribute("aria-expanded") === "true") await toggle.click();
        expect(sidebar.rows()).toEqual([...pinned, ...active, ...family]);
      },
      { timeout: 4000, interval: 300 },
    );

    // What a profile hides does not hold a group in Active.
    await act(() => useSidebarProfileStore.getState().setProfile("work"));
    await vi.waitFor(() =>
      expect(sidebar.rows()).toEqual([...pinned, ...active.slice(2), ...family]),
    );

    // Without the section, all of them stay in Active.
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });
    await sidebar.update(after);
    await vi.waitFor(() => expect(sidebar.rows().join()).toContain("top > local:boss"));
    expect(sidebar.rows()).toContain("group:active:release > local:builds");
    expect(sidebar.rows().join()).not.toContain("working");
  });

  const isDone = (id: string) => ({
    latestRun: {
      runId: RunId.make(id),
      status: "completed" as const,
      requestedAt: "2026-01-01T00:00:00.000Z",
      startedAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:00:00.000Z",
      assistantMessageId: null,
    },
  });
  /** Notes that the last turn of this thread ended with a question. */
  const endsWithQuestion = (stack: DisposableStack, id: string) => {
    const key = "t3code:plain-questions:v1";
    const store = (answers: Record<string, { readonly runId: string; readonly asks: boolean }>) => {
      localStorage.setItem(key, JSON.stringify(answers));
      window.dispatchEvent(Object.assign(new Event("storage"), { key }));
    };
    store({ [`local:${id}`]: { runId: id, asks: true } });
    stack.defer(() => store({}));
  };

  it("keeps a sleeping parent in Active that needs the user, or for which nothing works", async () => {
    using stack = new DisposableStack();
    const names = ["asks", "blocked", "seen"] as const;
    startedBy(Object.fromEntries(names.map((name) => [`local:${name}-child`, `local:${name}`])));
    endsWithQuestion(stack, "asks");
    const parent = (id: (typeof names)[number], lastVisitedAt: string | null) => {
      const each = thread(id, null, sleeps);
      return {
        ...each,
        ...isDone(id),
        lastVisitedAt,
        source: { ...each.source, latestRunPermissionDenied: id !== "asks" },
      };
    };
    await using sidebar = await open(stack, [
      parent("asks", "2026-01-02T00:00:00.000Z"),
      // Its turn ended on actions that the provider blocked. The user has opened the other one since.
      parent("blocked", null),
      parent("seen", "2026-01-02T00:00:00.000Z"),
      ...names.map((name) => thread(`${name}-child`, null, works)),
      // Its children are settled, so it continues in a moment.
      thread("childless", null, sleeps),
    ]);
    await vi.waitFor(() =>
      expect(sidebar.rows()).toEqual([
        "top > local:asks",
        "local:asks > local:asks-child",
        "top > local:blocked",
        "local:blocked > local:blocked-child",
        "top > local:childless",
        "shelf:working > local:seen",
        "local:seen > local:seen-child",
      ]),
    );
    // Like the headings of groups, the section counts what is below a parent, too.
    await expect
      .element(sidebar.screen.getByRole("button", { name: /^Working\s*2$/ }))
      .toBeVisible();
  });

  // T3 Code itself holds a renamed row in its section. Its group or family must not take it along.
  it("stays where it is while the user renames one of its rows", async () => {
    using stack = new DisposableStack();
    startedBy({
      "local:child": "local:manager",
      "local:sibling": "local:manager",
      "local:done": "local:manager",
    });
    const atRest = [
      thread("other", null),
      thread("idle", "release"),
      thread("member", "release"),
      thread("manager", null, sleeps),
      thread("child", null),
      thread("sibling", null),
      thread("done", null, {
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    ];
    const whileWorking = (...ids: ReadonlyArray<string>) =>
      atRest.map((each) => (ids.includes(each.id) ? { ...each, ...works } : each));
    await using sidebar = await open(stack, atRest);
    const title = sidebar.screen.getByRole("textbox", { name: "Thread title" });
    const rename = async (id: string) => {
      const row = () =>
        sidebar.screen.container.querySelector<HTMLElement>(`[data-sidebar-row="local:${id}"]`);
      await vi.waitFor(() => expect(row()).not.toBeNull());
      await act(() => row()!.focus());
      await userEvent.keyboard("{F2}");
      await expect.element(title).toHaveFocus();
      await userEvent.keyboard("New");
    };
    const finish = async (sections: ReadonlyArray<string>) => {
      await userEvent.keyboard("er");
      await expect.element(title).toHaveValue("Newer");
      expect(sectionsOf(sidebar.rows())).toEqual(sections);
      await userEvent.keyboard("{Escape}");
    };
    /** Where the group's member and the family are. */
    const sectionsOf = (rows: ReadonlyArray<string>) =>
      ["local:member", "local:manager"].map((key) =>
        rows.find((row) => row.endsWith(`> ${key}`))!.includes("working") ? "working" : "active",
      );
    const expectSections = (...sections: ReadonlyArray<string>) =>
      vi.waitFor(() => expect(sectionsOf(sidebar.rows())).toEqual(sections), { timeout: 4000 });

    await rename("member");
    await sidebar.update(whileWorking("member"));
    await finish(["active", "active"]);
    await expectSections("working", "active");

    await rename("child");
    await sidebar.update(whileWorking("member", "child", "sibling"));
    await finish(["working", "active"]);
    await expectSections("working", "working");

    // One that is done says nothing about where its family was.
    await rename("done");
    await finish(["working", "working"]);

    await rename("child");
    await sidebar.update(atRest);
    // A thread that stops counts as working for two more seconds. The group shows when they are over.
    await expectSections("active", "working");
    await finish(["active", "working"]);
    await expectSections("active", "active");
  });

  describe("a parent that sleeps for a thread that the list does not show", () => {
    const manager = thread("manager", "manager", { ...sleeps, ...personal });
    const family = [manager, thread("worker", "manager"), thread("other", null, personal)];
    const apart = ["top > local:other", "shelf:snoozed > local:manager"];
    const together = ["top > local:manager", "local:manager > local:worker", "top > local:other"];
    const pick = (profile: "all" | "work" | "personal") =>
      act(() => useSidebarProfileStore.getState().setProfile(profile));
    const settled = { settledOverride: "settled" as const, settledAt: "2026-01-02T00:00:00.000Z" };
    const asleep = {
      snoozedUntil: "2100-01-01T00:00:00.000Z",
      snoozedAt: "2026-01-02T00:00:00.000Z",
    };

    it("is in Snoozed, and above that thread in a profile that shows it", async () => {
      using stack = new DisposableStack();
      startedBy({ "local:worker": "local:manager" });
      await using sidebar = await open(stack, family);
      await vi.waitFor(() => expect(sidebar.rows()).toEqual(together));
      await pick("personal");
      await vi.waitFor(() => expect(sidebar.rows()).toEqual(apart));
      await pick("work");
      await vi.waitFor(() => expect(sidebar.rows()).toEqual(["top > local:worker"]));
      await pick("personal");
      await vi.waitFor(() => expect(sidebar.rows()).toEqual(apart));

      // Once that thread is settled, the parent continues in a moment.
      const [, worker, other] = family;
      await sidebar.update([manager, { ...worker!, ...settled }, other!]);
      await vi.waitFor(() =>
        expect(sidebar.rows()).toEqual(["top > local:manager", "top > local:other"]),
      );
    });

    it("is in Snoozed when that thread is on a machine that the user hides", async () => {
      using stack = new DisposableStack();
      const remote = EnvironmentId.make("remote");
      startedBy({ "remote:worker": "local:manager" });
      const ui = useUiStateStore.getState();
      stack.defer(() => useUiStateStore.setState(ui, true));
      await using sidebar = await open(stack, [
        { ...manager, group: null },
        { ...thread("worker", null), environmentId: remote },
        thread("other", null, personal),
      ]);
      await vi.waitFor(() => expect(sidebar.rows()).toContain("local:manager > remote:worker"));
      await act(() => useUiStateStore.setState({ sidebarExcludedEnvironmentIds: [remote] }));
      await vi.waitFor(() => expect(sidebar.rows()).toEqual(apart));
    });

    it("goes to Snoozed with that thread, also when it waits for another parent", async () => {
      using stack = new DisposableStack();
      startedBy({ "local:middle": "local:manager", "local:deep": "local:middle" });
      const middle = thread("middle", "manager", sleeps);
      const deep = thread("deep", "manager");
      await using sidebar = await open(stack, [manager, middle, deep]);
      await vi.waitFor(() =>
        expect(sidebar.rows()).toEqual([
          "top > local:manager",
          "local:manager > local:middle",
          "local:middle > local:deep",
        ]),
      );
      await sidebar.update([manager, middle, { ...deep, ...asleep }]);
      await vi.waitFor(() =>
        expect(sidebar.rows().toSorted()).toEqual([
          "shelf:snoozed > local:deep",
          "shelf:snoozed > local:manager",
          "shelf:snoozed > local:middle",
        ]),
      );
    });

    it("stays when it needs the user itself, still works or is pinned", async () => {
      using stack = new DisposableStack();
      startedBy({
        "local:worker": "local:manager",
        "local:asks-worker": "local:asks",
        "local:busy-worker": "local:busy",
        "local:pinned-worker": "local:pinned",
        "local:pinned": "local:chief",
      });
      endsWithQuestion(stack, "asks");
      await using sidebar = await open(stack, [
        ...family,
        thread("asks", null, { ...sleeps, ...personal, ...isDone("asks") }),
        thread("asks-worker", null),
        thread("busy", "release", {
          ...sleeps,
          ...personal,
          runtime: { ...works.runtime, providerInstanceId: personal.modelSelection.instanceId },
        }),
        thread("busy-worker", null),
        thread("pinned", null, {
          ...sleeps,
          ...personal,
          pinnedAt: "2026-01-02T00:00:00.000Z",
        }),
        thread("pinned-worker", null),
        thread("chief", null, { ...sleeps, ...personal }),
      ]);
      await pick("personal");
      await vi.waitFor(() =>
        expect(sidebar.rows()).toEqual([
          "top > local:pinned",
          "top > local:asks",
          // What it waits for is the pinned one.
          "top > local:chief",
          apart[0],
          "shelf:working > group:working:release",
          "group:working:release > local:busy",
          apart[1],
        ]),
      );
    });

    it("stays where the user renames or drops it", async () => {
      using stack = new DisposableStack();
      startedBy({ "local:worker": "local:manager" });
      await using sidebar = await open(stack, family);
      await vi.waitFor(() => expect(sidebar.rows()).toEqual(together));
      const title = sidebar.screen.getByRole("textbox", { name: "Thread title" });
      const rename = async () => {
        const row = sidebar.screen.container.querySelector<HTMLElement>(
          '[data-sidebar-row="local:manager"]',
        )!;
        await act(() => row.focus());
        await userEvent.keyboard("{F2}");
        await expect.element(title).toHaveFocus();
      };
      await rename();
      await pick("personal");
      await vi.waitFor(() =>
        expect(sidebar.rows()).toEqual(["top > local:manager", "top > local:other"]),
      );
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => expect(sidebar.rows()).toEqual(apart));
      await rename();
      expect(sidebar.rows()).toEqual(apart);
      await userEvent.keyboard("{Escape}");

      // Dragging it out of Snoozed wakes it, which the server confirms a moment later.
      const { change, drag, land, over, sent } = dragIn(sidebar, family);
      await drag("local:manager", over("local:manager", "local:other"));
      const keys = await sent(1);
      const awake = ["top > local:manager", "top > local:other"];
      expect(sidebar.rows()).toEqual(awake);
      change("manager", { snoozedUntil: null, snoozedAt: null });
      await land(keys);
      await vi.waitFor(() => expect(sidebar.rows()).toEqual(awake));
    });
  });

  describe("a group with its first thread in Working", () => {
    const created = (day: number) => ({ createdAt: `2026-01-0${day}T00:00:00.000Z` });
    // Whoever drags a thread to the end of its group gives it a key that is behind all groups.
    const threads = [
      // So long after the others that the middle between it and "two" is above "release".
      thread("one", "above", created(9)),
      thread("oldest", "release", { ...created(2), ...works }),
      thread("newest", "release", {
        ...created(3),
        activeOrderKey: "0zw",
        activeOrderAt: "2026-01-05T00:00:00.000Z",
      }),
      thread("two", "below", created(1)),
    ];
    const above = ["top > group:active:above", "group:active:above > local:one"];
    const release = ["top > group:active:release", "group:active:release > local:newest"];
    const below = ["top > group:active:below", "group:active:below > local:two"];
    const working = [
      "shelf:working > group:working:release",
      "group:working:release > local:oldest",
    ];
    // It works itself, but one that it started is done, so all of the family is in Active.
    const family = [thread("lead", null, works), thread("answered", null, created(1))];
    const familyRows = ["top > local:lead", "local:lead > local:answered"];

    it("stays in its place, also when a family joins the list", async () => {
      using stack = new DisposableStack();
      startedBy({ "local:answered": "local:lead" });
      await using sidebar = await open(stack, threads);
      const groups = [...above, ...release, ...below];
      await vi.waitFor(() => expect(sidebar.rows()).toEqual([...groups, ...working]));
      await sidebar.update([...threads, ...family]);
      expect(sidebar.rows()).toEqual([...groups, ...familyRows, ...working]);
      // Each of its headings folds by itself.
      const isOpen = (section: string) =>
        sidebar.screen.container
          .querySelector(`[data-sidebar-row="group:${section}:release"]`)!
          .getAttribute("aria-expanded");
      const last = sidebar.screen.getByRole("button", { name: /^release/ }).last();
      await vi.waitFor(
        async () => {
          if (isOpen("working") === "true") await last.click();
          expect(isOpen("working")).toBe("false");
        },
        { timeout: 4000, interval: 300 },
      );
      expect(isOpen("active")).toBe("true");
    });

    it("moves as a whole, and others land where they are dropped beside it", async () => {
      using stack = new DisposableStack();
      startedBy({ "local:answered": "local:lead" });
      await using sidebar = await open(stack, [...threads, ...family], true);
      await vi.waitFor(() =>
        expect(sidebar.rows()).toEqual([...above, ...release, ...below, ...familyRows]),
      );
      const { boxOf, change, drag, land, sent } = dragIn(sidebar, [...threads, ...family]);

      await drag("group:active:below", boxOf("group:active:release").top);
      const besideIt = await sent(1);
      expect(Object.keys(besideIt)).toEqual(["two"]);
      // The same before and after the server has the key.
      expect(sidebar.rows()).toEqual([...above, ...below, ...release, ...familyRows]);
      await land(besideIt);
      expect(sidebar.rows()).toEqual([...above, ...below, ...release, ...familyRows]);

      await drag("group:active:release", boxOf("group:active:above").top);
      const whole = await sent(2);
      expect(whole.oldest! < whole.newest!).toBe(true);
      await land(whole);
      expect(sidebar.rows()).toEqual([...release, ...above, ...below, ...familyRows]);

      await drag("group:active:release", boxOf("local:two").bottom);
      const { newest } = await sent(2);
      expect(sidebar.rows()).toEqual([...above, ...below, ...release, ...familyRows]);
      // The user settles its thread in Working before the server has that thread's key.
      change("oldest", { settledOverride: "settled", settledAt: "2026-01-06T00:00:00.000Z" });
      await land({ newest: newest! });
      expect(sidebar.rows()).toEqual([...above, ...below, ...release, ...familyRows]);
      await drag("group:active:below", boxOf("group:active:above").top);
      expect(Object.keys(await sent(1))).toEqual(["two"]);
    });

    it("takes the place over when the first thread of its group leaves that", async () => {
      using stack = new DisposableStack();
      const order = { activeOrderAt: "2026-01-05T00:00:00.000Z" };
      const all = [
        // The user once moved the group to the top, which only its first thread remembers.
        thread("first", "release", { ...created(2), ...order, activeOrderKey: "0a" }),
        thread("second", "release", { ...created(3), ...works }),
        thread("one", "above", created(4)),
        thread("loose", null, created(1)),
      ];
      await using sidebar = await open(stack, all, true);
      await vi.waitFor(() =>
        expect(sidebar.rows()).toEqual([
          "top > group:active:release",
          "group:active:release > local:first",
          ...above,
          "top > local:loose",
        ]),
      );
      const { boxOf, change, drag, land, sent } = dragIn(sidebar, all);
      // Dropped where it came from, it changes nothing.
      await drag("local:first", boxOf("local:first").top + 40);
      await land({});
      await drag("local:first", boxOf("local:loose").bottom);
      const keys = await sent(2);
      expect(Object.keys(keys).toSorted()).toEqual(["first", "second"]);
      change("first", { group: null });
      change("second", { runtime: null });
      await land(keys);
      await vi.waitFor(
        () =>
          expect(sidebar.rows()).toEqual([
            "top > group:active:release",
            "group:active:release > local:second",
            ...above,
            "top > local:loose",
            "top > local:first",
          ]),
        { timeout: 4000 },
      );
    });

    it("keeps its place when its threads go one row down into the next group", async () => {
      using stack = new DisposableStack();
      await using sidebar = await open(stack, threads, true);
      await vi.waitFor(() => expect(sidebar.rows()).toEqual([...above, ...release, ...below]));
      const { change, drag, land, over, sent } = dragIn(sidebar, threads);
      /** The rows keep their order, but the thread now has to be behind all that is in Working. */
      const dropOnTop = async (id: string) => {
        await drag(`local:${id}`, over(`local:${id}`, "group:active:below"));
        const keys = await sent(1);
        expect(Object.keys(keys)).toEqual([id]);
        change(id, { group: { id: "below", name: "below" } });
        await land(keys);
      };
      await dropOnTop("newest");
      const joined = ["top > group:active:below", "group:active:below > local:newest", below[1]!];
      await vi.waitFor(() => expect(sidebar.rows()).toEqual([...above, ...joined]));

      await dropOnTop("one");
      change("oldest", { runtime: null });
      await land({});
      await vi.waitFor(
        () =>
          expect(sidebar.rows()).toEqual([
            "top > group:active:release",
            "group:active:release > local:oldest",
            "top > group:active:below",
            "group:active:below > local:one",
            ...joined.slice(1),
          ]),
        { timeout: 4000 },
      );
    });

    it("has a thread that is dropped on top of it there, also when the first one is back", async () => {
      using stack = new DisposableStack();
      await using sidebar = await open(stack, threads, true);
      await vi.waitFor(() => expect(sidebar.rows()).toEqual([...above, ...release, ...below]));
      const { change, drag, land, over, sent } = dragIn(sidebar, threads);
      await drag("local:one", over("local:one", "group:active:release"));
      const keys = await sent(1);
      expect(Object.keys(keys)).toEqual(["one"]);
      change("one", { group: { id: "release", name: "release" } });
      change("oldest", { runtime: null });
      await land(keys);
      await vi.waitFor(
        () =>
          expect(sidebar.rows()).toEqual([
            release[0],
            "group:active:release > local:one",
            "group:active:release > local:oldest",
            release[1],
            ...below,
          ]),
        { timeout: 4000 },
      );
    });

    it("stays above the group that its first thread goes to", async () => {
      using stack = new DisposableStack();
      const idle = threads.map((each) => ({ ...each, runtime: null }));
      await using sidebar = await open(stack, idle, true);
      await vi.waitFor(() =>
        expect(sidebar.rows()).toEqual([
          ...above,
          release[0],
          "group:active:release > local:oldest",
          release[1],
          ...below,
        ]),
      );
      const { change, drag, land, over, sent } = dragIn(sidebar, idle);
      await drag("local:oldest", over("local:oldest", "group:active:below"));
      const keys = await sent(2);
      expect(Object.keys(keys).toSorted()).toEqual(["newest", "oldest"]);
      change("oldest", { group: { id: "below", name: "below" } });
      await land(keys);
      await vi.waitFor(() =>
        expect(sidebar.rows()).toEqual([
          ...above,
          ...release,
          below[0],
          "group:active:below > local:oldest",
          below[1],
        ]),
      );
    });

    it("stays above a group whose first thread is a new one", async () => {
      using stack = new DisposableStack();
      const all = [
        thread("one", "above", created(4)),
        // All of this group works, so Active doesn't show where it is.
        thread("builds", "hidden", { ...created(3), ...works }),
        thread("two", "below", created(2)),
        thread("loose", null, created(1)),
      ];
      await using sidebar = await open(stack, all, true);
      await vi.waitFor(() =>
        expect(sidebar.rows()).toEqual([...above, ...below, "top > local:loose"]),
      );
      const { boxOf, change, drag, land, sent } = dragIn(sidebar, all);
      await drag("local:loose", boxOf("group:active:below").bottom - 4);
      const keys = await sent(1);
      expect(Object.keys(keys)).toEqual(["loose"]);
      change("loose", { group: { id: "below", name: "below" } });
      change("builds", { runtime: null });
      await land(keys);
      await vi.waitFor(
        () =>
          expect(sidebar.rows()).toEqual([
            ...above,
            "top > group:active:hidden",
            "group:active:hidden > local:builds",
            "top > group:active:below",
            "group:active:below > local:loose",
            "group:active:below > local:two",
          ]),
        { timeout: 4000 },
      );
    });
  });
});

describe("sidebar thread click", () => {
  // regression: #40715 macOS counts quick clicks on different rows, so the next row got detail 2 and was ignored
  it("opens another thread when the click arrives with a double-click count", async () => {
    const activeProject = project("active");
    const threads = [threadShell(activeProject.id, 0), threadShell(activeProject.id, 1)];
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/local/thread-0" },
    );
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);

    const openRow = screen.getByText("Thread 0").first().element();
    await act(() => {
      openRow.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }),
      );
    });
    expect(navigate).not.toHaveBeenCalled();

    const row = screen.getByText("Thread 1").first().element();
    await act(() => {
      row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
    });

    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ threadId: "thread-1" }) }),
    );
  });
});

describe("sidebar thread groups", () => {
  // regression: #51232 Boring sidebar listed active group members loose in their project folder
  it("lists active group members under their group with Boring sidebar folders", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const previousProfile = useSidebarProfileStore.getState().profile;
    stack.defer(() => useSidebarProfileStore.getState().setProfile(previousProfile));
    useSidebarProfileStore.getState().setProfile("all");
    const workspace = project("inbox");
    const release = { id: "release-checks", name: "Release checks" };
    const docs = { id: "docs-refresh", name: "Docs refresh" };
    const thread = (id: string, sentMinute: number, group: typeof release | null) =>
      makeThreadFixture({
        environmentId: workspace.environmentId,
        projectId: workspace.id,
        id: ThreadId.make(id),
        title: id,
        latestUserAuthoredMessageAt: `2026-01-02T00:0${sentMinute}:00.000Z`,
        group,
      });
    vi.mocked(useProjects).mockReturnValue([workspace]);
    // Folders sort by send time, and these sends alternate between the groups.
    vi.mocked(useQuietThreadShells).mockReturnValue([
      {
        ...thread("release-new", 5, release),
        modelSelection: {
          instanceId: ProviderInstanceId.make("claudeAgent_personal_claude"),
          model: "model",
        },
      },
      thread("docs-new", 4, docs),
      thread("ungrouped", 3, null),
      thread("release-old", 2, release),
      thread("docs-old", 1, docs),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([workspace.environmentId]));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("ungrouped", { exact: true })).toBeVisible();

    const threadRow = (id: string) =>
      scopedThreadKey(scopeThreadRef(workspace.environmentId, ThreadId.make(id)));
    const folder = `folder:local:/projects/${workspace.id}`;
    const rows = () =>
      Array.from(
        screen.container.querySelectorAll<HTMLElement>(
          '[data-sidebar-row]:not([data-sidebar-row^="shelf:"])',
        ),
        (row) => [row.dataset.sidebarRow, row.dataset.sidebarParent ?? null],
      );
    expect(rows()).toEqual([
      [folder, null],
      [threadRow("ungrouped"), folder],
      ["group:active:release-checks", null],
      [threadRow("release-new"), "group:active:release-checks"],
      [threadRow("release-old"), "group:active:release-checks"],
      ["group:active:docs-refresh", null],
      [threadRow("docs-new"), "group:active:docs-refresh"],
      [threadRow("docs-old"), "group:active:docs-refresh"],
    ]);

    // A group sorts by the threads the profile lists, not by the newer one it hides.
    await screen.getByRole("button", { name: /^Work/ }).click();
    await vi.waitFor(() =>
      expect(rows()).toEqual([
        [folder, null],
        [threadRow("ungrouped"), folder],
        ["group:active:docs-refresh", null],
        [threadRow("docs-new"), "group:active:docs-refresh"],
        [threadRow("docs-old"), "group:active:docs-refresh"],
        ["group:active:release-checks", null],
        [threadRow("release-old"), "group:active:release-checks"],
      ]),
    );
  });

  const [inbox, billing] = [project("inbox"), project("billing")];
  const release = { id: "release-checks", name: "Release checks" };
  const thread = (
    id: string,
    owner: Project,
    group: typeof release | null,
    pinOrderKey: string | null = null,
  ) =>
    makeThreadFixture({
      environmentId: owner.environmentId,
      projectId: owner.id,
      id: ThreadId.make(id),
      title: id,
      group,
      pinnedAt: pinOrderKey && "2026-01-02T00:00:00.000Z",
      pinOrderKey,
    });
  const openFolders = async (
    stack: DisposableStack,
    threads: ReadonlyArray<EnvironmentThreadShell>,
  ) => {
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const command = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
    vi.mocked(useProjects).mockReturnValue([inbox, billing]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([inbox.environmentId]));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([inbox.environmentId]);
    vi.mocked(useOrchestrationCommand).mockReturnValue(command);
    vi.mocked(useEnvironmentScope).mockReturnValue(true);
    vi.mocked(useEnvironmentsWithScope).mockReturnValue(new Set([inbox.environmentId]));
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(readEnvironmentThreadGroupsEnabled).mockReturnValue(true);
    vi.mocked(readThreadShell).mockImplementation(
      (ref) => threads.find((candidate) => candidate.id === ref.threadId) ?? null,
    );
    stack.defer(() => {
      vi.mocked(useConnectedEnvironmentIds).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
      vi.mocked(useEnvironmentScope).mockReset();
      vi.mocked(useEnvironmentsWithScope).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(readEnvironmentScope).mockReset();
      vi.mocked(readEnvironmentThreadGroupsEnabled).mockReset();
      vi.mocked(readThreadShell).mockReset();
    });
    const screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const row = (id: string) =>
      screen.container.querySelector<HTMLElement>(`[data-sidebar-row="${CSS.escape(id)}"]`);
    const rowOf = (of: EnvironmentThreadShell) => row(threadShellKey(of));
    await vi.waitFor(() => expect(threads.map(rowOf)).not.toContain(null));
    const drag = async (from: HTMLElement, to: () => HTMLElement | null) => {
      const pointer = (type: string, target: HTMLElement, offsetY: number) => {
        const { left, top } = target.getBoundingClientRect();
        return new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          isPrimary: true,
          pointerId: 1,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: left + 20,
          clientY: top + offsetY,
        });
      };
      await act(() => from.dispatchEvent(pointer("pointerdown", from, 4)));
      await act(() => document.dispatchEvent(pointer("pointermove", from, 16)));
      const target = to()!;
      // A sorted row goes along with the pointer, and then lies on top of the target.
      await act(() => document.dispatchEvent(pointer("pointermove", target, -12)));
      await act(() => document.dispatchEvent(pointer("pointermove", target, 8)));
      await act(() => document.dispatchEvent(pointer("pointerup", target, 8)));
      // The drag swallows the click a browser ends the press with, or else the next one.
      await act(() => from.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    };
    return {
      drag,
      rowOf,
      folderOf: (owner: Project) => row(`folder:local:/projects/${owner.id}`),
      heading: () => row(`group:active:${release.id}`),
      sent: () => command.mock.calls.map(([{ input }]) => input),
      [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
    };
  };

  it("drags threads into and out of a group with Boring sidebar folders", async () => {
    using stack = new DisposableStack();
    // Every inbox thread is grouped, so inbox has no folder until one of them is dragged.
    const [member, ungrouped] = [thread("member", inbox, release), thread("loose", billing, null)];
    await using sidebar = await openFolders(stack, [member, ungrouped]);
    const { drag, folderOf, rowOf, sent } = sidebar;
    const joins = { threadId: ungrouped.id, group: release, expectedGroup: null };
    await drag(rowOf(ungrouped)!, () => rowOf(member));
    expect(sent()).toEqual([joins]);

    expect(folderOf(inbox)).toBeNull();
    await drag(rowOf(member)!, () => folderOf(inbox));
    expect(sent()).toEqual([joins, { threadId: member.id, group: null, expectedGroup: release }]);
  });

  describe("pinned threads above the folders", () => {
    const first = thread("first", billing, null, "ir");
    const second = thread("second", billing, null, "rj");
    const threads = [first, second, thread("member", inbox, release)];

    it("sort when one is dragged over another", async () => {
      using stack = new DisposableStack();
      await using sidebar = await openFolders(stack, threads);
      await sidebar.drag(sidebar.rowOf(second)!, () => sidebar.rowOf(first));
      await vi.waitFor(() => expect(sidebar.sent()).toHaveLength(1));
      const { threadId, orderKey } = sidebar.sent()[0];
      expect(threadId).toBe(second.id);
      expect(orderKey < "ir").toBe(true);
    });

    it("join a group below that one is dropped on, and leave Pinned", async () => {
      using stack = new DisposableStack();
      await using sidebar = await openFolders(stack, threads);
      await sidebar.drag(sidebar.rowOf(first)!, sidebar.heading);
      const joins = { threadId: first.id, group: release, expectedGroup: null };
      await vi.waitFor(() => expect(sidebar.sent()).toEqual([joins, { threadId: first.id }]));
    });
  });
});

describe("sidebar rename", () => {
  it("keeps the row while it is renamed, and ends the rename when the row leaves", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    const proj = project("t3code");
    const idle = threadShell(proj.id, 0);
    const other = threadShell(proj.id, 1);
    const running: EnvironmentThreadShell = {
      ...idle,
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-active"),
        providerInstanceId: idle.providerInstanceId,
        providerName: null,
        lastError: null,
        updatedAt: "2026-01-01T00:05:00.000Z",
      },
    };
    for (const scope of [vi.mocked(readEnvironmentScope), vi.mocked(useEnvironmentScope)]) {
      scope.mockReturnValue(true);
      stack.defer(() => scope.mockRestore());
    }
    vi.mocked(useProjects).mockReturnValue([proj]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([proj.environmentId]));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: proj.environmentId, projectId: proj.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });
    const show = (...threads: EnvironmentThreadShell[]) => {
      vi.mocked(useQuietThreadShells).mockReturnValue(threads);
      return (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      );
    };
    await using screen = await render(show(idle, other));
    const row = (thread: EnvironmentThreadShell) =>
      screen.container.querySelector<HTMLElement>(`[data-sidebar-row="local:${thread.id}"]`);
    const title = screen.getByRole("textbox", { name: "Thread title" });
    const rename = async (thread: EnvironmentThreadShell) => {
      await vi.waitFor(() => expect(row(thread)).not.toBeNull());
      await act(() => row(thread)!.focus());
      await userEvent.keyboard("{F2}");
      await expect.element(title).toHaveFocus();
    };

    await rename(idle);
    await userEvent.keyboard("New");
    await screen.rerender(show(running, other));
    await userEvent.keyboard("er");
    await expect.element(title).toHaveValue("Newer");
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(row(idle)).toBeNull());

    await rename(other);
    await screen.rerender(show(running, { ...other, archivedAt: "2026-01-02T00:00:00.000Z" }));
    await vi.waitFor(() => expect(row(other)).toBeNull());
    await screen.rerender(show(running, other));
    await vi.waitFor(() => expect(row(other)).not.toBeNull());
    expect(title.query()).toBeNull();
  });
});

describe("sidebar settled pagination", () => {
  it("retries a failed page without revealing another one", async () => {
    // Threads below `loaded` are listed; a page past them fails while `failing` is set.
    let loaded = 0;
    let failing = false;
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => {
      const [, setVersion] = useState(0);
      if (!failing) loaded = Math.max(loaded, input.visibleCount);
      return {
        ...originalShelf(input),
        isListed: (thread) => Number(thread.id.split("-")[1]) < loaded,
        failed: input.visibleCount > loaded,
        retry: () => {
          if (input.visibleCount <= loaded) return;
          failing = false;
          setVersion((version) => version + 1);
        },
      };
    });
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${String(index).padStart(2, "0")}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const settledRows = () =>
      screen.container.querySelectorAll(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      ).length;
    const retryButton = screen.getByRole("button", {
      name: "Could not load older threads. Retry",
      exact: true,
    });
    const moreButton = screen.getByRole("button", { name: /^Show \d+ more$/ });

    await expect.element(moreButton).toBeInTheDocument();
    expect(settledRows()).toBe(10);

    failing = true;
    await act(() => (moreButton.element() as HTMLButtonElement).click());
    await expect.element(retryButton).toBeInTheDocument();
    expect(settledRows()).toBe(10);
    await act(() => (retryButton.element() as HTMLButtonElement).click());
    await expect.element(moreButton).toBeInTheDocument();
    expect(settledRows()).toBe(35);
  });

  // regression: #55393 one offline environment's failed page blocked revealing rows other environments already loaded
  it("reveals loaded rows while another environment's page has failed", async () => {
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => ({
      ...originalShelf(input),
      isListed: () => true,
      failed: true,
      retry: () => {},
    }));
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${String(index).padStart(2, "0")}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const settledRows = () =>
      screen.container.querySelectorAll(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      ).length;
    const more = () =>
      screen.container.querySelector<HTMLButtonElement>('[data-sidebar-row="settled:more"]')!;
    await expect.poll(() => more()).not.toBeNull();
    expect(settledRows()).toBe(10);

    await act(() => more().click());

    await expect.poll(settledRows).toBe(35);
  });

  /** Renders a profile's expanded Settled shelf over a stubbed older settled shelf. */
  async function renderProfileSettledShelf(
    stack: DisposableStack,
    shelfState: Partial<ReturnType<typeof shelfHooks.useOlderSettledShelf>>,
  ) {
    const previousProfile = useSidebarProfileStore.getState().profile;
    stack.defer(() => useSidebarProfileStore.getState().setProfile(previousProfile));
    useSidebarProfileStore.getState().setProfile("work");
    const activeProject = project("active");
    const { environmentId } = activeProject;
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    stack.use(
      vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => ({
        ...originalShelf(input),
        isListed: () => true,
        ...shelfState,
      })),
    );
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(
      Array.from({ length: 3 }, (_, index) => ({
        ...threadShell(activeProject.id, index),
        modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "model" },
        runtime: null,
        settledOverride: "settled" as const,
        settledAt: "2026-01-01T00:00:00.000Z",
      })),
    );
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([environmentId]));
    stack.defer(() => {
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useServerConfigEnvironmentIds).mockReset();
    });
    const screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    return screen;
  }

  const olderPages = (status: "ready" | "failed") => ({
    older: { before: "2026-01-01T00:00:00.000Z", beforeMs: 0, counts: new Map() },
    pages: { reads: [], frontier: { settledAt: "2026-01-01T00:00:00.000Z" }, status },
  });

  // 40 pages is what an earlier visit leaves behind: the profile switch resets the shown count.
  it.each([20, 40])("reads a profile's page %i + 1 only after one Show more", async (read) => {
    using stack = new DisposableStack();
    const { environmentId } = project("active");
    const grow = vi.fn();
    await using screen = await renderProfileSettledShelf(stack, {
      environments: new Map([[environmentId, olderPages("ready")]]),
      pages: new Map([[environmentId, read]]),
      grow,
      unloadedCount: () => 100,
    });
    const moreButton = screen.getByRole("button", { name: "Show more", exact: true });

    await expect.element(moreButton).toBeInTheDocument();
    expect(grow).not.toHaveBeenCalled();

    await act(() => (moreButton.element() as HTMLButtonElement).click());
    expect(grow).toHaveBeenLastCalledWith(new Map([[environmentId, read + 1]]));
  });

  it("reads on past a profile's limit while another environment keeps failing", async () => {
    using stack = new DisposableStack();
    const { environmentId } = project("active");
    const failedId = EnvironmentId.make("failed");
    const grow = vi.fn();
    const retry = vi.fn();
    await using screen = await renderProfileSettledShelf(stack, {
      environments: new Map([
        [environmentId, olderPages("ready")],
        [failedId, olderPages("failed")],
      ]),
      pages: new Map([
        [environmentId, 20],
        [failedId, 1],
      ]),
      failed: true,
      grow,
      retry,
      unloadedCount: () => 5,
    });
    const retryButton = screen.getByRole("button", { name: "Could not load older threads. Retry" });

    await expect.element(retryButton).toBeInTheDocument();
    await act(() => (retryButton.element() as HTMLButtonElement).click());
    expect(retry).toHaveBeenCalledOnce();
    expect(grow).toHaveBeenLastCalledWith(
      new Map([
        [environmentId, 21],
        [failedId, 1],
      ]),
    );
  });
});

describe("sidebar settled placement", () => {
  // regression: #57384 a settled thread showed in Active while its environment's config was missing
  it("keeps a settled thread in Settled while its environment's config has not loaded", async () => {
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("settled-thread"),
        title: "Settled thread",
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set());
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = () =>
      screen.container.querySelector<HTMLElement>('[data-sidebar-row="shelf:settled"]');
    await expect.poll(shelf).not.toBeNull();
    if (shelf()!.getAttribute("aria-expanded") === "false") await act(() => shelf()!.click());

    await expect
      .poll(
        () =>
          screen.container.querySelectorAll(
            '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
          ).length,
      )
      .toBe(1);
  });

  // regression: #61399 Settled rows drew the project icon after the layout hid it
  it("hides the project icon on a settled row when the layout hides it", async () => {
    const previousSettings = getClientSettings();
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarRowLayout: { hidden: ["projectIcon"] },
    });
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("settled-thread"),
        title: "Settled thread",
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    ]);
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await using _restore = {
      [Symbol.asyncDispose]: async () => __setClientSettingsForTests(previousSettings),
    };
    const shelf = () =>
      screen.container.querySelector<HTMLElement>('[data-sidebar-row="shelf:settled"]');
    await expect.poll(shelf).not.toBeNull();
    if (shelf()!.getAttribute("aria-expanded") === "false") await act(() => shelf()!.click());
    const settledRow = () =>
      screen.container.querySelector<HTMLElement>(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      );
    await expect.poll(settledRow).not.toBeNull();

    expect(settledRow()!.querySelector('[data-slot="project-monogram"]')).toBeNull();
  });
});

async function useDesktopViewport() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

/** Elements that poke out of the card, which would paint over the card next to it. */
function overflowingParts(card: HTMLElement) {
  const box = card.getBoundingClientRect();
  return [...card.querySelectorAll<HTMLElement>("*")].flatMap((node) => {
    const rect = node.getBoundingClientRect();
    const past = Math.max(
      rect.right - box.right,
      box.left - rect.left,
      rect.bottom - box.bottom,
      box.top - rect.top,
    );
    return rect.width > 0 && rect.height > 0 && past > 0.5
      ? [`${Math.round(past)}px ${node.outerHTML.slice(0, 60)}`]
      : [];
  });
}

describe("sidebar thread card layout", () => {
  const states = ["plain", "long", "linked", "working", "pinned"] as const;
  const RUNNING_TERMINALS = ["term-1"];
  // Heights per thread state, in the order above, including the li's py-0.5.
  it.each([
    { name: "default", layout: {}, heights: [82, 82, 82, 82, 82] },
    // Heights are measured back at the 16px default, so the card must scale with its contents.
    {
      name: "default, 20px interface font",
      layout: {},
      fontSize: 20,
      heights: [82, 82, 82, 82, 82],
    },
    {
      name: "everything on one line",
      layout: {
        top: [
          "projectIcon",
          "projectName",
          "title",
          "branch",
          "terminals",
          "pullRequest",
          "issues",
          "agents",
          "spacer",
          "time",
        ],
        middle: [],
        bottom: [],
        hidden: ["environment"],
      },
      heights: [40, 40, 40, 40, 40],
    },
    {
      name: "fixed height",
      layout: {
        top: ["projectIcon", "projectName", "spacer"],
        middle: ["title"],
        bottom: ["branch", "spacer", "agents"],
        // An older layout that kept only one line still means a fixed height.
        keep: ["bottom"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // A kept line with nothing on it still folds.
      name: "fixed height, title on top, empty middle",
      layout: {
        top: ["projectIcon", "title", "time"],
        middle: [],
        bottom: ["branch", "spacer", "pullRequest", "agents"],
        hidden: ["projectName", "terminals", "issues"],
        keep: ["middle", "bottom"],
      },
      heights: [58, 58, 58, 58, 58],
    },
    {
      name: "fixed height with only the title",
      layout: {
        top: [],
        middle: ["title"],
        bottom: [],
        hidden: [
          "projectIcon",
          "projectName",
          "branch",
          "agents",
          "environment",
          "terminals",
          "subagents",
          "pullRequest",
          "issues",
        ],
        keep: ["middle", "bottom"],
      },
      heights: [64, 64, 64, 64, 64],
    },
    {
      name: "fixed height with only agents under the title",
      layout: {
        top: ["projectIcon", "projectName"],
        middle: ["title"],
        bottom: ["spacer", "agents"],
        hidden: ["branch", "terminals", "pullRequest", "issues", "time"],
        keep: ["middle", "bottom"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // The time keeps a sparse card's last line, so that line never folds.
      name: "time on the bottom line",
      layout: {
        top: ["projectIcon", "projectName"],
        middle: ["title"],
        bottom: ["branch", "spacer", "time"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // Under Fit, only the long title takes a second line; the hint stays at one line.
      name: "title wrapping onto two lines",
      layout: { middle: ["title:wrap"] },
      heights: [82, 102, 82, 82, 82],
      reserved: [82, 82, 82, 82, 82],
    },
    {
      // Same height reserves the second line on every card.
      name: "title wrapping, same height",
      layout: { middle: ["title:wrap"], keep: ["middle", "bottom"] },
      heights: [102, 102, 102, 102, 102],
    },
    {
      // On the top line hover controls narrow the title, so it reserves both lines to not jump.
      name: "title wrapping on the top line",
      layout: {
        top: ["projectIcon", "title:wrap", "time"],
        middle: [],
        bottom: ["environment:wide", "spacer", "pullRequest", "agents"],
        hidden: ["projectName"],
      },
      heights: [78, 78, 78, 78, 78],
    },
    {
      // With the time hidden, a status still shows, at the end of the top line.
      name: "time hidden",
      layout: {
        top: ["projectIcon", "projectName", "spacer"],
        middle: ["title"],
        bottom: ["branch", "spacer", "terminals", "pullRequest", "issues", "agents"],
        hidden: ["time"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // A time that ends the top line sits in the status slot, even after agents fold into it.
      name: "title on top, agents folding into its line",
      layout: {
        top: ["projectIcon", "title", "time"],
        middle: [],
        bottom: ["branch", "agents"],
        hidden: ["projectName", "terminals", "pullRequest", "issues", "environment"],
      },
      heights: [40, 58, 58, 58, 58],
    },
    {
      name: "compact forms",
      layout: {
        top: ["projectIcon", "projectName", "branch:compact", "spacer", "time"],
        middle: ["title", "environment:compact"],
        bottom: ["terminals", "pullRequest", "issues", "spacer", "agents"],
      },
      heights: [64, 64, 82, 64, 64],
    },
    {
      name: "empty middle, title on the bottom line",
      layout: {
        top: ["projectIcon", "projectName", "spacer", "time"],
        middle: [],
        bottom: ["title", "branch", "pullRequest", "issues", "agents"],
      },
      heights: [62, 62, 62, 62, 62],
    },
    // Threads on two machines show the environment; the long thread lives on the second one.
    {
      name: "two environments, wide environment on the bottom line",
      layout: {
        top: ["projectIcon", "projectName", "spacer", "time"],
        middle: ["title"],
        bottom: ["environment:wide", "branch", "spacer", "pullRequest", "issues", "agents"],
      },
      heights: [82, 82, 82, 82, 82],
      environments: 2,
    },
    {
      name: "two environments, wide environment crowding the title's line",
      layout: {
        top: ["projectIcon", "title", "environment:wide", "spacer", "time"],
        middle: [],
        bottom: ["branch", "spacer", "pullRequest", "agents"],
      },
      heights: [40, 58, 58, 58, 58],
      environments: 2,
    },
  ])("$name: every card fits the height it reserves", async (row) => {
    const { layout, heights } = row;
    const environments = "environments" in row ? row.environments : 1;
    const scale = ("fontSize" in row ? row.fontSize : 16) / 16;
    await using _viewport = await useDesktopViewport();
    using stack = new DisposableStack();
    const root = document.documentElement;
    const previousFontSize = root.style.fontSize;
    root.style.fontSize = `${16 * scale}px`;
    stack.defer(() => {
      root.style.fontSize = previousFontSize;
    });
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarRowLayout: layout });
    const shortProject = project("web");
    const longName = "a-project-name-long-enough-to-crowd-any-line-it-is-placed-on";
    const remoteId = EnvironmentId.make("remote");
    const remoteLabel = "Studio Mac mini in the back office";
    const longProject = {
      ...project("long"),
      title: longName,
      ...(environments === 2 && { environmentId: remoteId }),
    };
    const environmentId = shortProject.environmentId;
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId, label: "This Mac" },
      ...(environments === 2 ? [{ environmentId: remoteId, label: remoteLabel }] : []),
    ]);
    stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
    const thread = (state: (typeof states)[number]) =>
      makeThreadFixture({
        environmentId: state === "long" ? longProject.environmentId : environmentId,
        id: ThreadId.make(`thread-${state}`),
        projectId: state === "long" ? longProject.id : shortProject.id,
        title:
          state === "long"
            ? "A thread title long enough that it can never fit on one sidebar line at all"
            : `Thread ${state}`,
        branch:
          state === "long"
            ? "feature/a-branch-name-long-enough-to-crowd-the-line-it-sits-on-too"
            : state === "plain"
              ? null
              : "fix/login",
        pinnedAt: state === "pinned" ? "2026-01-01T00:00:00.000Z" : null,
        ...(state === "working" && {
          runtime: {
            status: "running" as const,
            activeRunId: null,
            providerInstanceId: ProviderInstanceId.make("codex"),
            providerName: "Codex",
            lastError: null,
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        }),
        ...(state === "linked" && {
          pullRequests: [
            {
              host: "github.com",
              repository: "pingdotgg/t3code",
              number: 4242,
              url: "https://github.com/pingdotgg/t3code/pull/4242",
              source: "manual" as const,
              linkedAt: "2026-01-01T00:00:00.000Z",
              snapshot: null,
              stack: null,
            },
          ],
          issues: [
            {
              tracker: IssueTrackerKind.make("linear"),
              host: "linear.app",
              scope: "example",
              key: "ABCDE-1234",
              projectId: shortProject.id,
              url: "https://linear.app/example/issue/ABCDE-1234",
              source: "manual" as const,
              linkedAt: "2026-01-01T00:00:00.000Z",
              displayKey: "ABCDE-1234",
              title: "Login redirect loops",
            },
          ],
        }),
      });
    vi.mocked(useThreadRunningTerminalIds).mockImplementation(({ threadId }) =>
      threadId === ThreadId.make("thread-linked") ? RUNNING_TERMINALS : [],
    );
    stack.defer(() => vi.mocked(useThreadRunningTerminalIds).mockRestore());
    // A server config is what lets rows show linked pull requests and issues.
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([environmentId, remoteId]));
    vi.mocked(useProjects).mockReturnValue([shortProject, longProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(states.map(thread));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId, projectId: shortProject.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });
    await using screen = await render(
      <SidebarProvider>
        {/* The app sidebar's width, so crowded lines have to fit it. */}
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );
    const working = screen.getByRole("button", { name: "Working 1" });
    if (working.element().getAttribute("aria-expanded") !== "true") await userEvent.click(working);
    for (const state of states) {
      await expect.element(screen.getByText(thread(state).title).first()).toBeVisible();
    }
    if (!("hidden" in layout && layout.hidden.includes("pullRequest"))) {
      await expect.element(screen.getByRole("link", { name: /PR #4242/ })).toBeInTheDocument();
    }
    for (const [index, state] of states.entries()) {
      const item = screen.container.querySelector<HTMLElement>(
        `[data-thread-item$="thread-${state}"]`,
      )!;
      const card = item.querySelector<HTMLElement>("[data-testid=sidebar-row-card] > div")!;
      const reserved =
        Number.parseFloat(getComputedStyle(item).containIntrinsicSize.replace("auto ", "")) / scale;
      expect(Math.round(item.getBoundingClientRect().height / scale), state).toBe(heights[index]);
      expect(reserved + 4, `${state} reserved`).toBe(
        ("reserved" in row ? row.reserved : heights)[index],
      );
      expect(overflowingParts(card), state).toEqual([]);
      const issueKey = card.querySelector<HTMLElement>(
        '[aria-label^="Issue ABCDE-1234"] span > span',
      );
      if (issueKey) {
        const button = issueKey.closest("button")!;
        const siblings = [...button.parentElement!.children].filter((child) => child !== button);
        // Past its old 64px cap (78px with the icon) the key takes only room the line's other
        // text leaves over.
        const grown = button.getBoundingClientRect().width / scale - 78;
        const clippedText = siblings.filter(
          (child) =>
            child.classList.contains("basis-0") &&
            [child, ...child.querySelectorAll("*")].some(
              (node) => node.scrollWidth > node.clientWidth,
            ),
        );
        if (clippedText.length > 0)
          expect(grown, `${state}: issue key took a label's room`).toBeLessThan(1.5);
        // And it is clipped only when it got at least the spacers' share of that room.
        if (issueKey.scrollWidth > issueKey.clientWidth) {
          const freeRoom = siblings
            .filter((child) => child.classList.contains("flex-1"))
            .reduce((sum, child) => sum + child.getBoundingClientRect().width / scale, 0);
          expect(freeRoom, `${state}: issue key clipped beside free room`).toBeLessThanOrEqual(
            Math.max(grown, 0) + 1,
          );
        }
      }
      if ("top" in layout && layout.top.at(-1) === "time") {
        const inlineTime = card.querySelector(":scope > div:first-child > .tabular-nums");
        expect(inlineTime, `${state}: time outside the status slot`).toBeNull();
      }
      if (state === "working") {
        // The status takes the time's place: on its line, or the top line when the time is hidden.
        const timeLine =
          (["middle", "bottom"] as const).find(
            (line) =>
              line in layout && (layout as Record<string, string[]>)[line]!.includes("time"),
          ) ?? "top";
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        let working: Node | null = null;
        while (working === null && walker.nextNode()) {
          if (walker.currentNode.textContent === "Working") working = walker.currentNode;
        }
        const lines = [...card.children];
        const statusLine = lines.findIndex((line) => line.contains(working));
        expect(statusLine, "working: line holding the status").toBe(
          timeLine === "top" ? 0 : timeLine === "bottom" ? lines.length - 1 : 1,
        );
      }
      // The environment shows wherever the layout places it, as on main, even with one machine.
      const resolved = resolveSidebarRowLayout(layout);
      const placesEnvironment = (["top", "middle", "bottom"] as const).some((line) =>
        resolved[line].some((token) => token.id === "environment"),
      );
      const environmentLabel = state === "long" && environments === 2 ? remoteLabel : "This Mac";
      const showsEnvironment =
        card.querySelector(`[aria-label="${environmentLabel}"]`) !== null ||
        card.textContent?.includes(environmentLabel) === true;
      expect(showsEnvironment, `${state}: environment shown`).toBe(placesEnvironment);
      const title = screen.getByText(thread(state).title, { exact: true }).first().element();
      expect(title.getBoundingClientRect().width, state).toBeGreaterThan(0);
      // Hover swaps the status label for the row's controls.
      await userEvent.hover(card);
      expect(overflowingParts(card), `${state} hovered`).toEqual([]);
    }
  });

  it("shows the running subagents badge on a Working thread with no pending background tasks", async () => {
    await using _viewport = await useDesktopViewport();
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    const proj = project("t3code");
    const workingWithSubagents = makeThreadFixture({
      environmentId: proj.environmentId,
      id: ThreadId.make("thread-working-subagents"),
      projectId: proj.id,
      title: "J: Three-Tier Telemetry Privacy Audit",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-active"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-06-20T00:05:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-active"),
        status: "running",
        requestedAt: "2026-06-20T00:00:00.000Z",
        startedAt: "2026-06-20T00:00:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      pendingBackgroundTasks: [],
      runningSubagentCount: 4,
    });
    const workingWithoutSubagents = makeThreadFixture({
      environmentId: proj.environmentId,
      id: ThreadId.make("thread-working-solo"),
      projectId: proj.id,
      title: "Solo working thread",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-solo"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-06-20T00:05:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-solo"),
        status: "running",
        requestedAt: "2026-06-20T00:00:00.000Z",
        startedAt: "2026-06-20T00:00:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      pendingBackgroundTasks: [],
    });

    vi.mocked(useProjects).mockReturnValue([proj]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      workingWithSubagents,
      workingWithoutSubagents,
    ]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: proj.environmentId, projectId: proj.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );

    const workingToggle = screen.getByRole("button", { name: /^Working\s*2$/ });
    if (workingToggle.element().getAttribute("aria-expanded") !== "true") {
      await userEvent.click(workingToggle);
    }

    await expect.element(screen.getByText(workingWithSubagents.title)).toBeVisible();
    await expect.element(screen.getByText(workingWithoutSubagents.title)).toBeVisible();

    const withBadgeRow = screen.container.querySelector<HTMLElement>(
      '[data-thread-item$="thread-working-subagents"]',
    )!;
    const withoutBadgeRow = screen.container.querySelector<HTMLElement>(
      '[data-thread-item$="thread-working-solo"]',
    )!;

    const badge = withBadgeRow.querySelector('[role="img"][aria-label="4 subagents running"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("4");
    expect(withoutBadgeRow.querySelector('[role="img"][aria-label*="subagent"]')).toBeNull();
  });
});

describe("sidebar thread group collapse", () => {
  // regression: #51884 toggling a group in Snoozed collapsed the same group in Active above it
  it("expands a group in Snoozed without collapsing it in Active", async () => {
    using stack = new DisposableStack();
    for (const key of ["t3code:sidebar:collapsed-groups", "t3code:sidebar:snoozed-expanded"]) {
      const previous = window.localStorage.getItem(key);
      stack.defer(() =>
        previous === null
          ? window.localStorage.removeItem(key)
          : window.localStorage.setItem(key, previous),
      );
    }
    window.localStorage.removeItem("t3code:sidebar:collapsed-groups");
    window.localStorage.setItem("t3code:sidebar:snoozed-expanded", "true");

    const proj = project("t3code");
    const group = { id: "shared-group", name: "Shared Group" };
    const thread = (id: string, snoozed: boolean) =>
      makeThreadFixture({
        environmentId: proj.environmentId,
        id: ThreadId.make(id),
        projectId: proj.id,
        title: id,
        group,
        ...(snoozed
          ? { snoozedAt: "2026-01-01T00:00:00.000Z", snoozedUntil: "2099-01-01T00:00:00.000Z" }
          : {}),
      });

    vi.mocked(useProjects).mockReturnValue([proj]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      thread("active-1", false),
      thread("active-2", false),
      thread("snoozed-1", true),
      thread("snoozed-2", true),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([proj.environmentId]));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: proj.environmentId, projectId: proj.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );

    const heading = (section: string) =>
      screen.container.querySelector<HTMLButtonElement>(
        `button[data-sidebar-row="group:${section}:shared-group"]`,
      )!;
    await expect.element(heading("snoozed")).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(heading("snoozed"));
    await expect.element(heading("snoozed")).toHaveAttribute("aria-expanded", "true");
    expect(heading("active").getAttribute("aria-expanded")).toBe("true");

    // A bulk delete must spare selected rows the heading hides.
    const selection = useThreadSelectionStore.getState();
    stack.defer(() => selection.clearSelection());
    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    for (const id of ["active-1", "snoozed-1"]) {
      await userEvent.click(screen.getByText(id, { exact: true }), { modifiers: [modifier] });
    }
    expect(useThreadSelectionStore.getState().selectedThreadKeys.size).toBe(2);
    await userEvent.click(heading("snoozed"));
    await expect.element(heading("snoozed")).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(screen.getByText("active-1", { exact: true }), { button: "right" });
    await expect.element(page.getByText("Delete (1)", { exact: true })).toBeVisible();
    await userEvent.keyboard("{Escape}");
  });
});

describe("sidebar thread group rows", () => {
  // regression: #62559 grouped rows drew the project icon after the layout hid it
  it("hides the project icon on a grouped row when the layout hides it", async () => {
    const previousSettings = getClientSettings();
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarRowLayout: { hidden: ["projectIcon"] },
    });
    await using _restore = {
      [Symbol.asyncDispose]: async () => __setClientSettingsForTests(previousSettings),
    };
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("grouped-thread"),
        title: "Grouped thread",
        group: { id: "icon-group", name: "Icon group" },
      }),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const groupedRow = () =>
      screen.container.querySelector<HTMLElement>('[data-testid="sidebar-row-outline"]');
    await expect.poll(groupedRow).not.toBeNull();

    expect(groupedRow()!.querySelector('[data-slot="project-monogram"]')).toBeNull();
  });
});

describe("sidebar thread hover card", () => {
  it("lays a right-to-left machine name out right to left", async () => {
    using stack = new DisposableStack();
    const activeProject = project("active");
    const machineName = "حاسوب المكتب الرئيسي في الطابق الثاني";
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(activeProject.id, 0)]);
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId: activeProject.environmentId, label: machineName },
    ]);
    stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
    await using screen = await render(
      <SharedTooltipProvider>
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      </SharedTooltipProvider>,
    );

    await userEvent.hover(screen.getByText("Thread 0").first());

    const cardLine = () =>
      Array.from(document.querySelectorAll('[data-slot="tooltip-popup"] .truncate')).find(
        (element) => element.textContent === machineName,
      );
    await expect.poll(() => cardLine()?.getAttribute("dir")).toBe("rtl");
  });
});

describe("sidebar thread project name", () => {
  // regression: #57096 a thread in a repository's subfolder project showed the repository's name
  it("names a subfolder project, not its repository group, on the thread row", async () => {
    const repositoryIdentity = {
      canonicalKey: "github.com/example-org/demo-repo",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/example-org/demo-repo.git",
      },
      provider: SourceControlProviderKind.make("github"),
      owner: "example-org",
      name: "demo-repo",
      displayName: "example-org/demo-repo",
      rootPath: "/projects/demo-repo",
    };
    const root = {
      ...project("demo-repo"),
      workspaceRoot: "/projects/demo-repo",
      repositoryIdentity,
    };
    const storefront = {
      ...project("storefront"),
      workspaceRoot: "/projects/demo-repo/apps/storefront",
      repositoryIdentity,
    };
    vi.mocked(useProjects).mockReturnValue([root, storefront]);
    vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(storefront.id, 0)]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await expect.element(screen.getByText("Thread 0").first()).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Thread 0, storefront" }))
      .toBeInTheDocument();
  });
});
