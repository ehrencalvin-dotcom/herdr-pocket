# Funktionsmatrix und Lücken

Bestandsaufnahme 2026-12-03: jede Funktion der App, wovon sie abhängt, ob sie mit jedem Agent geht und ob eine neue
Installation sie vollständig einrichtet. Grundlage für den Ausbau zu einer Anwendung, die auf beliebiger Infrastruktur
ohne Handarbeit läuft.

Zeichen: ✓ geht, ◐ teilweise, ✗ geht nicht, n/a ergibt keinen Sinn.

## 1. Funktionen je Agent

| Funktion | Claude Code | Codex | opencode | Woran es hängt |
|---|---|---|---|---|
| Liste, Status, Wartet/Fertig | ✓ | ✓ | ✓ | herdr-Integration je Agent |
| Freigaben und Fragen beantworten | ✓ | ✓ | ✓ | Bildschirm-Erkennung je Agent: Codex mit Ziffern, opencode mit der Knopfzeile (markierter Knopf aus den Farben) |
| Chatverlauf (Text, Werkzeuge, Diffs, Plan) | ✓ | ✓ | ✓ | Claude: `~/.claude/projects/*.jsonl`; Codex: `~/.codex/sessions/**/rollout-*.jsonl`; opencode: `~/.local/share/opencode/opencode.db`. Sitzung meldet die herdr-Integration |
| Antwortknöpfe (`antworten`-Block) | ✓ | ✓ | ✓ | Regel in der globalen Datei jedes Agents (`CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.config/opencode/AGENTS.md`) |
| `!`-Befehle senden und im Chat sehen | ✓ | ✗ | ✗ | Chatverlauf |
| Vorlesen | ✓ | ✓ | ✓ | Chatverlauf |
| Live-Gespräch | ✓ | ✓ | ✓ | über die Hintergrund-KI: `claude -p`, `codex exec` oder eigene API (gestreamt) |
| Modell und Effort beim Start wählen | ✓ | ✓ | ✗ | Claude: feste Liste; Codex: Liste aus `~/.codex/models_cache.json` (pflegt Codex selbst), Vorgabe aus `~/.codex/config.toml`, Start mit `codex -m … -c model_reasoning_effort=…` |
| Modell und Effort im laufenden Agent wechseln | ✓ | ✓ | ✗ | beenden und Sitzung mit den neuen Werten fortsetzen (`claude --resume … --model … --effort …`, `codex resume … -m … -c model_reasoning_effort=…`); gilt nur für diesen Agent, die Vorgabe bleibt |
| Modus wechseln | ✓ | ✗ | ✗ | nur Claude |
| Neu starten, Schlafen legen, Aufwecken | ✓ | ✓ | ✓ | `claude --resume`, `codex resume`, `opencode --session`; Codex braucht die Sitzung vom herdr-Hook (Hook-Vertrauen); Claude und Codex behalten Modell und Effort |
| Slash-Befehle vervollständigen | ✓ | ✓ | ✓ | Claude: eingebaut plus `~/.claude`, Projekt, Plugins; Codex und opencode: feste, im Programm geprüfte Liste |
| Kosten, Token, Abo-Anzeige | ✓ | ✗ | ✗ | bewusst nur Claude: Codex läuft übers ChatGPT-Abo, opencode oft mit lokaler KI, Listenpreise wären irreführend |
| Suche in allen Verläufen | ✓ | ✓ | ✓ | Claude und Codex per ripgrep, opencode per SQLite; Fortsetzen aus der Suche je Agent |
| Zusammenfassung (Briefing) | ◐ | ◐ | ◐ | Zählung nur aus Claude-Verläufen, Text über die Hintergrund-KI |
| Aufträge (geplante Läufe) | ✓ | ✓ | ✗ | `claude -p` oder `codex exec` (schreibt nur im Ordner, darf ins Netz); eine reine API hat keine Werkzeuge |
| Nachricht verbessern (Optimierer) | ✓ | ✓ | ✓ | über die Hintergrund-KI |
| Browser für die Agents (MCP) | ✓ | ✓ | ✓ | `claude mcp add`, `[mcp_servers.browser]` in `~/.codex/config.toml`, `mcp.browser` in `opencode.json` |
| E-Mail aus Aufträgen | ✓ | ✓ | ✓ | die App schickt per SMTP, egal welche KI den Auftrag ausführt |
| Tipps („Wusste ich schon“, „Im Chat besprechen“) | ✓ | ✓ | ✓ | Claude: Plugin `cc-plugin-you-should-know@builtin`; Codex und opencode: eigener Katalog `install/tips/*.json`, gemerkt in `tips.json` |
| Zitieren einer älteren Antwort | ✓ | ✓ | ✓ | Chatverlauf |
| Fehler melden, Idee vorschlagen | ✓ | ✓ | ✓ | `gh issue create` mit Label `bug` bzw. `enhancement` (ohne Rechte dafür ohne Label), sonst vorausgefüllte GitHub-Seite |
| Git-Tab, Vorschau, Anhänge, Push, Telegram, Sprache | ✓ | ✓ | ✓ | unabhängig vom Agent |

**Stand nach Stufe 1 und 2 (Chat):** Chat, Antwortknöpfe, Zitieren, Vorlesen, Browser und Tipps gehen mit allen drei Agents. Seit Stufe 2 auch Freigaben, Neustart, Schlafen, Suche und Slash-Befehle. Seit Stufe 3 laufen Gespräch, Optimierer, Zusammenfassung und Aufträge über eine wählbare Hintergrund-KI (Einstellungen, Hintergrund-KI). Nur noch an Claude gebunden: Modell- und Moduswechsel und die Kostenübersicht.

**Wichtig für Codex:** Codex führt den herdr-Hook erst aus, wenn man ihm einmal vertraut („Hooks need review“, Auswahl „Trust all and continue“). Ohne das meldet Codex weder Status noch Sitzung an herdr, und die App zeigt nur das Terminal.

## 2. Infrastruktur

| Thema | Heute | Lücke |
|---|---|---|
| Betriebssystem | Linux mit systemd; Pakete über apt, dnf, pacman, zypper (im CI auf Debian, Fedora, Arch, openSUSE geprüft) | macOS (launchd) fehlt; komplette Installation im CI auf Ubuntu 22.04, 24.04 und arm64 |
| Prozessorarchitektur | x86_64 und arm64 | Browser nur auf x86_64, der Assistent bietet ihn sonst nicht an |
| Projektordner | `HERDR_APP_PROJECTS`, im Assistenten gefragt (Standard `~/src`) | erledigt |
| Anmeldung | eigene (Passwort mit Authenticator-App oder Passkey), Cloudflare Access, oder gar keine (VPN) | kein OIDC (Google, Microsoft, Keycloak), kein Login über einen vorgeschalteten Proxy (oauth2-proxy, Authelia, Tailscale) |
| Nutzer | genau eine E-Mail-Adresse | keine mehreren Nutzer, keine Rollen |
| HTTPS | nur über Cloudflare | bei VPN und lokal nur http: keine Push-Nachrichten, iPhone-App eingeschränkt; kein eingebautes TLS (z. B. Caddy, `tailscale serve`) |
| Cloudflare | Assistent installiert `cloudflared` als Dienst aus dem Tunnel-Token | Tunnel und Access-Anwendung im Cloudflare-Dashboard anlegen |
| Firewall | nur nftables | ufw/firewalld werden nicht erkannt |
| Sprache der Oberfläche | Englisch (Standard) und Deutsch, je Gerät; Push, Mails und KI-Antworten in der zuletzt gewählten | Assistent nur auf Deutsch |
| Updates | nur aus Releases (Version, Datum, Notizen); ohne Docker aus dem eigenen Ordner `~/herdr-pocket` | ok |
| PR testen | Maintainer mit Schreibrecht (`gh`) wechseln auf einen offenen PR mit grünen Tests, Banner, Datensicherung, Rückfall über den Wächter (`bin/pr-guard.sh`) | nur ohne Docker; PRs ohne Wächter-Skript gelten als zu alt |
| Sicherung | Export und Import in der App, Geheimnisse nur auf Wunsch und verschlüsselt | erledigt |

## 3. Abdeckung durch die Installation

| Konfiguration | im Assistenten | in der App schaltbar |
|---|---|---|
| Agents, lokales Modell | ✓ | ✓ |
| Zugang (Cloudflare, VPN, lokal), Port, Adresse | ✓ | ✗ |
| Anmeldung: Passwort | ✓ | ✓ (ändern) |
| Anmeldung: Authenticator-App, Passkeys | ✗ | ✓ |
| Sprache | ✗ | ✓ je Gerät |
| Export und Import | ✗ | ✓ |
| Browser-Container, MCP | ✓ (alle Agents) | Tab ein/aus |
| Sprachnachrichten (Groq) | ✓ | ✓ (eigener Bereich) |
| Stimme (TTS) | ✗ (nur in der App) | ✓ |
| Telegram | Schalter, Token nur in der App | ✓ |
| E-Mail | Schalter, MCP von Hand | ✓ |
| Antwortknöpfe | ✓ (alle Agents) | ✓ (alle Agents) |
| Abo-Anzeige | ✓ (nur Claude) | ✓ (nur Claude) |
| Push (VAPID) | automatisch | ✓ je Gerät |
| Schlafen nach x Stunden, Anhänge löschen, Ruhezeiten | Standardwerte | ✓ |
| Projektordner | ✓ | ✗ (nur Assistent) |
| Bilderordner, Upload-Ordner | ✗ (Standard) | ✗ |
| Tipps (Claude-Plugin, eigene für Codex und opencode) | ✓ | ✓ |

## 4. Ausbau in Stufen

**Stufe 1, agentunabhängig einrichten (erledigt 2026-12-03)**
1. Regeln (Antwortknöpfe, Browser) in die globale Anweisungsdatei jedes gewählten Agents: `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.config/opencode/AGENTS.md`, im Assistenten und in der App.
2. Browser-MCP auch für Codex (`~/.codex/config.toml`, `[mcp_servers.browser]`) und opencode (`~/.config/opencode/opencode.json`, `mcp.browser`).
3. Projektordner einstellbar (`HERDR_APP_PROJECTS`, Standard `~/src`), im Assistenten gefragt.
4. Funktionen, die Claude brauchen, ohne Claude ausblenden (Aufträge, Gespräch, Optimierer, Zusammenfassen, Abo, Kosten) statt Fehler zu zeigen.
5. Tipps: Claude-Plugin `cc-plugin-you-should-know@builtin` im Assistenten und unter Funktionen ein- und ausschalten (`enabledPlugins` in `~/.claude/settings.json`).
6. Fehler melden aus der App: Issue über `gh` (eigener GitHub-Name), sonst vorausgefüllte GitHub-Seite; Vorschau und automatische Schwärzung vor dem Senden.
7. Installer: Architektur prüfen (Browser nur auf x86_64), dnf und pacman neben apt, ufw/firewalld erkennen.

**Stufe 2, Chat für alle Agents (erledigt 2026-12-03; Kosten bewusst nur bei Claude)**
1. Verlaufsleser für Codex (`~/.codex/sessions/**/rollout-*.jsonl`) und opencode (`~/.local/share/opencode/storage`), Ausgabe im selben Format wie bei Claude: Text, Werkzeuge, Diffs, `!`-Befehle, Antwortknöpfe.
2. Freigabe-Dialoge von Codex und opencode erkennen.
3. Fortsetzen, Neustart, Schlafen für Codex (`codex resume`) und opencode (`opencode --session`).
4. Suche, Kosten und Slash-Befehle für Codex und opencode.
5. Tipps für Codex und opencode in der App selbst: eigener Tippkatalog je Agent im Repo, dieselbe Karte mit „Wusste ich schon“ und „Im Chat besprechen“, gemerkt wird auf dem Server (wählbar im Assistenten).

**Stufe 3, Hintergrund-KI ohne Claude (erledigt 2026-12-03)**
- Aufträge, Gespräch, Zusammenfassung und Optimierer über einen wählbaren Anbieter: Claude (`claude -p`), Codex (`codex exec`) oder eine OpenAI-kompatible API (z. B. OpenAI, LiteLLM, Ollama). „Automatisch“ nimmt Claude, sonst Codex, sonst die eigene API. Der Schlüssel liegt in `ai-key` im Zustandsordner (nur für den Dienst lesbar) oder in `HERDR_APP_AI_KEY`. Der Assistent fragt nach der API, wenn weder Claude noch Codex gewählt ist.

**Stufe 4, Betrieb wie im Unternehmen (erledigt 2026-12-03)**
1. Eigene Anmeldung ohne Cloudflare: Passwort (argon2id) plus Authenticator-App (TOTP, QR-Code in der App), oder Passkey allein. Sitzungen 30 Tage, auf allen Geräten abmelden, Notfall-Befehle in `server/authcli.ts`. Offen: OIDC und Login über einen Proxy-Header.
2. HTTPS über Cloudflare Tunnel: der Assistent fragt nach dem Tunnel-Token und installiert `cloudflared` als Dienst. Offen: Caddy oder `tailscale serve`.
3. Oberfläche auf Englisch als Standard, Deutsch umschaltbar (`web/i18n.js`, Wörterbuch `web/lang-en.js`).
4. Zustand exportieren und importieren, Geheimnisse optional mit Passwort verschlüsselt (`server/backup.ts`).
5. CI-Matrix: Installation auf Ubuntu 24.04, 22.04 und arm64; jeder Baustein einmal abgewählt; einmal mit Passwort-Anmeldung. Die Paketschicht weiter auf Debian, Fedora, Arch, openSUSE.
