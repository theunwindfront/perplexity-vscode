# Changelog

## 1.1.2 - 2026-12-21

- **Automatic Web fallback on out-of-credits** (`perplexity.openWebOnNoCredits`, on by default): when a turn fails because Computer credits are exhausted, the extension copies your prompt to the clipboard, opens Perplexity Web automatically (pre-filling shorter prompts), and shows a quick-action notice. Added a **Web fallback** toggle to the chat options menu.
- **Lowest-credit Economy default** (`perplexity.economyModel`, default `pplx_asi_glm` / `Computer-1`): Economy mode now defaults to the lowest-credit model (`Computer-1`), with options for `GLM 5.3` (`pplx_asi_glm_5_3`) and `Light` (`light`).
- **Mid-chat switch warning:** when Economy mode is on, switching models in an existing session shows a note that the next reply forks the session and uses extra credits.
- **Updated Limits documentation** in `README.md` to explain upstream CLI boundaries and the new automatic Web fallback.

## 1.1.1 - 2026-12-21

- **Economy mode** (`perplexity.economy`, on by default): defaults new chats without an explicit model choice to `Light`, skips automatic editor context, limits added `@`-mention and editor context to 12,000 characters, and asks for concise replies with minimal tool calls. Active sessions keep their current model so they do not fork.
- **Economy toggle and command:** added an Economy switch to the chat options menu and `/economy on|off` (rejects invalid arguments).
- **Tighter mention reads:** `@file` expansion slices to the remaining context budget instead of always reading up to 80,000 characters first.

## 1.1.0 - 2026-12-21

- **Checkpoints:** the project folder is snapshotted before and after each turn, in the extension's own storage. The folder doesn't need to be a Git repository.
- **Change review:** a card lists the files a turn changed. Keep or Undo each file or each changed block, from the card or in the editor, where changed blocks are highlighted. Undo restores the file as it was before the turn, so your own uncommitted edits are no longer lost (1.0.0 reverted to the last commit).
- **Rewind:** put the files back to before any of your messages, and undo the rewind.
- **Switch model mid-chat:** change model, reasoning or speed at any time. The next message continues in a copy of the session on the new settings.
- **Questions in the chat:** answer Perplexity's questions with option buttons or text. Secret answers are not shown or saved.
- **Approvals:** with Pause for approvals on, the chat links to the request on perplexity.ai and picks up the result once you've approved it.
- **Project history:** the side bar also lists the sessions in this folder's Perplexity Project, including ones from the web or other devices. Add or remove any session by hand.
- **Richer replies:** file diffs, web sources, progress notes, sub-agents, files Perplexity made and warnings.
- **Message queue:** type the next message while a reply runs.
- **Chat options:** plan first, pause for approvals, separate Git worktree, incognito, checkpoints and step output.
- **More mentions:** `@problems`, `@diff`, `@selection` and `@tabs`.
- **Custom slash commands** from `.perplexity/commands/*.md` (and `.claude/commands/`), with `$ARGUMENTS`.
- **Find in chat** with Ctrl+F.
- **Fixed:** renaming a session, and loading sessions from their exported transcript.
- Contribution guide, issue forms and a pull request template.

## 1.0.0 - 2026-12-18

First public release.

- **Sessions side bar:** your Perplexity sessions in the activity bar, grouped by day, with search, archived sessions and unread counts.
- **History per project:** each project folder keeps its own chat history. The side bar shows the open project and can switch to all projects.
- **Chat tabs:** chats open as tabs in the editor area, can sit beside your code or in a new window, and come back after a window reload.
- **Model picker:** presets or a specific model with reasoning effort and speed. The model in use is shown on the picker, in the chat header and on each reply.
- **Context:** `@file` mentions with line ranges, Add to Chat from the editor, Explorer and Source Control, an include-open-file toggle, image paste and attach, and notebook cells.
- **Voice messages:** recorded on your machine and transcribed by Perplexity.
- **Actions:** Fix with Perplexity on errors and failed tests, merge conflict resolution, commit review and commit message generation.
- **Change review:** accept (stage) or reject (revert) the files a turn changed.
- **Slash commands:** 28 commands, including `/model`, `/fork`, `/side`, `/review` and `/usage`.
