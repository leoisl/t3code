import type { KeybindingShortcut, ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { ProjectIconColor } from "@t3tools/contracts/project";
import { isMacPlatform, parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { formatShortcutLabel, shortcutConflictKey } from "../../keybindings";
import {
  SIDEBAR_PROFILES,
  type SidebarProfile,
  useSidebarProfileStore,
} from "../../sidebarProfile";

// The server knows no command names of ours, so these keys are not in the keybindings file.
// Ctrl+digit jumps to threads outside macOS.
const PROFILE_MODIFIER = isMacPlatform(navigator.platform) ? "ctrl" : "alt";
const PROFILE_SHORTCUTS = SIDEBAR_PROFILES.flatMap((profile, index) => {
  const shortcut = parseKeybindingShortcut(`${PROFILE_MODIFIER}+${index + 1}`);
  return shortcut === null ? [] : [{ profile, shortcut }];
});

/** Leaves out a key that the keybindings already use, in whatever context. */
export function sidebarProfileShortcuts(
  keybindings: ResolvedKeybindingsConfig,
): ReadonlyArray<{ readonly profile: SidebarProfile; readonly shortcut: KeybindingShortcut }> {
  const taken = new Set(keybindings.map((binding) => shortcutConflictKey(binding.shortcut)));
  return PROFILE_SHORTCUTS.filter(({ shortcut }) => !taken.has(shortcutConflictKey(shortcut)));
}

export function sidebarProfileShortcutLabel(
  keybindings: ResolvedKeybindingsConfig,
  profile: SidebarProfile,
): string | null {
  const entry = sidebarProfileShortcuts(keybindings).find((item) => item.profile === profile);
  return entry ? formatShortcutLabel(entry.shortcut) : null;
}

const SidebarProfileColors = Schema.Struct({
  work: Schema.NullOr(ProjectIconColor),
  personal: Schema.NullOr(ProjectIconColor),
});
const DEFAULT_PROFILE_COLORS: typeof SidebarProfileColors.Type = {
  work: "blue",
  personal: "orange",
};

export function useSidebarProfileColors() {
  return useLocalStorage(
    "t3code:sidebar-profile-colors:v1",
    DEFAULT_PROFILE_COLORS,
    SidebarProfileColors,
  );
}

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
