import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { createMemoryStorage } from "../lib/storage";
import { createAnswerReader, startPlainQuestions } from "./plainQuestions";
import { liveShellEnvironmentIdsAtom } from "./shell";
import { environmentThreadShells } from "./threads";

const environmentId = EnvironmentId.make("local");
const finished = (id: string) => {
  const fields: Partial<EnvironmentThreadShell> = {
    environmentId,
    id: ThreadId.make(id),
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    latestRun: { runId: `${id}-run`, status: "completed" } as never,
    runtime: null,
    archivedAt: null,
    settledOverride: null,
    snoozedUntil: null,
  };
  return fields as EnvironmentThreadShell;
};

/** A window whose server gives `answer` for every thread, and what it asked for. */
function openWindow(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  answer: Effect.Effect<string, string>,
  maxStored?: number,
) {
  const registry = AtomRegistry.make({
    initialValues: [
      [liveShellEnvironmentIdsAtom, new Set([environmentId])],
      [environmentThreadShells.quietThreadShellsAtom, threads],
    ],
  });
  const read: Array<string> = [];
  const command = {
    label: "read",
    run: (_: unknown, { input }: { readonly input: { readonly threadId: ThreadId } }) =>
      Effect.suspend(() => {
        read.push(input.threadId);
        return answer;
      }),
  };
  const reader = createAnswerReader(registry, { read: command as never }, maxStored);
  return { read, reader, stop: startPlainQuestions(registry, reader) };
}

beforeEach(() => {
  vi.useFakeTimers();
  const localStorage = createMemoryStorage();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  { storage: "a storage that keeps them", isFull: false },
  { storage: "a full storage", isFull: true },
])(
  "reads each answer once, with more finished threads than are stored and $storage",
  async ({ isFull }) => {
    const before = { "local:thread-0": { runId: "an earlier run", asks: false } };
    window.localStorage.setItem("t3code:plain-questions:v1", JSON.stringify(before));
    if (isFull)
      vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
        throw new Error("Full");
      });
    const threads = Array.from({ length: 12 }, (_, index) => finished(`thread-${index}`));
    const { read, reader, stop } = openWindow(threads, Effect.succeed("Shall I go on?"), 3);
    await vi.advanceTimersByTimeAsync(5_000);
    // Another window, which can still write, stores a shorter list.
    window.dispatchEvent(Object.assign(new Event("storage"), { key: "t3code:plain-questions:v1" }));
    await vi.advanceTimersByTimeAsync(60_000);
    stop();
    expect(read.toSorted()).toEqual(threads.map(({ id }) => id).toSorted());
    expect(threads.every(({ id }) => reader.asks(`local:${id}`, `${id}-run`))).toBe(true);
  },
);

it("tries an answer that can't be read three times, with a pause after each", async () => {
  const { read, reader, stop } = openWindow([finished("thread")], Effect.fail("Broken"));
  await vi.advanceTimersByTimeAsync(20_000);
  expect(read).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  stop();
  expect(read).toHaveLength(3);
  expect(reader.asks("local:thread", "thread-run")).toBe(false);
});
