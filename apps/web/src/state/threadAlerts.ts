import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { deriveProviderEntriesByEnvironment } from "../providerInstances";
import { resolveThreadSidebarProfile, useSidebarProfileStore } from "../sidebarProfile";
import { environmentPresentations } from "./presentation";
import { createQuietChildren } from "./quietChildren";
import { storedValue } from "./storedValue";
import { mutedThreadsAtom, threadMutedAtom } from "./threadMute";

export const ALERTS_FOLLOW_PROFILE_KEY = "t3code:alerts-follow-profile:v1";
const followsProfileAtom = storedValue(ALERTS_FOLLOW_PROFILE_KEY, true, Schema.Boolean).atom;

const accountNamesAtom = Atom.make((get) => {
  const providers = get(environmentPresentations.providersByEnvironmentAtom);
  return deriveProviderEntriesByEnvironment(
    [...get(environmentPresentations.serverConfigsAtom)].map(
      ([id, config]) => [id, providers.get(id) ?? [], config.settings] as const,
    ),
  );
});

const keyOf = (
  environmentId: EnvironmentId,
  thread: { readonly id: EnvironmentThreadShell["id"] },
) => scopedThreadKey(scopeThreadRef(environmentId, thread.id));

/** The user's rules for alerts, on top of upstream's settings. */
export function createThreadAlerts(registry: AtomRegistry.AtomRegistry) {
  const get = registry.get.bind(registry);
  const children = createQuietChildren(registry);

  /** Whether the user wants to hear of this thread in this window. */
  const allows = (thread: EnvironmentThreadShell): boolean => {
    const { sideChat, parentThreadId } = thread.lineage;
    if (get(threadMutedAtom(keyOf(thread.environmentId, thread)))) return false;
    // A muted thread mutes its side chats, too.
    const owner = sideChat === true && parentThreadId !== null ? { id: parentThreadId } : null;
    if (owner && get(threadMutedAtom(keyOf(thread.environmentId, owner)))) return false;
    const { profile } = useSidebarProfileStore.getState();
    if (profile === "all" || !get(followsProfileAtom)) return true;
    const names = get(accountNamesAtom);
    // Until its account names load, a thread can look like the other profile's.
    return (
      !names.has(thread.environmentId) || resolveThreadSidebarProfile(names, thread) === profile
    );
  };

  return {
    ...children,
    allows,
    /** Looks out for changes. Calls back when an answer of `allows` can have changed. */
    start: (onScope: () => void) => {
      const stops = [
        children.start(),
        registry.subscribe(mutedThreadsAtom, onScope),
        registry.subscribe(followsProfileAtom, onScope),
        useSidebarProfileStore.subscribe(onScope),
      ];
      return () => {
        for (const stop of stops) stop();
      };
    },
  };
}
