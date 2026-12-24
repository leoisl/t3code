import { describe, expect, it } from "vite-plus/test";

import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";

import {
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });
});

describe("rescheduling a snoozed thread", () => {
  it.each([
    { menu: "header and palette", wake: "Wake thread", build: buildThreadActionMenuItems },
    {
      menu: "sidebar",
      wake: "Wake",
      build: (state: ThreadActionMenuState) =>
        buildSidebarThreadMenuItems({ ...state, confirmsDelete: true }),
    },
  ])("offers Reschedule right after Wake, and only then ($menu)", ({ wake, build }) => {
    const snoozed = build({ ...baseState, isSnoozed: true });
    const wakeIndex = snoozed.findIndex((item) => item.id === "unsnooze");
    expect(snoozed[wakeIndex]).toMatchObject({ label: wake });
    expect(snoozed[wakeIndex + 1]).toMatchObject({
      id: "snooze",
      label: "Reschedule",
      disabled: false,
      children: [{ id: "snooze:hour" }, { id: "snooze:custom" }],
    });

    const waitingOnUser = build({ ...baseState, isSnoozed: true, canSnoozeNow: false });
    expect(waitingOnUser.find((item) => item.id === "snooze")?.disabled).toBe(true);

    const awake = build(baseState);
    expect(awake.find((item) => item.id === "snooze")?.label).toBe("Snooze");
    expect(awake.some((item) => item.id === "unsnooze")).toBe(false);
  });
});

describe("buildSidebarThreadMenuItems", () => {
  it("keeps guest sharing, copying and triage open to read-only clients", () => {
    const items = buildSidebarThreadMenuItems({
      ...baseState,
      canOperate: false,
      canTriage: true,
      grouped: false,
      branch: "main",
      canShareWithGuest: true,
      canContinueElsewhere: true,
      canMoveWorkspace: true,
      confirmsDelete: true,
    });
    const disabled = (list: ReadonlyArray<ContextMenuItem>): string[] =>
      list.flatMap((item) => [
        ...(item.disabled ? [item.id] : []),
        ...disabled(item.children ?? []),
      ]);
    expect(disabled(items)).toEqual([
      "pin",
      "rename",
      "regenerate-title",
      "organize",
      "group",
      "move-workspace",
      "continue-elsewhere",
      "archive",
      "delete",
    ]);
  });
});

describe("waiting until another thread settles", () => {
  const until = {
    id: "until:env:review",
    label: "Review",
    whenLabel: "",
    snoozedUntil: INDEFINITE_SNOOZE_UNTIL,
    wait: {
      blocker: { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("review") },
      blockerTitleSnapshot: "Review",
    },
  };

  it.each([
    ["thread", buildThreadActionMenuItems],
    [
      "sidebar",
      (state: ThreadActionMenuState) =>
        buildSidebarThreadMenuItems({ ...state, grouped: false, confirmsDelete: true }),
    ],
  ])("lists the threads to wait for under one item of the %s menu", (_, build) => {
    const children = (presets: ThreadActionMenuState["snoozePresets"], isSnoozed = false) =>
      build({ ...baseState, isSnoozed, snoozePresets: presets })
        .find((item) => item.id === "snooze")
        ?.children?.map((item) => [item.id, item.children?.map((child) => child.label)]);

    expect(children([...baseState.snoozePresets, until])).toEqual([
      ["snooze:hour", undefined],
      ["snooze:custom", undefined],
      ["snooze:until", ["Review"]],
    ]);
    expect(children([...baseState.snoozePresets, until], true)).toEqual(
      children([...baseState.snoozePresets, until]),
    );
    expect(children(baseState.snoozePresets)).toEqual([
      ["snooze:hour", undefined],
      ["snooze:custom", undefined],
    ]);
  });
});
