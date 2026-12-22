import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EMPTY_TERMINAL_BUFFER_STATE,
  type TerminalBufferState,
} from "@t3tools/client-runtime/state/terminal";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { toastManager } from "../components/ui/toast";
import { useComposerDraftStore } from "../composerDraftStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { terminalEnvironment } from "../state/terminal";
import { watchShellCommand } from "./shellCommand";

const terminalAtom = Atom.family((_terminalId: string) =>
  Atom.keepAlive(
    Atom.make<AsyncResult.AsyncResult<TerminalBufferState>>(AsyncResult.initial<never, never>()),
  ),
);

const threadRef = scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("thread"));

/** Empties the drafts and serves every terminal from `terminalAtom` until disposed. */
function setup() {
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  return vi
    .spyOn(terminalEnvironment, "observe")
    .mockImplementation((target) => terminalAtom(target.input.terminalId));
}

const results = () =>
  useComposerDraftStore.getState().draftsByThreadKey[scopedThreadKey(threadRef)]
    ?.terminalContexts ?? [];

const watch = (terminalId: string, command: string, token: string) =>
  watchShellCommand({ threadRef, terminalId, command, token, draftTarget: threadRef });

/** What a shell prints for one wrapped command: still running without `output`. */
const shellOutput = (token: string, output?: string) =>
  `user@host ~ % \u001b]133;C;${token}\u0007` +
  (output === undefined ? "" : `${output}\r\n\u001b]133;D;${token};0\u0007`);

function show(terminalId: string, data: string, pid = 1) {
  appAtomRegistry.set(
    terminalAtom(terminalId),
    AsyncResult.success({
      ...EMPTY_TERMINAL_BUFFER_STATE,
      pid,
      status: "running",
      version: 1,
      output: {
        ...EMPTY_TERMINAL_BUFFER_STATE.output,
        chunks: [{ startOffset: 0, data, byteLength: data.length }],
        nextOffset: data.length,
      },
    }),
  );
}

describe("watchShellCommand", () => {
  it("adds a result for every run, even one that repeats the last", async () => {
    using _terminals = setup();
    for (const token of ["first", "second"]) {
      const run = watch("repeat", "git status", token);
      show("repeat", shellOutput(token, "clean"));
      await run;
    }
    expect(results()).toHaveLength(2);
  });

  it("adds only the newer result when a terminal runs another command", async () => {
    using _terminals = setup();
    const older = watch("superseded", "ls", "older");
    const newer = watch("superseded", "pwd", "newer");
    show("superseded", shellOutput("older", "file") + shellOutput("newer", "/repo"));
    await Promise.all([older, newer]);
    expect(results().map((result) => result.terminalLabel)).toEqual(["$ pwd"]);
  });

  it("adds no result once the shell is replaced", async () => {
    using _terminals = setup();
    using toast = vi.spyOn(toastManager, "add");
    const run = watch("replaced", "sleep 60", "token");
    show("replaced", shellOutput("token"));
    show("replaced", shellOutput("token"), 2);
    show("replaced", shellOutput("token", "late"), 2);
    await run;
    expect(results()).toEqual([]);
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "Command result not added" }),
    );
  });

  it("warns once the terminal can no longer report a started command", async () => {
    using _terminals = setup();
    using toast = vi.spyOn(toastManager, "add");
    const run = watch("lost", "sleep 60", "token");
    show("lost", shellOutput("token"));
    appAtomRegistry.set(terminalAtom("lost"), AsyncResult.failure(Cause.die("session lost")));
    await run;
    expect(results()).toEqual([]);
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "warning", title: "Command result not added" }),
    );
  });
});
