# herdr-pocket

**Your coding agents, in your pocket.** A phone-first web app (PWA) for [herdr](https://github.com/herdrdev/herdr): see every agent at a glance, approve tool calls, answer questions, read the chat and send prompts from your phone, or from a wide desktop layout.

> Unofficial companion app. Not affiliated with or endorsed by the herdr project. The UI is currently in **German**.

<p align="center">
  <img src="docs/screenshots/mobile-agents.png" width="32%" alt="Agent list with a waiting approval, pinned agent and subscription usage">
  <img src="docs/screenshots/mobile-chat.png" width="32%" alt="Chat with an attached image, plan progress and a Markdown table">
  <img src="docs/screenshots/mobile-question.png" width="32%" alt="Multi-part question from Claude with progress tabs">
</p>
<p align="center">
  <img src="docs/screenshots/mobile-slash.png" width="32%" alt="Slash command autocomplete">
  <img src="docs/screenshots/mobile-menu.png" width="32%" alt="Terminal menu such as /usage shown in the chat with arrow keys">
  <img src="docs/screenshots/mobile-usage.png" width="32%" alt="Token usage of a session and what it would cost at API prices">
</p>

![Desktop layout, dark](docs/screenshots/desktop-dark.png)

<details>
<summary>Light mode</summary>

![Desktop layout, light](docs/screenshots/desktop-light.png)

</details>

## What it does

herdr-pocket is a small [Bun](https://bun.sh) server that talks to the herdr socket API on the same machine and serves a single-page app. Live updates go over a WebSocket.

**Agents**
- All agents, by status (waiting, working, done, ready) or grouped by project
- Sorted by the last real message, so the night's automatic restart does not reshuffle the list; new agents show up on top
- "Done" turns into "ready" once you open the chat, and this is stored on the server, so it counts on every device
- Pin agents to the top with the pin on each card or from the agent menu (stored on the server, works for sleeping agents too)
- Idle agents go to sleep to save RAM (each Claude process holds about 300 MB): after a configurable time without a message (default 12 hours, or never) Claude is ended and the agent stays in the list as a dashed, greyed out card in its usual place. Tapping it resumes the session with `claude --resume` and the same model, effort and mode, in its old space. Pinned, working and waiting agents are never touched; you can also put an agent to sleep by hand from its menu
- Start new agents: Claude Code, Codex or a local model via opencode, in an existing or new project (each project gets its own herdr space in the background); pick model and effort for Claude and for Codex (Codex models come from its own model list)
- Change mode, model and effort per Claude session, model and effort per Codex session; end agents (with undo), close shells or stop a whole project

**Approvals, questions and everything else that pops up in the terminal**
- Allow or deny Claude Code permission prompts straight from the list
- Multiple-choice questions (`AskUserQuestion`) as buttons, free-text answers, multi-part questions with progress ("question 2 of 3") and the review/submit page; long questions are shown in full even when the terminal wraps them
- "Trust this folder?" on the first start in a new folder, as a card with yes and no
- MCP sign-in (`/mcp`): a clean, tappable sign-in link instead of a wrapped terminal URL, and a field to paste the redirect address back
- Any other menu or full-screen view in the terminal (`/mcp`, `/model`, `/usage`, `/status`, `/config`, ...) shows up in the chat as a card you control with arrow keys, Enter, Tab and Esc
- If something in the terminal blocks input, sending is refused with a clear hint instead of typing into the menu; your text stays in the field
- Tips from the built-in "You should know" plugin with an expandable explanation and "discuss in chat", which only pre-fills your message

**Chat**
- Transcript view with tool calls, diffs, plan progress and subagents
- While an agent works: a live clock since the turn started, tokens so far and what Claude is doing, read from the terminal status line
- Messages you send while Claude is busy show up right away as "waiting" and move into the chat once Claude picks them up
- Token usage per session (input, cache, output, subagents) and what it would cost at API list prices
- Auto-compaction shows up as a slim divider, the summary is collapsible
- Markdown tables, code blocks with copy buttons, one-tap "send" for `! command` lines, tap inline code to copy
- Slash command autocomplete: built-in commands, your own commands and skills, project commands and all enabled plugins
- Voice messages: record in the app, transcribed by Groq Whisper on the server, the text lands in the message field to check before sending (optional, needs a Groq API key)
- Enter sends, Shift+Enter adds a line, arrow up/down in an empty field brings back your earlier messages
- Paste, drop or pick images (`Ctrl+V`), shown as `[Bild 1]`, deleted with a single backspace and viewable full-size later
- Links open in the real Safari when used as an iOS home-screen app
- Prompt queue while an agent is busy, quick keys (Enter, Esc, `/compact`, ...), a live terminal view
- A "Stop" button while the agent works (interrupts the current step after a confirmation), copy or share a chat as Markdown

**Review and follow-up**
- Git in the "Changes" tab: branch, ahead/behind, changed files with a diff on tap, recent commits (unpushed ones marked) and the pull request with its CI checks (`gh`). Buttons to let the agent commit or open a PR, and a direct push after a confirmation (never asks for a password, new branches go to `origin` with `-u`)
- Commit with your own message (all or selected files), discard changes of a single file, push; hooks of the repository only run for commit and push
- Review like a pull request: tap any line of a diff to leave a comment, collect comments across files, then "Send review" hands them to the agent as one message with file and line numbers
- Start a new agent in its own git worktree (`<project>-<branch>` next to the project), so parallel agents do not get in each other's way
- "Continue on the computer": the exact command to resume the session in a terminal (`claude --resume`, `codex resume`, `opencode --session`)
- Dev server preview: ports opened by a process inside an agent's project folder (Vite, Next, ...) show up as "Preview" on the card and in the chat and open inside the app under `/preview/<port>/`, behind the same login. With `HERDR_APP_PREVIEW_ORIGIN` (recommended) it runs on a host name of its own instead, so the previewed page cannot reach the app. Absolute paths and the HMR WebSocket of the dev server reach it through a cookie as long as the app does not know the path itself. Only local ports of processes in an agent folder, never Claude's own ports, the app or Chrome
- Briefing at the top of the list: what happened since you last tapped "Read" (at most three days), per agent with messages, steps, files, commits and API cost. "Summarize" lets Haiku write two sentences per agent through `claude -p` on your subscription, without saving a session
- Search across all transcripts, including ended and sleeping sessions (ripgrep, at least 3 characters): a hit opens the running chat, wakes a sleeping agent or resumes an ended session with `claude --resume` in its folder
- Read answers aloud with the browser's own speech output (no key needed): a speaker button on the last answer of every turn, and a switch per agent that reads the answer (or the question waiting for you) as soon as Claude stops working

**Everything else**
- Claude subscription usage (5-hour and weekly limits) in the header, via a tiny status line script
- Web push notifications when an agent waits for you or is done, with quiet hours; allow or deny a permission prompt right from the notification, mute single agents, optional detail (the command waiting for approval, the start of the last answer)
- Alerts when the 5-hour or weekly limit of Claude or Codex passes 80 and 95 percent, and "send later": a message that waits until that agent's limit resets or until a set time
- Prompt templates (snippets) stored on the server, one tap to insert
- MCP server `herdr` for the agents themselves (Claude, Codex, opencode): `notify_user` sends you a push, `list_agents` shows what the other agents do; set up by the installer
- *Settings > System status* checks herdr, the agent tools, disk space, https, sign-in, push, browser and updates and says what to fix
- Activity log including your answers to approvals, exportable as JSON Lines
- Settings for voice messages (any OpenAI-compatible transcription API: Groq, OpenAI, LiteLLM, ...) and for the browser integration (status of the Chrome container, DevTools port and MCP server, change the `@playwright/mcp` version, restart the container)
- Cost over time under Activity > Cost: what all sessions including subagents would have cost at API list prices for 7, 30 or 90 days, per day (tap a bar for that day's projects), per project, the most expensive sessions (open, wake or resume) and per model, compared with the period before
- Badge on the app icon with the number of agents waiting for you, home-screen shortcuts "Waiting agents" and "New agent"
- Activity timeline, swipe-back gesture, bottom sheets you can swipe away, dark and light theme

## Talk, scheduled jobs, sharing

- **Live talk:** The headset button in a Claude chat opens a voice conversation about that agent. The app listens and notices when you stop speaking. Your speech goes through the configured transcription service, and a persistent `claude -p` (stream-json, no tools, your subscription) answers with the agent's transcript as context. Each sentence is spoken as soon as it is complete, and you can interrupt by talking. If you ask for work, Claude hands a written task to the agent. The voice comes from an OpenAI-compatible `/audio/speech` endpoint when a key is set in the settings, otherwise from the browser.
- **Jobs tab:** Cron-scheduled runs (`claude -p` or `codex exec`, see Settings, background AI) in a folder of your choice, without prompts. Results arrive by Telegram (bot token and chat id in the settings), push, or e-mail (sent by the app over SMTP, any provider: Gmail with an app password, Microsoft 365, your own relay). The last 20 runs are kept.
- **Share target:** On Android, the installed app appears in the share menu. Shared text and files land in the chat input of the agent you pick.
- **Cleanup:** Attachments and pasted images older than the configured period (default 30 days) are deleted hourly.

## Language, sign-in, moving to another machine

- **Language:** The interface is in English by default; German can be picked per device under *Settings > Language*. Push notifications, job e-mails and the background AI (talk, summaries, job results) follow the language last chosen. Chat content, terminal output and code are never translated.
- **Own sign-in:** Without Cloudflare Access the app can protect itself: a password (argon2id), optionally a second step with an authenticator app (TOTP, QR code in the settings), or passkeys (fingerprint, face, device PIN) that sign you in without the password. Sessions last 30 days and can be ended on all devices. Forgot the password? `bun server/authcli.ts passwort` on the machine sets a new one, `zweiter-faktor-weg` removes the authenticator, `abmelden` ends all sessions.
- **Export and import:** *Settings > Back up and move* downloads settings, jobs, pinned agents and tips as one file. Keys, passwords and the sign-in are only included if you ask for it, and then encrypted with a password of your choice (PBKDF2-SHA256 with 600,000 rounds, AES-256-GCM). Importing shows what will be replaced and restarts the app.

## Requirements

- A Linux machine (x86_64 or arm64) with [Docker Engine](https://docs.docker.com/engine/install/) and Compose v2 (`docker compose version`)
- Your normal user in the `docker` group. That is root-equivalent on the host, as with any Docker setup. Rootless Docker and Podman are not supported (the user IDs inside the containers have to match your home folder)
- Free ports: 7683 for the app, 7684 and 9222 on 127.0.0.1 for the optional agent browser (both configurable)
- About 2 GB of disk for the image (an update keeps the previous one, so plan for twice that), plus 4.5 GB if you switch on the agent browser
- Claude Code for the transcript, plan and usage features; Codex and opencode are in the image already

Running it by hand without Docker (see below) needs the [herdr](https://github.com/herdrdev/herdr) server (tested with 0.9.5), [Bun](https://bun.sh) 1.4, `git` and optionally `gh`, `rg`, `ss` and `jq`.

## Install

### With the setup wizard (recommended)

As your normal user (no sudo):

```sh
git clone https://github.com/essendyx/herdr-pocket.git ~/herdr-pocket
bash ~/herdr-pocket/install.sh
```

The wizard (German) asks for every part and sets up only what you pick: Claude Code, Codex, opencode, access (VPN with the app's own password sign-in, a Cloudflare Tunnel with that password or with Cloudflare Access, or local only), voice messages, Telegram, e-mail for jobs, answer buttons and the usage status line in your Claude settings, GitHub CLI and search. For a tunnel it runs `cloudflared` as a container from the tunnel token you paste. The agent browser is switched on later in the app. Everything runs as a Docker Compose project: `herdr` (the session server with all agents), `app` (the web server), `ctl` (the only service with the Docker socket, it runs a fixed set of commands for updates and restarts), and optionally `browser` and `cloudflared`. All containers rotate their logs (3 x 10 MB) and use the host's time zone; on a server that runs in UTC, start the wizard once with `POCKET_TZ=Europe/Berlin` (or your zone), it is kept for later runs.

Run it again to change your choices; parts you deselect are removed again (data stays). A second run only restarts the session server (and with it the running agents) when the image changed, and asks first (`--yes` proceeds and says so). Answers are kept in `~/.config/herdr-app/install.conf`, `--yes` reuses them without questions; the compose files, `.env` and `ctl.sh` live in `~/.config/herdr-app/docker`, taken from the image. What each part needs is listed in [`docs/installation-anforderungen.md`](docs/installation-anforderungen.md).

```sh
bash ~/herdr-pocket/install.sh --doctor             # checks Docker, ports, disk, containers, health, tunnel, time zone; changes nothing
bash ~/herdr-pocket/install.sh --uninstall          # stops and removes the containers, keeps your data
bash ~/herdr-pocket/install.sh --uninstall --purge  # also deletes ~/.config/herdr-app and the browser profile (asks first)
```

**Moving from the old install (systemd services, before Docker):** the wizard detects a running `herdr.service`, `herdr-app.service` or `herdr-pocket.service` (user units) and the old `browser` container and stops before it starts anything. Run `bash install.sh --migrate` (or answer yes when asked) to stop and disable them; agents still running there are ended. Your data in `~/.config/herdr-app` and the browser profile are taken over. A `cloudflared` system service is not touched (that needs sudo): either remove it with `sudo cloudflared service uninstall` and paste the token into the wizard, or leave the token empty and keep the service. The old installer could set up an nftables firewall (`herdr-pocket-fw.service`); the Docker install does not, so bind `HOST` to a private or VPN address, and disable the old unit with `sudo systemctl disable --now herdr-pocket-fw.service`.

The app only shows what is set up. The wizard writes `~/.config/herdr-app/features.json`; without that file the app detects it at start:

| Key | Meaning | Detected without the file |
|---|---|---|
| `kinds` | agents offered under "new agent" (`claude`, `codex`, `opencode`) | installed commands |
| `localModel` | name shown for opencode, e.g. `Qwen 3.5 9B` | empty |
| `telegram` | Telegram in settings and jobs | on |
| `mail` | e-mail field in jobs | an SMTP server (Settings, E-Mail, or the installer) |
| `search` | search across all transcripts | `rg` installed |
| `gh` | pull requests and CI | `gh` installed |

The browser tab and its settings only show up when `HERDR_APP_BROWSER_UPSTREAM` is set.

### By hand

```sh
git clone https://github.com/essendyx/herdr-pocket.git ~/herdr-pocket
cd ~/herdr-pocket
bun install --frozen-lockfile
bun test
```

Try it locally without any login (binds to 127.0.0.1 only):

```sh
HERDR_APP_DEV=1 HOST=127.0.0.1 PORT=7683 bun server/main.ts
```

For real use, run it as a service. See [`examples/herdr-pocket.service`](examples/herdr-pocket.service).

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Address to bind to |
| `PORT` | `7683` | Port |
| `HERDR_APP_ORIGIN` | (required) | Public URL of the app, e.g. `https://herdr.example.com`. Used for CSRF and WebSocket origin checks |
| `CF_ACCESS_TEAM_DOMAIN` | | Cloudflare Access team domain, e.g. `myteam.cloudflareaccess.com` |
| `CF_ACCESS_AUD` / `CF_ACCESS_AUD_FILE` | | Application AUD tag, directly or from a file |
| `HERDR_APP_EMAIL` | | Email address allowed in, several separated by commas (e.g. `me@example.com,partner@example.com`) |
| `HERDR_APP_AUTH` | | `local` = the app's own sign-in (password, authenticator app, passkeys; set the password with `bun server/authcli.ts passwort`). `none` = no login (trusted networks only, see below) |
| `HERDR_APP_STATE` | `~/.config/herdr-app` | State: push keys, settings, pins, sleeping agents, queue, usage |
| `HERDR_APP_IMAGE_DIR` | `$HERDR_APP_STATE/images` | Where pasted images are stored |
| `HERDR_APP_PREVIEW_ORIGIN` | | Recommended. Own address for the dev server preview, e.g. `https://preview-herdr.example.com`: a second host name on the same tunnel or proxy, pointing to the same app. Scripts of the previewed page then run outside the app's origin and cannot use the app. The app signs the preview in with a one-time link and its own cookie (12 hours); put the same Cloudflare Access policy in front of it. Pick a subdomain of the app's domain so browsers that block third-party cookies still show the preview inside the app. Without it the preview runs under `/preview/<port>/` of the app |
| `HERDR_APP_UPLOAD_DIR` | `$HERDR_APP_STATE/uploads` | Where files you send to agents are stored |
| `HERDR_APP_PROJECTS` | `~/src` | Folder with your projects (one subfolder each), offered under "new agent" |
| `HERDR_APP_TRUST_CF_IP` | | `1` = trust the `cf-connecting-ip` header for the login throttle. Only when the Cloudflare tunnel runs on this machine (the installer sets it for its own tunnel container) |
| `HERDR_APP_AI_KEY` | | Optional. API key for your own AI provider, instead of entering it in the app |
| `HERDR_APP_SMTP_PASS` | | Optional. SMTP password, instead of entering it in the app |
| `HERDR_APP_REPORT_REPO` | `essendyx/herdr-pocket` | GitHub repository that bug reports from the app go to |
| `CDP_PORT` | `9222` | Port of the agent browser's DevTools endpoint on 127.0.0.1 |
| `HERDR_APP_BROWSER_UPSTREAM` | | Optional. Address of a [Selkies](https://github.com/selkies-project/selkies) web UI showing the browser your agents drive with Claude in Chrome, e.g. `http://127.0.0.1:7684`. Adds a **Browser** tab (see below) |
| `HERDR_APP_GROQ_KEY_FILE` | | Optional. File with a [Groq](https://console.groq.com) API key, the default for voice messages (`whisper-large-v3-turbo`, German). Provider, model, language and key can also be set in the app under *Settings*, which then takes precedence (stored in `$HERDR_APP_STATE`, the key in its own `600` file). Without any key the mic uses the browser's own dictation |
| `HERDR_SOCKET` | `~/.config/herdr/herdr.sock` | herdr API socket |
| `HERDR_APP_DEV` | | `1` = development mode: no login, only together with `HOST=127.0.0.1` |

## Updates and CI

Every push runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml): all unit and UI tests, shell tests for the installer and the control service (`tests/install.test.sh`, `tests/ctl.test.sh`, with fake `docker`), then the image and a complete Docker install on fresh runners (Ubuntu 24.04, 22.04 and arm64, `tests/e2e/docker-*.sh`): health, time zone, log rotation, health checks, restarts and updates through `ctl` without losing sessions, a second run that changes nothing. After green CI on `main` the image is built for amd64 and arm64 and pushed to GHCR as `sha-<commit>`.

### Releases

Updates are offered from releases, not from every commit. A release is made on purpose with [`.github/workflows/release.yml`](.github/workflows/release.yml) (*Actions > Release > Run workflow*, or `gh workflow run release.yml -f stufe=minor`; `stufe` is `minor`, `patch` or `major`). It takes the head of `main` only if the CI workflow passed for it and its image exists, tags it `vX.Y.Z` (the first release is `v1.0.0`), publishes a GitHub release with notes generated from the merged pull requests, and points the image tags `vX.Y.Z` and `latest` at that image. New installs pull `latest`, so they start on the latest release.

The app checks GitHub every 30 minutes and offers only the latest published release, with its version, date and release notes. There is no channel to pick and no list of commits. A version that is already newer than the latest release is never rolled back.

Without Docker the app always runs from its own folder, `~/herdr-pocket` (a separate clone, never the folder you work in). `install-legacy.sh` creates it, and when it finds an existing unit that points at another folder it moves the unit's `WorkingDirectory` to `~/herdr-pocket` (set `HERDR_POCKET_APP_DIR` for another path). It refuses a folder that is a Git worktree or has further worktrees. The running app refuses updates and PR testing from such a folder as well. Updates there fast-forward `main` to the latest release.

A new version shows up as a dot on the settings tab and installs with one tap. The update goes through `ctl`: it remembers the image ID the app is running, pulls the new image, starts only the `app` container (agents keep running) and waits up to two minutes for its health check. If the new app is unhealthy or keeps restarting, `ctl` puts the old image back and starts it again. After a good update it takes the compose files and `ctl.sh` from the new image and deletes old images (it keeps the current and the previous one). The session server picks up the new image when you restart the agents in the app.

### Testing a pull request

Maintainers can try an open pull request on their own install without Docker. *Settings > PR testen* appears only if `gh` on the machine is logged in with push rights on the repository of the app. Everyone else, and every Docker install, does not see it.

- **Switch:** the list shows open PRs with their test status (green, running, red, none). *Testen* is enabled only for PRs with green tests. The app first copies your data folder (`~/.config/herdr-app`; if the whole folder is over 200 MB, `uploads/` is left out, and a restore or fallback then keeps the live `uploads/`) to `~/.config/herdr-app.pr-backup`, checks out the PR head in the app folder and starts it once in a trial run; if the PR does not start there, the switch is refused and the app stays on production. Otherwise it restarts. PRs from forks or from authors without write access are marked as foreign code: it runs with your sign-ins (Claude, GitHub, Telegram and so on).
- **Banner:** while a PR runs, a bar at the top says *Testversion: PR #n*. It changes to *PR is closed* or *PR is merged* when that happens. *App-Ordner nicht auf Production* means the folder is neither on `main` nor on the tested PR.
- **Back:** *Zurück zu Production* returns to the commit you left and restarts. You choose *Zurückspielen* (put the backup of your data back, changes made during the test are lost) or *Behalten* (keep the data as it is now).
- **Automatic fallback:** `bin/pr-guard.sh` runs outside the app, set up by `bin/pr-guard-setup.sh` (called by `install-legacy.sh`) as a systemd drop-in on the app unit plus a timer. It counts starts and rolls back after three starts without a health report, or if the app is not healthy after three minutes (healthy means the app has been answering for a minute and the page has loaded once in the browser): the folder goes back to `main`, the data from the backup is restored (the broken state is kept in `herdr-app.pr-broken`), and the app tells you with a push message (and Telegram, if set up) and in the update status. The guard is a copy under `~/.local/share/herdr-pocket`, so a tested PR cannot change it.
- **Too old:** PRs that do not contain the guard script (opened before this feature) count as too old; update them on `main` first. A folder with several worktrees, or local changes, blocks switching.

## Security

This app can type into your terminals. Treat it like SSH access to the machine.

- The server **refuses to start** without authentication, unless you explicitly set `HERDR_APP_AUTH=none`.
- Either the app's own sign-in (`HERDR_APP_AUTH=local`: password plus authenticator app, or a passkey; failed attempts are throttled, the session cookie is `HttpOnly`, `SameSite=Lax` and only its hash is stored), or Cloudflare Access:
- The recommended setup is a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) with a [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/) application in front. The server verifies the Access JWT itself (signature, audience, issuer, email), so a misconfigured tunnel does not open it up.
- Writes need a matching `Origin` and a custom header (CSRF), the WebSocket checks the origin.
- The `Host` header must be one the app knows (from `HERDR_APP_ORIGIN`, the bind address, localhost, plus `HERDR_APP_ALLOWED_HOSTS`), which blocks DNS rebinding. Pages carry a strict Content Security Policy. See [SECURITY.md](SECURITY.md) for the threat model and [PRIVACY.md](PRIVACY.md) for what is stored and sent.
- Bind `HOST` to an address only your proxy or tunnel can reach, and firewall the port (the Docker installer does not set up a firewall).
- `HERDR_APP_AUTH=none` is only for networks you fully trust (for example a VPN such as Tailscale or WireGuard).
- Only image files directly inside `HERDR_APP_IMAGE_DIR` are served back, nothing else.

**What the containers do and do not protect.** The Docker setup is packaging, not a sandbox. The agents run as your user, with your home folder mounted read-write and the host's network, so an agent can do anything your user can: read your SSH keys, change `~/.bashrc` or `~/.ssh/authorized_keys`, reach every service on your network. If your user is in the `docker` group, that includes root on the host for anyone who gets to run a command as your user outside the containers. What the setup makes harder: the files that run with the Docker socket (`ctl.sh`, compose files, `.env` in `~/.config/herdr-app/docker`) and the browser's start script are mounted read-only into the agent containers. Because these folders live in your home folder, an agent can still rename a parent folder and put its own files in their place, which take effect the next time the `ctl` container starts; this is the same kind of risk as `~/.bashrc` and only a dedicated user closes it. Also, the installer reads `install.conf` as plain `KEY=value` lines and never executes it, and it takes the compose files from the image rather than from the checkout. The checkout itself (including `install.sh`) sits in your home folder, so check `git status` before you run it again if agents work there. The `app` container shares the host's process namespace (`pid: host`) to find the working folders of dev servers for the preview; it can see all processes and signal those of your user. Turning on "Docker for agents" (`POCKET_DOCKER=1`) gives the agents root on the host.

## Watch the agent's browser (optional)

Run Chrome in a container that ships a Selkies web UI, for example `lscr.io/linuxserver/chrome`, published on localhost only, and let your agents drive it through the [Playwright MCP server](https://github.com/microsoft/playwright-mcp) over the Chrome DevTools Protocol. No browser extension needed.

```yaml
services:
  browser:
    image: lscr.io/linuxserver/chrome   # pin a version
    environment:
      - SELKIES_ALLOWED_ORIGINS=https://herdr.example.com
      # Chrome 136+ refuses the DevTools port on its default profile, so point it at the same profile under a second path
      - CHROME_CLI=--remote-debugging-port=9222 --user-data-dir=/config/cdp-profile
    volumes:
      - ./config:/config
      - ./config/.config/google-chrome:/config/cdp-profile
      - ./custom-services:/custom-services.d:ro   # a small TCP forwarder 0.0.0.0:9223 -> 127.0.0.1:9222
    ports:
      - "127.0.0.1:7684:3000"
      - "127.0.0.1:9222:9223"
    shm_size: "1gb"
```

Chrome only listens on 127.0.0.1 inside the container, so a tiny forwarder (any TCP proxy, e.g. a few lines of Python as a linuxserver custom service) has to pass port 9223 on to it. Then add the MCP server to Claude Code under the name `browser`:

```sh
claude mcp add --scope user browser -- npx -y @playwright/mcp@<version> --cdp-endpoint http://127.0.0.1:9222
```

Set `HERDR_APP_BROWSER_UPSTREAM=http://127.0.0.1:7684`. The app then proxies the UI under `/browser/` (pages and WebSocket, behind the same login, cookies and access headers are not passed on) and shows it in a **Browser** tab. Agents that used a browser tool (`mcp__browser__*`, older transcripts with Claude in Chrome too) in the last three minutes get a "Browser" mark, their browser steps show up in the chat with a "Live" button. `/api/health/browser` answers 200 or 503 without login, for monitoring.

The DevTools port gives full control over that browser and its signed-in sessions. Keep it on localhost.

## Subscription usage in the header (optional)

Claude Code passes `rate_limits` to its status line command. `bin/usage-statusline.sh` writes them to `$HERDR_APP_STATE/usage.json` and prints nothing. Add it to `~/.claude/settings.json`:

```json
{
  "statusLine": { "type": "command", "command": "sh ~/herdr-pocket/bin/usage-statusline.sh" }
}
```

## iPhone

Open the URL in Safari, then *Share → Add to Home Screen*. As a home-screen app it runs full screen, without zoom or sideways scrolling, and can receive push notifications (iOS 16.4+).

## Development

```sh
bun test            # server and UI tests (happy-dom)
HERDR_APP_DEV=1 HOST=127.0.0.1 PORT=7699 bun server/main.ts
```

No build step: `web/` is served as is. Server code is in `server/`, the UI in `web/app.js` and `web/app.css`.

The screenshots in this README are generated with made-up data, no server or herdr needed:

```sh
PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core node scripts/screenshots.cjs
```

## License

[MIT](LICENSE)
