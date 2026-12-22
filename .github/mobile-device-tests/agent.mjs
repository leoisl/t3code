#!/usr/bin/env node
/**
 * A scripted ACP agent, so device tests need no paid model and always see the same turn.
 * A prompt that contains `[[command: {"command": …, "description": …, "output": …}]]` asks to
 * run that command. Nothing is executed: approving it replays `output`.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeReadline from "node:readline";

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const update = (sessionId, body) =>
  send({ method: "session/update", params: { sessionId, update: body } });
const say = (sessionId, text) =>
  update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

const waiting = new Map();
let nextRequest = 1;
const ask = (method, params) => {
  const id = `agent-${nextRequest++}`;
  send({ id, method, params });
  return new Promise((resolve) => waiting.set(id, resolve));
};

const models = {
  currentModelId: "scripted",
  availableModels: [{ modelId: "scripted", name: "Scripted" }],
};

async function prompt({ sessionId, prompt: blocks }) {
  const text = blocks.map((block) => block.text ?? "").join("\n");
  const script = /\[\[command: (\{.*?\})\]\]/s.exec(text);
  if (!script) {
    say(sessionId, "Nothing to run.");
    return { stopReason: "end_turn" };
  }
  const { command, description, output = "" } = JSON.parse(script[1]);
  const toolCallId = NodeCrypto.randomUUID();
  const toolCall = {
    toolCallId,
    title: command,
    kind: "execute",
    status: "pending",
    rawInput: { command, ...(description ? { description } : {}) },
  };
  update(sessionId, { sessionUpdate: "tool_call", ...toolCall });
  const answer = await ask("session/request_permission", {
    sessionId,
    toolCall,
    options: [
      { optionId: "once", name: "Allow once", kind: "allow_once" },
      { optionId: "reject", name: "Reject", kind: "reject_once" },
    ],
  });
  if (answer?.outcome?.outcome === "cancelled") return { stopReason: "cancelled" };
  const approved = answer?.outcome?.optionId === "once";
  update(sessionId, {
    sessionUpdate: "tool_call_update",
    toolCallId,
    status: approved ? "completed" : "failed",
    ...(approved ? { rawOutput: { exitCode: 0, stdout: output, stderr: "" } } : {}),
  });
  say(sessionId, approved ? `The command ran: ${output}` : "The command was declined.");
  return { stopReason: "end_turn" };
}

function handle({ method, params }) {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, promptCapabilities: {} },
        authMethods: [],
        agentInfo: { name: "mobile-device-tests", version: "1" },
      };
    case "session/new":
      return { sessionId: NodeCrypto.randomUUID(), models };
    case "session/load":
      return { models };
    case "session/prompt":
      return prompt(params);
    default:
      return {};
  }
}

NodeReadline.createInterface({ input: process.stdin }).on("line", async (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.method === undefined) {
    waiting.get(message.id)?.(message.result);
    waiting.delete(message.id);
    return;
  }
  const result = await handle(message);
  if (message.id !== undefined) send({ id: message.id, result });
});
