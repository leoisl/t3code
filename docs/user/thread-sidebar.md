# Working with threads

## Start a thread

Choose **New thread** and a project. On web or desktop, Shift-click to use the current project. Mobile reuses the last project unless you turn off **Settings → General → Use last project**.

Threads in one checkout share files and a branch. Choose **New worktree** for isolation, or **New thread in this worktree** in the branch toolbar to share one. On web and desktop, Shift-click several models in a new Git thread to give each the same prompt in its own worktree.

Press `Cmd/Ctrl+Enter` to send and open another draft or, from an idle thread, advance to the next thread. Add Shift if that's already your send shortcut.

### Start without a project

Pick **No project** (`mod+alt+n` on web or desktop). **Turn into project** keeps the scratch folder in place. Use [Git actions](./source-control.md#show-git-actions) → **Initialize Git** for version control. Deleting the thread leaves its folder under `~/.t3/scratch`. Scratch threads aren't available inside a Git-managed T3 data directory.

## Move or repair a thread

Choose **Move to project…** on an idle thread. The conversation, its side chats and [subagents](./subagents.md), and its link follow you. Files stay behind. A side chat or subagent that is still working, or a subagent with its own worktree, blocks the move. [Moving between machines](./remote-access.md#continue-a-thread-on-another-machine) can transfer files too.

For a missing workspace, restore it and choose **Check again**, **Choose folder** for a worktree, or **Continue without project** for an empty folder. **Change project folder** affects every thread using that project folder.

## Find and organize work

- Search by title, branch, PR, project or message with `Cmd/Ctrl+K` or mobile thread search. Quote an exact phrase. Missing results? On web or desktop check **Projects → All environments** beside Search. Drag the left window edge to restore a hidden sidebar.
- **Copy reference** prefers the PR. Use **Copy link** (**Copy thread** on mobile) for the conversation or **Copy other → Thread ID** for scripts.
- Pin or drag threads to reorder them. On mobile use **Arrange threads**. **Settings → General → Working section** moves busy threads out of Active until they finish or need you. **Boring sidebar (group by project)** disables this and manual thread ordering.
- Enable **Settings → Labs → Thread groups** on each machine. From the thread menu choose **Add to group**, **Move to group** or **Remove from group** (long-press → **More** on mobile). Use the group menu to start a thread, edit or ungroup. Reopen a settled member to find a fully settled group. Joining an entirely snoozed group can snooze the new member too.

### Switch between work and personal

On web and desktop, the icons above **Settings** switch the sidebar between **All projects**, **Work**, and **Personal**. A thread is personal when the name of the account that runs it starts with "Personal", and work otherwise. An account without a name of its own, only its provider's, such as "Claude", goes by its ID instead: `personal-claude` is personal. To move an account to the other profile, change its **Display name** in **Settings → Providers**.

- Opening a thread from another profile, for example from the command palette, switches the sidebar to that profile. So does continuing the open thread on an account from another profile. Reloading keeps the profile you chose.
- In **Work** or **Personal**, a new thread uses an account of that profile. If the model it would [start with](composer.md#custom-models-and-defaults) belongs to the other profile, also as the project's own default, it takes the one you used last in this one. The model picker, `@` and [prompt links](prompt-links.md) offer only this profile's models. **All projects** offers every model, and so does a thread that has started.
- While its message box is empty, a new thread goes along when you pick another profile, also with a model you picked by hand. Once you have begun to write, it keeps its account until you pick another model.
- If no account of the profile is switched on, a new thread can't be sent, and the message box says so. What you write waits for the first account of the profile that you switch on, or for you to pick a model of the other one.
- A dot marks a profile with threads that are running, finished, failed, or waiting for you.
- Choosing a profile clears the project filter.
- **Keys**: `Ctrl+1` for **All projects**, `Ctrl+2` for **Work** and `Ctrl+3` for **Personal** on macOS; `Alt+1`, `Alt+2` and `Alt+3` on Windows and Linux. They work while you type, but not in the terminal. A key that you bind to something else in **Settings → Keybindings** is yours. The command palette has **Switch to Work** and so on.
- **Swipe**: On macOS, swipe left or right with two fingers over the sidebar to go one profile further. Over the chat, the same swipe still goes back and forward.
- **Color**: **Work** and **Personal** each tint the sidebar. Right-click an icon to choose another color or none.
- A **Settled** count such as **3+** means older threads are not loaded yet. Open **Settled** to load them.

### Child threads

On web and desktop, a thread that an agent started from another thread lists below that thread, at any depth. For example, ask an agent: "Start a thread for each part: rounding, tests, docs." Forks, side chats, subagents, and delegated tasks are not child threads.

- **Fold**: Click the arrow before the parent's title, or press `←` and `→` on its row. A folded parent shows the most urgent status of the threads below it. Each browser or app remembers what you folded.
- **The parent sleeps**: Once it has finished its turn, the parent sleeps by itself until all its child threads are settled, archived, or deleted. It stays above them in the list, in gray, with **Until 2 children settle**. Child threads that your current profile or a filter hides count too. While the list shows none of its open child threads, the parent is in **Snoozed**, unless it is pinned or needs you itself.
- **The parent continues**: A few seconds after you settle the last one, the parent gets one automatic message that lists the finished threads, and starts a turn with its own model and modes. If you archived or deleted all of them, it only wakes.
- **The parent helps**: When a child thread fails, or asks a question in a card or at the end of its answer, you have two minutes to deal with it. Then the sleeping parent gets one automatic message about it, tries to help, and sleeps again. It hears of each failure or question once, and of the same child thread at most three times until you write to one of the two. After six of these messages in a row it hears no more, so a parent that starts a new thread for each one that fails doesn't go on for ever. The stuck thread is yours then, with an alert. The count starts again when you write to the parent, or when it hears that a child thread that wasn't stuck is done. Each message costs a turn. Approvals and cards for secrets always wait for you. To switch this off, use **Settings → General → Notifications → Tell a parent about stuck child threads**.
- **They go together**: When you snooze, wake, settle, reopen, or archive a parent, or restore it from the archive, the same happens to all child threads below it, at any depth. One **Undo** brings them all back. After a snooze, they wake at the same time as the parent, or when you wake it. A child thread that waits for your approval stays as it is, and so does one that still works or asks you something when you settle or archive the parent. A notice names it. Reopening and restoring bring back only what went along with the parent, not what you finished before. Deleting a parent leaves its child threads alone.
- **You decide**: Wake the parent, and it is left alone until it starts another child thread, unless it was still working when it woke. If you send it a message, it answers and then sleeps again. If you snooze a sleeping parent for a time, it goes back to sleep after that while any of its child threads is still open. If you settled all of them by then, it only wakes. A parent that you settled or archived is never continued, and neither is one you stopped or one that waits for you.

In the parent's chat, a strip above the message box shows each open child thread with its status. Click one to open it. You can approve requests and answer question cards of child threads right there.

A child thread keeps a row of its own when you pin it, when it is in a different group, or when its parent is not listed, for example because the child thread still worked when you settled the parent. With the Boring sidebar on, a child thread in another project stays in the folder of that project.

To take a child thread out of the tree, pin it or move it to another group. It then also stays when you snooze or settle its parent.

With thread groups on, a parent and its child threads share a group named after the parent. While that group lists nothing else, it shows no heading, and the parent's row stands for it. The heading appears when you add another thread, rename the parent, or move the parent to a new group with another name. When you move the parent to another group, or take it out of its group, its child threads in that group go along.

T3 Code has to be open for a parent to fall asleep, get a message, or continue. If it was closed, it catches up at the next start. Child threads from before your first start with this feature are listed below their parents, but never put one to sleep.

### Alerts

On web and desktop, these rules apply to sounds, system notifications, and notices in the app. They come on top of your choices in **Settings → General → Notifications**, where you can switch off the first two.

- **Profiles**: In **Work**, only work threads alert you, and in **Personal** only personal ones. **All projects** alerts for every thread. The dots on the profile icons don't change.
- **Child threads**: One that finishes stays quiet while its parent works or sleeps for it. When all are finished, you get one alert for the parent, because they wait for you to settle them. An approval alerts you at once. A failure or a question alerts you only if the child thread is still stuck after its parent's turn.
- **Mute**: Choose **Mute alerts** from a thread's menu or the command palette. This also mutes the threads it started. To hear from one of them again, choose **Unmute alerts** there. A crossed-out bell marks muted threads.

This browser or app remembers these choices. They don't change the alerts on your phone.

### Groups and families in Working

On web and desktop, threads in a group and child threads go to **Working**, too:

- **Threads in a group (beta)**: They move like all others, and come back to their group. While only some of a group's threads are running, the group has a heading in **Active** and one in **Working**, and moving the one in **Active** moves them all. On mobile, a group's threads stay together in **Active**. A pinned group stays in **Pinned** everywhere.
- **Child threads**: A parent and its child threads move together. They are in **Working** while at least one of them is running and none needs you. When one finishes, fails, or asks something, all of them come back to their place in **Active**, until you settle or answer it. A parent that only sleeps for its child threads does not keep them there.

When a thread that has no group and no child threads returns from **Working**, it goes to the top of **Active**. The other threads keep their order. You can't reorder the threads in **Working** or drop others there. To add a thread to a group that is there, choose **Add to group…** in the thread's menu.

### Groups with the Boring sidebar

On web and desktop, threads in a thread group list under their group's heading below the project folders. Drop a thread on the heading or on one of its threads to add it, or on its own project's folder to take it out.

## Answer waiting threads one by one

On web and desktop, **Needs me** below Search shows how many threads of the chosen profile wait for you. Click it, press `mod+alt+j`, or choose **Needs me** in the command palette.

The page shows one card per thread, with your last message, the agent's last answer, and what it needs. When you have answered, the next card comes. The order stays as it is while you work through it: threads that are blocked, then failed ones, then those that ask you something in their answer, then finished ones you have not read. In each part, the one that waits longest is first. New ones join at the end. The machine and project filters of the sidebar don't apply here.

| Key         | Action                                                     |
| ----------- | ---------------------------------------------------------- |
| `mod+enter` | Approve the first approval                                 |
| `D`         | Decline it                                                 |
| `1` to `9`  | Choose an answer to a question                             |
| `Enter`     | Send what you chose or typed, or go to the next question   |
| `R`         | Write a reply                                              |
| `S`, `Z`    | Settle or snooze the thread                                |
| `J`, `K`    | Next or previous card. A skipped card comes round again    |
| `O`         | Open the thread. Back returns to its place among the cards |
| `Esc`       | Leave the text box, or the page. It never settles anything |

- To answer a question with none of its choices, click the button. No key does that.
- If a thread moves on without you, for example because you answered on your phone, the card says so and nothing is sent. Text you typed stays until you go on.
- A child thread whose parent sleeps until it is settled stays on the page until you settle it, also when you have read it.
- A thread that waits on an approval or a question can't be settled before you answer.

**Asks you**: When an agent ends its turn with a question in its text, its row shows **Asks you** in place of **Done**, until you reply or settle the thread. T3 Code only looks at the end of the answer, so it can miss a question that is followed by more text.

**While you were away**, the second tab, lists what failed, finished, or was settled before you read the answer, and which pull requests were merged or closed. It covers the time since your last break of at least 30 minutes on this device, the last 24 hours, or the last 7 days.

## Settle, snooze, and archive

Use the thread menu. On web and desktop, `mod+z` undoes a change while the notice is visible.

- **Snooze** until a preset time, **Custom…** or **Indefinitely**. Work continues. Input requests, errors and messages can wake it early. Expand **Snoozed** in the sidebar and choose **Wake thread**. Edit presets in **Settings → Threads → Snooze options**.
- **Settle** keeps the thread searchable. Reopen from **Settled** or send a message. Idle terminals close and [settle actions](./t3-json.md) can run. Check [worktree cleanup](./project-settings.md#storage-cleanup) before leaving uncommitted work.
- **Archive** removes it from search and blocks messages, including scheduled tasks. Restore in **Settings → Archive**.

On web and desktop, drag from **Settle**, **Un-settle** or **Wake** across several rows. Press `Esc` to cancel.

![Dragging down from one thread's Settle button selects the threads below it; releasing settles all of them and the Settled count goes up](./images/drag-to-settle.webp)

### More ways to snooze

Choose **Reschedule** from a snoozed thread's menu to change its wake time.

On web and desktop, a snoozed thread also wakes, and stays awake, when it takes up new work: a scheduled task or another agent writes to it, or something it watches changes. What it was already working on when you snoozed it, it finishes in its sleep. A parent that sleeps for its child threads goes back to sleep after such work. The app has to be open for this. If it wasn't, the thread wakes when you open it.

On web and desktop, a thread with a [scheduled task](./project-settings.md#scheduled-tasks-and-webhooks) of its own starts its **Snooze** menu with **Until the next automation**, with the time next to it. The thread comes back when that run starts. Paused tasks, webhooks, and tasks that start a new thread for each run don't count. If you change or delete the task afterwards, the thread still wakes at the time you picked.

On web and desktop, pick **Snooze → Until thread settles…** to keep a thread snoozed until another thread is settled, archived, deleted, or moved to another machine. The menu lists up to 12 open threads: those in the same group first, then those in the same project. The choice is saved in the app or browser where you made it, so the thread wakes while that one is open, or the next time you open it.

On web and desktop, a thread with an open linked pull request also has **Snooze → Until the pull request changes**. The thread wakes, without starting a turn, when one of its open pull requests:

- is approved or gets changes requested,
- finishes its checks (one failed check is enough, the others may still run),
- starts to conflict with its base branch,
- is merged or closed. If [automatic settlement](#link-a-pull-request) applies, the thread moves to **Settled** instead. To leave time for that, it wakes a minute and a half after its last open pull request is merged or closed.

Only changes after you snoozed it count: checks that had already failed don't wake it, but checks that run again do. New comments, reviews without a verdict, and pushes don't wake it. It also wakes when you remove its last pull request link. The row then says why, for example **#123: checks failed**, until you open the thread.

The server looks at the pull request about once a minute, or every 5 minutes when nobody has updated it for half an hour. Like the wait for a thread, this one is saved in the app or browser where you chose it. While that is closed, the thread sleeps on, and it catches up the next time you open it.

On web and desktop, a thread that you add to a group whose threads all sleep stays awake when the group sleeps until another thread settles or a pull request changes.

## Link a pull request

Open PRs matching the branch link automatically. Right-click a PR link on web or desktop to link or unlink it. By default, seven idle days or a merged or closed PR can settle a thread. Other open linked PRs prevent PR-based settlement. Active work and pending input block automatic settlement.

Change the rules in **Settings → Threads** or choose the thread title → **Auto-settle behavior → Never**. See [PR watching](./source-control.md#linked-pull-requests-and-watching).

## Resume after a usage limit

Choose **Resume** in an empty composer after reset. If the provider gives a reset time, choose **Resume at reset** or **Snooze until reset**. Set defaults in **Settings → Threads**. A thread set to resume continues early once its usage readings show the used-up limit clearing. Choose **Cancel auto-resume** to stop retries.

- **Delegated work** can wait up to five minutes for a known quota reset. For longer waits, the parent receives the limit and reset time. Settling or archiving the parent prevents automatic retries of its local subagents. A **Resume at reset** choice on the child still applies. Cancel a task you’ve replaced so it stays stopped.
- **Workflow steps** follow the workflow’s retry policy. You can still choose **Resume at reset** on a specific step.

## Side chats

On web or desktop send `/side <question>` or `/btw <question>`, or select reply text and choose **Ask in side chat**. The side chat shares the parent's folder, permissions and starting context. Find it under **Side chats** in thread details or above the mobile composer. Choose **Add to chat** to bring back results. Deleting or archiving the parent also affects its side chats.

![The right panel, highlighted, open beside a thread. Its + button opens a new tab: Browser, Terminal, Files, Diff, Pull request, Linked items, Device, or Side chat](./images/right-panel.webp)

Side chats and [subagents](./subagents.md) open beside the thread. Cmd/Ctrl-click to open in the main view. Change the default in **Settings → Chat**. For a separate desktop window enable **Settings → Labs → Thread pop-out windows** and choose **Pop out into window** from the thread menu.

### Any two threads side by side

On web and desktop, any thread can open beside the one you are in, for example a thread next to the one that started it. The open thread stays on the left. The other one gets the right panel, with its own composer, model, questions, and approvals.

- **Open**: `Alt`-click (`Option` on a Mac) a thread in the sidebar, or choose **Open beside** from its right-click menu. In the open thread's title menu and in the command palette, **Open beside** lists threads to choose from: its parent and the threads it started come first.
- **Which side has the keyboard**: The line below a thread's title shows it. Typing, `Esc`, Find, the shortcuts for the open thread, and the command palette act on that side.
- The two stay together: the right side comes back when you reload or return to the thread on the left. Another thread on the left has a right panel of its own.
- **Files**: A diff, or a file you open in the panel, belongs to the thread's own folder, so it opens that thread in the main view. **Back** returns to both threads. For its terminal, choose **Open in main view** first.
- Both threads must be on the same machine.
