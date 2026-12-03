# Funktionsmatrix und Lücken

Bestandsaufnahme 2026-12-03: jede Funktion der App, wovon sie abhängt, ob sie mit jedem Agent geht und ob eine neue
Installation sie vollständig einrichtet. Grundlage für den Ausbau zu einer Anwendung, die auf beliebiger Infrastruktur
ohne Handarbeit läuft.

Zeichen: ✓ geht, ◐ teilweise, ✗ geht nicht, n/a ergibt keinen Sinn.

## 1. Funktionen je Agent

| Funktion | Claude Code | Codex | opencode | Woran es hängt |
|---|---|---|---|---|
| Liste, Status, Wartet/Fertig | ✓ | ✓ | ✓ | herdr-Integration je Agent |
| Freigaben und Fragen beantworten | ✓ | ◐ | ◐ | Bildschirm-Erkennung kennt nur die Dialoge von Claude Code; bei den anderen bleibt die Terminal-Ansicht mit Tasten |
| Chatverlauf (Text, Werkzeuge, Diffs, Plan) | ✓ | ✗ | ✗ | liest nur `~/.claude/projects/*.jsonl`; Codex und opencode sehen nur das Terminal |
| Antwortknöpfe (`antworten`-Block) | ✓ | ✗ | ✗ | Regel nur in `~/.claude/CLAUDE.md`, Knöpfe nur im Chatverlauf |
| `!`-Befehle senden und im Chat sehen | ✓ | ✗ | ✗ | Chatverlauf |
| Vorlesen, Live-Gespräch | ✓ | ✗ | ✗ | Chatverlauf, Gespräch läuft über `claude -p` |
| Modell, Modus, Effort wechseln | ✓ | ✗ | ✗ | nur Claude-Optionen |
| Neu starten, Schlafen legen, Aufwecken | ✓ | ✗ | ✗ | nur `claude --resume` |
| Slash-Befehle vervollständigen | ✓ | ✗ | ✗ | liest nur `~/.claude` |
| Kosten, Token, Abo-Anzeige | ✓ | ✗ | ✗ | Claude-Verläufe und Claude-Statuszeile |
| Suche in allen Verläufen | ✓ | ✗ | ✗ | sucht nur in `~/.claude/projects` |
| Zusammenfassung (Briefing) | ◐ | ◐ | ◐ | Zählung nur aus Claude-Verläufen, Text über `claude -p --model haiku` |
| Aufträge (geplante Läufe) | ✓ | ✗ | ✗ | `claude -p`; ohne Claude geht der ganze Tab nicht |
| Nachricht verbessern (Optimierer) | ✓ | ✗ | ✗ | `claude -p` |
| Browser für die Agents (MCP) | ✓ | ✗ | ✗ | `claude mcp add`; Codex und opencode bekommen keinen MCP-Eintrag |
| E-Mail aus Aufträgen | ✓ | ✗ | ✗ | Gmail-MCP in Claude |
| Tipps („Wusste ich schon“, „Im Chat besprechen“) | ✓ | ✗ | ✗ | eingebautes Claude-Code-Plugin `cc-plugin-you-should-know@builtin`; für Codex und opencode gibt es nichts Vergleichbares |
| Zitieren einer älteren Antwort | ✓ | ✗ | ✗ | Chatverlauf |
| Git-Tab, Vorschau, Anhänge, Push, Telegram, Sprache | ✓ | ✓ | ✓ | unabhängig vom Agent |

**Kern des Problems:** Fast alles Wertvolle hängt an Claude Code. Mit Codex oder opencode ist die App heute im Wesentlichen eine Statusliste mit Terminal.

## 2. Infrastruktur

| Thema | Heute | Lücke |
|---|---|---|
| Betriebssystem | Linux mit systemd, Installer nur für apt (Debian, Ubuntu) | Fedora/RHEL (dnf), Arch (pacman) fehlen; macOS (launchd) fehlt ganz |
| Prozessorarchitektur | x86_64 | Chrome-Container gibt es nicht für arm64 (Raspberry Pi, ARM-Server, Apple Silicon); Installer prüft das nicht |
| Projektordner | fest `~/src` | nicht einstellbar; wer seine Projekte woanders hat, kann keine Agents starten |
| Anmeldung | Cloudflare Access oder gar keine | keine eigene Anmeldung (Passwort, Passkey), kein OIDC (Google, Microsoft, Keycloak), kein Login über einen vorgeschalteten Proxy (oauth2-proxy, Authelia, Tailscale) |
| Nutzer | genau eine E-Mail-Adresse | keine mehreren Nutzer, keine Rollen |
| HTTPS | nur über Cloudflare | bei VPN und lokal nur http: keine Push-Nachrichten, iPhone-App eingeschränkt; kein eingebautes TLS (z. B. Caddy, `tailscale serve`) |
| Cloudflare | Assistent gibt nur Anweisungen | Tunnel und Access-Anwendung von Hand anlegen |
| Firewall | nur nftables | ufw/firewalld werden nicht erkannt |
| Sprache der Oberfläche | nur Deutsch | kein Englisch |
| Updates | aus Git-Klon, nur CI-grüne Stände | ok; Versionsnummern und Änderungsliste für Nutzer fehlen |
| Sicherung | Zustand in `~/.config/herdr-app` | kein Export/Import beim Umzug |

## 3. Abdeckung durch die Installation

| Konfiguration | im Assistenten | in der App schaltbar |
|---|---|---|
| Agents, lokales Modell | ✓ | ✓ |
| Zugang (Cloudflare, VPN, lokal), Port, Adresse | ✓ | ✗ |
| Browser-Container, MCP | ✓ (nur Claude) | Tab ein/aus |
| Sprachnachrichten (Groq) | ✓ | ✓ (eigener Bereich) |
| Stimme (TTS) | ✗ (nur in der App) | ✓ |
| Telegram | Schalter, Token nur in der App | ✓ |
| E-Mail | Schalter, MCP von Hand | ✓ |
| Antwortknöpfe, Abo-Anzeige | ✓ (nur Claude) | ✓ (nur Claude) |
| Push (VAPID) | automatisch | ✓ je Gerät |
| Schlafen nach x Stunden, Anhänge löschen, Ruhezeiten | Standardwerte | ✓ |
| Projektordner | ✗ | ✗ |
| Bilderordner, Upload-Ordner | ✗ (Standard) | ✗ |
| Tipps-Plugin | ✗ (Stufe 1) | ✗ (Stufe 1) |

## 4. Ausbau in Stufen

**Stufe 1, agentunabhängig einrichten (klein, ohne Entscheidungen)**
1. Regeln (Antwortknöpfe, Browser) in die globale Anweisungsdatei jedes gewählten Agents: `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.config/opencode/AGENTS.md`, im Assistenten und in der App.
2. Browser-MCP auch für Codex (`~/.codex/config.toml`, `[mcp_servers.browser]`) und opencode (`~/.config/opencode/opencode.json`, `mcp.browser`).
3. Projektordner einstellbar (`HERDR_APP_PROJECTS`, Standard `~/src`), im Assistenten gefragt.
4. Funktionen, die Claude brauchen, ohne Claude ausblenden (Aufträge, Gespräch, Optimierer, Zusammenfassen, Abo, Kosten) statt Fehler zu zeigen.
5. Tipps: Claude-Plugin `cc-plugin-you-should-know@builtin` im Assistenten und unter Funktionen ein- und ausschalten (`enabledPlugins` in `~/.claude/settings.json`).
6. Fehler melden aus der App: Issue über `gh` (eigener GitHub-Name), sonst vorausgefüllte GitHub-Seite; Vorschau und automatische Schwärzung vor dem Senden.
7. Installer: Architektur prüfen (Browser nur auf x86_64), dnf und pacman neben apt, ufw/firewalld erkennen.

**Stufe 2, Chat für alle Agents (groß, wichtigster Hebel)**
1. Verlaufsleser für Codex (`~/.codex/sessions/**/rollout-*.jsonl`) und opencode (`~/.local/share/opencode/storage`), Ausgabe im selben Format wie bei Claude: Text, Werkzeuge, Diffs, `!`-Befehle, Antwortknöpfe.
2. Freigabe-Dialoge von Codex und opencode erkennen.
3. Fortsetzen, Neustart, Schlafen für Codex (`codex resume`) und opencode (`opencode --session`).
4. Suche, Kosten und Slash-Befehle für Codex und opencode.
5. Tipps für Codex und opencode in der App selbst: eigener Tippkatalog je Agent im Repo, dieselbe Karte mit „Wusste ich schon“ und „Im Chat besprechen“, gemerkt wird auf dem Server (wählbar im Assistenten).

**Stufe 3, Hintergrund-KI ohne Claude**
- Aufträge, Gespräch, Zusammenfassung und Optimierer über einen wählbaren Anbieter: Claude (`claude -p`), Codex (`codex exec`) oder eine OpenAI-kompatible API (Schlüssel, z. B. OpenAI, LiteLLM, Ollama).

**Stufe 4, Betrieb wie im Unternehmen**
1. Eigene Anmeldung ohne Cloudflare: Passwort mit Passkey oder TOTP, dazu OIDC (Google, Microsoft Entra, Keycloak) und Login über einen Proxy-Header.
2. HTTPS im Assistenten: Caddy mit eigenem Zertifikat oder `tailscale serve`, Cloudflare-Tunnel per Token automatisch.
3. Oberfläche auf Englisch umschaltbar.
4. Zustand exportieren und importieren.
5. CI-Matrix: Ubuntu, Debian, Fedora; x86_64 und arm64; mit und ohne jeden Baustein.
