import { useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { InboxIcon } from "lucide-react";

import { needsMeShortcutLabel } from "../../shortcuts/needsMeShortcut";
import { useNeedsMe, useProfileThreads } from "../needsMe/useNeedsMe";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";

/** Opens the "Needs me" page. It is always there, so that the list below never jumps. */
export function SidebarNeedsMeRow() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const count = useNeedsMe(useProfileThreads()).length;
  const isOpen = useLocation({ select: ({ pathname }) => pathname === "/needs-me" });
  const label = count === 0 ? gt`Needs me` : gt`Needs me, ${{ count }} waiting`;
  return (
    <SharedTooltipTrigger
      label={gt`Needs me (${{ shortcut: needsMeShortcutLabel() }})`}
      render={
        <SidebarMenuButton
          aria-label={label}
          aria-current={isOpen ? "page" : undefined}
          isActive={isOpen}
          onClick={() => {
            if (isMobile) setOpenMobile(false);
            if (!isOpen) void navigate({ to: "/needs-me" });
          }}
        />
      }
    >
      <InboxIcon className="text-(--sidebar-icon-color)" />
      <span className="min-w-0 flex-1 truncate">
        <T>Needs me</T>
      </span>
      {count > 0 ? (
        <span className="text-xs font-medium text-sidebar-foreground tabular-nums">{count}</span>
      ) : null}
    </SharedTooltipTrigger>
  );
}
