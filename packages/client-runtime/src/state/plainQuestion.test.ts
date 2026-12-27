import { describe, expect, it } from "vite-plus/test";

import { endsWithPlainQuestion } from "./plainQuestion.ts";

describe("endsWithPlainQuestion", () => {
  it.each([
    [
      "the last sentence",
      "All tests pass.\n\nThe branch is ready. Should I open the pull request?",
    ],
    ["in bold", "Done.\n\n**Shall I merge it?**"],
    ["with an emoji", "Done. Want me to push it? 🚀"],
    ["with numbered choices", "Which one do you want?\n\n1. Keep the old name\n2. Rename it"],
    ["above a line", "Shall I go on?\n\n---"],
    ["before code", "Shall I run this?\n\n```sh\nrm -rf dist\n```"],
    ["around a quote and code", 'Should I call it "Needs me" or `needsMe`?'],
    ["German", "Fertig. Soll ich den PR öffnen?"],
    ["Chinese", "已完成。要我提交吗？"],
    ["Arabic", "تم. هل أفتح طلب السحب؟"],
    ["Japanese with a full stop", "修正しました。プッシュしてもよろしいですか。"],
  ])("finds a question: %s", (_, text) => {
    expect(endsWithPlainQuestion(text)).toBe(true);
  });

  it.each([
    ["nothing", ""],
    ["a statement", "Done. All tests pass."],
    ["a question that the answer goes on from", "Why did it fail? The cache was stale.\n\nFixed."],
    ["a question in quotes", 'The dialog now asks "Delete this thread?"'],
    ["a quoted block", "The user wrote:\n\n> Can you fix it?"],
    ["code", "The new operator:\n\n```ts\nconst a = b ?\n```"],
    ["inline code", "The type is now `string?`"],
    ["a link", "See https://example.com/search?"],
    ["a source's title", "Sources:\n\n- [What is Effect?](https://example.com/effect)"],
    ["a list of questions", "I looked into these:\n\n1. Why does it fail?\n2. What is slow?"],
    ["an aside", "Everything is done (or is it?)"],
    ["a title above a list", "**What changed?**\n\n1. The rule\n2. The label"],
    ["a question above plain bullets", "What changed?\n\n- The rule\n- The label"],
    ["a title at the end", "Done.\n\n## What next?"],
  ])("leaves out %s", (_, text) => {
    expect(endsWithPlainQuestion(text)).toBe(false);
  });

  it("reads a very long answer in one pass", () => {
    expect(endsWithPlainQuestion(`${'a "b `c (d\n'.repeat(50_000)}\nGo on?`)).toBe(true);
  });
});
