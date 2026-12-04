#!/usr/bin/env bash
# Prüft die Einrichtung im Container (docker/pocket-setup.sh) mit einem leeren Heimatordner:
# erster Lauf richtet alles ein, zweiter ändert nichts, Fremdes bleibt, Abwählen entfernt nur den eigenen Teil.
set -uo pipefail
cd "$(dirname "$0")/../.."
IMAGE=${IMAGE:-herdr-pocket:test}
[ -n "${SKIP_BUILD:-}" ] || docker build -q -f docker/Dockerfile -t "$IMAGE" . >/dev/null || exit 1
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
H="$TMP/home/alex"; S="$H/.config/herdr-app"; mkdir -p "$S"
U=$(id -u); G=$(id -g); FAIL=0
run() { docker run --rm -e POCKET_CONF_WINS="${CONF_WINS:-}" -e POCKET_UID="$U" -e POCKET_GID="$G" -e POCKET_HOME="$H" -v "$H:$H" "$IMAGE" "$@"; }
check() { local name=$1; shift; if "$@"; then echo "ok   $name"; else echo "FEHL $name"; FAIL=1; fi; }
has() { grep -qF -- "$2" "$1" 2>/dev/null || { echo "     '$2' fehlt in $1"; return 1; }; }
hasnt() { ! grep -qF -- "$2" "$1" 2>/dev/null || { echo "     '$2' steht noch in $1"; return 1; }; }
sums() { (cd "$H" && find .claude/CLAUDE.md .claude/settings.json .claude/hooks .codex .config/opencode .config/herdr-app/features.json -type f 2>/dev/null \
  | grep -v -e '/sessions/' -e '/log/' -e '\.bak-herdr-pocket$' -e 'models_cache' -e '/tmp/' | sort | xargs -r sha256sum); }

cat > "$S/install.conf" <<'C'
AG_CLAUDE=j
AG_CODEX=j
AG_OPENCODE=j
LOCAL_MODEL='Qwen Test'
ANSWERS=j
BROWSER=j
USAGE=j
TIPS=j
AGENT_TIPS=j
TELEGRAM=n
MAIL=n
SEARCH=j
GH=j
AI_BASE='http://127.0.0.1:4000/v1'
AI_MODEL='local-qwen'
C
printf 'sk-test' > "$S/ai-key"; chmod 600 "$S/ai-key"
# Fremdes, das bleiben muss: eigener Hook in Claudes Einstellungen
mkdir -p "$H/.claude"; echo '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"echo eigener-hook"}]}]}}' > "$H/.claude/settings.json"

run setup > "$TMP/l1" 2>&1; c=$?
check "erster Lauf endet mit 0" test $c = 0 || tail -20 "$TMP/l1"
check "Claude Code installiert" run shell -c 'claude --version' >/dev/null 2>&1
check "Integrationen current" bash -c "run() { docker run --rm -e POCKET_CONF_WINS="${CONF_WINS:-}" -e POCKET_UID=$U -e POCKET_GID=$G -e POCKET_HOME=$H -v $H:$H $IMAGE \"\$@\"; }; s=\$(run shell -c 'herdr integration status'); for k in claude codex opencode; do echo \"\$s\" | grep -q \"^\$k: current\" || { echo \"     \$k nicht current\"; exit 1; }; done"
for f in .claude/CLAUDE.md .codex/AGENTS.md .config/opencode/AGENTS.md; do
  check "Antwortknöpfe-Regel in $f" has "$H/$f" "<!-- herdr-pocket:antworten:start -->"
  check "Browser-Regel in $f" has "$H/$f" "<!-- herdr-pocket:browser:start -->"
done
check "Codex-MCP browser" has "$H/.codex/config.toml" "# herdr-pocket:browser:start"
check "Codex-MCP herdr" has "$H/.codex/config.toml" "# herdr-pocket:herdr:start"
check "opencode-MCP herdr" bash -c "jq -e '.mcp.herdr.command[1] == \"/opt/herdr-pocket/bin/herdr-mcp.ts\"' '$H/.config/opencode/opencode.json' >/dev/null"
check "opencode-MCP browser" bash -c "jq -e '.mcp.browser.command | index(\"--cdp-endpoint\")' '$H/.config/opencode/opencode.json' >/dev/null"
# Eigene API (AI_BASE) wird Anbieter für opencode; der Schlüssel bleibt in seiner Datei, opencode liest ihn per {file:}
check "opencode-Anbieter herdr" bash -c "jq -e --arg k '{file:$S/ai-key}' '.provider.herdr.options.baseURL == \"http://127.0.0.1:4000/v1\" and .provider.herdr.options.apiKey == \$k and .provider.herdr.models[\"local-qwen\"].name == \"Qwen Test\" and .model == \"herdr/local-qwen\"' '$H/.config/opencode/opencode.json' >/dev/null"
check "opencode: Schlüssel nicht in der Konfiguration" hasnt "$H/.config/opencode/opencode.json" "sk-test"
check "Claude-MCP browser" has "$H/.claude.json" "@playwright/mcp@"
check "Claude-MCP herdr" has "$H/.claude.json" "/opt/herdr-pocket/bin/herdr-mcp.ts"
# Zur Fehlersuche (CI): was die Einrichtung zu Claude sagte und welche Dateien im Home liegen
grep -qF herdr-mcp.ts "$H/.claude.json" 2>/dev/null || { grep -i claude "$TMP/l1" | sed 's/^/     l1: /'; ls -la "$H" "$H/.claude" 2>&1 | sed 's/^/     /'; }
check "Statuszeile" bash -c "jq -r .statusLine.command '$H/.claude/settings.json' | grep -q usage-statusline.sh"
check "eigener Hook bleibt" has "$H/.claude/settings.json" "eigener-hook"
check "features.json" bash -c "jq -e '.kinds == [\"claude\",\"codex\",\"opencode\"] and .localModel == \"Qwen Test\" and .browser == true' '$S/features.json' >/dev/null"

# Vertrauen für die Codex-Hooks (setzt man in Codex von Hand): darf kein Lauf antasten
printf '\n[projects."/tmp/vertraut"]\ntrust_level = "trusted"\n' >> "$H/.codex/config.toml"
before=$(sums)
run setup > "$TMP/l2" 2>&1
check "zweiter Lauf ändert nichts" bash -c '[ "$1" = "$2" ] || { diff <(echo "$1") <(echo "$2") | head; exit 1; }' _ "$before" "$(sums)"
check "Vertrauen für Codex bleibt" has "$H/.codex/config.toml" 'trust_level = "trusted"'

# Von Hand eingetragene Antwortknöpfe-Regel (ohne Markierung) wird nicht gedoppelt
H2="$TMP/home/bea"; mkdir -p "$H2/.config/herdr-app" "$H2/.claude"
printf 'AG_CLAUDE=j\nAG_CODEX=n\nAG_OPENCODE=n\nANSWERS=j\nBROWSER=n\nUSAGE=n\nTIPS=n\n' > "$H2/.config/herdr-app/install.conf"
printf '# Regeln\n\n```antworten\n[{"label":"Ja","text":"Ja"}]\n```\n' > "$H2/.claude/CLAUDE.md"
cp -a "$H/.local" "$H2/" 2>/dev/null
docker run --rm -e POCKET_UID="$U" -e POCKET_GID="$G" -e POCKET_HOME="$H2" -v "$H2:$H2" "$IMAGE" setup >/dev/null 2>&1
check "Regel von Hand nicht gedoppelt" hasnt "$H2/.claude/CLAUDE.md" "herdr-pocket:antworten:start"

# Beim Start von herdr gilt, was in der App umgeschaltet wurde (features.json): opencode in der App aus
jq '.kinds -= ["opencode"]' "$S/features.json" > "$TMP/f" && cp "$TMP/f" "$S/features.json"
run setup > "$TMP/l3a" 2>&1
check "App-Schalter gilt beim Start: opencode-Regel weg" hasnt "$H/.config/opencode/AGENTS.md" "herdr-pocket:antworten:start"

# Browser in der App aus- und wieder eingeschaltet (Einrichtungsassistent, Einstellungen): die App ruft danach die Einrichtung auf
jq '.browser = false' "$S/features.json" > "$TMP/f" && cp "$TMP/f" "$S/features.json"
run setup > "$TMP/l3b" 2>&1
check "Browser in der App aus: Codex-MCP weg" hasnt "$H/.codex/config.toml" "# herdr-pocket:browser:start"
check "Browser in der App aus: bleibt aus" bash -c "jq -e '.browser == false' '$S/features.json' >/dev/null"
jq '.browser = true' "$S/features.json" > "$TMP/f" && cp "$TMP/f" "$S/features.json"
run setup > "$TMP/l3c" 2>&1
check "Browser in der App an: Codex-MCP wieder da" has "$H/.codex/config.toml" "# herdr-pocket:browser:start"
# Eigener DevTools-Port (zweite Installation auf demselben Rechner): die Agents müssen ihren Chrome treffen, nicht den anderen
docker run --rm -e CDP_PORT=9232 -e POCKET_UID="$U" -e POCKET_GID="$G" -e POCKET_HOME="$H" -v "$H:$H" "$IMAGE" setup > "$TMP/l3d" 2>&1
check "CDP_PORT: Codex-MCP auf dem eigenen Port" has "$H/.codex/config.toml" "http://127.0.0.1:9232"
check "CDP_PORT: Claude-MCP auf dem eigenen Port" bash -c "docker run --rm -e POCKET_UID=$U -e POCKET_GID=$G -e POCKET_HOME='$H' -v '$H:$H' '$IMAGE' shell -lc 'claude mcp get browser' 2>/dev/null | grep -qF 'http://127.0.0.1:9232'"
run setup > "$TMP/l3e" 2>&1
check "ohne CDP_PORT wieder 9222" has "$H/.codex/config.toml" "http://127.0.0.1:9222"

# Abwählen im Assistenten (install.sh setzt POCKET_CONF_WINS=1): Codex aus, Browser aus, opencode wieder an
sed -i 's/^AG_CODEX=j/AG_CODEX=n/; s/^BROWSER=j/BROWSER=n/' "$S/install.conf"
echo "# eigene Zeile" >> "$H/.codex/AGENTS.md"
CONF_WINS=1 run setup > "$TMP/l3" 2>&1
check "Codex abgewählt: Regel weg" hasnt "$H/.codex/AGENTS.md" "herdr-pocket:antworten:start"
check "Codex abgewählt: eigene Zeile bleibt" has "$H/.codex/AGENTS.md" "# eigene Zeile"
check "Browser abgewählt: Codex-MCP weg" hasnt "$H/.codex/config.toml" "# herdr-pocket:browser:start"
check "Browser abgewählt: Claude-Regel weg" hasnt "$H/.claude/CLAUDE.md" "herdr-pocket:browser:start"
check "features.json ohne Codex" bash -c "jq -e '.kinds == [\"claude\",\"opencode\"] and .browser == false' '$S/features.json' >/dev/null"

# Selbst gewähltes Modell in opencode bleibt; ohne eigene API verschwindet nur der eigene Anbieter
jq '.model = "andere/x" | .provider.andere = {"npm":"x"}' "$H/.config/opencode/opencode.json" > "$TMP/o" && cp "$TMP/o" "$H/.config/opencode/opencode.json"
run setup > "$TMP/l4" 2>&1
check "opencode: eigenes Modell bleibt" bash -c "jq -e '.model == \"andere/x\" and .provider.herdr != null' '$H/.config/opencode/opencode.json' >/dev/null"
sed -i "s/^AI_BASE=.*/AI_BASE=''/; s/^AI_MODEL=.*/AI_MODEL=''/" "$S/install.conf"
jq '.model = "herdr/local-qwen"' "$H/.config/opencode/opencode.json" > "$TMP/o" && cp "$TMP/o" "$H/.config/opencode/opencode.json"
CONF_WINS=1 run setup > "$TMP/l5" 2>&1
check "ohne eigene API: Anbieter herdr weg, fremder bleibt" bash -c "jq -e '.provider.herdr == null and .provider.andere != null and (.model // \"\" | startswith(\"herdr/\") | not)' '$H/.config/opencode/opencode.json' >/dev/null"

exit $FAIL
