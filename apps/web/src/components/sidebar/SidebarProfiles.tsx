import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { msg, T, useGT, useMessages } from "gt-react";
import { LayersIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { openContextMenuFromKeyboard } from "../../contextMenuSource";
import { threadKeyOf } from "../../lib/threadKey";
import { projectIconColorClassName } from "../../projectIconColors";
import { SIDEBAR_PROFILES, type SidebarProfile } from "../../sidebarProfile";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { FOLDER_DOT_CLASS_NAME, FOLDER_DOT_LABEL } from "./SidebarProjectFolderHeader";
import {
  SidebarTint,
  useProfileColorMenu,
  useProfileControls,
  useProfileShortcutLabel,
  useSidebarProfileColor,
} from "./sidebarProfileControls";

export const PROFILE_LABELS = {
  all: msg("All projects"),
  work: msg({ context: "sidebar profile, threads run by work accounts" })`Work`,
  personal: msg({ context: "sidebar profile, threads run by personal accounts" })`Personal`,
} as const;

const PILL_MS = 1100;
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
  return (
    <div
      ref={useProfileControls(props.onSelect)}
      role="group"
      aria-label={gt`Profiles`}
      className="-mb-1 flex"
    >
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

function ProfileButton(props: {
  profile: SidebarProfile;
  selected: boolean;
  dot: ReturnType<typeof resolveSidebarFolderDot>;
  onSelect: (profile: SidebarProfile) => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const label = useSidebarProfileLabel(props.profile);
  const shortcut = useProfileShortcutLabel(props.profile);
  return (
    <SharedTooltipTrigger
      label={shortcut ? gt`${{ label }} (${{ shortcut }})` : label}
      render={
        <button
          type="button"
          aria-pressed={props.selected}
          aria-label={props.dot ? `${label}${m(FOLDER_DOT_LABEL[props.dot])}` : label}
          onClick={() => props.onSelect(props.profile)}
          onContextMenu={useProfileColorMenu(props.profile)}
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
              window.matchMedia("(prefers-reduced-motion: reduce)").matches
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
