# Working with threads

Use a separate thread for each task. Choose **New worktree** when a task needs its own Git branch and working directory; threads sharing a checkout share its branch, so T3 Code blocks branch switches while one is running.

## Filter the thread list

On web and desktop, open **Projects** beside Search. If you have multiple environments, expand **All environments** and uncheck the ones you want to hide. This also hides their drafts and search results. Check **All environments** to show everything again.

The app remembers your choices on this device. New environments appear by default. If you hide the last environment that contains your selected project, the filter switches to **All projects**. If you uncheck every environment, the app remembers the project and restores it when you select an environment that contains it.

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

## Start a thread

- **Web and desktop**: **New thread** opens the project picker when you have multiple open projects (unless the sidebar is filtered to one project). `Shift`-click to start in the current project. To reuse an existing worktree, choose **New thread in this worktree** from the branch toolbar.
- **Mobile**: **New thread** uses the current, filtered, or last-opened project. Disable **Settings → General → Use last project** to pick every time.
- **Defaults**: New threads inherit your last mode. See [how T3 Code chooses the model](composer.md#custom-models-and-defaults).

### Start without a project

Threads don't require a project. Pick **No project** (or press `mod+alt+n` on web/desktop) to start a scratch thread in `~/.t3/scratch/<date>-<slug>-<id>`.

- Deleting a scratch thread leaves its folder on disk.
- Git branch, worktree, and diff controls are hidden (and scratch threads are unavailable if your T3 data directory itself is inside a Git repo).
- Choose **Turn into project** from the thread menu to make the folder a project in place. To start a repository, choose **Initialize Git** in [Git actions](./source-control.md#show-git-actions).

### Start in the background and multi-model runs

- **Background start** (web/desktop): Press `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux) in a new thread to submit it and immediately open another draft with the same workspace mode and base branch.
- **Send and go to next** (web/desktop): Press the same shortcut in an existing idle thread to send and open the next thread in the list. After the last thread, it opens a new thread. If your send shortcut already requires `Cmd/Ctrl+Enter`, add `Shift`.
- **Same prompt, multiple models** (web/desktop, Git projects): `Shift`-click models in a new thread's model picker to select several. Sending starts a separate thread and worktree for each model.

## Move a thread on the same machine

Choose **Move to project…** from an idle thread's menu or the command palette. The thread keeps its conversation and link. The next message runs in the destination project folder. Files stay in the folder where you left them.

If a turn fails because its workspace folder is missing, T3 pauses sending and shows recovery options at the end of the conversation. If you restore the folder yourself, use **Check again** to re-enable sending.

- **Change project folder** opens the folder picker on the thread's machine. Threads that use the project folder pick up the new path. For a thread in a missing worktree, **Choose folder** changes that thread's workspace.
- **Continue without project** moves only this thread to an empty folder managed by T3 Code. Use **Move to project…** when you want to attach it to a project again.

## Sidebar layout and organization

- **Resize or hide** (web/desktop): Drag the sidebar's right edge past its minimum width to hide it; hover the left window edge and click or drag the handle to bring it back.
- **Drop files onto a thread** (web/desktop): Drag files from your computer onto any thread row to open it and attach them to its composer.
- **Pin and reorder**: Pin a thread from its menu or drag threads between **Pinned**, **Active**, and **Settled** (or drag out of **Snoozed** to wake). On mobile, use **Arrange threads** or **Move up / Move down** in the thread menu. Custom order syncs across devices (requires an up-to-date server).
- **Undo** (web/desktop): Unpinning, settling, snoozing, archiving, or discarding a draft shows a 5-second **Undo** toast (`mod+z`).
- **Titles**: Choose **Regenerate title** from a thread's menu, or customize title style in **Settings → Threads → Text generation → Thread title instructions** (global or per-project).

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

### Working section (beta)

Enabled by default (**Settings → General → Working section**, per device). Unpinned threads that are actively running—or waiting on subagents, watched PRs, or monitors—collapse into a **Working** section below Active, and return to the top of Active when they finish, fail, or need input.

- **Threads in a group (beta)**: On web and desktop, they move like all others, and come back to their group. While only some of a group's threads are running, the group has a heading in **Active** and one in **Working**. On mobile, a group's threads stay together in **Active**. A pinned group stays in **Pinned** everywhere.
- **Child threads**: On web and desktop, a parent and its child threads move together. They are in **Working** while at least one of them is running and none needs you. When one finishes, fails, or asks something, all of them come back to their place in **Active**, until you settle or answer it. A parent that only sleeps for its child threads does not keep them there.

On web and desktop, drag a thread in **Active** to change its position. When a thread that has no group and no child threads returns from **Working**, it goes to the top of **Active**. The other threads keep their order. You can't reorder the threads in **Working** or drop others there. To add a thread to a group that is there, choose **Add to group…** in the thread's menu.

### Thread groups (beta)

Enable **Settings → Labs → Thread groups** for each machine. The setting belongs to the machine, so web, desktop, and mobile all follow it. A group keeps threads with a shared goal together in the sidebar. Its threads can be in different projects and on different machines.

**Add to group** and **Move to group** hide a group once all its threads are settled. Reopen a thread to list the group again. Typing a listed group's name joins it. Typing a settled group's name creates a separate group.

- **Add threads** (web/desktop): Open a thread's sidebar menu and choose **Add to group…**. When the menu has more organize actions, it is under **Organize**. In the dialog, pick a group, or type a name and click **Create group**. **Remove from group** takes a thread out.
- **Add threads** (mobile): Long press a thread and open **More** (iOS) or **More → Organize** (Android). **Add to group** lists the groups to join and **New group…**, which asks for a name. When there is no group to join, **Add to group…** asks for a name right away. For a thread already in a group, **More → Group** (iOS) lists the other groups, **New group…**, and **Remove from group**; on Android, **Move to group** and **Remove from group** show.
- **Add several threads** (web/desktop): Select the threads and right-click one of them. Choose **Add to group**, then pick a group or **New group…**. When there is no group to join, **Add to group…** opens the same dialog. In both menus, **Add** becomes **Move** when the thread, or any selected thread, is already in a group.
- **Start a thread in a group**: Choose **New thread in group** in the group's **⋯** menu. It opens a draft that joins the group when you send it. When the group's threads are in more than one project or on more than one machine, pick where the thread starts. The draft is separate from the project's normal new-thread draft.
- **Drag** (web/desktop): In **Pinned** and **Active**, drop a thread on a group's heading or between its threads to add it. Drag a thread out of the group to remove it. Drag the heading to move the whole group. In **Active**, groups list above ungrouped threads.
- **Threads an agent starts**: When a thread starts another thread, the new thread joins its group. If the first thread has no group, both join a new group named after it. This also applies to a thread started on a linked machine when both machines have the setting on. A fork joins the group of the thread you forked, and a thread with no group joins a new group with its first fork. Subagents, side chats, delegated tasks, and workflow steps do not join groups, and a thread one of them starts gets no new group. A thread you take out of a group stays out. If you take the first thread out, the next thread it starts joins a new group with it.
- **Ask an agent**: Agents can read each thread's group and add or remove threads, on this machine and on linked machines. Ask one to organize your threads, or schedule a task that keeps them organized. Agents can also choose an icon for a group.
- **What each row shows**: On web and desktop, grouped rows follow your sidebar row settings and show the provider icon without the model name. On mobile, rows show only the details that differ between the group's threads.
- **Collapse a group**: Click or tap its heading. Groups in **Snoozed** and **Settled** start collapsed. On web and desktop, a collapsed group shows its most urgent thread status in place of the count. Mobile shows a status dot. Working and waiting threads take priority over unread results. The thread you have open stays visible. Each device remembers which groups you opened or closed.
- **Act on the group**: Right-click the group's heading or open its **⋯** menu (web/desktop), or long press the heading or tap its **⋯** (mobile). It ungroups the group's threads, or opens **Edit group** to change its name and icon. Pin, settle, reopen, snooze, and wake act on the threads under that heading. **Unpin group** in **Pinned** unpins every pinned thread in the group, also threads in other projects and snoozed threads. Snoozed threads stay snoozed. A group with threads in more than one section has a heading in each. Each thread still has its own menu and hover controls. **Settled** lists a large group one page at a time: a count such as **10+** means more of the group's settled threads are below **Show more**.
- **Order**: A group keeps its place while its threads run, ask for input, or finish. On web and desktop, those that are running list under a heading of their own in the **Working** section, and moving the group's heading in **Active** moves them, too. The first thread in the group lists first, and new threads join below the others. Snoozed and settled threads stay in their sections.
- **Snoozed groups**: A thread you add to a group whose open threads on that machine are all snoozed is snoozed with them, until the latest wake time set when it joins. Settled and archived threads do not count, and a thread that waits on you stays awake. On web and desktop, a thread also stays awake when the group sleeps until another thread settles or a pull request changes.

While the setting is off for a machine, its threads list as normal threads on every device, and its agents cannot see or change groups. The threads keep their groups, which show again when you turn the setting on. A group with threads on several machines shows only the threads from machines that have it on.

Mobile cannot drag threads or add several selected threads to a group; use web or desktop for those. Threads on a machine with an older server cannot join a group until you update it. Rename and ungroup do not reach archived threads, or older settled threads this device has not loaded.

### Group threads by project (beta)

Enable **Settings → Labs → Boring sidebar (group by project)** on web, desktop, or mobile (per device) to group active threads into collapsible project folders. On web and desktop, threads in a thread group list under their group's heading below the folders; drop a thread on the heading or one of its threads to add it, or on its own project's folder to take it out. Pinned threads stay above; Snoozed and Settled stay below. In this mode, the Working section and active thread reordering are disabled (dragging a thread onto the composer on web/desktop still works). On web and desktop, drop a thread on another project's folder to open **Move to project…** with that project first.

On web and desktop, set **Settings → General → Project order** to **Manual**, then drag a project heading onto another heading to move the folder and its threads. Pinned projects stay above unpinned projects.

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

| Action      | When to use          | Effect                                                                                                                                         |
| ----------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Settle**  | Task is done for now | Moves to **Settled**; stays searchable; any new message reactivates it. Closes idle terminals (and stops actions with `stopOnSettle: true`).   |
| **Snooze**  | Defer until later    | Hides until wake time (thread keeps working in the background). Wakes early on approvals, questions, errors, or new messages.                  |
| **Archive** | Out of the way       | Leaves sidebar and search; lives in **Settings → Archive**. Refuses new messages (including from agents and scheduled tasks) until unarchived. |

> Tip: If a scheduled task targets a thread, settle it instead of archiving—archiving causes scheduled runs to fail.

### Settlement rules and hooks

- **Automatic settlement** runs even while your apps are closed. By default, the server settles a thread after 7 days of inactivity or when [its PR](#link-a-pull-request) merges or closes. Active work, pending questions or approvals, and background work the agent is waiting for block automatic settlement. Configure rules in **Settings → Threads** (per environment or **All environments**), including **Keep threads with a PR**. When an agent merges a PR or is woken by its merge or close, it can keep the thread open if work or a question for you is left.
- **Per-thread override**: Click the thread's title above the chat → **Auto-settle behavior → Never** to exempt a single thread.
- **Drag-to-settle** (web/desktop): Press and drag down/up from a thread's **Settle**, **Un-settle**, or **Wake** button to act on a contiguous range (`Esc` cancels).
- **Offline settle/snooze**: Queues locally (**Pending** / **Waiting to sync**) and syncs on reconnect; remote changes take precedence if the thread changed in the meantime.
- **Worktree cleanup on settle**: Enable **Run in the thread's worktree when the thread settles** on a project action (or `"runOnSettle": true` in `t3.json`), e.g. `cargo clean`, to reclaim disk space automatically in worktree threads.

![Dragging down from one thread's Settle button selects the threads below it; releasing settles all of them and the Settled count goes up](./images/drag-to-settle.webp)

### Snooze options

Customize presets in **Settings → Threads → Snooze options** (durations like `3 hours` or times like `9:00 PM tomorrow`), or pick **Snooze → Custom…** for an exact date/time or duration. **Snooze → Indefinitely** keeps a thread snoozed until you wake it (it still wakes early on approvals, questions, errors, or new messages). Choose **Wake thread** to bring a thread back early. Choose **Reschedule** from a snoozed thread's menu to change its wake time.

On web and desktop, a snoozed thread also wakes, and stays awake, when it takes up new work: a scheduled task or another agent writes to it, or something it watches changes. What it was already working on when you snoozed it, it finishes in its sleep. A parent that sleeps for its child threads goes back to sleep after such work. The app has to be open for this. If it wasn't, the thread wakes when you open it.

On web and desktop, pick **Snooze → Until thread settles…** to keep a thread snoozed until another thread is settled, archived, deleted, or moved to another machine. The menu lists up to 12 open threads: those in the same group first, then those in the same project. The choice is saved in the app or browser where you made it, so the thread wakes while that one is open, or the next time you open it.

On web and desktop, a thread with an open linked pull request also has **Snooze → Until the pull request changes**. The thread wakes, without starting a turn, when one of its open pull requests:

- is approved or gets changes requested,
- finishes its checks (one failed check is enough, the others may still run),
- starts to conflict with its base branch,
- is merged or closed. If [automatic settlement](#settlement-rules-and-hooks) applies, the thread moves to **Settled** instead. To leave time for that, it wakes a minute and a half after its last open pull request is merged or closed.

Only changes after you snoozed it count: checks that had already failed don't wake it, but checks that run again do. New comments, reviews without a verdict, and pushes don't wake it. It also wakes when you remove its last pull request link. The row then says why, for example **#123: checks failed**, until you open the thread.

The server looks at the pull request about once a minute, or every 5 minutes when nobody has updated it for half an hour. Like the wait for a thread, this one is saved in the app or browser where you chose it. While that is closed, the thread sleeps on, and it catches up the next time you open it.

## Link a pull request

The server automatically links open PRs matching an unsettled thread's branch. On web/desktop, right-click any PR link in a thread and choose **Link to thread** or **Unlink from thread** to override it.

Merging or closing a PR can settle the thread if you opened it there, checked it out there, or linked it yourself. This also applies to other PRs in the same stack. While any linked PR is open, merging or closing another PR cannot settle the thread.

An agent can also designate a PR for review when it launches a dedicated thread. That PR can settle the review thread even in a separate worktree. A fork keeps the PR link but loses the review designation. Asking for a review in an existing thread or having the agent link a PR for context doesn’t give it that designation.

## Find and reference work

- **Command palette** (`Cmd/Ctrl+K`): Searches threads across connected environments by title, branch, PR, project, and message contents (use `"exact phrase"` for exact matches). On mobile, use the thread list search (or `Cmd+K` on iPad with a keyboard).
- **Copy reference**: Copies the linked PR URL if one exists, otherwise a thread link that pastes into any composer as a thread chip. Use **Copy link** in the thread menu (or **Copy thread** on mobile) to force a thread link, or **Copy other → Thread ID** for scripts and the `t3` CLI.

## Usage limits, subagents, and thread details

- **Usage limits**: When a provider hits a rate/usage limit (**Limited**), press **Resume** in an empty composer after reset (or send a message). If the provider reports a reset time, choose **Resume at reset** or **Snooze until reset**—or enable defaults in **Settings → Threads** (**Resume after usage limits** / **Snooze until limits reset**). If the provider refuses a scheduled resume without giving a new reset time, T3 Code retries after 2, 5, and 15 minutes. Choose **Cancel auto-resume** or stop the thread to cancel the next retry.
- **Subagents**: Follow delegated work in the conversation or tap the agent count beside the collapsed work duration on mobile. On web and desktop, you can also use **Lineage** or the right panel's **Subagents** tab. With proactive panels enabled, the tab opens automatically when a new subagent starts. After you dismiss it, it stays closed until another subagent starts or you reopen it. Stopping a parent thread also stops its delegated subagents. Subagents started internally by the provider are read-only. Message the parent thread instead.
- **Running dev servers** (web/desktop): The thread details card lists local servers started by the thread's terminals or Claude agent with their ports. Click one to open it in the browser panel, or **Stop** to end it (macOS/Linux only).
- **Customize thread details**: Right-click the thread details card or open **Settings → Appearance → Thread details** to show or hide rows. [Git actions](./source-control.md#show-git-actions) is hidden by default on web and desktop.

## Open a thread beside the one you are in

On web and desktop, subagents, side chats, and [threads on linked machines](./remote-access.md#read-a-linked-machines-threads) open as a tab in the right panel by default so your main thread stays visible.

![The right panel, highlighted, open beside a thread. Its + button opens a new tab: Browser, Terminal, Files, Diff, Pull request, Linked items, Device, or Side chat](./images/right-panel.webp)

- Hold `Cmd`/`Ctrl` while clicking (or middle-click) to open in the main view instead.
- Change the default in **Settings → Chat → Open subagents and side chats in**.
- From a right-panel tab, choose **Open in main view** to promote it.
- On mobile, they open in the inspector where available, or full screen otherwise.

### Any two threads side by side

On web and desktop, any thread can open beside the one you are in, for example a thread next to the one that started it. The open thread stays on the left. The other one gets the right panel, with its own composer, model, questions, and approvals.

- **Open**: `Alt`-click (`Option` on a Mac) a thread in the sidebar, or choose **Open beside** from its right-click menu. In the open thread's title menu and in the command palette, **Open beside** lists threads to choose from: its parent and the threads it started come first.
- **Which side has the keyboard**: The line below a thread's title shows it. Typing, `Esc`, Find, the shortcuts for the open thread, and the command palette act on that side.
- The two stay together: the right side comes back when you reload or return to the thread on the left. Another thread on the left has a right panel of its own.
- **Files**: A diff, or a file you open in the panel, belongs to the thread's own folder, so it opens that thread in the main view. **Back** returns to both threads. For its terminal, choose **Open in main view** first.
- Both threads must be on the same machine.

## Pop a thread out into its own window (beta)

In the desktop app, enable **Settings → Labs → Thread pop-out windows**. Then choose **Pop out into window** from the thread's title menu, its right-click menu in the sidebar, or the command palette. You can also bind a key to `thread.popout`. The thread opens in its own window, so you can keep it on another screen while you work in the main window.

- A pop-out shows one thread with its thread details, terminal, and right panel. Files, diffs, pull requests, and commands you open or run there stay in that window. It has no thread list.
- To bring a thread back, choose **Return to main window** from the pop-out's title menu, or **Bring back here** in the main window. Closing the pop-out also returns the thread, and leaves the main window where it is. A running turn and open terminals continue.
- When you follow a link to another thread from a pop-out, its own window comes forward if it has one. Otherwise, the thread opens in the main window. A quote takes you to the quoted text in the window that shows it.
- New threads, Settings, and the command palette open in the main window. The pop-out stays open.
- A browser tab that the desktop app hosts stays in the main window. Its tab in the pop-out offers **Return to main window to view browser**. Side chats and other threads opened as right-panel tabs show again when the thread returns.
- Pop-outs close with the main window.

## Side chats

Ask a quick side question about a thread without polluting its history. A side chat starts with the parent thread's context, folder, model, and permissions while the parent keeps working.

- **Start** (web/desktop): Send `/side <question>` or `/btw <question>`, or choose **Side chat** from the right panel's **+** menu.
- **Ask about a passage** (web/desktop): Select text in an assistant message or an HTML preview in the chat and click **Ask in side chat**. A new side chat opens with the selection quoted in its composer. Nothing is sent until you send it, and the parent thread's draft stays as it is. The action shows once the thread's worktree is set up, and needs a server that supports side chats.
- Side chats stay in their original project. To continue in another project, choose **Fork from this response** under a reply, then move the new thread. On web and desktop, **Context from** links back to the thread that supplied the side chat's context.
- **Find later**: Listed under **Side chats** in thread details (web/desktop) or above the composer (mobile); hidden from the main sidebar.
- **Bring results back**: Click **Add to chat** in the side chat, or `@`-mention its title in the parent composer (not readable by external OpenCode servers).
- **Lifecycle**: Closing an unused side chat deletes it. Deleting or archiving the parent thread deletes or archives its side chats.
