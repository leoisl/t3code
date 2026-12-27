// What no single case looks for, in everything that this run left in the database.
const AUTOMATIC = /^thread-tree:(?:continue|stuck):(.+?):(\d{4}-\d\d-\d\dT[\d:.]+Z)(?::(.*))?$/;

function lastLook(app) {
  const messages = app.rows(
    `SELECT message_id AS id, thread_id AS thread, json_extract(payload_json, '$.text') AS text,
            json_extract(payload_json, '$.creationSource') AS source
     FROM orchestration_v2_projection_messages WHERE role = 'user' AND created_at >= ? ORDER BY created_at`,
    app.startedAt,
  );
  const twice = (keys) => [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index))];
  const automatic = messages.flatMap((message) => {
    const [, , sleep, cases] = AUTOMATIC.exec(message.id) ?? [];
    return sleep ? [{ ...message, sleep, cases: cases?.split(",") ?? [] }] : [];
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

  // A case is "<child>.<what happened to it>".
  const cases = automatic.flatMap((message) =>
    message.cases.map((one) => ({ thread: message.thread, child: one.split(".")[0], one })),
  );
  const again = twice(cases.map(({ thread, one }) => `${thread} ${one}`));
  const perChild = new Map();
  for (const { thread, child } of cases) {
    const key = `${thread} ${child}`;
    perChild.set(key, (perChild.get(key) ?? 0) + 1);
  }
  const most = Math.max(0, ...perChild.values());
  app.report(
    `no failure or question was reported twice, and no child more than three times (${cases.length} reports)`,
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
}

module.exports = { lastLook };
