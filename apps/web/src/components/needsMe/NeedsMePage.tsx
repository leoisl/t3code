import { EMPTY_NEEDS_ME_QUEUE, type NeedsMeQueue } from "@t3tools/client-runtime/state/needs-me";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { isElectron } from "../../env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import type { SidebarProfile } from "../../sidebarProfile";
import { SidebarInset } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { AwayTab } from "./AwayTab";
import { NeedsMeCards, viewOf } from "./NeedsMeCards";
import { useNeedsMe, useProfileThreads } from "./useNeedsMe";
import { usePageKeys } from "./usePageKeys";

// Where the user was when they opened a thread from its card, so that Back returns there.
let left: {
  readonly historyKey: string | undefined;
  readonly profile: SidebarProfile;
  readonly queue: NeedsMeQueue;
} | null = null;

export function NeedsMePage() {
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();
  const { tab } = useSearch({ from: "/_chat/needs-me" });
  const profileThreads = useProfileThreads();
  const { profile } = profileThreads;
  const entries = useNeedsMe(profileThreads);
  const historyKey = router.state.location.state.__TSR_key;
  const [cards, setCards] = useState(() => ({
    profile,
    view: viewOf(
      left !== null && left.historyKey === historyKey && left.profile === profile
        ? left.queue
        : EMPTY_NEEDS_ME_QUEUE,
    ),
  }));
  // Another profile is another list, which starts in its own order.
  if (cards.profile !== profile) setCards({ profile, view: viewOf(EMPTY_NEEDS_ME_QUEUE) });
  const showTab = (next: string | undefined) => {
    if (next === undefined) return;
    // Back leaves the page from either tab.
    void navigate({
      to: "/needs-me",
      search: next === "away" ? { tab: "away" } : {},
      replace: true,
    });
  };
  usePageKeys((event) => {
    if (event.key !== "Escape") return false;
    if (router.state.location.state.__TSR_index !== 0) router.history.back();
    else void navigate({ to: "/" });
    return true;
  });
  return (
    <SidebarInset
      {...workspaceAreaProps("needs-me", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
          <T>Needs me</T>
        </h1>
        <ToggleGroup
          aria-label={gt`What to show`}
          size="sm"
          value={[tab ?? "cards"]}
          onValueChange={(next) => showTab(next[0])}
        >
          <Toggle value="cards">
            <T>Needs me</T>
          </Toggle>
          <Toggle value="away">
            <T>While you were away</T>
          </Toggle>
        </ToggleGroup>
      </WorkspacePageHeader>
      {tab === "away" ? (
        <AwayTab
          {...profileThreads}
          needsMeCount={entries.length}
          onShowCards={() => showTab("cards")}
        />
      ) : (
        <NeedsMeCards
          key={profile}
          view={cards.view}
          onChange={(change) => setCards((current) => ({ ...current, view: change(current.view) }))}
          entries={entries}
          onShowAway={() => showTab("away")}
          onLeaveForThread={() => {
            left = {
              historyKey: router.state.location.state.__TSR_key,
              profile,
              queue: cards.view.queue,
            };
          }}
        />
      )}
    </SidebarInset>
  );
}
