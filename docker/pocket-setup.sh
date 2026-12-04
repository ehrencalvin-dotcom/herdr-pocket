#!/usr/bin/env bash
# Einrichtung im Container, bei jedem Start von herdr: was der alte Installer am Benutzer eingerichtet hat
# (Claude Code, herdr-Integrationen, Regeln in den Anweisungsdateien, Browser-MCP je Agent, Abo-Anzeige, Tipps,
# features.json). Grundlage: $STATE/install.conf (schreibt install.sh auf dem Host). Idempotent: ein zweiter Lauf
# ändert nichts. Markierungen wie beim alten Installer, damit bestehende Installationen ohne Doppelungen übernommen werden.
set -uo pipefail
APP=${POCKET_APP_DIR:-/opt/herdr-pocket}
STATE="${HERDR_APP_STATE:-$HOME/.config/herdr-app}"
CONF="$STATE/install.conf"
PLAYWRIGHT_MCP="${PLAYWRIGHT_MCP:-0.0.84}"
ok() { echo "ok    $*"; }
warn() { echo "WARN  $*" >&2; }
on() { [ "${!1:-n}" = j ]; }
have() { command -v "$1" >/dev/null 2>&1; }
TODO=()

mkdir -p "$STATE"; chmod 700 "$STATE"
[ -f "$CONF" ] || { warn "$CONF fehlt, nichts einzurichten (install.sh auf dem Host ausführen)"; exit 0; }
# install.conf nie als Shell-Code ausführen: nur bekannte Schlüssel mit gültigem Wert (dieselbe Liste wie in install.sh)
CONF_KEYS="AG_CLAUDE AG_CODEX AG_OPENCODE LOCAL_MODEL ACCESS LOGIN PROJECTS PORT HOST ORIGIN PREVIEW ZONE CF_TEAM CF_EMAIL BROWSER VOICE TELEGRAM MAIL ANSWERS TIPS AGENT_TIPS USAGE GH SEARCH AI_BASE AI_MODEL SMTP_HOST SMTP_PORT SMTP_FROM SMTP_USER"
conf_unquote() {
  local v=$1 out=""
  while [ -n "$v" ]; do
    case "$v" in
      \'*) v=${v#\'}; case "$v" in *\'*) ;; *) return 1 ;; esac; out+=${v%%\'*}; v=${v#*\'} ;;
      \\?*) out+=${v:1:1}; v=${v:2} ;;
      [\"\$\`\;\&\|\<\>\(\)\ \	]*) return 1 ;;
      *) out+=${v:0:1}; v=${v:1} ;;
    esac
  done
  printf '%s' "$out"
}
conf_valid() {
  case "$1" in
    AG_*|BROWSER|VOICE|TELEGRAM|MAIL|ANSWERS|TIPS|AGENT_TIPS|USAGE|GH|SEARCH) case "$2" in j|n|'') return 0 ;; esac; return 1 ;;
    ACCESS) case "$2" in cloudflare|vpn|lokal|'') return 0 ;; esac; return 1 ;;
    LOGIN) case "$2" in passwort|access|keine|'') return 0 ;; esac; return 1 ;;
    PORT|SMTP_PORT) case "$2" in *[!0-9]*) return 1 ;; esac; return 0 ;;
    *) case "$2" in *[[:cntrl:]]*) return 1 ;; esac; return 0 ;;
  esac
}
parse_conf() {
  local line k v
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|\#*) continue ;; esac
    k=${line%%=*}; [ "$k" != "$line" ] || continue
    case " $CONF_KEYS " in *" $k "*) ;; *) continue ;; esac
    if v=$(conf_unquote "${line#*=}") && conf_valid "$k" "$v"; then printf -v "$k" '%s' "$v"; else warn "install.conf: ungültiger Wert für $k übergangen"; fi
  done < "$1"
}
parse_conf "$CONF"
# Was in der App unter Einstellungen, Funktionen umgeschaltet wurde, gilt beim Start von herdr. Läuft die Einrichtung
# aus install.sh (POCKET_CONF_WINS=1), gelten die Antworten im Assistenten, die dort die App-Schalter als Vorgabe hatten.
if [ -s "$STATE/features.json" ] && [ "${POCKET_CONF_WINS:-}" != 1 ]; then
  fj() { jq -r "$1" "$STATE/features.json" 2>/dev/null; }
  yn() { case "$1" in true) echo j ;; false) echo n ;; *) echo "$2" ;; esac; }
  if [ "$(fj '.kinds | type')" = array ]; then
    for k in claude codex opencode; do v=n; [ "$(fj ".kinds | index(\"$k\") != null")" = true ] && v=j; printf -v "AG_${k^^}" '%s' "$v"; done
  fi
  [ "$(fj '.localModel | type')" = string ] && LOCAL_MODEL=$(fj .localModel)
  TELEGRAM=$(yn "$(fj .telegram)" "${TELEGRAM:-}"); MAIL=$(yn "$(fj .mail)" "${MAIL:-}")
  SEARCH=$(yn "$(fj .search)" "${SEARCH:-}"); GH=$(yn "$(fj .gh)" "${GH:-}"); AGENT_TIPS=$(yn "$(fj .agentTips)" "${AGENT_TIPS:-}")
  # Browser für die Agents: schaltet die App (Einrichtungsassistent, Einstellungen) samt Container
  BROWSER=$(yn "$(fj .browser)" "${BROWSER:-}")
fi
PREV_USAGE=${USAGE:-n}; PREV_TIPS=${TIPS:-n}
on AG_CLAUDE || on AG_CODEX || on AG_OPENCODE || { warn "kein Agent gewählt"; AG_CLAUDE=j; }

# ---------- Agents ----------
if on AG_CLAUDE && [ ! -x "$HOME/.local/bin/claude" ]; then
  curl -fsSL --connect-timeout 20 -m 120 https://claude.ai/install.sh | timeout 600 bash >/dev/null 2>&1 && ok "Claude Code installiert" || warn "Claude Code ließ sich nicht installieren"
fi
# Integrationen nur, wenn sie nicht schon aktuell sind (eine Neuinstallation schreibt die Codex-Hooks neu, die dann wieder Vertrauen brauchen)
# herdr richtet eine Integration nur ein, wenn der Konfigurationsordner des Agents schon da ist
on AG_CLAUDE && mkdir -p "$HOME/.claude"; on AG_CODEX && mkdir -p "${CODEX_HOME:-$HOME/.codex}"; on AG_OPENCODE && mkdir -p "$HOME/.config/opencode"
ist=$(herdr integration status 2>/dev/null || true)
for k in claude codex opencode; do
  v="AG_${k^^}"; on "$v" || continue
  if printf '%s\n' "$ist" | grep -q "^$k: current"; then ok "herdr-Integration $k aktuell"
  else herdr integration install "$k" >/dev/null 2>&1 && ok "herdr-Integration $k" || warn "herdr integration install $k ging nicht"; fi
done
on AG_CLAUDE && { [ -s "$HOME/.claude/.credentials.json" ] || TODO+=("Claude anmelden: im Terminal der App claude starten und /login"); }
on AG_CODEX && { [ -s "$HOME/.codex/auth.json" ] || TODO+=("Codex anmelden: im Terminal der App codex login --device-auth"); }

# ---------- Regeln in den Anweisungsdateien ----------
md_block() { # md_block name quelle|"" [ziel] : markierten Block setzen oder entfernen
  local name=$1 src=$2 f="${3:-$HOME/.claude/CLAUDE.md}" s="<!-- herdr-pocket:$1:start -->" e="<!-- herdr-pocket:$1:end -->" tmp
  [ -z "$src" ] && ! grep -qsF "$s" "$f" && return 1
  if [ -n "$src" ] && [ -f "$f" ] && [ "$(awk -v s="$s" -v e="$e" '$0==e{skip=0} skip{print} $0==s{skip=1}' "$f")" = "$(cat "$src")" ]; then return 1; fi
  mkdir -p "$(dirname "$f")"; touch "$f"; tmp=$(mktemp)
  awk -v s="$s" -v e="$e" '$0==s{skip=1} !skip{print} $0==e{skip=0}' "$f" > "$tmp"
  sed -i -e :a -e '/^\n*$/{$d;N;ba' -e '}' "$tmp"
  if [ -n "$src" ]; then { [ -s "$tmp" ] && echo; echo "$s"; cat "$src"; echo "$e"; } >> "$tmp"; fi
  if cmp -s "$tmp" "$f"; then rm -f "$tmp"; return 1; fi
  cp "$f" "$f.bak-herdr-pocket"; cat "$tmp" > "$f"; rm -f "$tmp"; return 0
}
rule_file() { case $1 in claude) echo "$HOME/.claude/CLAUDE.md" ;; codex) echo "${CODEX_HOME:-$HOME/.codex}/AGENTS.md" ;; opencode) echo "$HOME/.config/opencode/AGENTS.md" ;; esac; }
rules() { # rules name quelle|"" j|n
  local name=$1 src=$2 want=$3 a f v
  for a in claude codex opencode; do
    f=$(rule_file $a); v="AG_${a^^}"
    if [ "$want" = j ] && on "$v"; then
      if [ "$name" = antworten ] && [ -f "$f" ] && ! grep -q "herdr-pocket:antworten:start" "$f" && grep -q '```antworten' "$f"; then ok "$name-Regel steht schon von Hand in $f"; continue; fi
      md_block "$name" "$src" "$f" && ok "$name-Regel in $f" || ok "$name-Regel aktuell in $f"
    else
      md_block "$name" "" "$f" && ok "$name-Regel aus $f entfernt" || true
    fi
  done
}
rules antworten "$APP/install/claude-md/antworten.md" "${ANSWERS:-n}"
rules browser "$APP/install/claude-md/browser.md" "${BROWSER:-n}"

# ---------- Abo-Anzeige und Tipps (Claude) ----------
SL_CMD="sh $APP/bin/usage-statusline.sh"
SETTINGS="$HOME/.claude/settings.json"
jq_set() { local f=$1; shift; local new; new=$(jq "$@" "$f") || return 1; [ "$new" = "$(jq . "$f")" ] && return 1; cp "$f" "$f.bak-herdr-pocket"; printf '%s\n' "$new" > "$f"; }
if on USAGE && on AG_CLAUDE; then
  mkdir -p "$HOME/.claude"; [ -s "$SETTINGS" ] || echo '{}' > "$SETTINGS"
  cur=$(jq -r '.statusLine.command // empty' "$SETTINGS")
  if [ "$cur" = "$SL_CMD" ]; then ok "Statuszeile aktuell"
  elif printf '%s' "$cur" | grep -q usage-statusline.sh; then ok "Statuszeile aus einem anderen Ordner, bleibt"
  elif [ -n "$cur" ]; then warn "Es gibt schon eine Statuszeile ($cur), nicht überschrieben"
  else jq_set "$SETTINGS" --arg c "$SL_CMD" '.statusLine = {type: "command", command: $c}' && ok "Statuszeile eingetragen"; fi
elif [ "$PREV_USAGE" = j ] && [ -s "$SETTINGS" ] && [ "$(jq -r '.statusLine.command // empty' "$SETTINGS")" = "$SL_CMD" ]; then
  jq_set "$SETTINGS" 'del(.statusLine)' && ok "Statuszeile entfernt"
fi
TIPS_PLUGIN="cc-plugin-you-should-know@builtin"
if on AG_CLAUDE && { on TIPS || [ "$PREV_TIPS" = j ]; }; then
  mkdir -p "$HOME/.claude"; [ -s "$SETTINGS" ] || echo '{}' > "$SETTINGS"
  want=false; on TIPS && want=true
  jq_set "$SETTINGS" --arg p "$TIPS_PLUGIN" --argjson v "$want" '.enabledPlugins[$p] = $v' && ok "Tipps-Plugin: $want" || ok "Tipps-Plugin aktuell ($want)"
fi

# ---------- Browser-MCP je Agent ----------
MCP_PKG="@playwright/mcp@$PLAYWRIGHT_MCP"
# DevTools-Port des eigenen Chrome auf dem Host (app.env, Vorgabe 9222); eine zweite Installation auf demselben Rechner hat einen anderen
CDP="${CDP_PORT:-9222}"; case "$CDP" in ''|*[!0-9]*) warn "CDP_PORT ist keine Zahl, nehme 9222"; CDP=9222 ;; esac
MCP_ARGS=(-y "$MCP_PKG" --cdp-endpoint "http://127.0.0.1:$CDP" --output-dir "$HOME/.cache/playwright-mcp")
toml_block() { # toml_block datei inhalt|"" [name]
  local f=$1 body=$2 s="# herdr-pocket:${3:-browser}:start" e="# herdr-pocket:${3:-browser}:end" tmp
  [ -z "$body" ] && ! grep -qsF "$s" "$f" && return 1
  if [ -n "$body" ] && [ -f "$f" ] && [ "$(awk -v s="$s" -v e="$e" '$0==e{skip=0} skip{print} $0==s{skip=1}' "$f")" = "$body" ]; then return 1; fi
  mkdir -p "$(dirname "$f")"; touch "$f"; tmp=$(mktemp)
  awk -v s="$s" -v e="$e" '$0==s{skip=1} !skip{print} $0==e{skip=0}' "$f" > "$tmp"
  sed -i -e :a -e '/^\n*$/{$d;N;ba' -e '}' "$tmp"
  [ -n "$body" ] && { [ -s "$tmp" ] && echo; echo "$s"; printf '%s\n' "$body"; echo "$e"; } >> "$tmp"
  if cmp -s "$tmp" "$f"; then rm -f "$tmp"; return 1; fi
  cp "$f" "$f.bak-herdr-pocket"; cat "$tmp" > "$f"; rm -f "$tmp"; return 0
}
# claude mcp add --scope user <name> …: mit einem zweiten Versuch (beim allerersten Aufruf richtet Claude Code sich erst ein); die Fehlermeldung landet im Log
claude_mcp_add() {
  local out
  out=$(claude mcp add "$@" 2>&1) && return 0
  # Hat der erste Versuch trotz Fehlercode eingetragen, scheitert der zweite mit "already exists": dann ist alles gut
  claude mcp get "$3" >/dev/null 2>&1 && return 0
  sleep 2; out=$(claude mcp add "$@" 2>&1) && return 0
  claude mcp get "$3" >/dev/null 2>&1 && return 0
  printf '%s\n' "$out" | tail -3 | sed 's/^/      /' >&2; return 1
}
mcp_browser() { # on|off
  local mode=$1 f cur args new
  if have claude; then
    if [ "$mode" = on ] && on AG_CLAUDE; then
      cur=$(claude mcp get browser 2>/dev/null || true)
      if printf '%s' "$cur" | grep -qF "$MCP_PKG" && printf '%s' "$cur" | grep -qF "http://127.0.0.1:$CDP "; then ok "Claude: MCP-Server browser aktuell"
      elif [ -n "$cur" ] && printf '%s' "$cur" | grep -q "Command:" && ! printf '%s' "$cur" | grep -qF "$HOME/.cache/playwright-mcp"; then warn "Claude: eigener MCP-Server browser vorhanden, nicht verändert"
      else
        claude mcp remove --scope user browser >/dev/null 2>&1 || true
        mkdir -p "$HOME/.cache/playwright-mcp"
        claude_mcp_add --scope user browser -- npx "${MCP_ARGS[@]}" && ok "Claude: MCP-Server browser eingetragen" || warn "Claude: MCP-Server browser ließ sich nicht eintragen"
      fi
    elif claude mcp get browser 2>/dev/null | grep -qF "$HOME/.cache/playwright-mcp"; then
      claude mcp remove --scope user browser >/dev/null 2>&1 && ok "Claude: MCP-Server browser entfernt" || true
    fi
  fi
  f="${CODEX_HOME:-$HOME/.codex}/config.toml"
  if [ "$mode" = on ] && on AG_CODEX; then
    if [ -f "$f" ] && grep -q '^\[mcp_servers\.browser\]' "$f" && ! grep -q '# herdr-pocket:browser:start' "$f"; then warn "Codex: eigener Eintrag [mcp_servers.browser], nicht verändert"
    else
      args=$(printf '"%s", ' "${MCP_ARGS[@]}"); args="[${args%, }]"
      toml_block "$f" "$(printf '[mcp_servers.browser]\ncommand = "npx"\nargs = %s' "$args")" && ok "Codex: MCP-Server browser eingetragen" || ok "Codex: MCP-Server browser aktuell"
    fi
  else toml_block "$f" "" && ok "Codex: MCP-Server browser entfernt" || true; fi
  f="$HOME/.config/opencode/opencode.json"
  if [ "$mode" = on ] && on AG_OPENCODE; then
    mkdir -p "$(dirname "$f")"; [ -s "$f" ] || echo '{"$schema": "https://opencode.ai/config.json"}' > "$f"
    if ! jq -e . "$f" >/dev/null 2>&1; then warn "opencode: $f ist kein reines JSON, MCP-Server browser bitte von Hand eintragen"
    else jq_set "$f" --argjson c "$(printf '%s\n' npx "${MCP_ARGS[@]}" | jq -R . | jq -s .)" '.mcp.browser = {type: "local", command: $c, enabled: true}' && ok "opencode: MCP-Server browser eingetragen" || ok "opencode: MCP-Server browser aktuell"; fi
  elif [ -s "$f" ] && jq -e --arg o "$HOME/.cache/playwright-mcp" '.mcp.browser.command | index($o)' "$f" >/dev/null 2>&1; then
    jq_set "$f" 'del(.mcp.browser)' && ok "opencode: MCP-Server browser entfernt"
  fi
}
if on BROWSER; then mcp_browser on; else mcp_browser off; fi

# ---------- MCP-Server herdr (Push aufs Handy, andere Agents sehen) ----------
# Läuft mit bun aus dem Image und spricht mit der App auf diesem Rechner (Token in agent-token im Zustandsordner)
APP_HOST="${HOST:-127.0.0.1}"; case "$APP_HOST" in ""|0.0.0.0|::|"[::]") APP_HOST=127.0.0.1 ;; esac
APP_URL="http://$APP_HOST:${PORT:-7683}"
HMCP="/opt/herdr-pocket/bin/herdr-mcp.ts"
mcp_herdr() {
  local f cur
  [ -f "$HMCP" ] || { warn "MCP-Server herdr fehlt im Image ($HMCP)"; return 0; }
  if have claude && on AG_CLAUDE; then
    cur=$(claude mcp get herdr 2>/dev/null || true)
    if printf '%s' "$cur" | grep -qF "$HMCP" && printf '%s' "$cur" | grep -qF "HERDR_APP_URL=$APP_URL"; then ok "Claude: MCP-Server herdr aktuell"
    elif [ -n "$cur" ] && ! printf '%s' "$cur" | grep -qF "$HMCP"; then warn "Claude: eigener MCP-Server herdr vorhanden, nicht verändert"
    else
      claude mcp remove --scope user herdr >/dev/null 2>&1 || true
      claude_mcp_add --scope user herdr -e "HERDR_APP_URL=$APP_URL" -e "HERDR_APP_STATE=$STATE" -- bun "$HMCP" && ok "Claude: MCP-Server herdr eingetragen" || warn "Claude: MCP-Server herdr ließ sich nicht eintragen"
    fi
  fi
  f="${CODEX_HOME:-$HOME/.codex}/config.toml"
  if on AG_CODEX; then
    if [ -f "$f" ] && grep -q '^\[mcp_servers\.herdr\]' "$f" && ! grep -q '# herdr-pocket:herdr:start' "$f"; then warn "Codex: eigener Eintrag [mcp_servers.herdr], nicht verändert"
    else toml_block "$f" "$(printf '[mcp_servers.herdr]\ncommand = "bun"\nargs = ["%s"]\nenv = { HERDR_APP_URL = "%s", HERDR_APP_STATE = "%s" }' "$HMCP" "$APP_URL" "$STATE")" herdr && ok "Codex: MCP-Server herdr eingetragen" || ok "Codex: MCP-Server herdr aktuell"; fi
  else toml_block "$f" "" herdr && ok "Codex: MCP-Server herdr entfernt" || true; fi
  f="$HOME/.config/opencode/opencode.json"
  if on AG_OPENCODE; then
    mkdir -p "$(dirname "$f")"; [ -s "$f" ] || echo '{"$schema": "https://opencode.ai/config.json"}' > "$f"
    if ! jq -e . "$f" >/dev/null 2>&1; then warn "opencode: $f ist kein reines JSON, MCP-Server herdr bitte von Hand eintragen"
    else jq_set "$f" --arg m "$HMCP" --arg u "$APP_URL" --arg s "$STATE" '.mcp.herdr = {type: "local", command: ["bun", $m], environment: {HERDR_APP_URL: $u, HERDR_APP_STATE: $s}, enabled: true}' && ok "opencode: MCP-Server herdr eingetragen" || ok "opencode: MCP-Server herdr aktuell"; fi
  fi
}
mcp_herdr

# ---------- opencode: eigene API als Anbieter "herdr" ----------
# Ist eine eigene API eingerichtet (AI_BASE, AI_MODEL aus dem Assistenten), bekommt opencode sie als Anbieter. Der Schlüssel
# bleibt in $STATE/ai-key (600); opencode liest ihn beim Start per {file:}. Das Standardmodell nur setzen, wenn keins gewählt ist.
opencode_provider() {
  local f="$HOME/.config/opencode/opencode.json"
  if on AG_OPENCODE && [ -n "${AI_BASE:-}" ] && [ -n "${AI_MODEL:-}" ]; then
    mkdir -p "$(dirname "$f")"; [ -s "$f" ] || echo '{"$schema": "https://opencode.ai/config.json"}' > "$f"
    if ! jq -e . "$f" >/dev/null 2>&1; then warn "opencode: $f ist kein reines JSON, Anbieter bitte von Hand eintragen"; return 0; fi
    local key=""; [ -s "$STATE/ai-key" ] && key="{file:$STATE/ai-key}"
    jq_set "$f" --arg b "${AI_BASE%/}" --arg m "$AI_MODEL" --arg n "${LOCAL_MODEL:-$AI_MODEL}" --arg k "$key" '
      .provider.herdr = {npm: "@ai-sdk/openai-compatible", name: "herdr-pocket (eigene API)",
        options: ({baseURL: $b} + (if $k != "" then {apiKey: $k} else {} end)), models: {($m): {name: $n}}}
      | if (.model // "") == "" then .model = "herdr/" + $m else . end' \
      && ok "opencode: Anbieter $AI_MODEL eingetragen" || ok "opencode: Anbieter aktuell"
  elif [ -f "$f" ] && jq -e '.provider.herdr' "$f" >/dev/null 2>&1; then
    jq_set "$f" 'del(.provider.herdr) | if (.provider // {}) == {} then del(.provider) else . end
      | if ((.model // "") | startswith("herdr/")) then del(.model) else . end' && ok "opencode: Anbieter herdr entfernt"
  fi
}
opencode_provider

# ---------- GitHub CLI ----------
on GH && { gh auth status >/dev/null 2>&1 && ok "gh angemeldet" || TODO+=("GitHub anmelden: im Terminal der App gh auth login"); }

# ---------- features.json für die App ----------
kinds=(); on AG_CLAUDE && kinds+=('"claude"'); on AG_CODEX && kinds+=('"codex"'); on AG_OPENCODE && kinds+=('"opencode"')
jb() { on "$1" && echo true || echo false; }
new=$(jq -n --argjson k "[$(IFS=,; echo "${kinds[*]}")]" --arg m "${LOCAL_MODEL:-}" \
  --argjson tg "$(jb TELEGRAM)" --argjson mail "$(jb MAIL)" --argjson s "$(jb SEARCH)" --argjson gh "$(jb GH)" \
  --argjson br "$(jb BROWSER)" --argjson at "$(jb AGENT_TIPS)" \
  '{kinds: $k, localModel: $m, telegram: $tg, mail: $mail, search: $s, gh: $gh, browser: $br, agentTips: $at}')
if [ "$new" != "$(jq . "$STATE/features.json" 2>/dev/null)" ]; then
  printf '%s\n' "$new" > "$STATE/features.json.tmp" && chmod 600 "$STATE/features.json.tmp" && mv "$STATE/features.json.tmp" "$STATE/features.json" && ok "features.json geschrieben"
else ok "features.json aktuell"; fi

if [ ${#TODO[@]} -gt 0 ]; then echo "Noch selbst zu tun:"; for t in "${TODO[@]}"; do echo "  - $t"; done; fi
exit 0
