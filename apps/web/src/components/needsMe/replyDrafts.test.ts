import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { createMemoryStorage } from "../../lib/storage";

beforeEach(() => {
  const localStorage = createMemoryStorage();
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

it("BUG HUNT: keeps a typed reply over a reload, such as the one after a git pull", async () => {
  const before = await import("./replyDrafts");
  before.setReplyDraft(before.replyKey("local:a"), "Two minutes of typing");
  // A reload loads every module again and keeps only what the browser stored.
  vi.resetModules();
  const after = await import("./replyDrafts");
  expect(after.useReplyDrafts.getState()[after.replyKey("local:a")]).toBe("Two minutes of typing");
});
