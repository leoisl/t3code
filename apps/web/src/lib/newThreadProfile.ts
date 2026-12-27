import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  resolveProviderInstanceProfile,
  type ProviderInstanceProfile,
} from "@t3tools/client-runtime/state/provider-instance-display";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "../composerDraftStore";
import {
  getDefaultProviderInstanceModel,
  providerInstanceEntriesFor,
  type ProviderInstanceEntry,
  resolveProjectDefaultProviderModelSelection,
  resolveSelectableProviderInstanceEntry,
} from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  resolveThreadSidebarProfile,
  type SidebarProfile,
  useSidebarProfileStore,
} from "../sidebarProfile";
import { readProject, readVisibleThreadShells } from "../state/entities";
import { environmentServerConfigsAtom } from "../state/server";

/**
 * The model that keeps a new thread in a profile: the one the user last wrote with there, else one
 * of the profile's first account. Null when an account the thread may start on is in the profile
 * already, or when none of the profile's accounts is on.
 */
export function resolveProfileModelSelection(input: {
  readonly profile: ProviderInstanceProfile;
  readonly startsOn: ReadonlyArray<ProviderInstanceId>;
  /** Null until the accounts load. Only their ids tell the profile then. */
  readonly entries: ReadonlyArray<ProviderInstanceEntry> | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  /** The model last picked by hand on each account. */
  readonly pickedModels: Readonly<Partial<Record<ProviderInstanceId, ModelSelection>>>;
}): ModelSelection | null {
  const accounts = input.entries?.filter(
    (entry) =>
      entry.enabled &&
      entry.isAvailable &&
      resolveProviderInstanceProfile(entry.instanceId, entry.displayName) === input.profile,
  );
  const isInProfile = (instanceId: ProviderInstanceId) =>
    accounts
      ? accounts.some((entry) => entry.instanceId === instanceId)
      : resolveProviderInstanceProfile(instanceId, undefined) === input.profile;
  if (input.startsOn.some(isInProfile)) return null;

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
  if (!account) return null;
  const model = getDefaultProviderInstanceModel([account.snapshot], account.instanceId);
  return (
    input.pickedModels[account.instanceId] ??
    (model ? { instanceId: account.instanceId, model } : null)
  );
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
    setsOwnModel:
      project.sources.defaultModelSelection === "project" && defaultModelSelection !== null,
  };
}

/** Whether the sidebar's profile lists the thread, for handlers. */
export function isInSidebarProfile(thread: EnvironmentThreadShell): boolean {
  const { profile } = useSidebarProfileStore.getState();
  if (profile === "all") return true;
  const { environmentId, projectId } = thread;
  const entries = readProjectAccounts(scopeProjectRef(environmentId, projectId))?.entries ?? [];
  const names = new Map(entries.map((entry) => [entry.instanceId as string, entry]));
  return resolveThreadSidebarProfile(new Map([[environmentId, names]]), thread) === profile;
}

/** `resolveProfileModelSelection` for a project. Null in "All projects" and for a project's own default. */
export function readProfileModelSelection(
  profile: SidebarProfile,
  projectRef: ScopedProjectRef,
  startsOn: ReadonlyArray<ProviderInstanceId | null | undefined>,
): ModelSelection | null {
  if (profile === "all") return null;
  const accounts = readProjectAccounts(projectRef);
  if (accounts?.setsOwnModel) return null;
  return resolveProfileModelSelection({
    profile,
    startsOn: startsOn.filter((instanceId) => instanceId != null),
    entries: accounts?.entries ?? null,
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
  /** The account `selection` stands in for. A usage fallback may leave the profile on purpose. */
  exhausted: ProviderInstanceId | undefined,
): ModelSelection | null {
  return (
    readProfileModelSelection(profile, projectRef, [
      selection?.instanceId ?? useComposerDraftStore.getState().stickyActiveProvider,
      exhausted,
    ]) ?? selection
  );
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
  const accounts = readProjectAccounts(scopeProjectRef(session.environmentId, session.projectId));
  const instanceId = draft?.activeProvider ?? accounts?.defaultInstanceId;
  if (!instanceId) return profile;
  return resolveProviderInstanceProfile(
    instanceId,
    accounts?.entries.find((entry) => entry.instanceId === instanceId)?.displayName,
  );
}
