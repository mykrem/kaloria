#!/usr/bin/env bash
# Kalória – közös segédfüggvények az üzemeltető szkriptekhez (update/backup/restore/uninstall).
# Forrásként használandó: . "$(dirname "$0")/lib.sh"
# shellcheck disable=SC2034  # a változókat a hívó szkriptek használják

set -euo pipefail

KALORIA_DIR="${KALORIA_DIR:-/opt/kaloria}"
NON_INTERACTIVE="${NON_INTERACTIVE:-0}"

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  C_RESET=$'\033[0m' C_BOLD=$'\033[1m' C_RED=$'\033[31m' C_GREEN=$'\033[32m' C_YELLOW=$'\033[33m' C_BLUE=$'\033[34m' C_DIM=$'\033[2m'
else
  C_RESET='' C_BOLD='' C_RED='' C_GREEN='' C_YELLOW='' C_BLUE='' C_DIM=''
fi

info() { printf '%s›%s %s\n' "$C_BLUE" "$C_RESET" "$*"; }
ok() { printf '%s✔%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn() { printf '%s!%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
err() { printf '%s✖ %s%s\n' "$C_RED" "$*" "$C_RESET" >&2; }
die() {
  err "$*"
  exit 1
}
title() { printf '\n%s%s%s\n' "$C_BOLD" "$*" "$C_RESET"; }

# Root-jog: ha nem root, sudo-t használunk.
if [ "$(id -u)" -eq 0 ]; then SUDO=''; else SUDO='sudo'; fi

# Kérdés a terminálról (curl | bash esetén is), alapértékkel.
# ask VÁLTOZÓ "kérdés" [alapérték]
ask() {
  local __var="$1" __q="$2" __def="${3:-}" __ans=''
  if [ "$NON_INTERACTIVE" = 1 ] || [ ! -r /dev/tty ]; then
    printf -v "$__var" '%s' "$__def"
    return
  fi
  if [ -n "$__def" ]; then printf '%s?%s %s %s[%s]%s ' "$C_BOLD" "$C_RESET" "$__q" "$C_DIM" "$__def" "$C_RESET" >/dev/tty
  else printf '%s?%s %s ' "$C_BOLD" "$C_RESET" "$__q" >/dev/tty; fi
  IFS= read -r __ans </dev/tty || true
  printf -v "$__var" '%s' "${__ans:-$__def}"
}

# Rejtett bevitel (API-kulcsokhoz).
ask_secret() {
  local __var="$1" __q="$2" __ans=''
  if [ "$NON_INTERACTIVE" = 1 ] || [ ! -r /dev/tty ]; then
    printf -v "$__var" '%s' "${!__var:-}"
    return
  fi
  printf '%s?%s %s ' "$C_BOLD" "$C_RESET" "$__q" >/dev/tty
  IFS= read -rs __ans </dev/tty || true
  printf '\n' >/dev/tty
  printf -v "$__var" '%s' "$__ans"
}

# confirm "kérdés" [i|n] → 0 = igen
confirm() {
  local q="$1" def="${2:-n}" ans
  if [ "$NON_INTERACTIVE" = 1 ] || [ ! -r /dev/tty ]; then
    [ "$def" = i ]
    return
  fi
  local hint='[i/N]'
  [ "$def" = i ] && hint='[I/n]'
  printf '%s?%s %s %s ' "$C_BOLD" "$C_RESET" "$q" "$hint" >/dev/tty
  IFS= read -r ans </dev/tty || true
  ans="${ans:-$def}"
  case "$ans" in i | I | igen | Igen | y | Y | yes) return 0 ;; *) return 1 ;; esac
}

# Az .env egy kulcsának értéke
env_get() {
  local key="$1" file="${2:-$KALORIA_DIR/.env}"
  [ -f "$file" ] || return 0
  grep -E "^${key}=" "$file" | tail -n1 | cut -d= -f2- || true
}

compose() {
  (cd "$KALORIA_DIR" && $SUDO docker compose "$@")
}

# Az app (nem a db) image-e a compose-fájlból. A teljes kimenetet előbb beolvassuk: a `| head -n1` lezárná
# a csövet, mielőtt a docker végez az írással, és pipefail mellett ez véletlenszerű, 255-ös hibát adott.
app_image() {
  local all
  all="$(compose config --images)" || return 1
  grep -m1 -E '/kaloria(:|@|$)' <<<"$all" || printf '%s\n' "${all%%$'\n'*}"
}

health_url() {
  printf '%s' "${KALORIA_HEALTH_URL:-http://127.0.0.1:$(env_get APP_PORT || true)/api/health}"
}

# Megvárja, amíg a /api/health "ok"-t ad. wait_health [másodperc]
wait_health() {
  local timeout="${1:-90}" url i=0
  url="$(health_url)"
  while [ "$i" -lt "$timeout" ]; do
    case "$(curl -fsS --max-time 3 "$url" 2>/dev/null || true)" in *'"status":"ok"'*) return 0 ;; esac
    sleep 2
    i=$((i + 2))
  done
  return 1
}

require_install() {
  [ -f "$KALORIA_DIR/docker-compose.yml" ] || die "Nem található telepítés itt: $KALORIA_DIR (KALORIA_DIR=... megadható)"
}

ensure_owner() {
  # a konténer a "node" felhasználóval (uid 1000) fut
  $SUDO mkdir -p "$KALORIA_DIR/data" "$KALORIA_DIR/backups" "$KALORIA_DIR/control"
  $SUDO chown -R 1000:1000 "$KALORIA_DIR/data" "$KALORIA_DIR/backups"
  # control: az állapotot/naplót a root írja (az app csak olvassa); a kérést az app a control/inbox-ba írja.
  # Így a konténer nem tud symlinket tenni a root által írt fájlok helyére.
  $SUDO mkdir -p "$KALORIA_DIR/control/inbox"
  $SUDO chown root:root "$KALORIA_DIR/control" 2>/dev/null || true
  $SUDO chmod 755 "$KALORIA_DIR/control"
  $SUDO chown 1000:1000 "$KALORIA_DIR/control/inbox"
  $SUDO chmod 755 "$KALORIA_DIR/control/inbox"
}

# ---------------------------------------------------------------- cloudflared
# A hoston futó cloudflared konfigurációjának megkeresése.
cf_find_config() {
  local f
  for f in "${CLOUDFLARED_CONFIG:-}" /etc/cloudflared/config.yml /etc/cloudflared/config.yaml \
    /usr/local/etc/cloudflared/config.yml /root/.cloudflared/config.yml "${HOME:-/root}/.cloudflared/config.yml"; do
    [ -n "$f" ] && $SUDO test -f "$f" && {
      printf '%s' "$f"
      return 0
    }
  done
  return 1
}

# Tokennel (dashboardról kezelt) futó tunnel? Ilyenkor a szabályt a Cloudflare felületén kell felvenni.
cf_token_mode() {
  command -v systemctl >/dev/null 2>&1 || return 1
  grep -qE -- '--token|TUNNEL_TOKEN' <<<"$(systemctl cat cloudflared 2>/dev/null || true)"
}

cf_bin() { command -v cloudflared 2>/dev/null || true; }

cf_restart() {
  if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files cloudflared.service >/dev/null 2>&1 &&
    systemctl is-enabled cloudflared >/dev/null 2>&1; then
    $SUDO systemctl restart cloudflared
    sleep 3
    systemctl is-active --quiet cloudflared
  else
    warn "A cloudflared nem systemd-szolgáltatásként fut – indítsd újra kézzel."
    return 0
  fi
}

cf_validate() {
  local cfg="$1" bin
  bin="$(cf_bin)"
  [ -n "$bin" ] || return 0
  $SUDO "$bin" tunnel --config "$cfg" ingress validate >/dev/null 2>&1
}

# Szabály beszúrása a catch-all (http_status:404) elé, mentéssel, validálással, visszaállítással.
# cf_add_rule DOMAIN PORT → 0 siker, 2 már létezik, 1 hiba
cf_add_rule() {
  local domain="$1" port="$2" cfg bak tmp
  cfg="$(cf_find_config)" || return 1
  if $SUDO grep -qE "hostname:[[:space:]]*['\"]?${domain//./\\.}['\"]?[[:space:]]*$" "$cfg"; then
    return 2
  fi
  $SUDO grep -qE '^[[:space:]]*-[[:space:]]*service:[[:space:]]*http_status:404' "$cfg" ||
    {
      err "A $cfg nem tartalmaz catch-all szabályt (- service: http_status:404)."
      return 1
    }
  bak="$cfg.bak-$(date +%Y%m%d-%H%M%S)"
  $SUDO cp -p "$cfg" "$bak"
  tmp="$(mktemp)"
  $SUDO cat "$cfg" | awk -v d="$domain" -v p="$port" '
    !done && /^[[:space:]]*-[[:space:]]*service:[[:space:]]*http_status:404/ {
      match($0, /^[[:space:]]*/); ind = substr($0, 1, RLENGTH)
      print ind "- hostname: " d
      print ind "  service: http://127.0.0.1:" p
      done = 1
    }
    { print }' >"$tmp"
  $SUDO cp "$tmp" "$cfg"
  rm -f "$tmp"
  if ! cf_validate "$cfg"; then
    err "A cloudflared konfiguráció érvénytelen lett – visszaállítás."
    $SUDO cp -p "$bak" "$cfg"
    return 1
  fi
  if ! cf_restart; then
    err "A cloudflared nem indult újra – visszaállítás."
    $SUDO cp -p "$bak" "$cfg"
    cf_restart || true
    return 1
  fi
  info "Mentés a régi konfigurációról: $bak"
  return 0
}

# cf_remove_rule DOMAIN – a hostname + a hozzá tartozó service sor törlése
cf_remove_rule() {
  local domain="$1" cfg bak tmp
  cfg="$(cf_find_config)" || return 1
  $SUDO grep -qE "hostname:[[:space:]]*['\"]?${domain//./\\.}['\"]?[[:space:]]*$" "$cfg" || return 2
  bak="$cfg.bak-$(date +%Y%m%d-%H%M%S)"
  $SUDO cp -p "$cfg" "$bak"
  tmp="$(mktemp)"
  $SUDO cat "$cfg" | awk -v d="$domain" '
    skip && /^[[:space:]]+service:/ { skip = 0; next }
    { skip = 0 }
    $0 ~ "^[[:space:]]*-[[:space:]]*hostname:[[:space:]]*[\"'"'"']?" d "[\"'"'"']?[[:space:]]*$" { skip = 1; next }
    { print }' >"$tmp"
  $SUDO cp "$tmp" "$cfg"
  rm -f "$tmp"
  if ! cf_validate "$cfg" || ! cf_restart; then
    $SUDO cp -p "$bak" "$cfg"
    cf_restart || true
    return 1
  fi
  return 0
}

cf_tunnel_name() {
  local cfg
  cfg="$(cf_find_config)" || return 1
  $SUDO grep -E '^tunnel:' "$cfg" | head -n1 | sed -E 's/^tunnel:[[:space:]]*//; s/["'"'"']//g'
}
