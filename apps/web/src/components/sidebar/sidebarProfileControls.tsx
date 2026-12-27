import { useAtomValue } from "@effect/atom-react";
import type { ProjectIconColor } from "@t3tools/contracts/project";
import { matchesKeybindingShortcut } from "@t3tools/shared/keybindings";
import { useGT, useMessages } from "gt-react";
import { useState, type MouseEvent } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { useStableCallback } from "../../hooks/useStableCallback";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { readLocalApi } from "../../localApi";
import { PROJECT_ICON_COLORS } from "../../projectIconColors";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  blockConfirmationShortcut,
  hasCommandForKeyDown,
  registerCommands,
} from "../../shortcuts/dispatcher";
import {
  SIDEBAR_PROFILES,
  type SidebarProfile,
  useSidebarProfileStore,
} from "../../sidebarProfile";
import { primaryServerKeybindingsAtom } from "../../state/server";
import {
  setSidebarProfileSelect,
  sidebarProfileShortcutLabel,
  sidebarProfileShortcuts,
  useSidebarProfileColors,
} from "./sidebarProfileOptions";
import { trackSidebarProfileSwipes } from "./sidebarProfileSwipe";

const PROFILE_COLOR_CHOICES = PROJECT_ICON_COLORS.filter(({ value }) =>
  ["red", "orange", "yellow", "green", "teal", "blue", "violet", "pink"].includes(value),
);

const SLIDE_MS = 160;

/** Chooses a profile by key, by swipe and from the command palette while the switcher is there. */
export function useProfileControls(select: (profile: SidebarProfile) => void) {
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    // Windows types special characters with Alt and the number pad.
    if (event.code.startsWith("Numpad")) return false;
    const picked = sidebarProfileShortcuts(appAtomRegistry.get(primaryServerKeybindingsAtom)).find(
      ({ shortcut }) => matchesKeybindingShortcut(event, shortcut, navigator.platform),
    );
    // A project's own script can have the key too.
    if (!picked || isTerminalFocused() || hasCommandForKeyDown(event)) return false;
    if (blockConfirmationShortcut(event)) return true;
    event.preventDefault();
    select(picked.profile);
    return true;
  });
  const onSwipe = useStableCallback((direction: 1 | -1) => {
    // A quick second swipe can come before the first one has rendered.
    const { profile } = useSidebarProfileStore.getState();
    const next = SIDEBAR_PROFILES[SIDEBAR_PROFILES.indexOf(profile) + direction];
    if (next === undefined) return;
    select(next);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    document.querySelector('[data-app-sidebar] [data-sidebar="content"]')?.animate(
      [
        { opacity: 0.4, transform: `translateX(${direction * 24}px)` },
        { opacity: 1, transform: "none" },
      ],
      { duration: SLIDE_MS, easing: "ease-out" },
    );
  });
  const onSelect = useStableCallback(select);
  const [connect] = useState(() => (group: HTMLElement | null) => {
    const sidebar = group?.closest<HTMLElement>("[data-app-sidebar]");
    if (!sidebar) return;
    const disposers = [
      registerCommands({}, { onKeyDown }),
      trackSidebarProfileSwipes(sidebar, onSwipe),
      setSidebarProfileSelect(onSelect),
    ];
    return () => {
      for (const dispose of disposers) dispose();
    };
  });
  return connect;
}

export const useProfileShortcutLabel = (profile: SidebarProfile) =>
  sidebarProfileShortcutLabel(useAtomValue(primaryServerKeybindingsAtom), profile);

export function useSidebarProfileColor(profile: SidebarProfile): ProjectIconColor | null {
  const [colors] = useSidebarProfileColors();
  return profile === "all" ? null : colors[profile];
}

// Muted text gives up some of its contrast to the tint, so it moves toward the full text color.
const MUTED_ON_TINT = "color-mix(in srgb, var(--contrast-sidebar-foreground) 15%, var(--untinted))";
const TINTED_PROPERTIES = [
  ["--sidebar", "color-mix(in srgb, var(--profile-color) 8%, var(--untinted))"],
  ["--contrast-sidebar-muted-foreground", MUTED_ON_TINT],
  ["--contrast-muted-foreground", MUTED_ON_TINT],
] as const;

/** Mixes the profile's color into the sidebar's surface, so whatever is drawn from it follows. */
export function SidebarTint({ color }: { color: ProjectIconColor | null }) {
  if (color === null) return null;
  return (
    <span
      hidden
      ref={(node) => {
        const surface = node?.closest<HTMLElement>('[data-sidebar="sidebar"]');
        const parent = surface?.parentElement;
        if (!surface || !parent) return;
        // In a narrow window's sheet, a div inside the surface declares the sidebar's palette again.
        const palette = surface.querySelector<HTMLElement>("[data-app-sidebar]");
        const tinted = palette ? [surface, palette] : [surface];
        for (const { style } of tinted) {
          style.setProperty("--profile-color", `var(--color-${color}-500)`);
          style.setProperty("--sidebar-stage-fade", "var(--sidebar)");
        }
        for (const [property, value] of TINTED_PROPERTIES) {
          // A property cannot mix itself, so the parent hands the untinted value down.
          const untinted = `${property}-untinted`;
          parent.style.setProperty(untinted, `var(${property})`);
          for (const { style } of tinted) {
            style.setProperty(property, value.replace("--untinted", untinted));
          }
        }
        return () => {
          for (const { style } of tinted) {
            style.removeProperty("--profile-color");
            style.removeProperty("--sidebar-stage-fade");
            for (const [property] of TINTED_PROPERTIES) style.removeProperty(property);
          }
          for (const [property] of TINTED_PROPERTIES) {
            parent.style.removeProperty(`${property}-untinted`);
          }
        };
      }}
    />
  );
}

/** A colored dot for menus, which the desktop app draws itself and which only take a PNG. */
function colorSwatch(color: ProjectIconColor): string {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const context = canvas.getContext("2d");
  if (context === null) return "";
  context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(
    `--color-${color}-500`,
  );
  context.arc(16, 16, 11, 0, 2 * Math.PI);
  context.fill();
  return canvas.toDataURL("image/png");
}

/** Opens the menu of a profile's colors. */
export function useProfileColorMenu(profile: SidebarProfile) {
  const m = useMessages();
  const gt = useGT();
  const [colors, setColors] = useSidebarProfileColors();
  const pick = async (event: MouseEvent<HTMLElement>) => {
    if (profile === "all") return;
    event.preventDefault();
    const current = colors[profile];
    const picked = await readLocalApi()?.contextMenu.show(
      [
        ...PROFILE_COLOR_CHOICES.map((choice) => ({
          id: choice.value,
          label: m(choice.label),
          ...(choice.value === current
            ? { checked: true }
            : { iconImage: colorSwatch(choice.value) }),
        })),
        {
          id: "none" as const,
          label: gt`No color`,
          separatorBefore: true,
          ...(current === null ? { checked: true } : {}),
        },
      ],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (!picked) return;
    setColors((latest) => ({ ...latest, [profile]: picked === "none" ? null : picked }));
  };
  return (event: MouseEvent<HTMLElement>) => void pick(event);
}
