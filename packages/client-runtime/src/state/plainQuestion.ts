// Enough for the end of any paragraph, and it bounds the time the patterns below take.
const MAX_BLOCK_LENGTH = 2_000;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const QUOTE = /^\s*>/;
const HEADING = /^ {0,3}#{1,6}\s/;
const ORDERED_ITEM = /^\s*(?:\d{1,2}|\p{L})[.)]\s/u;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const LIST_ITEM = /^\s*(?:[-*+]|(?:\d{1,2}|\p{L})[.)])\s/u;

const QUOTED = /"[^"]*"|“[^”]*”|„[^“”]*[“”]|«[^»]*»|»[^«]*«|「[^」]*」|『[^』]*』/gu;
const NOT_PROSE = /\[[^\]]*\]\([^)\s]*\)|<!--[\s\S]*?-->|(`+)[^`][\s\S]*?\1|https?:\/\/\S+/g;
// Emphasis or an emoji may follow the question mark. A quote mark or a bracket may not.
const AFTER_SENTENCE = /[\s*_~\p{Extended_Pictographic}\u{fe0f}]+$/u;
// The question marks of Latin, Chinese and Japanese, Arabic, Greek, Armenian and Ethiopic, and the
// polite Japanese question, which often ends in a full stop.
const QUESTION_END =
  /\p{L}[^?？؟\u{37e}]*(?:[?？؟\u{37e}\u{55e}\u{1367}][?？!！]*|(?:ます|です|ません|でしょう)か。?)$/u;

function isQuestion(block: string): boolean {
  const prose = block
    .slice(-MAX_BLOCK_LENGTH)
    .replace(NOT_PROSE, "x")
    .replace(QUOTED, "x")
    .replace(AFTER_SENTENCE, "");
  return QUESTION_END.test(prose);
}

/** The blocks of a Markdown text without its code and quotes. Each list item is one of its own. */
function proseBlocks(text: string): ReadonlyArray<string> {
  const blocks: string[] = [];
  let lines: string[] = [];
  let fence: string | null = null;
  const end = () => {
    if (lines.length > 0) blocks.push(lines.join("\n"));
    lines = [];
  };
  for (const line of text.split(/\r?\n/)) {
    const mark = FENCE.exec(line)?.[1];
    if (fence !== null) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = null;
    } else if (mark) {
      end();
      fence = mark;
    } else if (line.trim() === "" || QUOTE.test(line) || RULE.test(line)) end();
    else {
      if (LIST_ITEM.test(line) || HEADING.test(line)) end();
      lines.push(line);
      if (HEADING.test(line)) end();
    }
  }
  end();
  return blocks;
}

/**
 * Whether an agent's answer ends by asking the user something in plain text: with a question, or
 * with a question and the numbered choices for it. It rather misses a question than takes a
 * statement for one, so it looks at the end only and knows no words of any language.
 */
export function endsWithPlainQuestion(text: string | null | undefined): boolean {
  if (!text) return false;
  const blocks = proseBlocks(text);
  let last = blocks.length - 1;
  if (last < 0 || HEADING.test(blocks[last]!)) return false;
  // Several questions in a list are more often what the agent looked into than what it asks.
  const isListed = LIST_ITEM.test(blocks[last]!) && LIST_ITEM.test(blocks[last - 1] ?? "");
  if (!isListed && isQuestion(blocks[last]!)) return true;
  if (!ORDERED_ITEM.test(blocks[last]!)) return false;
  while (last >= 0 && ORDERED_ITEM.test(blocks[last]!)) last -= 1;
  const lead = blocks[last];
  // "**What changed?**" above a numbered list is a title, not a question to the user.
  return (
    lead !== undefined &&
    !HEADING.test(lead) &&
    !/^\s*(\*\*|__).*\1\s*$/.test(lead) &&
    isQuestion(lead)
  );
}
