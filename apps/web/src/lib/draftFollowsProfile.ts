import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

import { draftFanoutSelectionsAtom } from "../components/chat/chatViewSend";
import { hasPendingKeys } from "../components/chat/pendingKeys";
import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "../composerDraftStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { type SidebarProfile, useSidebarProfileStore } from "../sidebarProfile";
import { hasExplicitComposerModelSelection } from "./chatThreadActions";
import { readProfileModelSelection } from "./newThreadProfile";
import { seedDraftModelSelection } from "./seedDraftModelSelection";

/** Moves an open new thread to the sidebar's profile, unless the user has begun with it. */
export function moveUntouchedDraftToProfile(
  draftId: DraftId,
  /** Whether models picked by hand go, too. */
  { dropsPicks = false } = {},
): void {
  const { profile } = useSidebarProfileStore.getState();
  const store = useComposerDraftStore.getState();
  const session = store.getDraftSession(draftId);
  const composer = store.getComposerDraft(draftId);
  if (
    session === null ||
    session.promotedTo != null ||
    hasPendingKeys(draftId) ||
    composerDraftHasUserContent(composer) ||
    (!dropsPicks && hasExplicitComposerModelSelection(composer))
  ) {
    return;
  }
  const projectRef = scopeProjectRef(session.environmentId, session.projectId);
  // False also when the profile has no account here, and then the thread stays as it is.
  const isElsewhere = (instanceId: ProviderInstanceId | null | undefined) =>
    readProfileModelSelection(profile, projectRef, [instanceId]) !== null;
  if (dropsPicks) {
    const picksAtom = draftFanoutSelectionsAtom(
      scopedThreadKey(scopeThreadRef(session.environmentId, session.threadId)),
    );
    const picks = appAtomRegistry.get(picksAtom);
    if (picks?.some(({ instanceId }) => isElsewhere(instanceId)))
      appAtomRegistry.set(picksAtom, null);
  }
  if (isElsewhere(composer?.activeProvider)) seedDraftModelSelection(draftId, projectRef, profile);
}

const shownIn = new Map<DraftId, SidebarProfile>();

/**
 * A new thread without text belongs to the profile it is shown in, also when it comes back on
 * screen. A model picked by hand stays while the profile it was picked in does.
 */
export function showDraftInProfile(draftId: DraftId, profile: SidebarProfile): void {
  const before = shownIn.get(draftId);
  shownIn.set(draftId, profile);
  if (before !== profile)
    moveUntouchedDraftToProfile(draftId, { dropsPicks: before !== undefined });
}
