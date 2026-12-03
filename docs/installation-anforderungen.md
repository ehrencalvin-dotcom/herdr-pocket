# Anforderungen für die Installation

Bestandsaufnahme aller Abhängigkeiten der App (Stand 2026-12-04), als Grundlage für den Installationsassistenten.
Der Assistent `install.sh` richtet alles mit Docker Compose ein (ohne sudo). Was früher der Installer ohne Docker
(`install-legacy.sh`, systemd) auf dem Rechner eingerichtet hat, steckt jetzt im Image oder in den Containern.
Jeder Baustein ist entweder **Pflicht** oder **wählbar**. Bei wählbaren Bausteinen steht, was ohne ihn fehlt.

## Überblick

| Nr. | Baustein | Art | Braucht Zugangsdaten |
|---|---|---|---|
| 1 | Linux-Rechner oder VM | Pflicht | |
| 2 | herdr (Server, Socket) | Pflicht, im Image | |
| 3 | Bun und die App selbst | Pflicht, im Image | |
| 4 | Mindestens ein KI-Agent (Claude Code, Codex, opencode) | Pflicht | KI-Konto |
| 5 | Anmeldung und Zugriff von außen | Pflicht (eine Variante) | je nach Variante |
| 6 | Dienste (Docker Compose) | Pflicht | |
| 7 | Antwortknöpfe (Regel in der globalen CLAUDE.md) | wählbar | |
| 8 | Abo-Anzeige im Kopf (Statuszeile) | wählbar | |
| 9 | Browser für die Agents (Chrome-Container und Playwright MCP) | wählbar | |
| 10 | Sprachnachrichten (Transkription) | wählbar | API-Key |
| 11 | Vorlesen mit KI-Stimme (TTS) | wählbar | API-Key |
| 12 | Telegram für Aufträge | wählbar | Bot-Token, Chat-ID |
| 13 | E-Mail für Aufträge | wählbar | SMTP-Server |
| 14 | Push-Benachrichtigungen | automatisch | |
| 15 | Git-Werkzeuge (gh, PR, CI) | wählbar | GitHub-Anmeldung |
| 16 | Suche, Vorschau, Hilfswerkzeuge | wählbar | |
| 17 | Tipps-Plugin „You should know“ | wählbar | |
| 18 | Firewall für den App-Port | empfohlen, von Hand | |

## 1. Rechner

- Linux (x86_64 oder arm64) mit Docker Engine und Compose v2 (getestet: Ubuntu 22.04 und 24.04). Rootless Docker und Podman gehen nicht: die Benutzer-IDs im Container müssen zum Heimatordner passen. Der Assistent prüft das.
- Ein normaler Benutzer in der Gruppe `docker`, unter dem herdr, die Agents und die App laufen. Die Gruppe `docker` ist gleichbedeutend mit root auf dem Host. sudo braucht der Assistent nicht.
- RAM: jede Claude-Sitzung hält etwa 300 MB. Für 5 bis 8 Agents plus Browser-Container 8 bis 16 GB.
- Platte: etwa 2 GB je Image (nach einem Update bleibt das vorige liegen, ältere räumt der Assistent bzw. ctl weg), dazu 4,5 GB für den Browser.
- Freie Ports: 7683 (App) sowie 127.0.0.1:7684 und 127.0.0.1:9222 (Browser). Der Assistent prüft sie vor dem Start.
- Zeitzone: kommt vom Host (`timedatectl`, `/etc/timezone` oder `/etc/localtime`, sonst UTC) in alle Container.

## 2. herdr (Pflicht)

- Im Image (feste Version), läuft als Container `herdr`. Ein Neustart beendet alle Agents: der Assistent legt ihn darum nur neu an, wenn sich das Image geändert hat, und sagt das vorher.
- Socket: `~/.config/herdr/herdr.sock` (anders: `HERDR_SOCKET`).
- Integrationen je Agent: `herdr integration install claude` (dazu `codex`, `opencode`, wenn gewählt). Ohne Integration erkennt herdr Status und Sitzungs-ID nicht, dann funktionieren Chat, Fortsetzen und Neustart nicht.
- Getestet mit herdr 0.9.5.

## 3. App (Pflicht)

- Im Image unter `/opt/herdr-pocket` (Bun 1.4), läuft als Container `app`. Ein Update tauscht nur diesen Container (Agents laufen weiter).
- Zustand in `~/.config/herdr-app` (Rechte 700, Dateien 600), anders: `HERDR_APP_STATE`. Die App legt alles selbst an: VAPID-Schlüssel, Einstellungen, Pins, Warteschlange, Aufträge, Telegram, Stimme.
- Bilderordner: `HERDR_APP_IMAGE_DIR` (Standard `$HERDR_APP_STATE/images`), Anhänge unter `HERDR_APP_UPLOAD_DIR`.
- Werkzeuge auf dem PATH: `git` (Pflicht).

## 4. KI-Agent und KI-Konto (Pflicht, mindestens einer)

| Agent | Installation | Konto | Was die App damit kann |
|---|---|---|---|
| Claude Code | `npm i -g @anthropic-ai/claude-code` (Node 22) oder nativer Installer | Claude-Abo (Pro/Max) per `claude` Login, oder API-Key | alles: Chat, Plan, Kosten, Abo-Anzeige, Fortsetzen, Neustart, Schlafen, Zusammenfassung, Gespräch, Aufträge |
| Codex | `npm i -g @openai/codex` | ChatGPT-Konto per `codex login`, oder OpenAI-API-Key | Status, Freigaben, Terminal; kein Chatverlauf |

Codex, opencode und Node sind im Image. Codex läuft im Container ohne eigene Sandbox (`sandbox_mode="danger-full-access"`), weil `bubblewrap` dort an den gesperrten Namespaces scheitert; die Grenze ist damit dieselbe wie bei allen Agents (siehe Abschnitt 6). Claude Code installiert die Einrichtung im Container beim ersten Start in `~/.local/bin`.
| opencode | laut opencode | lokales Modell (z. B. Ollama) oder ein Anbieter | Status, Terminal |

- Ohne Claude Code fallen weg: Chatverlauf, Zusammenfassung (Haiku über `claude -p`), Gesprächsmodus, Aufträge, Abo-Anzeige, Kosten.
- Die Anmeldung ist interaktiv. Der Assistent startet sie und wartet, er speichert keine Passwörter.

## 5. Anmeldung und Zugriff (Pflicht, eine Variante)

Die App kann in die Terminals tippen und startet ohne Anmeldung nicht.

| Variante | Einstellungen | Braucht |
|---|---|---|
| A0. Eigene Anmeldung der App (Standard bei VPN und Tunnel) | `HERDR_APP_AUTH=local`, `HERDR_APP_ORIGIN`; Passwort mit `bun server/authcli.ts passwort` (der Assistent fragt danach) | nichts weiter; Authenticator-App und Passkeys richtet man danach in der App ein (Passkeys brauchen HTTPS oder localhost) |
| A. Cloudflare Tunnel und Access (empfohlen für Zugriff von unterwegs) | `HERDR_APP_ORIGIN`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` oder `CF_ACCESS_AUD_FILE`, `HERDR_APP_EMAIL` | Cloudflare-Konto mit Domain, Zero Trust Team, Tunnel (Token; der Assistent startet `cloudflared` als Container, als Benutzer des Hosts), Access-App, die nur die erlaubten Mails zulässt (eine oder mehrere, in `HERDR_APP_EMAIL` mit Komma). Statt Access geht auch der Tunnel mit der eigenen Anmeldung (A0) |
| B. Nur im eigenen Netz oder VPN (Tailscale, WireGuard) | `HERDR_APP_AUTH=none`, `HERDR_APP_ORIGIN` (die Adresse, die im Browser steht) | vertrauenswürdiges Netz, `HOST` nur auf die VPN-Adresse |
| C. Nur lokal zum Ausprobieren | `HERDR_APP_DEV=1`, `HOST=127.0.0.1` | nichts |

- `HOST` und `PORT` (Standard 7683): an welche Adresse die App bindet. `HOST` ist eine IPv4-Adresse oder ein Rechnername, `HERDR_APP_ORIGIN` hat die Form `http(s)://name[:port]` ohne Pfad; der Assistent prüft beides bei der Frage.
- Für Push am iPhone braucht es HTTPS (Variante A, oder B mit eigenem Zertifikat, z. B. `tailscale serve`).

## 6. Dienste (Pflicht)

- Docker-Compose-Projekt in `~/.config/herdr-app/docker`: `compose*.yaml` und `ctl.sh` (aus dem Image), `.env` (Image, Tag, UID, Ports, Zeitzone), `app.env` (Werte aus Abschnitt 5, Schlüssel nur als Dateipfad `*_FILE`). Der Ordner ist in herdr und app schreibgeschützt eingehängt.
- Dienste: `herdr`, `app`, `ctl` (einziger Dienst mit dem Docker-Socket, führt nur feste Befehle aus: Update, Neustarts, Browser an und aus), dazu `browser` und `cloudflared` je nach Profil. Alle mit `restart: unless-stopped`, Log-Rotation (3 mal 10 MB) und Healthcheck (außer cloudflared).
- Update der App über ctl: Image-ID merken, neues Image laden, nur `app` neu anlegen, auf den Healthcheck warten, sonst zurück auf die gemerkte ID.
- Prüfen: `bash install.sh --doctor`. Entfernen: `bash install.sh --uninstall` (Daten bleiben), mit `--purge` auch die Daten.
- Grenze: Die Container sind Verpackung, keine Sandbox. Die Agents laufen als der Benutzer, mit seinem Heimatordner (lesen und schreiben) und dem Netz des Hosts; sie können alles, was der Benutzer kann. `install.conf` liest der Assistent als reine `SCHLÜSSEL=wert`-Zeilen, nie als Shell-Code.

### Umstieg von der Installation ohne Docker

- Der Assistent erkennt laufende Benutzerdienste `herdr.service`, `herdr-app.service`, `herdr-pocket.service` und den alten Container `browser` und bricht vor jedem Container ab. `bash install.sh --migrate` (oder ein Ja auf die Frage) hält sie an und schaltet sie ab; Daten und Browser-Profil werden übernommen.
- `cloudflared` als Systemdienst fasst der Assistent nicht an (braucht sudo): `sudo cloudflared service uninstall` und das Token im Assistenten eingeben, oder das Token leer lassen und den Dienst behalten.
- Die alte Firewall `herdr-pocket-fw.service` bleibt stehen und gilt für den alten Port; abschalten mit `sudo systemctl disable --now herdr-pocket-fw.service`.

## 7. Antwortknöpfe (wählbar)

- Die App zeigt Knöpfe unter Rückfragen, wenn Claude am Ende einen Block ```` ```antworten [{"label","text"}, …] ``` ```` schreibt.
- Dafür muss eine Regel in `~/.claude/CLAUDE.md` stehen. Der Assistent hängt sie zwischen zwei Markierungen an (`<!-- herdr-pocket:antworten -->`), damit er sie später erkennen, ändern oder entfernen kann, ohne den Rest der Datei anzufassen.
- Die Regel muss in der Sprache der Oberfläche sein (heute Deutsch).
- Ohne die Regel: nur die Ja/Nein-Knöpfe bei Fragen wie „Soll ich …?“.

## 8. Abo-Anzeige (wählbar, nur Claude)

- `bin/usage-statusline.sh` als `statusLine` in `~/.claude/settings.json`. Braucht `jq`.
- Gibt es schon eine Statuszeile, darf der Assistent sie nicht überschreiben: nachfragen oder beide verketten.

## 9. Browser für die Agents (wählbar)

- Dienst `browser` im Compose-Projekt (Profil `browser`), in der App ein- und ausgeschaltet (über ctl), nur auf x86_64.
- Image `lscr.io/linuxserver/chrome` (feste Version), Selkies-Oberfläche auf `127.0.0.1:7684`, DevTools über einen kleinen Weiterleiter auf `127.0.0.1:9222`, Profil unter `/config/cdp-profile` (Chrome ab 136), `SELKIES_ALLOWED_ORIGINS` = Adresse der App, `shm_size: 1gb`.
- MCP-Server in Claude Code, Codex und opencode trägt die Einrichtung im Container ein (`npx -y @playwright/mcp@<Version> --cdp-endpoint http://127.0.0.1:9222`).
- App: `HERDR_APP_BROWSER_UPSTREAM=http://127.0.0.1:7684`. Ohne den Wert gibt es keinen Browser-Tab.
- Optional eine Regel in `~/.claude/CLAUDE.md`, dass Agents für Browser-Aufgaben `mcp__browser__*` nutzen.
- Danach im Browser-Tab einmal bei den gewünschten Seiten anmelden.

## 10. Sprachnachrichten (wählbar)

- OpenAI-kompatible Transkription: Groq (Standard, `whisper-large-v3-turbo`), OpenAI, LiteLLM, eigene.
- Schlüssel als Datei: `HERDR_APP_GROQ_KEY_FILE`, oder später in der App unter Einstellungen (landet in `voice.key`).
- Ohne Schlüssel: Diktierfunktion des Handys.

## 11. Vorlesen mit KI-Stimme (wählbar)

- OpenAI-kompatibles `/audio/speech` (Standard OpenAI `gpt-4o-mini-tts`), Schlüssel in der App (landet in `tts.key`).
- Ohne Schlüssel: Sprachausgabe des Browsers.

## 12. Telegram (wählbar)

- Ergebnisse von Aufträgen per Telegram.
- Bot bei @BotFather anlegen, Token in `telegram.key` (600). Standard-Chat und weitere Gruppen in `telegram.json`.
- Bot in die Gruppe aufnehmen, Chat-ID ermitteln. Die App prüft IDs per `getChat` und ruft nie `getUpdates` auf, damit ein Bot gemeinsam mit anderen Diensten nutzbar bleibt. Die Chat-ID muss der Assistent darum anders ermitteln: einmal `getUpdates` nur bei einem eigenen, neuen Bot, sonst von Hand.

## 13. E-Mail für Aufträge (wählbar)

- Die App verschickt die Mail selbst per SMTP, unabhängig von der KI, die den Auftrag ausführt (Gmail mit App-Passwort, Microsoft 365, eigenes Relay). Server, Absender und Benutzer in `smtp.json`, Passwort in `smtp-pass` (0600) im Zustandsordner. Ohne SMTP, aber mit Mail-Werkzeug im Agent (z. B. Gmail-MCP) schickt der Agent sie wie früher selbst.
- Ohne: nur Telegram und Push.

## 14. Push (automatisch)

- VAPID-Schlüssel erzeugt die App selbst (`vapid.json`), Abos in `push-subs.json`.
- Braucht HTTPS. iPhone: Seite zum Home-Bildschirm hinzufügen (iOS 16.4+).

## 15. Git-Werkzeuge (wählbar)

- `gh` mit `gh auth login` für Pull Requests und CI im Tab „Änderungen“.
- Pushen aus der App nutzt die vorhandenen Git-Zugangsdaten (SSH-Key oder Credential Helper), ohne Passwortabfrage.

## 16. Hilfswerkzeuge (wählbar)

| Werkzeug | Wofür | Ohne |
|---|---|---|
| `rg` (ripgrep) | Suche über alle Verläufe | keine Suche |
| `ss` (iproute2) | Vorschau von Dev-Servern | keine Vorschau |
| `jq` | Abo-Anzeige | keine Abo-Anzeige |

## 17. Tipps-Plugin (wählbar)

- Plugin „You should know“ für Claude Code. Die App liest `~/.claude/plugins/store/cc-plugin-you-should-know_*.json` und zeigt die Tipps als Karte.

## 18. Firewall (empfohlen, von Hand)

- Der Assistent richtet keine Firewall ein (die alte Installation bot nftables an). Die App hat das Netz des Hosts, Docker-Portregeln greifen nicht.
- `HOST` auf 127.0.0.1 (Tunnel) oder die VPN-Adresse setzen; bei einer öffentlichen Adresse warnt der Assistent. Sonst Port 7683 mit nftables oder ufw nur für Tunnel oder VPN freigeben.

## Nicht Teil der App (eigene Sonderlocken, nicht übernehmen)

Diese Dinge laufen auf dem Entwicklungsrechner mit, gehören aber nicht zur App und werden nicht installiert:
- Obsidian-Vault, Vault-Hooks und Startnotiz, Vault-Spiegel
- nächtlicher Neustart der VM, Überwachung (Uptime Kuma, Healthchecks, Beszel)
- ttyd-Webterminal, `herdr_xclip`, OOM-Härtung
- persönliche Regeln in `~/.claude/CLAUDE.md` (Gedankenstriche, Infrastruktur-Doku)

## Fragen für den Assistenten

1. Wie greifst du zu: Cloudflare, VPN oder nur lokal? Und wie meldest du dich an: Passwort der App, Cloudflare Access oder (nur im VPN) gar nicht? (Abschnitt 5)
2. Welche Agents: Claude Code, Codex, opencode? (Abschnitt 4)
3. Browser für die Agents? (Abschnitt 9, braucht Docker)
4. Sprachnachrichten, Vorlesen mit KI-Stimme? (Schlüssel jetzt oder später in der App)
5. Telegram? E-Mail?
6. Antwortknöpfe und Abo-Anzeige in die Claude-Einstellungen eintragen?
7. gh und Suche (ripgrep) nutzen? (Die Werkzeuge sind im Image.)

Jeder Schritt muss idempotent sein, vorhandene Dateien nur mit Rückfrage ändern und vorher sichern, Schlüssel nur in Dateien mit Rechten 600, nie in die Unit oder ins Repo.
