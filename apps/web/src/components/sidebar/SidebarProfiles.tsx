import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { useAtomValue } from "@effect/atom-react";
import type { ProjectIconColor } from "@t3tools/contracts/project";
import { matchesKeybindingShortcut } from "@t3tools/shared/keybindings";
import { msg, T, useGT, useMessages } from "gt-react";
import { LayersIcon } from "lucide-react";
import { useState, type MouseEvent } from "react";

import { cn } from "~/lib/utils";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { useStableCallback } from "../../hooks/useStableCallback";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { readLocalApi } from "../../localApi";
import { PROJECT_ICON_COLORS, projectIconColorClassName } from "../../projectIconColors";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  blockConfirmationShortcut,
  hasCommandForKeyDown,
  registerCommands,
} from "../../shortcuts/dispatcher";
import {
  setSidebarProfileSelect,
  SIDEBAR_PROFILES,
  useSidebarProfileStore,
  type SidebarProfile,
} from "../../sidebarProfile";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { threadKeyOf } from "~/lib/threadKey";
import { FOLDER_DOT_CLASS_NAME, FOLDER_DOT_LABEL } from "./SidebarProjectFolderHeader";
import {
  sidebarProfileShortcutLabel,
  sidebarProfileShortcuts,
  useSidebarProfileColors,
} from "./sidebarProfileOptions";
import { trackSidebarProfileSwipes } from "./sidebarProfileSwipe";

export const PROFILE_LABELS = {
  all: msg("All projects"),
  work: msg({ context: "sidebar profile, threads run by work accounts" })`Work`,
  personal: msg({ context: "sidebar profile, threads run by personal accounts" })`Personal`,
} as const;

const PROFILE_COLOR_CHOICES = PROJECT_ICON_COLORS.filter(({ value }) =>
  ["red", "orange", "yellow", "green", "teal", "blue", "violet", "pink"].includes(value),
);

const PILL_MS = 1100;
const SLIDE_MS = 160;

const prefersStill = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function useSidebarProfileColor(profile: SidebarProfile): ProjectIconColor | null {
  const [colors] = useSidebarProfileColors();
  return profile === "all" ? null : colors[profile];
}

function useSidebarProfileLabel(profile: SidebarProfile): string {
  return useMessages()(PROFILE_LABELS[profile]);
}

function ProfileAvatar({
  profile,
  look,
}: {
  profile: SidebarProfile;
  look: "resting" | "selected" | "pill";
}) {
  const label = useSidebarProfileLabel(profile);
  const color = useSidebarProfileColor(profile);
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-6 place-items-center rounded-full text-xs font-semibold",
        color === null ? "text-sidebar-foreground" : projectIconColorClassName(color),
        (look !== "resting" || profile !== "all") && "bg-current/15",
        look === "selected" && "ring-2 ring-current ring-inset",
      )}
    >
      {profile === "all" ? <LayersIcon className="size-3.5" /> : Array.from(label)[0]}
    </span>
  );
}

/** Picks which accounts' threads the sidebar lists. Profiles not selected show the project folders' status dot. */
export function SidebarProfileSwitcher(props: {
  selected: SidebarProfile;
  /** In any profile. */
  threads: ReadonlyArray<EnvironmentThreadShell>;
  delegatedUnderParent: ReadonlySet<string>;
  now: string;
  profileOf: (thread: EnvironmentThreadShell) => SidebarProfile;
  onSelect: (profile: SidebarProfile) => void;
}) {
  const gt = useGT();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const { delegatedUnderParent, now } = props;
  const threadsInPlay = filterVisibleThreadListThreads(props.threads, {
    delegatedUnderParent,
  }).filter((thread) => thread.settledOverride !== "settled" && !effectiveSnoozed(thread, { now }));
  const dotOf = (profile: SidebarProfile) =>
    resolveSidebarFolderDot(
      threadsInPlay
        .filter((thread) => profile === "all" || props.profileOf(thread) === profile)
        .map((thread) => ({
          ...thread,
          lastVisitedAt: resolveThreadLastVisitedAt(
            thread.lastVisitedAt,
            localLastVisitedAtById[threadKeyOf(thread)],
          ),
        })),
    );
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
    props.onSelect(picked.profile);
    return true;
  });
  const onSwipe = useStableCallback((direction: 1 | -1) => {
    // A quick second swipe can come before the first one has rendered.
    const { profile } = useSidebarProfileStore.getState();
    const next = SIDEBAR_PROFILES[SIDEBAR_PROFILES.indexOf(profile) + direction];
    if (next === undefined) return;
    props.onSelect(next);
    if (prefersStill()) return;
    document.querySelector('[data-app-sidebar] [data-sidebar="content"]')?.animate(
      [
        { opacity: 0.4, transform: `translateX(${direction * 24}px)` },
        { opacity: 1, transform: "none" },
      ],
      { duration: SLIDE_MS, easing: "ease-out" },
    );
  });
  const onSelect = useStableCallback(props.onSelect);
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
  return (
    <div ref={connect} role="group" aria-label={gt`Profiles`} className="-mb-1 flex">
      <SidebarTint color={useSidebarProfileColor(props.selected)} />
      {SIDEBAR_PROFILES.map((profile) => (
        <ProfileButton
          key={profile}
          profile={profile}
          selected={profile === props.selected}
          dot={profile === props.selected ? null : dotOf(profile)}
          onSelect={props.onSelect}
        />
      ))}
    </div>
  );
}

// Muted text gives up some of its contrast to the tint, so it moves toward the full text color.
const MUTED_ON_TINT = "color-mix(in srgb, var(--contrast-sidebar-foreground) 15%, var(--untinted))";
const TINTED_PROPERTIES = [
  ["--sidebar", "color-mix(in srgb, var(--profile-color) 8%, var(--untinted))"],
  ["--contrast-sidebar-muted-foreground", MUTED_ON_TINT],
  ["--contrast-muted-foreground", MUTED_ON_TINT],
] as const;

/** Mixes the profile's color into the sidebar's surface, so whatever is drawn from it follows. */
function SidebarTint({ color }: { color: ProjectIconColor | null }) {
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

function ProfileButton(props: {
  profile: SidebarProfile;
  selected: boolean;
  dot: ReturnType<typeof resolveSidebarFolderDot>;
  onSelect: (profile: SidebarProfile) => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const label = useSidebarProfileLabel(props.profile);
  const shortcut = sidebarProfileShortcutLabel(
    useAtomValue(primaryServerKeybindingsAtom),
    props.profile,
  );
  const [colors, setColors] = useSidebarProfileColors();
  const pickColor = async (event: MouseEvent<HTMLElement>) => {
    const { profile } = props;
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
  return (
    <SharedTooltipTrigger
      label={shortcut ? gt`${{ label }} (${{ shortcut }})` : label}
      render={
        <button
          type="button"
          aria-pressed={props.selected}
          aria-label={props.dot ? `${label}${m(FOLDER_DOT_LABEL[props.dot])}` : label}
          onClick={() => props.onSelect(props.profile)}
          onContextMenu={(event) => void pickColor(event)}
          onKeyDown={openContextMenuFromKeyboard}
          className="relative grid size-8 cursor-pointer place-items-center rounded-(--control-radius) outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
      }
    >
      <ProfileAvatar profile={props.profile} look={props.selected ? "selected" : "resting"} />
      {props.dot ? (
        <span
          aria-hidden
          className={cn(
            "absolute top-0.5 right-0.5 size-2 rounded-full ring-2 ring-sidebar",
            FOLDER_DOT_CLASS_NAME[props.dot],
          )}
        />
      ) : null}
    </SharedTooltipTrigger>
  );
}

/** What a list without threads says in a profile. */
export function EmptySidebarProfile(props: {
  profile: SidebarProfile;
  /** The projects the list is filtered to. */
  projects: ReadonlyArray<{ readonly displayName: string }>;
  hasSettled: boolean;
  onShowAll: () => void;
}) {
  const gt = useGT();
  const label = useSidebarProfileLabel(props.profile);
  const names = props.projects.map((project) => project.displayName).join(", ");
  const project = names === "" ? label : `${names} · ${label}`;
  return (
    <>
      <span>
        {props.hasSettled
          ? gt`No active threads in ${{ project }}`
          : gt`No threads in ${{ project }} yet`}
      </span>
      <button
        type="button"
        onClick={props.onShowAll}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
      >
        <T>Show all projects</T>
      </button>
    </>
  );
}

/** Names the profile over the list for a moment after it changes, by a click or by following a thread. */
export function SidebarProfilePill({ profile }: { profile: SidebarProfile }) {
  const label = useSidebarProfileLabel(profile);
  const [shown, setShown] = useState({ profile, visible: false });
  if (shown.profile !== profile) setShown({ profile, visible: true });
  return (
    <div
      role="status"
      className="pointer-events-none absolute inset-0 z-20 grid place-items-center"
    >
      {shown.visible ? (
        <div
          key={profile}
          ref={(node) => {
            if (node === null) return;
            const animation = node.animate(
              prefersStill()
                ? [{ opacity: 1 }, { opacity: 1 }]
                : [
                    { opacity: 0, transform: "scale(0.95)" },
                    { opacity: 1, transform: "none", offset: 0.12 },
                    { opacity: 1, transform: "none", offset: 0.8 },
                    { opacity: 0, transform: "none" },
                  ],
              { duration: PILL_MS, easing: "ease-out", fill: "forwards" },
            );
            animation.onfinish = () => setShown({ profile, visible: false });
            return () => animation.cancel();
          }}
          className="flex items-center gap-2.5 rounded-full border border-sidebar-border bg-popover py-1.5 pr-4 pl-1.5 text-sm font-medium text-popover-foreground shadow-lg"
        >
          <ProfileAvatar profile={profile} look="pill" />
          {label}
        </div>
      ) : null}
    </div>
  );
}
