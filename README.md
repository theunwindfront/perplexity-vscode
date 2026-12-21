<p align="center"><img src="media/logo.png" width="96" alt="Perplexity Chat logo"></p>

<h1 align="center">Perplexity Chat for VS Code and Antigravity</h1>

<p align="center">
  <a href="https://github.com/theunwindfront/perplexity-vscode/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/theunwindfront/perplexity-vscode?label=release&color=0A4A66"></a>
  <a href="https://github.com/theunwindfront/perplexity-vscode/releases"><img alt="Downloads from releases" src="https://img.shields.io/github/downloads/theunwindfront/perplexity-vscode/total?label=downloads&color=25C2D6"></a>
  <a href="https://github.com/theunwindfront/perplexity-vscode/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/theunwindfront/perplexity-vscode?style=social"></a>
  <a href="https://github.com/theunwindfront/perplexity-vscode"><img alt="Visits" src="https://visitor-badge.laobi.icu/badge?page_id=theunwindfront.perplexity-vscode&left_text=visits&right_color=%230A4A66"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/theunwindfront/perplexity-vscode?color=blue"></a>
</p>

<p align="center">
  <a href="https://github.com/theunwindfront/perplexity-vscode/releases/latest"><b>Download the latest release</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/theunwindfront/perplexity-vscode/stargazers"><b>Star this repo to save it</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/theunwindfront/perplexity-vscode/issues"><b>Report a problem</b></a>
</p>

Chat with Perplexity Computer inside your editor. Works in VS Code and in VS Code-based editors such as Antigravity, Cursor and Windsurf. It drives the [Perplexity CLI](https://github.com/perplexityai/perplexity), so it uses your existing sign-in and credits. There's no API key.

![A chat tab showing a reply with folded work steps, a code block and a changed-files card](media/screenshot.png)

The screenshot shows the chat tab with a sample conversation.

This is an independent, community-made extension. It is not published by Perplexity.

## Features

- **Sessions side bar:** the Perplexity icon in the activity bar lists your sessions, grouped by day. Click one and it opens as a chat tab in the editor area, next to your code tabs. A session that's already open is brought to the front instead of opened twice.
- **History per project:** each project folder has its own chat history. The side bar shows the open project's sessions by default: sessions started in this folder, sessions filed in its Perplexity Project (a GitHub checkout is filed under its repository), including ones started on the web or another device, and any you add by hand. Right-click a session for Add to This Project or Remove from This Project. The globe button switches to all projects. You can search sessions, show archived ones, and see unread counts on the icon.
- **Chat tabs:** open several chats at once, move them to the side or to a new window, and get them back after a window reload. You can also continue a session in a terminal.
- **Session actions:** hover a session to open it to the side, rename or archive it. Right-click for pin, copy ID or link, export, stop and delete.
- **Model picker:** presets (Light, Standard, High, Ultra) or a specific model, with reasoning effort and speed, loaded live from your account. The model in use is named on the picker button, in the chat header and on each reply.
- **Switch model mid-chat:** change the model, reasoning or speed at any time, even in a running conversation. Your next message continues the chat in a copy of the session on the new settings, with the full history. The chat tab stays the same and a divider marks the switch.
- **Context:**
  - `@file` and `@file#L10-20` mentions, with autocomplete.
  - `@problems` (errors and warnings), `@diff` (your uncommitted changes), `@selection` and `@tabs` (open editor tabs).
  - Alt+K inserts a reference to your current selection, or use right-click → Add to Chat in the editor, Explorer or Source Control.
  - A toggle includes the open file or selection. You can also drag files in, paste or attach images, and add notebook cells.
- **Voice:** the microphone button records on your machine, and Perplexity transcribes the clip and replies.
- **Actions:**
  - Fix with Perplexity: a quick fix on errors and warnings, and on failed tests.
  - Resolve merge conflicts, review the last commit, and generate a commit message from staged changes.
- **Checkpoints and change review:** before and after each turn, the extension takes a snapshot of the project folder. When a turn changes files, a card lists them with lines added and removed.
  - Keep or Undo each file from the card, or open it: changed blocks are highlighted, with Keep and Undo above each block.
  - Undo puts back what was there before the turn, so your own uncommitted edits stay. Your Git staging area is never touched.
  - **Rewind:** hover one of your messages and choose Rewind to put the files back to how they were before it. The conversation is kept, and the rewind can itself be undone.
  - Snapshots live in the extension's storage, not in your repository, and the folder doesn't need to be a Git repository.
- **Replies:**
  - Work steps fold into a single row.
  - Code blocks have buttons to copy, insert at the cursor, open as a new file, and run (for shell blocks).
  - File references open in the editor. Selecting reply text gives a Quote button.
  - Hover one of your messages to copy it or edit and resend it.
  - File diffs, web sources, progress notes, sub-agents, files Perplexity made and warnings appear inside the reply.
- **Questions:** when Perplexity asks you something, the question appears as a card with its options and a text box. Answers marked as secret are sent but not shown or saved.
- **Message queue:** type your next message while a reply is running. It's sent when the reply finishes, and you can remove it from the queue before then.
- **Chat options** (the sliders button):
  - **Economy** (on by default): uses the lowest-credit model (`Computer-1`, configurable via `perplexity.economyModel`) for new chats without a model choice, skips automatic editor context, caps added context at 12,000 characters and asks for concise replies. Active sessions keep their current model. Toggle it from the menu, with `/economy on|off`, or via `perplexity.economy`.
  - **Web fallback** (on by default): if Computer credits run out, copies your prompt to the clipboard and automatically opens Perplexity Web (`perplexity.openWebOnNoCredits`) so you can keep working without losing your prompt.
  - **Plan first:** Perplexity replies with a plan and waits. Carry out the plan with one click, or change it.
  - **Pause for approvals:** risky steps wait for your approval instead of being declined. The chat links to the request on perplexity.ai and picks up the result once you've approved it.
  - **Separate worktree:** a new chat works in its own Git worktree, so its edits stay out of your checkout.
  - Incognito, checkpoints and step output.
- **Your own slash commands:** add Markdown files to `.perplexity/commands/` in the project (or in your home folder), and each becomes a command named after its file: `explain.md` is `/explain`. `$ARGUMENTS` is replaced by what you type after the command. Files in `.claude/commands/` work too.
- **Find in chat:** Ctrl+F (Cmd+F) searches the conversation.
- **Slash commands** (type `/`): `/economy /new /clear /history /sessions /model /mode /effort /speed /attach /mic /stop /skill /incognito /device /web /export /usage /rename /diff /review /keep /undo /rewind /plan /approvals /worktree /fork /side /pending /refresh /tab /terminal /logs /help`.
- **Other:**
  - You get a notification when a reply finishes while its tab is hidden.
  - A status bar entry opens the chat.
  - A walkthrough covers setup, and over 20 settings let you adjust behavior (search for `perplexity.` in Settings).

## Keybindings

| Action | Key |
|---|---|
| Focus the chat tab (opens one if needed) | Ctrl+Esc (Cmd+Esc) |
| New chat tab | Ctrl+Shift+Esc |
| Insert @-mention of selection | Alt+K |
| Add selection to chat | Ctrl+Alt+K |
| New chat tab (chat focused) | Ctrl+N |
| Reopen closed chat tab | Ctrl+Shift+T |
| Previous / next prompt | Ctrl+Alt+Up / Down |
| Toggle folded steps | Ctrl+Alt+F |
| Stop reply | Esc |

## Requirements

- The `perplexity` CLI, signed in with `perplexity login`.
- For voice: `arecord` on Linux, or `sox` or `ffmpeg`. On Windows, install `ffmpeg` and set `perplexity.windowsMicName`.
- For checkpoints, change review and rewind: the `git` program. The project doesn't have to be a Git repository.

## Install

1. Download `perplexity-chat-1.1.2.vsix` from the [latest release](https://github.com/theunwindfront/perplexity-vscode/releases/latest).
2. Install it:
   - **VS Code:** run `code --install-extension perplexity-chat-1.1.2.vsix`.
   - **Antigravity:** open Extensions, choose "…", then "Install from VSIX…".
3. Sign in to the CLI once with `perplexity login`.

## Limits

These are upstream limits of the Perplexity CLI itself, with how this extension handles them:

- **Out of Computer credits / Web mode:** the Perplexity CLI only exposes Computer sessions (there is no CLI streaming API for Perplexity Web). When Computer credits run out, this extension copies your prompt to the clipboard and automatically opens Perplexity Web (`perplexity.openWebOnNoCredits`, on by default) so you can continue immediately.
- **Approvals are granted on perplexity.ai:** the CLI has no way to approve a request from a script. With Pause for approvals on, the chat shows the request, links to it, and continues once you approve it there. With it off, requests are declined and the turn keeps going. Questions are answered in the chat either way.
- **Edits are made, not proposed:** Perplexity writes to your files during the turn, so Keep and Undo act after the fact. Undo can't tell Perplexity's edits apart from edits you make to the same file while a reply is running.
- **A model switch makes a new session:** the CLI can't change the model of an existing session, so each switch continues in a copy. The first reply after a switch costs more, because the new model reads the whole conversation once. With Economy mode on, the chat warns you before you send that forked turn. The old session is archived (setting `perplexity.archiveSessionAfterModelSwitch`).
- **Project sessions:** sessions from other devices show up only when the folder belongs to a Perplexity Project, which is the case for GitHub checkouts. For other folders, add sessions by hand.

## Support the project

If this extension is useful to you, [star the repository](https://github.com/theunwindfront/perplexity-vscode/stargazers). A star saves it to your GitHub stars so you can find it again, and it helps other people discover it. To hear about new versions, choose Watch, then Custom, then Releases on the repository page.

## Contributors

Thanks to everyone who has contributed.

[![Contributors](https://contrib.rocks/image?repo=theunwindfront/perplexity-vscode)](https://github.com/theunwindfront/perplexity-vscode/graphs/contributors)

## Contributing

Bug reports, ideas and pull requests are welcome. Read the [contribution guide](CONTRIBUTING.md) first. It explains how the project works, how to run it and the rules for changes. The short version:

1. Open an issue before starting a large change.
2. Fork the repository, create a branch, and press F5 in VS Code to run the extension.
3. Keep each pull request to one change, with no new dependencies.
4. Run `npm run check`, test in a light and a dark theme, and say how you tested it.

To report a bug, [open an issue](https://github.com/theunwindfront/perplexity-vscode/issues/new/choose) using the bug report form.

## License

[MIT](LICENSE)
