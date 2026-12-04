# Privacy

herdr-pocket is self-hosted. It has **no telemetry, no analytics and no account with us**. Everything it stores stays on your server, in its state folder (`~/.config/herdr-app`, mode 700, secret files mode 600).

## What is stored on your server

- Settings, pinned and muted agents, prompt templates, scheduled jobs and their run history
- Images and files you send to agents (deleted automatically after the number of days set under Settings, Storage)
- Login data of the built-in login: password hash (argon2id), TOTP secret, public keys of passkeys, SHA-256 hashes of session tokens
- API keys you enter (voice, AI, text to speech, Telegram, SMTP), never sent back to the browser
- Web push subscriptions of your devices
- The app icons (PNG with the first letter of the app name), drawn by your browser and uploaded once

The app reads the session logs of Claude Code, Codex and opencode on the same server to show the chat. It does not copy them anywhere.

## Connections to other services

The app only connects to third parties for features you use:

| Service | When | What is sent |
|---|---|---|
| Web push service of your browser (Apple, Google, Mozilla) | Push notifications are on | End-to-end encrypted message: project name, status, and, if you switch on "Show command and reply in the notification" in the notification settings (off by default), the command waiting for approval or the start of the agent's last answer |
| GitHub (`api.github.com`, `ghcr.io`) | Update check | No personal data, only the request for the latest version |
| GitHub issue | Only when you send a bug report yourself | The text you see in the preview before sending |
| Groq or your configured speech service | You record a voice message | The recording |
| Your configured AI provider | "Verbessern", summaries, live talk, scheduled jobs that use it | The prompt and the needed context |
| Telegram | You set up Telegram for job results | The job result |
| Your SMTP server | You set up mail | The mail |
| Cloudflare | You use Cloudflare Tunnel or Access | Your traffic passes through Cloudflare, as with any site behind it |

The coding agents themselves (Claude Code, Codex, opencode) talk to their providers under their own terms; herdr-pocket does not change that.

Fonts and all other assets are served by your own server; the app loads nothing from third-party CDNs. If Cloudflare Web Analytics is switched on for your domain, Cloudflare injects its beacon script into pages; the app's Content Security Policy blocks it.
