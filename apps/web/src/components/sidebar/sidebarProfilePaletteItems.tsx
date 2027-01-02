import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { msg, type M } from "gt-react";
import { LayersIcon } from "lucide-react";

import { SIDEBAR_PROFILES } from "../../sidebarProfile";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../CommandPalette.logic";
import { selectSidebarProfile, sidebarProfileShortcutLabel } from "./sidebarProfileOptions";
import { PROFILE_LABELS } from "./SidebarProfiles";

export function sidebarProfilePaletteItems(
  keybindings: ResolvedKeybindingsConfig,
  m: M,
): CommandPaletteActionItem[] {
  return SIDEBAR_PROFILES.map((profile) => {
    const shortcutLabel = sidebarProfileShortcutLabel(keybindings, profile);
    return {
      kind: "action",
      value: `action:sidebar-profile:${profile}`,
      searchTerms: ["switch", "profile", "sidebar", profile],
      title: m(msg`Switch to ${{ profile: m(PROFILE_LABELS[profile]) }}`),
      icon: <LayersIcon className={ITEM_ICON_CLASS} />,
      ...(shortcutLabel === null ? {} : { shortcutLabel }),
      run: async () => selectSidebarProfile(profile),
    };
  });
}
