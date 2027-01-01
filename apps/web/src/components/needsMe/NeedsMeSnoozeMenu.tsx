import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { T, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { requestCustomSnooze, type SnoozeChoice } from "../customSnoozeDialogStore";
import { pickSnoozePreset, resolveSnoozePresets } from "../Sidebar.snooze";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";

/** The times a thread can sleep until, as in its row's snooze menu. */
export function NeedsMeSnoozeMenu({
  thread,
  open,
  onOpenChange,
  disabled,
  onSnooze,
  children,
}: {
  thread: EnvironmentThreadShell;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled: boolean;
  onSnooze: (choice: SnoozeChoice) => void;
  children: ReactNode;
}) {
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { environmentId } = thread;
  const presets = open
    ? // oxlint-disable-next-line react/purity -- read only while the menu is open, so each opening has a fresh time
      resolveSnoozePresets(new Date(), timestampFormat, environmentId, m, [], thread.id)
    : [];
  return (
    <Menu open={open && !disabled} onOpenChange={onOpenChange}>
      <MenuTrigger render={<Button size="sm" variant="outline" disabled={disabled} />}>
        {children}
      </MenuTrigger>
      <MenuPopup side="top" align="start">
        {presets.map((preset) => (
          <MenuItem
            key={preset.id}
            onClick={() => {
              const picked = pickSnoozePreset(
                presets,
                preset.id,
                timestampFormat,
                environmentId,
                m,
              );
              if (picked) onSnooze(picked);
            }}
          >
            {preset.label}
            <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
          </MenuItem>
        ))}
        {presets.length > 0 ? <MenuSeparator /> : null}
        <MenuItem
          onClick={async () => {
            const choice = await requestCustomSnooze();
            if (choice) onSnooze(choice);
          }}
        >
          <T>Custom…</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
