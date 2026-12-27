# muse-cli

**Delegate work to Muse. Hear back in your terminal.**

`muse-cli` is a zero-runtime-dependency, macOS-first CLI for the Muse desktop app. It can list the visible agent, read the current chat, send verified messages, wait for responses, and delegate batches into separate side chats. Humans can use it directly; other agents can use its versioned NDJSON bridge.

```sh
printf '%s' 'Research this independently and report back' \
  | muse-cli delegate run 180 --json
```

> [!IMPORTANT]
> **Independent and unofficial.** This project is not affiliated with, endorsed by, sponsored by, or maintained by Meta Platforms, Inc. or the Muse team. “Meta,” “Muse,” and related names and marks belong to their respective owners and are used here only to describe compatibility. This project does not use Meta or Muse logos and does not bypass login, signing, attestation, or platform security.

> [!NOTE]
> Based on [ahnafyy/muse-bot-cli](https://github.com/ahnafyy/muse-bot-cli) 0.1.1 (MIT), now developed here as its own project. The command is `muse-cli`; `mbot`, the original name, still works as an alias. Not related to the PyPI package of the same name, which talks to the muse.ai gateway with browser cookies. This tool only drives the desktop app you are already signed in to.
>
> What changed since 0.1.1:
>
> - **Focus-free sending.** Messages are written to the composer through the accessibility value and sent with the Send button, so Muse does not have to be the frontmost app and the window is never activated. The composer gets keyboard focus inside Muse first, because Muse ignores text written to an unfocused composer.
> - **Muse 20.1 chat layout.** Responses are read when reply controls live outside the response row; table cells are no longer read twice; the `중지`/`Stop` control marks a running response.
> - **Korean UI labels** for the composer, side chats, user marker and timestamps.
> - **Safer waiting.** A response counts as complete once its text has been stable for 8 seconds, and never while a browser task card is still working; multi-line messages are confirmed by whitespace-insensitive comparison; helper calls time out after 60 seconds; an open dialog is reported instead of a missing composer.
>
> Verified against Muse 20.1 (Korean) on macOS. Installing builds a small Swift helper, which needs the Xcode Command Line Tools.

This project is experimental. Muse's private interfaces and accessibility tree may change between app builds.

## Requirements

- macOS with Muse installed in `/Applications/Muse.app`
- Node.js 22 or newer
- Muse running with the user already signed in for agent, chat, and delegation commands
- Accessibility permission for the compiled `mbot-helper` or its parent terminal/editor

`muse-cli` does not perform Muse login or create an authenticated session. It operates through the installed app and the session the user has already established. Installation diagnostics and static protocol catalogs can work while signed out, but live UI commands cannot.

## Usage

Install the package globally:

```sh
npm install --global @albireo3754/muse-cli
```

Or install a release tarball straight from GitHub:

```sh
npm install --global https://github.com/albireo3754/muse-cli/releases/latest/download/albireo3754-muse-cli.tgz
```

Commands use the `muse-cli <group> <action>` form:

```sh
muse-cli doctor
muse-cli capabilities
muse-cli protocol routes chat. --json
muse-cli browser commands --json
muse-cli auth status
muse-cli ui status
muse-cli agent current
muse-cli agents list --json
muse-cli chat current 10
printf '%s' 'Summarize the current task' | muse-cli chat ask 120 --json
printf '%s' 'Research this in a fresh chat' | muse-cli delegate run 180 --json
```

### Commands

```sh
muse-cli ui request-permission
muse-cli ui status
muse-cli ui snapshot --json
muse-cli agent current
muse-cli agents list --json
muse-cli chat current 20 --json
```

The snapshot is bounded and omits secure text fields. `agent current` returns the visible agent name, while `chat current` returns recent messages currently represented in Muse's accessibility tree.

### Delegation

Prompts are accepted on stdin so message text is not exposed in process arguments:

```sh
printf '%s' 'Check whether this workflow works' | muse-cli chat send --json
muse-cli chat status --json
muse-cli chat wait 120 --json
printf '%s' 'Research this independently' | muse-cli delegate run 180 --json
printf '%s' '["Research option A","Research option B"]' \
  | muse-cli delegate batch 180 --json
```

`chat send` verifies that Muse rendered the exact user turn. Ask, wait, and delegation commands only report completion after a visible assistant turn. Batch output includes a separate success, response, or error for each job.

### Experimental In-App Bridge

The installed production Muse build does not expose an inspectable WKWebView, so this prototype cannot currently attach to it. The commands below are retained for development or a future Muse build that enables inspection.

Start the loopback broker:

```sh
muse-cli bridge in-app serve
```

In a second terminal, copy the bootstrap script and evaluate it in the Muse page's Web Inspector console:

```sh
muse-cli bridge in-app bootstrap | pbcopy
```

The bootstrap locates Muse's existing authenticated RPC context. Muse tokens and Noise material remain inside Muse; only allowlisted request results cross the random-key loopback channel.

Once attached:

```sh
muse-cli bridge in-app status
muse-cli sessions list
muse-cli chat history <session-id> 32
```

## Agent Bridge

`muse-cli bridge stdio` reads one JSON request per line from stdin and writes one versioned JSON response per non-empty line to stdout.

```sh
printf '%s\n' \
  '{"version":1,"id":"describe","op":"bridge.describe"}' \
  '{"version":1,"id":"routes","op":"protocol.routes","params":{"prefix":"chat."}}' \
  | muse-cli bridge stdio
```

Requests use this shape:

```json
{"version":1,"id":"request-id","op":"doctor","params":{}}
```

Responses are `{ "version": 1, "id": ..., "ok": true, "result": ... }` or `{ "version": 1, "id": ..., "ok": false, "error": ... }`. Send `bridge.describe` to discover the operations implemented by the current bridge.

## Current Scope

Available now:

- Muse installation, process, metadata, store, and compatibility diagnostics
- Gateway route catalog extraction without executing bundled app code
- Browser-node command schema extraction
- Secret-redacted JSON output
- Versioned NDJSON subprocess bridge
- Native Swift Accessibility helper for the production Muse app
- Current visible agent-name reads
- Structured reads of the current visible chat
- Verified message submission and response polling
- Fresh side-chat and batch delegation
- Agent-facing NDJSON operations for list, read, send, ask, and delegate

Not yet available:

- Direct authenticated private-API access to the production Muse app
- Listing offscreen agents, sessions, or complete server-side chat history
- Push-based chat streams; response events currently use bounded polling
- Dispatching browser-node commands
- Task, event, artifact, or session mutation

The native helper provides working access to the visible production Muse UI. The in-app bridge prototype remains blocked because Muse 4.1 build `1077426479` does not appear as an inspectable application. Direct transport operations remain unavailable or `capture_required`; the CLI does not imitate successful dispatch.

See [docs/protocol.md](docs/protocol.md) for architecture and compatibility details, [docs/native-helper.md](docs/native-helper.md) for production UI access, [docs/bridge.md](docs/bridge.md) for the agent protocol, [docs/grok-parity.md](docs/grok-parity.md) for the capability comparison, [docs/in-app-bridge.md](docs/in-app-bridge.md) for the blocked attachment prototype, and [docs/security.md](docs/security.md) for trust boundaries and disclosure guidance.

## Development

```sh
npm test
npm run check
```

## Contributing

Issues and pull requests are welcome. Create a focused branch, include tests for behavioral changes, and run `npm test` and `npm run check` before opening a pull request. Unless stated otherwise, contributions submitted to this repository are licensed under the MIT License.

## License

This project is open source under the [MIT License](LICENSE).

## Disclaimer and Limitation of Liability

This software is provided **“as is” and “as available,” without warranties of any kind**, express or implied. Use it entirely at your own risk.

To the maximum extent permitted by applicable law, the project author and contributors are not liable for any direct, indirect, incidental, special, consequential, or exemplary damages arising from use or misuse of this software. This includes automated actions, inaccurate agent output, account restrictions, data loss, security incidents, service interruption, purchases, messages, or other actions performed through Muse.

You are responsible for reviewing prompts and actions, protecting your account and data, and complying with applicable laws and third-party terms. You should supervise consequential workflows and independently verify agent output before relying on it.

## Trademark or Takedown Concerns

If you represent Meta, the Muse team, or another rights holder and believe this project creates a trademark, copyright, security, or other concern, please [open an issue](https://github.com/albireo3754/muse-cli/issues/new) in this repository.

## Releases

Merging to `main` runs [Release](https://github.com/albireo3754/muse-cli/actions/workflows/release.yml).
Leave the version to CI. Use Conventional Commits in merge or squash titles:

- `fix: ...` and ordinary changes bump the patch version.
- `feat: ...` bumps the minor version.
- `feat!: ...` or a `BREAKING CHANGE:` footer bumps the major version.

The highest bump since the last stable tag wins. CI tests the CLI and native helper,
smoke-tests a clean installation, then commits the version and lockfile using
GitHub's built-in token. The npm trusted publisher is restricted to this repository,
`release.yml` and the main-only `npm-production` environment. No npm token is needed.
After verifying the public npm archive, CI creates the matching GitHub release
with generated notes and both versioned and stable download names.

If publication or verification fails, rerun **Release** on main. It reuses the
reserved version and checks the archive integrity before skipping a completed
publish. Never replace a published version. Fix the cause and merge a new change
if the existing archive differs.
