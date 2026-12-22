/** A Supervised command shows its approval card, and both answers reach the agent. */
export default async function approvalCard({ app, environment, step }) {
  const ask = (title) =>
    environment.askToRun(title, {
      command: `node -e "console.log(6 * 7)"`,
      description: "Print the answer",
      output: "42",
    });

  await step("The card shows the command", async () => {
    await app.openThread(environment.environmentId, await ask("Allow a command"));
    await app.waitFor("Approval needed");
    await app.waitFor("console.log(6 * 7)");
    await app.screenshot("approval-card");
  });
  await step("Allow once runs the command", async () => {
    await app.press("Allow once");
    await app.waitFor("The command ran: 42");
    await app.screenshot("allowed");
  });
  await step("Reject declines the command", async () => {
    await app.openThread(environment.environmentId, await ask("Reject a command"));
    await app.waitFor("Approval needed");
    await app.press("Reject");
    await app.waitFor("The command was declined.");
    await app.screenshot("rejected");
  });
}
