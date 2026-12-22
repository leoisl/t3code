import { normalizeTerminalOutput, terminalOutputPlainText } from "./terminalOutput.ts";

const ESC = "\u001b";

/**
 * What to type into an interactive zsh or bash, before Enter, to run a command between invisible
 * OSC 133 marks. One line, because macOS zsh can hang on several long ones.
 */
export function wrapShellCommand(command: string, token: string): string {
  // Line editors and locales change quotes, brackets, `!` and non-ASCII, so those go in as octal.
  // So do `;&|<>` and a leading space: a plain sh has no `$'…'`, and must not run part of the text.
  const octal = (char: string) =>
    [...new TextEncoder().encode(char)].map((b) => `\\${b.toString(8).padStart(3, "0")}`).join("");
  const quoted = command.replace(/\r\n?/g, "\n").replace(/[^ -~]|[!"&'();<>[\]\\`{|}]/gu, octal);
  // Says no to what the shell may be asking, such as zsh after `rm *`, and empties the prompt. For
  // zsh's vi command mode, where `S` clears a line, `B999b999J` joins those of a recalled command.
  const clearPrompt = "\u0015\u001bB999b999JSSn\u0018\u000b\u0005\u0015";
  // `((:;)` is an error behind an unfinished line that ends in `\`, so nothing runs by halves.
  // The trap keeps the end mark when a script stops everything it started with `kill 0`.
  const run = `((:;); set '+e'; trap : TERM; printf '\\33]133;C;${token}\\7'; (eval $'\\040${quoted}'); printf '\\33]133;D;${token};%s\\7' "$?")`;
  // Last, a mark without an exit code, for when the shell is back before the end, as after Ctrl+Z.
  return `${clearPrompt} ${run}; printf '\\33]133;%s;${token}\\7' 'D'`;
}

/**
 * The command, its plain output and its exit code once a wrapped command has ended: undefined before
 * it starts, null while it runs, and empty once Ctrl+Z pauses it. Ctrl+C usually leaves it at null,
 * because the shell drops the rest of the typed line, end marks included. Keeps the end of long
 * output, and says so when the start is gone.
 */
export function shellCommandTranscript(input: {
  readonly terminalText: string;
  readonly command: string;
  readonly token: string;
  readonly maxChars: number;
}): string | null | undefined {
  const { terminalText, token } = input;
  const startMark = `${ESC}]133;C;${token}\u0007`;
  const end = new RegExp(`${ESC}\\]133;D;${token}(?:;(\\d+))?\u0007`).exec(terminalText);
  if (!end?.[1]) return terminalText.includes(startMark) ? end && "" : undefined;
  const start = terminalText.lastIndexOf(startMark, end.index);
  // Without the start mark, a full-screen program may have lost its own start as well.
  const from =
    start === -1
      ? Math.max(0, terminalText.lastIndexOf("\u001b[?1049l", end.index))
      : start + startMark.length;
  // Room for the color codes that the plain text drops.
  const screen = (text: string) => normalizeTerminalOutput(text, 4 * input.maxChars);
  const raw = terminalText
    .slice(from, end.index)
    // An editor draws with the cursor hidden. A pager prints lines, on a screen of its own.
    .replace(/\u001b\[\?1049h[^]*?(?:\u001b\[\?1049l|$)/g, (drawn) =>
      drawn.includes("\u001b[?25l") ? "" : `${screen(drawn).text.trimEnd()}\n`,
    );
  const output = screen(raw);
  const header = `$ ${input.command}\n`;
  const cutNote = "[start of output cut]\n";
  const footer = `[exit code ${end[1]}]`;
  const tail = normalizeTerminalOutput(
    terminalOutputPlainText(output.text).trimEnd(),
    Math.max(0, input.maxChars - header.length - cutNote.length - footer.length - 1),
  );
  const cut = start === -1 || output.truncated || tail.truncated;
  return header + (cut ? cutNote : "") + (tail.text && `${tail.text}\n`) + footer;
}
