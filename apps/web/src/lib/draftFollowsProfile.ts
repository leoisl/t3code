import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useLayoutEffect } from "react";

import { draftFanoutSelectionsAtom } from "../components/chat/chatViewSend";
import { joinPreparedImagesToDraft } from "../components/chat/preparingComposerImages";
import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "../composerDraftStore";
import type { ProviderInstanceEntry } from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { type SidebarProfile, useSidebarProfileStore } from "../sidebarProfile";
import {
  readProfileModelSelection,
  resolveStoredAccount,
  UNDECIDED_MODELS,
} from "./newThreadProfile";
import { seedDraftModelSelection } from "./seedDraftModelSelection";

function storeAccount(draftId: DraftId, account: ProviderInstanceId) {
  // The text shows this account already, so a send that waits for an image must not take it for an edit.
  joinPreparedImagesToDraft(() =>
    useComposerDraftStore.setState((state) => {
      const draft = state.draftsByThreadKey[draftId];
      if (draft === undefined) return state;
      const stored = { ...draft, activeProvider: account };
      return { draftsByThreadKey: { ...state.draftsByThreadKey, [draftId]: stored } };
    }),
  );
}

/**
 * Keeps an open new thread in the sidebar's profile for as long as it is empty. Once the user begins
 * to write, it stays on its account. If it stores none, that is the one that it shows.
 */
export function keepDraftInProfile(input: {
  readonly draftId: DraftId;
  readonly profile: SidebarProfile;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  /** The account that the draft stores. */
  readonly stored: ProviderInstanceId | null;
  /** The one on the button of the model picker. */
  readonly shown: ProviderInstanceId;
  readonly isBegun: boolean;
}): void {
  const { draftId, entries, isBegun, profile, shown, stored } = input;
  const store = useComposerDraftStore.getState();
  const session = store.getDraftSession(draftId);
  // A sent thread is out of the user's hands. Without any account they may still load.
  if (session === null || session.promotedTo != null || entries.length === 0) return;
  const account = resolveStoredAccount(entries, stored);
  // One that is off comes back, and until then another of its profile stands in for it.
  const isDecided = account !== null && account.isKnown;
  const button = resolveStoredAccount(entries, shown);

  if (isBegun) {
    if (isDecided) return;
    if (button?.canRun) {
      if (account === null || account.profile === button.profile) storeAccount(draftId, shown);
    } else if (account === null && profile !== "all") {
      store.setModelSelection(draftId, UNDECIDED_MODELS[profile]);
    }
    return;
  }

  const projectRef = scopeProjectRef(session.environmentId, session.projectId);
  if (profile === "all") {
    const undecided = Object.values(UNDECIDED_MODELS);
    if (undecided.some(({ instanceId }) => instanceId === stored))
      seedDraftModelSelection(draftId, projectRef, profile);
    // Nothing of its own profile can run it. An empty thread need not wait for that.
    else if (account && button?.canRun && button.profile !== account.profile)
      storeAccount(draftId, shown);
    return;
  }
  const picksAtom = draftFanoutSelectionsAtom(
    scopedThreadKey(scopeThreadRef(session.environmentId, session.threadId)),
  );
  const isElsewhere = (instanceId: ProviderInstanceId) =>
    resolveStoredAccount(entries, instanceId)?.profile !== profile;
  if (appAtomRegistry.get(picksAtom)?.some(({ instanceId }) => isElsewhere(instanceId)))
    appAtomRegistry.set(picksAtom, null);
  if (isDecided && account.profile === profile) return;
  if (readProfileModelSelection(profile, projectRef, stored) !== null)
    seedDraftModelSelection(draftId, projectRef, profile);
}

/** `keepDraftInProfile` for the new thread on screen. Draws nothing. */
export function DraftFollowsProfile(props: {
  readonly draftId: DraftId;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly shown: ProviderInstanceId;
  /** Whether there is a recording, a pasted key or an unfinished image, which no draft stores. */
  readonly holdsMore: boolean;
}): null {
  const { draftId, entries, holdsMore, shown } = props;
  const profile = useSidebarProfileStore((store) => store.profile);
  const stored = useComposerDraftStore(
    (store) => store.getComposerDraft(draftId)?.activeProvider ?? null,
  );
  const hasContent = useComposerDraftStore((store) =>
    composerDraftHasUserContent(store.getComposerDraft(draftId)),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the stored account follows the sidebar, the text, and the accounts that the server reports
  useLayoutEffect(() => {
    const isBegun = hasContent || holdsMore;
    keepDraftInProfile({ draftId, profile, entries, stored, shown, isBegun });
  }, [draftId, entries, hasContent, holdsMore, profile, shown, stored]);
  return null;
}
