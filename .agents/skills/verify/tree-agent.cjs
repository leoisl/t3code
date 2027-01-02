// A free ACP agent. Prompts: "start A, B" (create_threads), "start 30 idle", "launch A, B" (t3_thread_launch), "wait 5",
// "say <text>" up to a line with only a dot, "question" (plain text), "ask" (a card with three), "ask loose" (a card
// with two that need no answer, like Claude's), "ask one" (your own words; also "ask one then approve"), "run A, B" and "approve" (approvals, in Supervised), "fail",
// "remind 9" (an automation for its own thread, in 9 seconds), "snooze 9". It answers anything else at once, as its children do.
const readline = require("node:readline");

const ON_PURPOSE = "The test agent failed on purpose.";
const sessions = new Map();
const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
let requests = 0;
const waiting = new Map();
/** Asks T3 Code something, such as a permission, and waits for its answer. */
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = `ask-${++requests}`;
    waiting.set(id, resolve);
    send({ id, method, params });
  });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One tool call to T3 Code. Its stdio server only passes calls on to this address. */
async function callTool(session, name, args) {
  const env = Object.fromEntries(
    session.mcpServers
      .flatMap((server) => server.env ?? [])
      .map(({ name, value }) => [name, value]),
  );
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: env.T3_ACP_MCP_AUTHORIZATION,
  };
  let id = 0;
  const post = async (method, params, isNotification) => {
    const body = { jsonrpc: "2.0", method, params, ...(isNotification ? {} : { id: ++id }) };
    const response = await fetch(env.T3_ACP_MCP_ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const session = response.headers.get("mcp-session-id");
    if (session) headers["mcp-session-id"] = session;
    const text = await response.text();
    if (isNotification) return undefined;
    const lines = text.split("\n").filter((line) => line.startsWith("data:"));
    const answers = lines.length
      ? lines.map((line) => JSON.parse(line.slice(5)))
      : [JSON.parse(text)];
    const answer = answers.find((candidate) => candidate.id === id);
    if (answer?.error) throw new Error(answer.error.message);
    return answer?.result;
  };
  const clientInfo = { name: "tree-agent", version: "1" };
  await post("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo });
  await post("notifications/initialized", {}, true);
  const result = await post("tools/call", { name, arguments: args });
  return (result?.content ?? []).map((part) => part.text).join("\n");
}

async function askQuestions(sessionId, kind) {
  const requestedSchema = {
    type: "object",
    properties: {
      color: { type: "string", title: "Color", description: "Which color?", enum: ["Red", "Blue"] },
      sizes: {
        type: "array",
        title: "Sizes",
        description: "Which sizes?",
        minItems: 1,
        items: { anyOf: ["Small", "Medium", "Large"].map((title) => ({ const: title, title })) },
      },
      name: { type: "string", title: "Name", description: "What should it be called?" },
    },
    required: ["color", "sizes", "name"],
  };
  if (kind === " one") {
    requestedSchema.properties = { name: requestedSchema.properties.name };
    requestedSchema.required = ["name"];
  }
  if (kind === " loose") {
    delete requestedSchema.required;
    delete requestedSchema.properties.sizes.minItems;
    delete requestedSchema.properties.name;
  }
  const params = { sessionId, mode: "form", message: "Some questions.", requestedSchema };
  return (await ask("elicitation/create", params))?.content;
}

async function runCommands(sessionId, commands) {
  const options = [
    { optionId: "yes", name: "Allow", kind: "allow_once" },
    { optionId: "no", name: "Reject", kind: "reject_once" },
  ];
  const outcomes = commands.map(async (command) => {
    const toolCall = {
      toolCallId: crypto.randomUUID(),
      title: command,
      kind: "execute",
      status: "pending",
      rawInput: { command, description: `Runs ${command.split(" ")[0]}` },
    };
    const result = await ask("session/request_permission", { sessionId, toolCall, options });
    return `${command}: ${result?.outcome?.optionId ?? "cancelled"}`;
  });
  return (await Promise.all(outcomes)).join("\n");
}

// After a title that it launches: [personal] (account tree_personal), [notify] (reports the end of its first turn),
// @<project id>, and [wait 5], [question], [ask], [ask loose], [ask one], [approve] or [fail] for what the thread does. With "then <prompt>" on
// the next line it sends that prompt to each thread that T3 Code says is stuck, with "then ask me" it asks you, and with
// "then launch A [fail]" it starts another one.
async function answer(session, prompt, sessionId) {
  session.help = /^then (.+)$/m.exec(prompt)?.[1] ?? session.help;
  if (/^Automatic message.*stuck:$/m.test(prompt)) {
    if (!session.help) return "I can't help with that.";
    if (session.help === "ask me") return "I can't solve this. Should I try it another way?";
    if (/^launch /.test(session.help)) return answer(session, session.help, sessionId);
    const threads = [...prompt.matchAll(/thread id: ([^),]+)/g)].map((match) => match[1]);
    for (const threadId of threads)
      await callTool(session, "t3_thread_send", { threadId, message: session.help });
    return `Sent "${session.help}" to ${threads.length}.`;
  }
  const wait = /^wait ([\d.]+)/m.exec(prompt);
  if (wait) await sleep(Number(wait[1]) * 1000);
  const say = /^say\s([\s\S]*?)\n\.$/m.exec(prompt);
  if (say) return say[1];
  const remind = /^remind (\d+)$/m.exec(prompt);
  if (remind) {
    const runAt = new Date(Date.now() + Number(remind[1]) * 1000).toISOString();
    return callTool(session, "schedule_task", {
      title: "Reminder",
      prompt: "wait 3",
      schedule: { type: "once", runAt },
      bindToCurrentThread: true,
    });
  }
  const snooze = /^snooze (\d+)$/m.exec(prompt);
  if (snooze) {
    const snoozedUntil = new Date(Date.now() + Number(snooze[1]) * 1000).toISOString();
    return callTool(session, "t3_thread_organize", { action: "snooze", snoozedUntil });
  }
  if (/^question$/m.test(prompt))
    return "I found two ways. Should I use the old one or the new one?";
  if (/^approve$/m.test(prompt)) return runCommands(sessionId, ["npm test"]);
  const asks = /^ask( loose| one)?( then approve)?$/m.exec(prompt);
  if (asks) {
    const answers = `Answers: ${JSON.stringify(await askQuestions(sessionId, asks[1]))}`;
    return asks[2] ? `${answers}\n${await runCommands(sessionId, ["npm test"])}` : answers;
  }
  if (/^fail$/m.test(prompt)) throw new Error(ON_PURPOSE);
  const commands = /^run (.+)$/m.exec(prompt);
  if (commands)
    return runCommands(
      sessionId,
      commands[1].split(",").map((part) => part.trim()),
    );
  const order = /^(start|launch) (.+)$/m.exec(prompt.trim());
  if (!order || /^Automatic message/m.test(prompt)) return `Done: ${prompt.slice(0, 2000)}`;
  const many = /^(\d+) idle$/.exec(order[2]);
  if (many) {
    const threads = Array.from({ length: Number(many[1]) }, (_, n) => ({
      title: `Idle ${n + 1}`,
      target: {},
    }));
    // One call starts 20 threads at most.
    while (threads.length)
      await callTool(session, "create_threads", { threads: threads.splice(0, 20) });
    return "Started.";
  }
  const titles = order[2].split(",").map((title) => title.trim());
  if (order[1] === "start") {
    const threads = titles.map((title) => ({ title, prompt: "go", target: {} }));
    return callTool(session, "create_threads", { threads });
  }
  const output = [];
  for (const title of titles) {
    const projectId = / @(\S+)/.exec(title)?.[1];
    const input = {
      title: title.replace(/ (\[|@).*/, ""),
      message:
        /\[(wait [\d.]+|question|ask|ask loose|ask one|approve|fail)\]/.exec(title)?.[1] ?? "go",
    };
    if (projectId) input.projectId = projectId;
    if (title.includes("[personal]"))
      input.modelSelection = { instanceId: "tree_personal", model: "tree" };
    if (title.includes("[notify]")) input.notifyOnCompletion = true;
    output.push(await callTool(session, "t3_thread_launch", input));
  }
  return output.join("\n");
}

const models = { currentModelId: "tree", availableModels: [{ modelId: "tree", name: "Tree" }] };

async function handle({ method, params }) {
  if (method === "initialize")
    return {
      protocolVersion: 1,
      agentCapabilities: { loadSession: true },
      authMethods: [],
      agentInfo: { name: "tree-agent", version: "1" },
    };
  if (method === "session/new" || method === "session/load") {
    const sessionId = params.sessionId ?? crypto.randomUUID();
    sessions.set(sessionId, { mcpServers: params.mcpServers ?? [] });
    return { sessionId, models };
  }
  if (method === "session/prompt") {
    const prompt = params.prompt.map((part) => part.text ?? "").join("\n");
    let text;
    try {
      text = await answer(sessions.get(params.sessionId), prompt, params.sessionId);
    } catch (error) {
      if (error.message === ON_PURPOSE) throw error;
      text = `Tool call failed: ${error.message}`;
    }
    const update = { sessionUpdate: "agent_message_chunk", content: { type: "text", text } };
    send({ method: "session/update", params: { sessionId: params.sessionId, update } });
    return { stopReason: "end_turn" };
  }
  return {};
}

readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  const message = JSON.parse(line);
  if (!message.method) {
    waiting.get(message.id)?.(message.result);
    waiting.delete(message.id);
    return;
  }
  if (message.id === undefined) return;
  try {
    send({ id: message.id, result: await handle(message) });
  } catch (error) {
    send({ id: message.id, error: { code: -32603, message: error.message } });
  }
});
