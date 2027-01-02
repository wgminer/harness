# Code sessions

A code session is one agent, one model, and one folder. It sits in the sidebar beside chats, notes, and images. Several run at once, each with a Claude, OpenAI, or Google model.

## How it works

- **Agent:** [Pi](https://github.com/earendil-works/pi), one `pi --mode rpc` process per turn, resumed by session id. Install it with `npm install -g @earendil-works/pi-coding-agent`, or point `HARNESS_PI_BIN` at it.
- **Rust:** `src-tauri/src/coding.rs` holds the sessions and runs. Its children are `pi` (the turn), `sandbox` (confinement), and `workspace` (files, branch, changes, previews).
- **Renderer:** `src/renderer/code/`. The browser shell runs samples through the same hook (`browserCode.ts`).
- **Panels:** files, chat, and artifact tiles fill the view. Right-click one to add, move, or close a panel on the nearest side; drag the lines to resize, and double-click one for its default. `tiles.ts` has the layout rules. One arrangement is shared by every session and saved on this device.
- **Storage:** `<profile>/.harness/code/`. Sessions do not sync, because their folders don't.
- **While you were away:** after five minutes without input in Harness, or a relaunch, a modal lists the sessions that finished, failed, or were cut off by quitting. `whileAway.ts` has the rules.
- **Models:** ids come from `chatProviders.json`. `write_agent_config` defines the ones Pi's own list is missing. Check that when the contract changes: Pi can match an unknown id to a different provider.

## What the agent can reach

`sandbox.sb` is a macOS `sandbox-exec` profile. Everything the agent starts runs inside it. If the profile can't be applied, the agent does not start.

| | Allowed | Blocked |
|---|---|---|
| Writing | The session's folder, and its own run folder | Everything else, plus the project's git hooks and git config |
| Reading | The folder, the skills in `~/.agents/skills`, git settings, system files, and developer tools | The rest of the home folder, other drives, and other apps' temp files |
| Services | Network, including servers on this Mac | Keychain, clipboard, screen, microphone, and opening apps |

**Harness editing itself:** in Harness Dev, the checkout it runs from is read-only except for `.css` files under `src/renderer`. `tauri dev` restarts the app when Rust changes, which kills the turn, and a half-finished script edit breaks the window. Styles reload in place. The sandbox enforces this, and the agent is told. An installed Harness has no such limit, since editing the checkout doesn't touch it.

**Changing folders:** allowed between turns. Pi ties a conversation to the folder it began in, so `move_history` points the saved one at the new folder before the next turn.

Limits to know about:

- The network is open, so an agent could send out anything it can read. That includes the one model key its session uses.
- Files in the folder are readable, including any `.env`.
- Apple marks `sandbox-exec` as deprecated. It still works on macOS 26.
- Pushing over SSH does not work from a session.

## Not built

- Copies of a project, so two agents can work on it at once. For now a notice appears when another session is working in the same folder.
- Previews of a running dev server. Pages load as plain files, without `localStorage`.
- Subagents, commits and pull requests from the app, and local models.
