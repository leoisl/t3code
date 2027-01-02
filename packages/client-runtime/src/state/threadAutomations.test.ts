// oxlint-disable effecttsgo/global-date -- The snooze menus work with local dates.
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { describe, expect, it } from "vite-plus/test";

import { nextAutomationAt } from "./threadAutomations.ts";

const THREAD = ThreadId.make("thread");
const at = (hour: number) => `2026-12-31T${hour}:27:00.000Z`;
const NOW = new Date(at(17));

const task = (overrides: Partial<ScheduledTask>) =>
  ({ enabled: true, threadId: THREAD, nextRunAt: at(22), ...overrides }) as ScheduledTask;

describe("nextAutomationAt", () => {
  it("is the earliest run of the thread's automations", () => {
    const tasks = [task({ nextRunAt: at(23) }), task({}), task({ nextRunAt: at(23) })];
    expect(nextAutomationAt(tasks, THREAD, NOW)).toEqual(new Date(at(22)));
  });

  it.each<[string, Partial<ScheduledTask>]>([
    ["is paused", { enabled: false }],
    ["has no next run, such as a webhook", { nextRunAt: null }],
    ["is not allowed to run", { blockedByPolicy: "Not allowed here" }],
    ["should have started already", { nextRunAt: at(16) }],
    ["belongs to another thread", { threadId: ThreadId.make("other") }],
    ["starts a new thread for each run", { threadMode: "new_thread" }],
  ])("leaves out an automation that %s", (_, overrides) => {
    expect(nextAutomationAt([task(overrides)], THREAD, NOW)).toBeUndefined();
  });
});
