# Perplexity for VS Code and Antigravity

Chat with Perplexity Computer inside your editor. Works in VS Code and in VS Code-based editors such as Antigravity, Cursor and Windsurf. It drives the [Perplexity CLI](https://github.com/perplexityai/perplexity), so it uses your existing sign-in and credits. There's no API key.

## Features

- **Chat anywhere:** in the side bar, in editor tabs (several at once), in a new window, or in a terminal.
- **Sessions view:** your Perplexity sessions in the activity bar. Right-click one to resume, open it in a tab, rename, pin, copy its ID or link, export, stop, archive or delete it.
- **Model picker:** presets (Light, Standard, High, Ultra) or a specific model, with reasoning effort and speed, loaded live from your account.
- **Context:**
  - `@file` and `@file#L10-20` mentions, with autocomplete.
  - Alt+K inserts a reference to your current selection, or use right-click → Add to Chat in the editor, Explorer or Source Control.
  - Drag files in, paste or attach images, add notebook cells.
- **Voice:** the Mic button records on your machine, and Perplexity transcribes the clip and replies.
- **Actions:**
  - Fix with Perplexity: a quick fix on errors and warnings, and on failed tests.
  - Resolve merge conflicts, review the last commit, and generate a commit message from staged changes.
- **Reviewing changes:** when a turn changes files, a card opens a review list. You can view each diff, then accept it (stage) or reject it (revert), one file at a time or all at once.
- **Replies:**
  - Work steps fold into a single row.
  - Code blocks have Copy, Insert, New file and Run (for shell blocks).
  - File references open in the editor. Selecting reply text gives a Quote button.
  - Click one of your earlier messages to edit and resend it.
- **Slash commands** (type `/`): `/new /clear /history /sessions /model /mode /effort /speed /attach /mic /stop /skill /incognito /device /web /export /usage /rename /diff /review /fork /side /pending /refresh /tab /terminal /logs /help`.
- **Approvals:** if a session asks for approval, a card shows the request with a link to answer it on the web.
- **Other:**
  - You get a notification when a reply finishes while the chat is hidden.
  - A status bar entry opens the chat.
  - A walkthrough covers setup, and over 20 settings let you adjust behavior (search for `perplexity.` in Settings).

## Keybindings

| Action | Key |
|---|---|
| Focus chat input | Ctrl+Esc (Cmd+Esc) |
| Open in new tab | Ctrl+Shift+Esc |
| Insert @-mention of selection | Alt+K |
| Add selection to chat | Ctrl+Alt+K |
| New chat (chat focused) | Ctrl+N |
| Reopen closed chat tab | Ctrl+Shift+T |
| Previous / next prompt | Ctrl+Alt+Up / Down |
| Toggle folded steps | Ctrl+Alt+F |
| Stop reply | Esc |

## Requirements

- The `perplexity` CLI, signed in with `perplexity login`.
- For voice: `arecord` on Linux, or `sox` or `ffmpeg`. On Windows, install `ffmpeg` and set `perplexity.windowsMicName`.
- For change review: a Git workspace.

## Install

```bash
code --install-extension perplexity-chat-0.3.0.vsix
```

In Antigravity, open Extensions, choose "…", then "Install from VSIX…".

## Limits

- **Approvals:** the CLI can't answer approval prompts from a script. Answer them on the web, or set `perplexity.onInteraction` to `deny`.
- **Change review:** the CLI edits files directly, so accept and reject work through Git (stage or revert), not as proposed edits.
