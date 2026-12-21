# Contributing to Perplexity Chat

Thanks for helping. This page covers how the project is put together, how to run it, and the rules a change needs to follow to be merged.

## Ways to contribute

- **Report a bug:** [open an issue](https://github.com/theunwindfront/perplexity-vscode/issues/new/choose) using the bug report form.
- **Suggest a feature:** open an issue using the feature request form before you write code, so we can agree on the approach.
- **Fix or build something:** pick an open issue, comment that you're taking it, and send a pull request.
- **Improve the docs:** corrections to the README and this page are welcome without an issue.

## How the project works

The extension is plain JavaScript with no build step and no runtime dependencies. It does not call any API itself. It runs the [Perplexity CLI](https://github.com/perplexityai/perplexity) and reads its output.

| Path | What it does |
|---|---|
| `package.json` | The extension manifest: commands, menus, keybindings, settings and the Sessions view. |
| `src/extension.js` | Runs in the editor. Starts the CLI, reads its event stream, and owns the Sessions side bar, chat tabs, commands and project history. |
| `src/checkpoints.js` | Snapshots of the project folder, kept in a separate Git object store in the extension's storage. Used by review and rewind. |
| `src/review.js` | Change review: Keep and Undo per file and per block, the highlights and buttons in the editor, and the before/after diff view. |
| `src/linediff.js` | The line diff used by change review. No dependencies. |
| `media/main.js` | Runs inside each chat tab. Draws messages, the message box, the model picker and the popups. |
| `media/main.css` | Styles for the chat tab. |
| `media/logo.*`, `media/icon.svg` | The logo and the activity bar icon. |
| `.github/workflows/release.yml` | Builds the `.vsix` and publishes a release when a version tag is pushed. |

The CLI commands the extension relies on:

- `perplexity computer exec --json` sends a message and streams the reply as one JSON event per line.
- `perplexity computer session list|show|export|rename|archive|delete` powers the Sessions side bar.
- `perplexity computer models --json --efforts` fills the model picker.

## Set up

You need Node.js 20 or newer, VS Code 1.85 or newer (or an editor based on it), and the `perplexity` CLI signed in with `perplexity login`.

```bash
git clone https://github.com/<your-username>/perplexity-vscode.git
cd perplexity-vscode
code .
```

1. Press F5 to open a second editor window with the extension loaded.
2. Edit the code, then run "Developer: Reload Window" in that second window to pick up the change.
3. Run "Perplexity: Show Logs" to see the CLI commands the extension runs.

Useful commands:

```bash
npm run check     # syntax check, run before every commit
npm run package   # build a .vsix to install and try
```

## Rules for changes

### Scope

1. **Agree on large changes first.** Open an issue before starting a new feature, a redesign or a refactor.
2. **One change per pull request.** Keep unrelated fixes and reformatting out of it.
3. **No new dependencies or build tools** without discussion in an issue. The project has no bundler, framework or runtime packages, and that is deliberate.
4. **Do not bypass the CLI.** The extension must not call Perplexity services directly or handle sign-in tokens.

### Code

1. **Plain JavaScript,** matching the style of the file you're editing: two-space indent, single quotes, semicolons.
2. **Comment the why,** not the what. A short comment above anything non-obvious is enough.
3. **A new command needs three things:** an entry in `package.json`, a registration in `src/extension.js`, and a line in the README if users will see it.
4. **A new setting** needs a clear description in `package.json`, written for users.

### Chat tab

1. **Keep the content security policy intact.** No inline `style` attributes or inline scripts, and nothing loaded from the network.
2. **Use theme colours.** Take colours from the `--vscode-*` variables so the tab works in light, dark and high-contrast themes.
3. **Icon buttons need a `title` and an `aria-label`.** Everything must be reachable by keyboard.
4. **Escape anything that comes from a reply or a file** before putting it in the page.

### Testing

There is no automated test suite yet, so test by hand and say what you did.

1. Run `npm run check`.
2. Try the change in the F5 window, in a light theme and a dark theme.
3. If you touched sending, send two messages in one chat. The second one resumes the session, which takes a different path.
4. If you touched the Sessions side bar, check it with a project open and with no folder open.

### Commits and pull requests

1. **Write the subject as an instruction,** in 72 characters or fewer, such as "Fix the model label on resumed chats".
2. **Explain the reason** in the commit body when it isn't obvious.
3. **Fill in the pull request template:** what changed, why, and how you tested it. Add a screenshot for anything visible.
4. **Do not bump the version or tag a release.** A maintainer does that. Add a line under "Unreleased" in `CHANGELOG.md` for changes users will notice.
5. **Do not commit** `.vsix` files, `node_modules` or editor settings other than `.vscode/launch.json`.

## Reporting bugs

A good report includes:

- Your editor and its version, and your operating system.
- The extension version and the output of `perplexity --version`.
- The steps to reproduce it, what you expected and what happened.
- The relevant lines from "Perplexity: Show Logs".

Remove session links, file contents and anything private before posting logs.

## Security

Do not report security problems in a public issue. Use [private vulnerability reporting](https://github.com/theunwindfront/perplexity-vscode/security/advisories/new) on GitHub instead.

## Conduct

Be respectful and assume good intent. Critique code, not people. Harassment, insults and personal attacks are not accepted, and maintainers may remove comments or block accounts that break this rule.

## Releases

Maintainers release by updating the version in `package.json` and the entry in `CHANGELOG.md`, then pushing a matching tag such as `v1.0.1`. The release workflow builds the `.vsix` and publishes it.

## License

By contributing, you agree that your contribution is licensed under the project's [MIT license](LICENSE).
