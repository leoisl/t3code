// oxlint-disable effecttsgo/global-date -- The snooze menus work with local dates.
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ScheduledTask, scheduledTaskThreadMode } from "@t3tools/contracts/scheduledTask";

/** When the next automation that runs in this thread starts, if it has one ahead. */
export function nextAutomationAt(
  tasks: ReadonlyArray<ScheduledTask>,
  threadId: ThreadId,
  now: Date,
): Date | undefined {
  const runs = tasks.flatMap((task) => {
    const runsHere =
      task.threadId === threadId &&
      task.enabled &&
      task.blockedByPolicy === undefined &&
      scheduledTaskThreadMode(task) !== "new_thread";
    const startsAt = runsHere && task.nextRunAt !== null ? Date.parse(task.nextRunAt) : 0;
    return startsAt > now.getTime() ? [startsAt] : [];
  });
  return runs.length > 0 ? new Date(Math.min(...runs)) : undefined;
}
