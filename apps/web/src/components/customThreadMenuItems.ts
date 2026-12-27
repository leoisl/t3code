import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { msg } from "gt-react";

import type { MessageResolver } from "../i18n/messages";
import type { OpenBesideMenuId } from "../lib/openBeside";
import type { ThreadActionMenuId, ThreadActionMenuState } from "./threadActionMenu.logic";

/** The entries that `customThreadMenu` runs. */
export type CustomThreadMenuId = OpenBesideMenuId | "mute" | "unmute";

type Items = ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>;

/** The sidebar's own menu has text only. */
export const withoutIcons = (items: Items): Items => items.map(({ icon: _icon, ...item }) => item);

/** What a thread can sleep until besides a time: its pull request, or another thread. */
export function waitItems(choices: ReadonlyArray<SnoozePreset>, resolve: MessageResolver): Items {
  const itemOf = ({ id, label }: SnoozePreset) => ({ id: `snooze:${id}` as const, label });
  const threads = choices.filter(({ wait }) => wait && wait !== "pull-request");
  return [
    ...choices.filter(({ wait }) => wait === "pull-request").map(itemOf),
    ...(threads.length > 0
      ? [
          {
            id: "snooze:until" as const,
            label: resolve(msg("Until thread settles…")),
            children: threads.map(itemOf),
          },
        ]
      : []),
  ];
}

/** Below Wake, the choices of Snooze again. */
export const rescheduleItems = (
  state: Pick<ThreadActionMenuState, "isSnoozed" | "canSnoozeNow" | "snoozePresets"> & {
    readonly supports: { readonly snooze: boolean };
  },
  snoozeChildren: (choices: ReadonlyArray<SnoozePreset>, resolve: MessageResolver) => Items,
  resolve: MessageResolver,
): Items =>
  state.supports.snooze && state.isSnoozed
    ? [
        {
          id: "snooze",
          label: resolve(msg("Reschedule")),
          icon: "clock",
          disabled: !state.canSnoozeNow,
          children: snoozeChildren(state.snoozePresets, resolve),
        },
      ]
    : [];

export const muteItems = (isMuted: boolean | undefined, resolve: MessageResolver): Items => {
  if (isMuted === undefined) return [];
  return isMuted
    ? [{ id: "unmute", label: resolve(msg("Unmute alerts")), icon: "bell-ring" }]
    : [{ id: "mute", label: resolve(msg("Mute alerts")), icon: "bell-off" }];
};
