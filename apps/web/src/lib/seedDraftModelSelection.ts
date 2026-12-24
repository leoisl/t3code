import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";

import { hasPendingKeys } from "../components/chat/pendingKeys";
import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "../composerDraftStore";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { type SidebarProfile, useSidebarProfileStore } from "../sidebarProfile";
import { readProject } from "../state/entities";
import { readEnvironment, readEnvironmentProviders } from "../state/environments";
import { hasExplicitComposerModelSelection } from "./chatThreadActions";
import { keepModelInProfile, readProfileModelSelection } from "./newThreadProfile";

/** Gives a draft that moved project or machine the model a new thread there would start with. */
export function seedDraftModelSelection(
  draftId: DraftId,
  projectRef: ScopedProjectRef,
  /** The draft's own, from `readDraftProfile`: its text must not end up in the other profile. */
  profile: SidebarProfile,
): void {
  const store = useComposerDraftStore.getState();
  const composer = store.getComposerDraft(draftId);
  if (
    hasExplicitComposerModelSelection(composer) &&
    // On another machine the picked account's id can name an account of the other profile.
    readProfileModelSelection(profile, projectRef, [composer?.activeProvider]) === null
  ) {
    return;
  }
  store.applyStickyState(draftId);
  const project = readProject(projectRef);
  const settings = readEnvironment(projectRef.environmentId)?.serverConfig?.settings;
  const providers = readEnvironmentProviders(projectRef.environmentId) ?? [];
  const defaultSelection = settings
    ? resolveProjectSettings(settings, projectRef.projectId, project ?? undefined).settings
        .defaultModelSelection
    : (project?.defaultModelSelection ?? null);
  const resolution = resolveNewThreadModelSelection({
    defaultSelection:
      defaultSelection ??
      (useComposerDraftStore.getState().stickyActiveProvider !== null || !settings
        ? null
        : resolveProjectDefaultProviderModelSelection(providers, settings, projectRef.projectId)),
    fallbackSelection: settings?.fallbackModelSelection ?? null,
    providers,
    ...(settings ? { settings } : {}),
    projectId: projectRef.projectId,
    now: Date.now(),
  });
  const selection = keepModelInProfile(
    profile,
    projectRef,
    resolution.fallback ? resolution.selection : defaultSelection,
    resolution.fallback?.provider.instanceId,
  );
  if (selection) store.setModelSelection(draftId, selection, { replaceOptions: true });
}

/** Moves an open new thread to the sidebar's profile, unless the user has begun with it. */
export function moveUntouchedDraftToProfile(draftId: DraftId): void {
  const { profile } = useSidebarProfileStore.getState();
  const store = useComposerDraftStore.getState();
  const session = store.getDraftSession(draftId);
  const composer = store.getComposerDraft(draftId);
  if (
    session === null ||
    session.promotedTo != null ||
    hasPendingKeys(draftId) ||
    composerDraftHasUserContent(composer) ||
    hasExplicitComposerModelSelection(composer)
  ) {
    return;
  }
  const projectRef = scopeProjectRef(session.environmentId, session.projectId);
  // Null also when the profile has no account here, and then the thread stays as it is.
  if (readProfileModelSelection(profile, projectRef, [composer?.activeProvider]) === null) return;
  seedDraftModelSelection(draftId, projectRef, profile);
}
