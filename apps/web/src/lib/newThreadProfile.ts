import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  resolveProviderInstanceProfile,
  type ProviderInstanceProfile,
} from "@t3tools/client-runtime/state/provider-instance-profile";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "../composerDraftStore";
import {
  deriveProviderEntriesByEnvironment,
  getDefaultProviderInstanceModel,
  providerInstanceEntriesFor,
  type ProviderInstanceEntry,
  resolveProjectDefaultProviderModelSelection,
  resolveSelectableProviderInstanceEntry,
} from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  resolveSidebarProfile,
  resolveThreadSidebarProfile,
  type SidebarProfile,
  useSidebarProfileStore,
} from "../sidebarProfile";
import { readProject, readVisibleThreadShells } from "../state/entities";
import { environmentServerConfigsAtom } from "../state/server";

const isUsable = (entry: ProviderInstanceEntry) => entry.enabled && entry.isAvailable;
const profileOf = (account: Pick<ServerProvider, "instanceId" | "displayName">) =>
  resolveProviderInstanceProfile(account.instanceId, account.displayName);

/** What a new thread stores while its profile has no account that is on. The ids tell the profile. */
export const UNDECIDED_MODELS: Readonly<Record<ProviderInstanceProfile, ModelSelection>> = {
  work: { instanceId: ProviderInstanceId.make("work_undecided"), model: "undecided" },
  personal: { instanceId: ProviderInstanceId.make("personal_undecided"), model: "undecided" },
};

/** The account that a new thread stores. The id tells the profile of one that is gone, or undecided. */
export function resolveStoredAccount(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  instanceId: ProviderInstanceId | null | undefined,
): {
  readonly profile: ProviderInstanceProfile;
  readonly canRun: boolean;
  /** Whether the account is there, on or off. */
  readonly isKnown: boolean;
} | null {
  if (instanceId == null) return null;
  const entry = entries.find((candidate) => candidate.instanceId === instanceId);
  return entry
    ? { profile: profileOf(entry), canRun: isUsable(entry), isKnown: true }
    : { profile: profileOf({ instanceId }), canRun: false, isKnown: false };
}

/** The profile that decides what a thread offers. One that has started offers every account. */
export const useOfferedProfile = (isNewThread: boolean): SidebarProfile =>
  useSidebarProfileStore((store) => (isNewThread ? store.profile : "all"));

/**
 * The accounts that a new thread offers, and those that can run it. The one it stores runs it, also
 * while the sidebar is in the other profile. While that one is off, another of its profile stands in
 * for it, but never one of the other profile: the thread has to wait then, or the user picks one.
 */
export function resolveNewThreadAccounts(input: {
  readonly profile: SidebarProfile;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly stored: ProviderInstanceId | null;
}): {
  readonly offered: ReadonlyArray<ProviderInstanceEntry>;
  readonly runnable: ReadonlyArray<ProviderInstanceEntry>;
  /** The profile, when it has no account here that is on. */
  readonly missingProfile: ProviderInstanceProfile | null;
  /** The profile of the stored account, when the thread waits for it and shows one it could change to. */
  readonly awaitedProfile: ProviderInstanceProfile | null;
} {
  const { entries, profile, stored } = input;
  const accountsOf = (owner: SidebarProfile) =>
    owner === "all" ? entries : entries.filter((entry) => profileOf(entry) === owner);
  const offered = accountsOf(profile);
  // Without any account at all they may still load, and the message box says the rest.
  const hasAccounts = entries.some(isUsable);
  if (profile !== "all" && hasAccounts && !offered.some(isUsable))
    return { offered, runnable: [], missingProfile: profile, awaitedProfile: null };
  const account = resolveStoredAccount(entries, stored);
  const own = accountsOf(account?.profile ?? profile);
  if (account?.canRun || resolveSelectableProviderInstanceEntry(own, undefined))
    return { offered, runnable: own, missingProfile: null, awaitedProfile: null };
  const awaitedProfile =
    hasAccounts && account && account.profile !== profile ? account.profile : null;
  return { offered, runnable: offered, missingProfile: null, awaitedProfile };
}

/** The accounts that a new thread offers in the sidebar's profile, for handlers. */
export function offeredInSidebarProfile(
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ServerProvider> {
  const { profile } = useSidebarProfileStore.getState();
  return profile === "all"
    ? providers
    : providers.filter((provider) => profileOf(provider) === profile);
}

/**
 * The model that keeps a new thread in a profile: the one the user last wrote with there, else one
 * of the profile's first account, and an undecided one while none of them is on. Null when the
 * account it starts on is in the profile already.
 */
export function resolveProfileModelSelection(input: {
  readonly profile: ProviderInstanceProfile;
  readonly startsOn: ProviderInstanceId | null | undefined;
  /** Null until the accounts load. Only their ids tell the profile then. */
  readonly entries: ReadonlyArray<ProviderInstanceEntry> | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  /** The model last picked by hand on each account. */
  readonly pickedModels: Readonly<Partial<Record<ProviderInstanceId, ModelSelection>>>;
}): ModelSelection | null {
  const { profile, startsOn } = input;
  const accounts = input.entries?.filter(
    (entry) => isUsable(entry) && profileOf(entry) === profile,
  );
  const isInProfile = (instanceId: ProviderInstanceId) =>
    accounts
      ? accounts.some((entry) => entry.instanceId === instanceId)
      : resolveProviderInstanceProfile(instanceId, undefined) === profile;
  if (startsOn != null && isInProfile(startsOn)) return null;

  const [lastUsed] = sortThreads(
    input.threads.filter(
      (thread) =>
        // Agents start threads too, on models the user did not choose.
        thread.latestUserAuthoredMessageAt !== null &&
        isInProfile(thread.modelSelection.instanceId),
    ),
    "updated_at",
  );
  if (lastUsed) return lastUsed.modelSelection;

  const account =
    accounts && (resolveSelectableProviderInstanceEntry(accounts, undefined) ?? accounts[0]);
  if (account) {
    const picked = input.pickedModels[account.instanceId];
    if (picked) return picked;
    const model = getDefaultProviderInstanceModel([account.snapshot], account.instanceId);
    if (model) return { instanceId: account.instanceId, model };
  }
  const isOwn = resolveStoredAccount(input.entries ?? [], startsOn)?.profile === profile;
  return isOwn ? null : UNDECIDED_MODELS[profile];
}

function readProjectAccounts(projectRef: ScopedProjectRef) {
  const { environmentId, projectId } = projectRef;
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
  if (config === undefined) return null;
  const { providers, settings } = config;
  const project = resolveProjectSettings(settings, projectId, readProject(projectRef));
  const { defaultModelSelection } = project.settings;
  return {
    entries: providerInstanceEntriesFor(providers, settings, projectId),
    /** What the composer shows for a thread that stores no account. */
    defaultInstanceId: (
      defaultModelSelection ??
      resolveProjectDefaultProviderModelSelection(providers, settings, projectId)
    )?.instanceId,
  };
}

/** The accounts of a machine, as the sidebar's rows name them. */
function readAccounts(environmentId: EnvironmentId) {
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
  return deriveProviderEntriesByEnvironment([[environmentId, config?.providers ?? []]]);
}

/** Whether the sidebar's profile lists the thread, for handlers. */
export function isInSidebarProfile(thread: EnvironmentThreadShell): boolean {
  const { profile } = useSidebarProfileStore.getState();
  return (
    profile === "all" ||
    resolveThreadSidebarProfile(readAccounts(thread.environmentId), thread) === profile
  );
}

/** `resolveProfileModelSelection` for a project. Null in "All projects". */
export function readProfileModelSelection(
  profile: SidebarProfile,
  projectRef: ScopedProjectRef,
  startsOn: ProviderInstanceId | null | undefined,
): ModelSelection | null {
  if (profile === "all") return null;
  return resolveProfileModelSelection({
    profile,
    startsOn,
    entries: readProjectAccounts(projectRef)?.entries ?? null,
    // Only read when the thread has to change its account, which is rare.
    get threads() {
      return readVisibleThreadShells().filter(
        (thread) => thread.environmentId === projectRef.environmentId,
      );
    },
    pickedModels: useComposerDraftStore.getState().stickyModelSelectionByProvider,
  });
}

/** The model a new thread is about to start with, or the one that keeps it in `profile`. */
export function keepModelInProfile(
  profile: SidebarProfile,
  projectRef: ScopedProjectRef,
  selection: ModelSelection | null,
): ModelSelection | null {
  const startsOn = selection?.instanceId ?? useComposerDraftStore.getState().stickyActiveProvider;
  return readProfileModelSelection(profile, projectRef, startsOn) ?? selection;
}

/**
 * The profile an unsent thread is in. Once the user has begun with it, the sidebar may be elsewhere.
 * Read it before the thread moves: its account id can name another account on the next machine.
 */
export function readDraftProfile(draftId: DraftId): SidebarProfile {
  const { profile } = useSidebarProfileStore.getState();
  const store = useComposerDraftStore.getState();
  const session = store.getDraftSession(draftId);
  if (session === null) return profile;
  const draft = store.getComposerDraft(draftId);
  // In "All projects", only what the user typed ties a thread to its account.
  if (profile === "all" && !composerDraftHasUserContent(draft)) return profile;
  const { environmentId, projectId } = session;
  const instanceId =
    draft?.activeProvider ??
    readProjectAccounts(scopeProjectRef(environmentId, projectId))?.defaultInstanceId;
  return instanceId
    ? resolveSidebarProfile(readAccounts(environmentId), environmentId, instanceId)
    : profile;
}

/** Tells whether a draft would stay in its account's profile with an account of another machine. */
export function useStaysInProfile(input: {
  readonly draft: { readonly environmentId: EnvironmentId } | null | undefined;
  readonly instanceId: ProviderInstanceId | null;
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
}): (environmentId: EnvironmentId, instanceId: ProviderInstanceId) => boolean {
  const { draft, instanceId, providersByEnvironment } = input;
  const isAll = useSidebarProfileStore((store) => store.profile === "all");
  const accounts = deriveProviderEntriesByEnvironment(providersByEnvironment);
  const draftProfile =
    !isAll && draft && instanceId && accounts.get(draft.environmentId)?.has(instanceId)
      ? resolveSidebarProfile(accounts, draft.environmentId, instanceId)
      : null;
  return (environmentId, account) =>
    draftProfile === null ||
    resolveSidebarProfile(accounts, environmentId, account) === draftProfile;
}
