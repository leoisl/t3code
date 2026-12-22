// oxlint-disable-next-line effecttsgo/node-builtin-import -- runs a wrapped command in a real bash.
import * as NodeChildProcess from "node:child_process";
import { describe, expect, it } from "vite-plus/test";

import { shellCommandTranscript, wrapShellCommand } from "./shellCommand.ts";

describe("shell commands run for the composer", () => {
  const token = "0a1b2c3d";
  const start = `\u001b]133;C;${token}\u0007`;
  const end = `\u001b]133;D;${token};0\u0007`;
  const read = (terminalText: string, command = "ls", maxChars = 64_000) =>
    shellCommandTranscript({ terminalText, command, token, maxChars });

  it.each([
    ["exit 3", "$ exit 3\n[exit code 3]"],
    ["2>&1 echo 'it'\\''s' # done", "$ 2>&1 echo 'it'\\''s' # done\nit's\n[exit code 0]"],
    ['echo "hi!" "\\$HOME" \\\\n', '$ echo "hi!" "\\$HOME" \\\\n\nhi! $HOME \\n\n[exit code 0]'],
    ["cat <<'EOF'\n\t$x `y`\nEOF", "$ cat <<'EOF'\n\t$x `y`\nEOF\n        $x `y`\n[exit code 0]"],
    [`echo ${"é1".repeat(400)}`, `$ echo ${"é1".repeat(400)}\n${"é1".repeat(400)}\n[exit code 0]`],
  ])("reads back what bash ran for %j", (command, transcript) => {
    const typed = wrapShellCommand(command, token);
    // ^U clears what a terminal's line holds up to there.
    const script = typed.replace(/^.*\u0015/, "");
    const { stdout } = NodeChildProcess.spawnSync("bash", ["-c", script], { encoding: "utf8" });
    expect(read(`~ % ${typed}\r\n${stdout}~ % `, command)).toBe(transcript);
  });

  it("waits for each whole marker, however the output is split", () => {
    const output = `${start}a\r\n${end}`;
    for (let cut = 0; cut < output.length; cut += 1)
      expect(read(output.slice(0, cut))).toBe(cut < start.length ? undefined : null);
    expect(read(output)).toBe("$ ls\na\n[exit code 0]");
    expect(read(output.replaceAll(token, "ffffffff"))).toBeUndefined();
    // Back at the prompt without an exit code: Ctrl+Z paused it. What `fg` prints later stays out.
    expect(read(`${start}a\r\n^Z\u001b]133;D;${token}\u0007$ fg\r\n${end}`)).toBe("");
  });

  it("drops colors and keeps the final state of a redrawn line", () => {
    expect(read(`${start}\u001b[31m10%\u001b[0m\r\u001b[32m100%\u001b[0m\r\n${end}`)).toBe(
      "$ ls\n100%\n[exit code 0]",
    );
  });

  it("keeps what a pager printed and leaves out what an editor drew", () => {
    const pager = "\u001b[?1049hpage\r\n\u001b[H\u001b[2Jpage\r\n\u001b[?1049l";
    const editor = "\u001b[?1049h\u001b[?25l\u001b[2Jdrawn\u001b[?1049l";
    expect(read(`${start}a\r\n${pager}${editor}b\r\n${end}`)).toBe(
      "$ ls\na\npage\nb\n[exit code 0]",
    );
    // A long session can push its own start and the start marker out of the retained output.
    expect(read(`drawn${editor.slice(-8)}b\r\n${end}`)).toBe(
      "$ ls\n[start of output cut]\nb\n[exit code 0]",
    );
  });

  it("keeps the end of the output and says that the start was cut", () => {
    const lines = Array.from({ length: 500 }, (_, index) => `line ${index}`).join("\r\n");
    const transcript = read(`${start}${lines}\r\n${end}`, "ls", 300)!;
    expect(transcript.length).toBeLessThanOrEqual(300);
    expect(transcript).toMatch(/^\$ ls\n\[start of output cut\]\nline \d+\n/);
    expect(transcript).toMatch(/\nline 499\n\[exit code 0\]$/);
    // The client keeps a limited tail, which can lose the start marker.
    expect(read(`tail\r\n${end}`)).toBe("$ ls\n[start of output cut]\ntail\n[exit code 0]");
  });
});
