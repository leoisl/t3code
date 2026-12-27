import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { pastedSecretReference } from "@t3tools/client-runtime/secret-request";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import { createModelSelection } from "@t3tools/shared/model";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { draftFanoutSelectionsAtom } from "../components/chat/chatViewSend";
import {
  addPreparingComposerImages,
  cancelPreparingComposerImages,
} from "../components/chat/preparingComposerImages";
import { composerTargetKey, DraftId, useComposerDraftStore } from "../composerDraftStore";
import { getClientSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useSidebarProfileStore } from "../sidebarProfile";
import { moveUntouchedDraftToProfile, showDraftInProfile } from "./draftFollowsProfile";
import { readPendingWorkspaceDefault } from "./draftWorkspaceDefaults";
import { startFollowingWorkspaceDefaults } from "./followWorkspaceDefaults";
import { moveDraftToProject } from "./moveDraftToProject";

const destinationWorkspace = vi.hoisted(() => ({
  read: null as Promise<{ envMode?: "local" | "worktree" }> | null,
}));
const voiceInput = vi.hoisted(() => ({ ownerKey: null as string | null }));
const pendingKeys = vi.hoisted(() => ({ ownerKey: null as string | null }));
vi.mock("../components/chat/pendingKeys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../components/chat/pendingKeys")>()),
  hasPendingKeys: (ownerKey: string) => pendingKeys.ownerKey === ownerKey,
}));
vi.mock("../speech/voiceInputSession", () => ({
  hasActiveVoiceInput: (ownerKey: string) => voiceInput.ownerKey === ownerKey,
}));
const machines = vi.hoisted(
  () => new Map<string, { providers: ServerProvider[]; settings: ServerSettings }>(),
);
vi.mock("../state/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/server")>()),
  environmentServerConfigsAtom: (await import("effect/reactivity/Atom")).make(() => machines),
}));
vi.mock("../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/environments")>()),
  readEnvironment: (id: string) => ({ serverConfig: machines.get(id) ?? null }),
  readEnvironmentProviders: (id: string) => machines.get(id)?.providers,
}));
vi.mock("./retargetDraftWorkspace", () => ({
  retargetDraftWorkspace: () => destinationWorkspace.read ?? Promise.resolve({}),
}));

const environmentId = EnvironmentId.make("environment-local");
const draftId = DraftId.make("draft-1");

function makeProject(name: string): EnvironmentProject {
  return {
    id: ProjectId.make(name),
    environmentId,
    title: name,
    workspaceRoot: `/work/${name}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    scripts: [],
  };
}

function makeAccount(instanceId: string, displayName: string, usedPercent = 0): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(instanceId.split("_")[0]!),
    displayName,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-03-01T00:00:00.000Z",
    models: [{ slug: "model", name: "Model", isCustom: false, capabilities: {} }],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-03-01T00:00:00.000Z",
      windows: [{ id: "seven_day", kind: "weekly", label: "Weekly", usedPercent }],
    },
  };
}

function makeMachine(providers: ServerProvider[], settings: Partial<ServerSettings> = {}) {
  const providerInstances = Object.fromEntries(
    providers.map(({ instanceId, driver }) => [instanceId, { driver }]),
  );
  return { providers, settings: { ...DEFAULT_SERVER_SETTINGS, providerInstances, ...settings } };
}

const current = makeProject("current");
const added = makeProject("added");
const currentRef = scopeProjectRef(environmentId, current.id);
const addedRef = scopeProjectRef(environmentId, added.id);

beforeEach(() => {
  destinationWorkspace.read = null;
  voiceInput.ownerKey = null;
  pendingKeys.ownerKey = null;
  machines.clear();
  useSidebarProfileStore.setState({ profile: "all" });
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
  });
  useComposerDraftStore.getState().setProjectDraftThreadId(currentRef, draftId);
});

describe("moveDraftToProject", () => {
  it("moves a draft the user wrote in, leaving no draft behind in its old project", () => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(draftId, "Plan the next project");

    expect(moveDraftToProject(draftId, added)).toBe(true);

    expect(store.getDraftSessionByProjectRef(addedRef)?.draftId).toBe(draftId);
    expect(store.getDraftSessionByProjectRef(currentRef)).toBeNull();
    expect(store.getComposerDraft(draftId)?.prompt).toBe("Plan the next project");
  });

  it("keeps what the user wrote on its account's side, also in All projects", () => {
    const [work, home] = ["codex", "claudeAgent"].map((instanceId) =>
      createModelSelection(ProviderInstanceId.make(instanceId), "model"),
    );
    machines.set(
      environmentId,
      makeMachine([makeAccount("codex", "Codex"), makeAccount("claudeAgent", "Personal Claude")]),
    );
    const store = useComposerDraftStore.getState();
    store.setStickyModelSelection(work!);
    store.setModelSelection(draftId, home!);
    store.setPrompt(draftId, "Something private");

    moveDraftToProject(draftId, added);

    expect(store.getComposerDraft(draftId)?.activeProvider).toBe("claudeAgent");
  });

  it("moves a draft holding only pasted keys that are not saved yet", () => {
    const store = useComposerDraftStore.getState();
    pendingKeys.ownerKey = composerTargetKey(draftId);

    expect(moveDraftToProject(draftId, added)).toBe(true);
    expect(store.getDraftSessionByProjectRef(addedRef)?.draftId).toBe(draftId);
  });

  it("moves a draft holding only an image that is still preparing", () => {
    const store = useComposerDraftStore.getState();
    const destinationDraftId = DraftId.make("draft-2");
    store.setLogicalProjectDraftThreadId(
      deriveLogicalProjectKeyFromSettings(
        added,
        selectProjectGroupingSettings(getClientSettings()),
      ),
      addedRef,
      destinationDraftId,
    );
    const file = new File(["image"], "screenshot.png", { type: "image/png" });
    const targetKeys = [composerTargetKey(draftId), composerTargetKey(destinationDraftId)];
    for (const [index, targetKey] of targetKeys.entries()) {
      addPreparingComposerImages(targetKey, [
        { id: `prep-${index}`, name: file.name, file, hidden: false },
      ]);
    }
    try {
      expect(moveDraftToProject(draftId, added)).toBe(true);
      expect(store.getDraftSessionByProjectRef(addedRef)?.draftId).toBe(draftId);
      expect(store.getDraftSessionByProjectRef(currentRef)).toBeNull();
      // The destination's own draft is displaced, but its pending image keeps it alive.
      expect(store.getDraftSession(destinationDraftId)).not.toBeNull();
    } finally {
      for (const targetKey of targetKeys) cancelPreparingComposerImages(targetKey);
    }
  });

  it("keeps a saved key on its machine while allowing another local project", () => {
    const store = useComposerDraftStore.getState();
    const prompt = pastedSecretReference("API_KEY", `/state/secrets/files/${"a".repeat(32)}`);
    store.setPrompt(draftId, prompt);
    const remote = { ...added, environmentId: EnvironmentId.make("environment-remote") };

    expect(moveDraftToProject(draftId, remote)).toBe(false);
    expect(store.getDraftSessionByProjectRef(currentRef)?.draftId).toBe(draftId);
    expect(moveDraftToProject(draftId, added)).toBe(true);
    expect(store.getComposerDraft(draftId)?.prompt).toBe(prompt);
  });

  it("keeps the draft's multiple-model selections when the project is on another machine", () => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(draftId, "Plan the next project");
    const threadId = store.getDraftSession(draftId)!.threadId;
    const remote = { ...added, environmentId: EnvironmentId.make("environment-remote") };
    const selectionsOn = (id: EnvironmentId) =>
      draftFanoutSelectionsAtom(scopedThreadKey(scopeThreadRef(id, threadId)));
    const selections = ["model-a", "model-b"].map((model) =>
      createModelSelection(ProviderInstanceId.make("codex"), model),
    );
    appAtomRegistry.set(selectionsOn(remote.environmentId), null);
    appAtomRegistry.set(selectionsOn(environmentId), selections);

    moveDraftToProject(draftId, remote);

    expect(store.getDraftSession(draftId)?.environmentId).toBe(remote.environmentId);
    expect(appAtomRegistry.get(selectionsOn(remote.environmentId))).toEqual(selections);
  });

  it.each([
    { account: "a seeded", explicit: false },
    { account: "a hand-picked", explicit: true },
  ])("keeps $account account's profile where its id is another account", ({ explicit }) => {
    const store = useComposerDraftStore.getState();
    const remote = { ...added, environmentId: EnvironmentId.make("environment-remote") };
    const codex = makeAccount("codex", "Codex");
    machines
      .set(environmentId, makeMachine([codex, makeAccount("claudeAgent", "Personal Claude")]))
      .set(
        remote.environmentId,
        makeMachine([
          codex,
          makeAccount("claudeAgent", "Claude"),
          makeAccount("claudeAgent_me", "Personal Claude"),
        ]),
      );
    useSidebarProfileStore.setState({ profile: "personal" });
    store.setPrompt(draftId, "Plan my holiday");
    store.setModelSelection(
      draftId,
      createModelSelection(ProviderInstanceId.make("claudeAgent"), "model"),
      { explicit },
    );

    moveDraftToProject(draftId, remote);

    expect(store.getComposerDraft(draftId)?.activeProvider).toBe("claudeAgent_me");
  });

  it("applies the destination's workspace default, which a send waits for", async () => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(draftId, "Plan the next project");
    store.setDraftThreadContext(draftId, { envMode: "local" });
    const read = Promise.withResolvers<{ envMode?: "local" | "worktree" }>();
    destinationWorkspace.read = read.promise;

    moveDraftToProject(draftId, added);
    const sendWaits = readPendingWorkspaceDefault(draftId);
    expect(sendWaits).not.toBeNull();

    read.resolve({ envMode: "worktree" });
    await sendWaits;
    expect(store.getDraftSession(draftId)?.envMode).toBe("worktree");
  });
});

describe("moveUntouchedDraftToProfile", () => {
  it.each([
    { account: "a shared default of the profile", usedPercent: 40, expected: "claudeAgent_me" },
    { account: "the fallback of an exhausted one", usedPercent: 100, expected: "codex" },
  ])("moves it to $account", ({ usedPercent, expected }) => {
    const [codex, claude] = ["codex", "claudeAgent_me"].map((instanceId) =>
      createModelSelection(ProviderInstanceId.make(instanceId), "model"),
    );
    machines.set(
      environmentId,
      makeMachine(
        [
          makeAccount("codex", "Codex"),
          makeAccount("claudeAgent", "Personal Claude"),
          makeAccount("claudeAgent_me", "Personal Claude 2", usedPercent),
        ],
        { defaultModelSelection: claude!, fallbackModelSelection: codex! },
      ),
    );
    const store = useComposerDraftStore.getState();
    store.setModelSelection(draftId, codex!);
    useSidebarProfileStore.setState({ profile: "personal" });

    moveUntouchedDraftToProfile(draftId);

    expect(store.getComposerDraft(draftId)?.activeProvider).toBe(expected);
  });
});

describe("showDraftInProfile", () => {
  const [work, home] = ["codex", "claudeAgent"].map((instanceId) =>
    createModelSelection(ProviderInstanceId.make(instanceId), "model"),
  );
  const show = (profile: "work" | "personal") => {
    useSidebarProfileStore.setState({ profile });
    showDraftInProfile(draftId, profile);
  };

  it.each([
    { what: "goes along without text", picked: work!, text: "", next: "personal", ends: home! },
    { what: "stays with text", picked: work!, text: "Hi", next: "personal", ends: work! },
    { what: "stays in the same profile", picked: home!, text: "", next: "work", ends: home! },
  ] as const)("a model picked by hand in Work $what", ({ picked, text, next, ends }) => {
    machines.set(
      environmentId,
      makeMachine([makeAccount("codex", "Codex"), makeAccount("claudeAgent", "Personal Claude")]),
    );
    const store = useComposerDraftStore.getState();
    const several = draftFanoutSelectionsAtom(
      scopedThreadKey(scopeThreadRef(environmentId, store.getDraftSession(draftId)!.threadId)),
    );
    show("work");
    store.setModelSelection(draftId, picked, { explicit: true });
    appAtomRegistry.set(several, [picked, picked]);
    store.setPrompt(draftId, text);

    show(next);

    expect(store.getComposerDraft(draftId)?.activeProvider).toBe(ends.instanceId);
    expect(appAtomRegistry.get(several)).toEqual(ends === picked ? [picked, picked] : null);
  });
});

it("moves only drafts without their own workspace onto a changed default", async () => {
  const subscribe = vi.spyOn(appAtomRegistry, "subscribe");
  const stopFollowing = startFollowingWorkspaceDefaults();
  const publish = subscribe.mock.lastCall![1] as (environments: unknown) => void;
  subscribe.mockRestore();
  stopFollowing();
  const store = useComposerDraftStore.getState();
  const open = (
    name: string,
    projectRef = scopeProjectRef(environmentId, ProjectId.make(name)),
  ) => {
    const id = DraftId.make(name);
    store.setLogicalProjectDraftThreadId(name, projectRef, id, { envMode: "local" });
    return id;
  };
  const untouched = open("untouched");
  const picked = open("picked");
  store.setDraftThreadContext(picked, { workspaceExplicit: true });
  const pullRequest = open("pull-request");
  store.setDraftThreadContext(pullRequest, {
    checkoutPullRequest: { url: "https://github.com/acme/app/pull/1", branch: "fix" },
  });
  const ownSetting = open("own-setting");
  const otherMachine = open(
    "other-machine",
    scopeProjectRef(EnvironmentId.make("environment-remote"), added.id),
  );
  const settings: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    defaultThreadEnvMode: "local",
    projectSettingsOverrides: {
      [ProjectId.make("own-setting")]: { defaultThreadEnvMode: "local" },
    },
  };
  const environments = (localSettings: ServerSettings) =>
    new Map([
      [environmentId, { serverConfig: { settings: localSettings } }],
      [EnvironmentId.make("environment-remote"), { serverConfig: { settings } }],
    ]);
  destinationWorkspace.read = Promise.resolve({ envMode: "worktree" });

  publish(environments(settings));
  expect(readPendingWorkspaceDefault(untouched)).toBeNull();
  publish(environments({ ...settings, defaultThreadEnvMode: "worktree" }));
  await readPendingWorkspaceDefault(untouched);

  const envModes = [untouched, picked, pullRequest, ownSetting, otherMachine].map(
    (id) => store.getDraftSession(id)?.envMode,
  );
  expect(envModes).toEqual(["worktree", "local", "local", "local", "local"]);

  publish(environments({ ...settings, defaultThreadEnvMode: null }));
  const sentIn = readPendingWorkspaceDefault(untouched)?.then(
    () => store.getDraftSession(untouched)?.envMode,
  );
  const newest = Promise.withResolvers<{ envMode?: "local" | "worktree" }>();
  destinationWorkspace.read = newest.promise;
  publish(environments(settings));
  vi.useFakeTimers();
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
  newest.resolve({ envMode: "local" });
  expect(await sentIn).toBe("local");
});
