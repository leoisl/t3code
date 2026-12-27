// What no single case looks for, in everything that this run left in the database and in the server's log.
const fs = require("node:fs");
const path = require("node:path");
const { STAND_INS } = require("./app.cjs");

const AUTOMATIC = /^thread-tree:(continue|done|stuck):(.+?):(\d{4}-\d\d-\d\dT[\d:.]+Z)(?::(.*))?$/;
const REAL_CALL =
  /"name":"(runClaude|runCodex|probeClaude|withCodexAppServerClient|ManagedServerProvider\.applyUsage|(Claude|Codex|Cursor|Copilot|OpenCode2?|Antigravity|Kiro|Muse|Pi|Fx)TextGeneration\.)/;

function lastLook(app) {
  const messages = app.rows(
    `SELECT message_id AS id, thread_id AS thread, json_extract(payload_json, '$.text') AS text,
            json_extract(payload_json, '$.creationSource') AS source
     FROM orchestration_v2_projection_messages WHERE role = 'user' AND created_at >= ? ORDER BY created_at`,
    app.startedAt,
  );
  const twice = (keys) => [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index))];
  const automatic = messages.flatMap((message) => {
    const [, kind, , sleep, cases] = AUTOMATIC.exec(message.id) ?? [];
    return sleep ? [{ ...message, kind, sleep, cases: cases?.split(",") ?? [] }] : [];
  });

  const unknown = messages.filter(
    ({ id, text }) => text.startsWith("Automatic message") && !AUTOMATIC.test(id),
  );
  const ended = twice(automatic.map(({ thread, sleep }) => `${thread} ${sleep}`));
  app.report(
    `each sleep ended with one automatic message at most (${automatic.length} messages)`,
    ended.length === 0 && unknown.length === 0,
    [...ended, ...unknown.map(({ id }) => id)].join(),
  );

  // A case is "<child>.<what happened to it>": a failure, a question, or work on it that is done.
  const cases = automatic.flatMap(({ kind, thread, cases }) =>
    cases.map((one) => ({ kind, thread, child: one.split(".")[0], one })),
  );
  const again = twice(cases.map(({ thread, one }) => `${thread} ${one}`));
  const perChild = new Map();
  for (const { kind, thread, child } of cases) {
    if (kind !== "stuck") continue;
    const key = `${thread} ${child}`;
    perChild.set(key, (perChild.get(key) ?? 0) + 1);
  }
  const most = Math.max(0, ...perChild.values());
  app.report(
    `nothing about a child was reported twice, and no trouble more than three times (${cases.length} reports)`,
    again.length === 0 && most <= 3,
    `${again.join()} at most ${most}`,
  );

  const sent = app.rows(
    `SELECT json_extract(payload_json, '$.requestId') AS request, payload_json AS payload
     FROM orchestration_v2_effect_outbox WHERE effect_type = 'runtime-request.respond' AND created_at >= ?`,
    app.startedAt,
  );
  // Only what this window sent. An agent may well say the same thing again.
  const replies = messages.filter(
    ({ id, source }) => source === "web" && !id.startsWith("thread-tree:"),
  );
  const repeated = twice(replies.map(({ thread, text }) => `${thread} ${text}`));
  const answered = twice(sent.map(({ request, payload }) => request ?? payload));
  app.report(
    `no answer, approval or reply arrived twice (${sent.length} answers, ${replies.length} replies)`,
    repeated.length === 0 && answered.length === 0,
    [...repeated, ...answered].join(),
  );

  const strangers = app
    .rows(
      `SELECT DISTINCT provider_instance_id AS id FROM orchestration_v2_projection_runs WHERE requested_at >= ?`,
      app.startedAt,
    )
    .filter(({ id }) => !STAND_INS.includes(id));
  const calls = realCalls(path.join(app.data, "userdata/logs"), Date.parse(app.startedAt));
  app.report(
    "no real account was used",
    strangers.length === 0 && calls.length === 0,
    [...strangers.map(({ id }) => id), ...calls].join(),
  );
}

/** What the server's log says about real providers: a prompt, a title, a version or usage check. */
function realCalls(logs, since) {
  const names = fs
    .readdirSync(logs)
    .filter((file) => file.startsWith("server.trace.ndjson"))
    .flatMap((file) => fs.readFileSync(path.join(logs, file), "utf8").split("\n"))
    .filter((line) => REAL_CALL.test(line))
    .map((line) => JSON.parse(line))
    .filter((span) => Number(span.startTimeUnixNano) / 1e6 >= since)
    .map((span) => span.name);
  return [...new Set(names)];
}

module.exports = { lastLook, realCalls };
