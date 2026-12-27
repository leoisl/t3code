import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { mSource, msg } from "gt-react";
import {
  pickSnoozePreset as pickSharedSnoozePreset,
  resolveSnoozePresets as resolveSharedSnoozePresets,
  snoozeWakeLabel,
  type SnoozePreset,
} from "@t3tools/client-runtime/state/thread-settled";
import { settleWaitPresets } from "@t3tools/client-runtime/state/thread-settle-waits";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import type { MessageResolver } from "../i18n/messages";
import { getFormattingLocale } from "../i18n/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readVisibleThreadShells } from "../state/entities";
import { serverEnvironment } from "../state/server";
import { readSettleWaits } from "../state/settleWaits";
import { liveShellEnvironmentIdsAtom } from "../state/shell";
import { threadParentsAtom } from "../state/threadTree";
import { formatShortTimestamp } from "../timestampFormat";
import { pullRequestSnoozePresets } from "./pullRequestSnooze";
import { toastManager } from "./ui/toast";

export { snoozeWakeLabel, type SnoozePreset };

/** The snooze menu for a thread, from its environment's presets, read when the menu opens. */
export function resolveSnoozePresets(
  now: Date,
  timestampFormat: TimestampFormat,
  environmentId: EnvironmentId,
  resolve: MessageResolver = mSource,
  /** Adds its pull request, and the threads it can sleep until. */
  thread?: EnvironmentThreadShell,
): ReadonlyArray<SnoozePreset> {
  const options = snoozeOptions(timestampFormat, environmentId);
  const times = resolveSharedSnoozePresets(now, options, resolve);
  if (!thread) return times;
  const live = appAtomRegistry.get(liveShellEnvironmentIdsAtom);
  return [
    ...times,
    ...pullRequestSnoozePresets([thread], resolve),
    ...settleWaitPresets(
      thread,
      readVisibleThreadShells(),
      readSettleWaits(),
      appAtomRegistry.get(threadParentsAtom),
      live,
    ),
  ];
}

/** A shown menu choice as picked; see the shared `pickSnoozePreset`. */
export function pickSnoozePreset(
  shown: ReadonlyArray<SnoozePreset>,
  id: string,
  timestampFormat: TimestampFormat,
  environmentId: EnvironmentId,
  resolve: MessageResolver = mSource,
): SnoozePreset | undefined {
  const picked = pickSharedSnoozePreset({
    shown,
    id,
    now: new Date(),
    ...snoozeOptions(timestampFormat, environmentId),
    resolve,
  });
  if (!picked) {
    toastManager.add({
      type: "warning",
      title: resolve(msg("Could not snooze thread")),
      description: resolve(msg("That snooze time has passed. Choose another time.")),
    });
  }
  return picked;
}

function snoozeOptions(timestampFormat: TimestampFormat, environmentId: EnvironmentId) {
  const locale = getFormattingLocale();
  const presets = appAtomRegistry.get(
    serverEnvironment.settingsValueAtom(environmentId),
  )?.snoozePresets;
  return {
    ...(presets ? { presets } : {}),
    formatTime: (date: Date) => formatShortTimestamp(date.toISOString(), timestampFormat, locale),
    locale,
  };
}
