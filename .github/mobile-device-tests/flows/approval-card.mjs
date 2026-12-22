const COMMAND = `node -e "console.log(6 * 7)"`;
const HEADING = /approval needed/i;

/** A Supervised command shows its approval card, and both answers reach the agent. */
export default async function approvalCard({ app, environment, step }) {
  const openRequest = async (title) => {
    const script = { command: COMMAND, description: "Print the answer", output: "42" };
    await app.openThread(environment.environmentId, await environment.askToRun(title, script));
    await app.waitFor(HEADING);
  };

  await step("The card shows the command", async () => {
    await openRequest("Allow a command");
    await app.waitFor("Allow once");
    await app.screenshot("approval-card");
    // The message and the work log name the command too, so read only the card. Its own heading
    // comes last: an element around it can repeat the text of everything inside.
    const labels = (await app.nodes()).map((node) => node.label ?? "");
    const start = labels.findLastIndex((label) => HEADING.test(label));
    const end = labels.findIndex((label, index) => index > start && label.includes("Allow once"));
    const card = labels.slice(start, Math.max(start, end)).filter(Boolean);
    console.log(`The card reads: ${card.join(" | ")}`);
    if (!card.some((label) => label.includes(COMMAND)))
      throw new Error(`The card does not show ${COMMAND}: ${card.join(" | ")}`);
  });
  await step("Allow once runs the command", async () => {
    await app.press("Allow once");
    await app.waitFor("The command ran: 42");
    await app.screenshot("allowed");
  });
  await step("Decline stops the command", async () => {
    await openRequest("Decline a command");
    await app.press(/^Decline$/);
    await app.waitFor("The command was declined.");
    await app.screenshot("declined");
  });
}
