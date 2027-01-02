import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type ComponentProps, useRef, useState } from "react";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { BackgroundThreadContext } from "../components/chat/backgroundThread";
import { BesideThreadHeader } from "../components/chat/BesideThreadHeader";
import type { ChatComposerHandle } from "../components/chat/ChatComposer";
import { ComposerPendingUserInputPanel } from "../components/chat/ComposerPendingUserInputPanel";
import { useChatShortcuts } from "../components/chat/useChatShortcuts";
import { usePasteToFocusComposer } from "../components/chat/usePasteToFocusComposer";
import type { PendingUserInput } from "../session-logic";
import { readFocusedBesideRef } from "./besideFocus";

const environmentId = EnvironmentId.make("env");
const right = { environmentId, threadId: ThreadId.make("right") };
const question = {
  requestId: "ask",
  createdAt: "2026-12-27T00:00:00.000Z",
  dismissible: false,
  responseCapability: "live",
  questions: [
    {
      id: "color",
      header: "Color",
      question: "Which?",
      options: [{ label: "Red" }, { label: "Blue" }],
    },
  ],
} as unknown as PendingUserInput;

type Side = "left" | "right";

/** One of the two chats: its messages, a button that goes away when pressed, and maybe a question. */
function Chat(props: { side: Side; asks: boolean; got: string[] }) {
  const { side, asks, got } = props;
  const beside = side === "right";
  const [composerElement, setComposerElement] = useState<HTMLDivElement | null>(null);
  const [isApproved, setApproved] = useState(false);
  const composerRef = useRef({
    insertTextAtEnd: (key: string) => got.push(`${side} types ${key}`) > 0,
    pasteTextAtEnd: (data: DataTransfer) => got.push(`${side} pastes ${data.getData("text")}`) > 0,
    isModelPickerOpen: () => false,
  } as Partial<ChatComposerHandle> as ChatComposerHandle);
  useChatShortcuts({
    enabled: !beside,
    embedded: beside,
    beside,
    composerElement,
    keybindings: [],
    scriptKeybindings: [],
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
      modelPickerOpen: false,
    }),
    threadFindActive: false,
    composerRef,
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: {},
    fallback: () => undefined,
  });
  usePasteToFocusComposer(ThreadId.make(side), composerRef, beside);
  return (
    <>
      <p>Words on the {side}</p>
      <button type="button">Rest on the {side}</button>
      {isApproved ? null : (
        <button type="button" onClick={() => setApproved(true)}>
          Approve on the {side}
        </button>
      )}
      <div ref={setComposerElement}>
        {asks ? (
          <ComposerPendingUserInputPanel
            pendingUserInputs={[question]}
            cwd={undefined}
            threadRef={right}
            respondingRequestIds={[]}
            answers={{}}
            questionIndex={0}
            onToggleOption={(_id, value) => got.push(`${side} picks ${value}`) > 0}
            onAdvance={() => {}}
            onSubmit={() => {}}
            onDismiss={() => {}}
          />
        ) : null}
      </div>
    </>
  );
}

function TwoThreads(props: {
  got: string[];
  asks?: Side;
  isMaximized?: boolean;
  isHidden?: boolean;
  isListed?: boolean;
}) {
  return (
    <div inert={props.isHidden === true}>
      <div data-chat-column-maximized-away={props.isMaximized ? "true" : "false"}>
        <Chat side="left" asks={props.asks === "left"} got={props.got} />
      </div>
      <div data-side-chat-pane="right" data-testid="pane" tabIndex={-1}>
        <BesideThreadHeader
          threadRef={right}
          title="Right"
          shell={props.isListed === false ? null : ({} as EnvironmentThreadShell)}
          projectId={ProjectId.make("project")}
          poppedOut
          onClose={() => {}}
        />
        <BackgroundThreadContext value>
          <Chat side="right" asks={props.asks === "right"} got={props.got} />
        </BackgroundThreadContext>
      </div>
    </div>
  );
}

it.each<
  { name: string; key: string; press: string; got: string } & Omit<
    ComponentProps<typeof TwoThreads>,
    "got"
  >
>([
  { name: "a letter on the right", key: "x", press: "Words on the right", got: "right types x" },
  { name: "a letter on the left", key: "x", press: "Words on the left", got: "left types x" },
  // The button goes away with the focus, which then falls to the page.
  {
    name: "a letter after a right button is gone",
    key: "x",
    press: "Approve on the right",
    got: "right types x",
  },
  {
    name: "a letter on a maximized right",
    key: "x",
    press: "Words on the right",
    isMaximized: true,
    got: "right types x",
  },
  {
    name: "a digit on the right, with a question on the left",
    key: "1",
    press: "Words on the right",
    asks: "left",
    got: "right types 1",
  },
  {
    name: "a digit on the left, with a question on the right",
    key: "1",
    press: "Words on the left",
    asks: "right",
    got: "left types 1",
  },
  {
    name: "a digit for a question on the right",
    key: "1",
    press: "Words on the right",
    asks: "right",
    got: "right picks Red",
  },
  {
    name: "a digit for it after a right button is gone",
    key: "1",
    press: "Approve on the right",
    asks: "right",
    got: "right picks Red",
  },
])("$name: $got", async ({ key, press, got, ...shown }) => {
  const received: string[] = [];
  await using screen = await render(<TwoThreads got={received} {...shown} />);

  await userEvent.click(screen.getByText(press));
  await userEvent.keyboard(key);

  expect(received).toEqual([got]);
});

it("pastes on the side with the keyboard, whatever text is selected", async () => {
  const received: string[] = [];
  await using screen = await render(<TwoThreads got={received} />);
  const words = screen.getByText("Words on the left").element();
  await userEvent.click(words);
  getSelection()!.selectAllChildren(words);
  screen.getByText("Rest on the right").element().focus();

  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", "it");
  words.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));

  expect(received).toEqual(["right pastes it"]);
});

it("gives the keyboard back when the right thread is archived, and none to threads out of sight", async () => {
  const received: string[] = [];
  await using screen = await render(<TwoThreads got={received} />);
  await userEvent.click(screen.getByText("Approve on the right"));
  expect(readFocusedBesideRef()).toEqual(right);

  await screen.rerender(<TwoThreads got={received} isHidden />);
  await userEvent.keyboard("x");
  expect(received).not.toContain("right types x");

  await screen.rerender(<TwoThreads got={received} isListed={false} />);
  expect(readFocusedBesideRef()).toBeNull();
});
