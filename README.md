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
- **History per project:** each project folder has its own chat history. The side bar shows the open project's sessions by default, and the globe button switches to all projects. You can search sessions, show archived ones, and see unread counts on the icon.
- **Chat tabs:** open several chats at once, move them to the side or to a new window, and get them back after a window reload. You can also continue a session in a terminal.
- **Session actions:** hover a session to open it to the side, rename or archive it. Right-click for pin, copy ID or link, export, stop and delete.
- **Model picker:** presets (Light, Standard, High, Ultra) or a specific model, with reasoning effort and speed, loaded live from your account. The model in use is named on the picker button, in the chat header and on each reply.
- **Context:**
  - `@file` and `@file#L10-20` mentions, with autocomplete.
  - Alt+K inserts a reference to your current selection, or use right-click → Add to Chat in the editor, Explorer or Source Control.
  - A toggle includes the open file or selection. You can also drag files in, paste or attach images, and add notebook cells.
- **Voice:** the microphone button records on your machine, and Perplexity transcribes the clip and replies.
- **Actions:**
  - Fix with Perplexity: a quick fix on errors and warnings, and on failed tests.
  - Resolve merge conflicts, review the last commit, and generate a commit message from staged changes.
- **Reviewing changes:** when a turn changes files, a card opens a review list. You can view each diff, then accept it (stage) or reject it (revert), one file at a time or all at once.
- **Replies:**
  - Work steps fold into a single row.
  - Code blocks have buttons to copy, insert at the cursor, open as a new file, and run (for shell blocks).
  - File references open in the editor. Selecting reply text gives a Quote button.
  - Hover one of your messages to copy it or edit and resend it.
- **Slash commands** (type `/`): `/new /clear /history /sessions /model /mode /effort /speed /attach /mic /stop /skill /incognito /device /web /export /usage /rename /diff /review /fork /side /pending /refresh /tab /terminal /logs /help`.
- **Approvals:** if a session asks for approval, a card shows the request with a link to answer it on the web.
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
- For change review: a Git workspace.

## Install

1. Download `perplexity-chat-1.0.0.vsix` from the [latest release](https://github.com/theunwindfront/perplexity-vscode/releases/latest).
2. Install it:
   - **VS Code:** run `code --install-extension perplexity-chat-1.0.0.vsix`.
   - **Antigravity:** open Extensions, choose "…", then "Install from VSIX…".
3. Sign in to the CLI once with `perplexity login`.

## Limits

- **Approvals:** the CLI can't answer approval prompts from a script. Answer them on the web, or set `perplexity.onInteraction` to `deny`.
- **Change review:** the CLI edits files directly, so accept and reject work through Git (stage or revert), not as proposed edits.
- **Project history:** a session belongs to the folder it was started in. Sessions started elsewhere appear under "all projects".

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
