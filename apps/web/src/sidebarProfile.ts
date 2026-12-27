import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  resolveProviderInstanceProfile,
  type ProviderInstanceProfile,
} from "@t3tools/client-runtime/state/provider-instance-display";
import { create } from "zustand";

export type SidebarProfile = "all" | ProviderInstanceProfile;

export const SIDEBAR_PROFILES: ReadonlyArray<SidebarProfile> = ["all", "work", "personal"];

// Its own key: the bundled frontend rewrites the shared UI state without fields it does not know.
const SIDEBAR_PROFILE_KEY = "t3code:sidebar-profile:v1";

type ProviderNamesByEnvironment = ReadonlyMap<
  string,
  ReadonlyMap<string, { readonly displayName: string }>
>;

export function resolveSidebarProfile(
  providers: ProviderNamesByEnvironment,
  environmentId: string,
  instanceId: string,
): ProviderInstanceProfile {
  return resolveProviderInstanceProfile(
    instanceId,
    providers.get(environmentId)?.get(instanceId)?.displayName,
  );
}

/** Follows the account the thread's row shows, so handing a thread off moves it. */
export function resolveThreadSidebarProfile(
  providers: ProviderNamesByEnvironment,
  thread: Pick<EnvironmentThreadShell, "environmentId" | "runtime" | "modelSelection">,
): ProviderInstanceProfile {
  return resolveSidebarProfile(
    providers,
    thread.environmentId,
    thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId,
  );
}

// Each window keeps its own profile across reloads. The shared copy seeds new windows and app
// launches, where sessionStorage starts empty.
function readStoredProfile(): SidebarProfile {
  try {
    const stored =
      window.sessionStorage.getItem(SIDEBAR_PROFILE_KEY) ??
      window.localStorage.getItem(SIDEBAR_PROFILE_KEY);
    const profile = SIDEBAR_PROFILES.find((candidate) => candidate === stored) ?? "all";
    window.sessionStorage.setItem(SIDEBAR_PROFILE_KEY, profile);
    return profile;
  } catch {
    return "all";
  }
}

export const useSidebarProfileStore = create<{
  readonly profile: SidebarProfile;
  readonly setProfile: (profile: SidebarProfile) => void;
}>((set) => ({
  profile: readStoredProfile(),
  setProfile: (profile) => {
    try {
      window.sessionStorage.setItem(SIDEBAR_PROFILE_KEY, profile);
      window.localStorage.setItem(SIDEBAR_PROFILE_KEY, profile);
    } catch {}
    set({ profile });
  },
}));

// The sidebar's own pick also drops its project filter and lets go of the open thread.
let sidebarSelect: ((profile: SidebarProfile) => void) | null = null;

export function setSidebarProfileSelect(select: (profile: SidebarProfile) => void): () => void {
  sidebarSelect = select;
  return () => {
    if (sidebarSelect === select) sidebarSelect = null;
  };
}

/** Picks a profile from outside the sidebar, which Settings unmounts. */
export function selectSidebarProfile(profile: SidebarProfile): void {
  (sidebarSelect ?? useSidebarProfileStore.getState().setProfile)(profile);
}
