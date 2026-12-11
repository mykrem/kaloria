#!/usr/bin/env bash
# Kalória telepítő – Raspberry Pi (arm64) / Debian / Ubuntu.
#
#   curl -fsSL https://raw.githubusercontent.com/mykrem/kaloria/main/install.sh | bash
#
# Többször is futtatható (idempotens): a meglévő .env-et és adatokat megtartja.
# Nem interaktív mód:  ... | bash -s -- --non-interactive
#   Környezeti változók: KALORIA_DOMAIN, KALORIA_PORT, GROQ_API_KEY, USDA_API_KEY, KALORIA_DIR,
#   KALORIA_REF (git ág/címke, alapból main), KALORIA_CLOUDFLARED=igen|nem, KALORIA_BACKUP_TIMER=igen|nem,
#   KALORIA_UPDATE_AGENT=igen|nem (frissítés az admin felületről),
#   KALORIA_INSTALL_DOCKER=igen|nem
set -euo pipefail

REPO="${KALORIA_REPO:-mykrem/kaloria}"
REF="${KALORIA_REF:-main}"
export KALORIA_DIR="${KALORIA_DIR:-/opt/kaloria}"
export NON_INTERACTIVE=0

for arg in "$@"; do
  case "$arg" in
    --non-interactive | -y) NON_INTERACTIVE=1 ;;
    --help | -h)
      sed -n '2,12p' "$0" 2>/dev/null || true
      exit 0
      ;;
    *)
      echo "Ismeretlen kapcsoló: $arg" >&2
      exit 2
      ;;
  esac
done

# --------------------------------------------------------------- bootstrap (a lib.sh előtt)
if [ "$(id -u)" -eq 0 ]; then SUDO=''; else SUDO='sudo'; fi
bail() {
  printf '\033[31m✖ %s\033[0m\n' "$*" >&2
  exit 1
}
command -v curl >/dev/null 2>&1 || bail "A curl nincs telepítve (sudo apt install curl)."
if [ -n "$SUDO" ]; then command -v sudo >/dev/null 2>&1 || bail "Root jog vagy sudo szükséges."; fi

# Fájlok beszerzése: helyi forrásból (KALORIA_SOURCE_DIR, teszteléshez) vagy a GitHubról.
fetch() {
  local rel="$1" dest="$2"
  if [ -n "${KALORIA_SOURCE_DIR:-}" ]; then
    $SUDO cp "$KALORIA_SOURCE_DIR/$rel" "$dest"
  else
    local tmp
    tmp="$(mktemp)"
    curl -fsSL --retry 3 "https://raw.githubusercontent.com/$REPO/$REF/$rel" -o "$tmp" || {
      rm -f "$tmp"
      bail "Letöltés sikertelen: $rel"
    }
    $SUDO cp "$tmp" "$dest"
    rm -f "$tmp"
  fi
}

$SUDO mkdir -p "$KALORIA_DIR/scripts"
for f in scripts/lib.sh scripts/update.sh scripts/backup.sh scripts/restore.sh scripts/uninstall.sh; do
  fetch "$f" "$KALORIA_DIR/$f"
done
$SUDO chmod 755 "$KALORIA_DIR"/scripts/*.sh
# shellcheck source=scripts/lib.sh
. "$KALORIA_DIR/scripts/lib.sh"

title "🥗 Kalória telepítő"
info "Célkönyvtár: $KALORIA_DIR"

# --------------------------------------------------------------- 1. rendszerellenőrzés
title "1/6 Rendszer ellenőrzése"
arch="$(uname -m)"
case "$arch" in
  aarch64 | arm64) ok "Architektúra: arm64" ;;
  x86_64 | amd64) ok "Architektúra: amd64" ;;
  *) die "Nem támogatott architektúra: $arch (arm64 vagy amd64 kell; 32 bites Raspberry Pi OS nem megy)" ;;
esac
free_mb="$(df -Pm "$(dirname "$KALORIA_DIR")" | awk 'NR==2 {print $4}')"
[ "${free_mb:-0}" -ge 1024 ] || die "Kevés a szabad hely: ${free_mb} MB (legalább 1 GB kell)."
ok "Szabad hely: $((free_mb / 1024)) GB"
mem_mb="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)"
if [ "$mem_mb" -lt 900 ]; then warn "Kevés a memória (${mem_mb} MB) – legalább 1 GB ajánlott."; else ok "Memória: ${mem_mb} MB"; fi

if ! command -v docker >/dev/null 2>&1; then
  warn "A Docker nincs telepítve."
  if [ "${KALORIA_INSTALL_DOCKER:-}" = igen ] || { [ "$NON_INTERACTIVE" = 0 ] && confirm "Telepítsem a Dockert a hivatalos get.docker.com szkripttel?" i; }; then
    tmp="$(mktemp)"
    curl -fsSL https://get.docker.com -o "$tmp"
    $SUDO sh "$tmp"
    rm -f "$tmp"
    [ -n "$SUDO" ] && $SUDO usermod -aG docker "$(id -un)" || true
    ok "Docker telepítve"
  else
    die "A Docker szükséges: https://docs.docker.com/engine/install/"
  fi
fi
$SUDO docker compose version >/dev/null 2>&1 || die "A Docker Compose plugin hiányzik (sudo apt install docker-compose-plugin)."
$SUDO docker info >/dev/null 2>&1 || die "A Docker démon nem fut (sudo systemctl start docker)."
ok "Docker: $($SUDO docker version --format '{{.Server.Version}}' 2>/dev/null)"

# --------------------------------------------------------------- 2. fájlok
title "2/6 Fájlok"
fetch docker-compose.yml "$KALORIA_DIR/docker-compose.yml"
fetch .env.example "$KALORIA_DIR/.env.example"
ensure_owner
ok "docker-compose.yml és szkriptek a helyükön"

# --------------------------------------------------------------- 3. .env
title "3/6 Beállítások (.env)"
ENV_FILE="$KALORIA_DIR/.env"
port_busy() {
  local p="$1"
  if command -v ss >/dev/null 2>&1; then [ -n "$(ss -Hltn "sport = :$p" 2>/dev/null)" ]
  else (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; fi
}
valid_domain() { grep -Eq '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$' <<<"$1"; }
rand_key() { openssl rand -base64 32 2>/dev/null || head -c 32 /dev/urandom | base64; }

if [ -f "$ENV_FILE" ]; then
  ok "Meglévő .env megtartva"
  DOMAIN="$(env_get RP_ID)"
  PORT="$(env_get APP_PORT)"
  # hiányzó titkok pótlása (régebbi telepítésnél)
  for k in MASTER_KEY SESSION_SECRET; do
    v="$(env_get "$k")"
    if [ -z "$v" ] || [ "$v" = CHANGE_ME ]; then
      nv="$(rand_key)"
      $SUDO sed -i "/^$k=/d" "$ENV_FILE"
      printf '%s=%s\n' "$k" "$nv" | $SUDO tee -a "$ENV_FILE" >/dev/null
      ok "$k generálva"
    fi
  done
  # 1.1.0: xAI Grok → Groq. A régi XAI_/GROK_ sorok törlése, a Groq-sorok pótlása.
  if grep -qE '^(XAI_|GROK_)' "$ENV_FILE"; then
    $SUDO sed -i -E '/^(XAI_|GROK_)/d; /^# xAI \(Grok\)/d' "$ENV_FILE"
    warn "Az AI-szolgáltató xAI Grokról Groqra váltott: a régi XAI_/GROK_ beállítások törölve."
  fi
  if ! grep -q '^GROQ_API_KEY=' "$ENV_FILE"; then
    GROQ="${GROQ_API_KEY:-}"
    [ -n "$GROQ" ] || ask_secret GROQ "Groq API-kulcs – opcionális, később az admin felületen is megadható (Enter = kihagyás):"
    grep -E '^(# Groq|GROQ_)' "$KALORIA_DIR/.env.example" | awk -v g="$GROQ" '/^GROQ_API_KEY=/ { print "GROQ_API_KEY=" g; next } { print }' |
      $SUDO tee -a "$ENV_FILE" >/dev/null
    unset GROQ
    ok "Groq-beállítások hozzáadva a .env-hez"
  fi
else
  DOMAIN="${KALORIA_DOMAIN:-}"
  while :; do
    ask DOMAIN "Domain, amin elérhető lesz (pl. kaloria.sajatdomain.hu):" "$DOMAIN"
    DOMAIN="$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]' | sed -E 's#^https?://##; s#/.*$##')"
    valid_domain "$DOMAIN" && break
    [ "$NON_INTERACTIVE" = 1 ] && die "Érvénytelen vagy hiányzó domain (KALORIA_DOMAIN)."
    warn "Érvénytelen domain: '$DOMAIN'"
  done
  PORT="${KALORIA_PORT:-8090}"
  while :; do
    ask PORT "Helyi port (csak 127.0.0.1-en hallgat):" "$PORT"
    if ! grep -Eq '^[0-9]{2,5}$' <<<"$PORT" || [ "$PORT" -lt 1024 ] || [ "$PORT" -gt 65535 ]; then
      warn "Érvénytelen port."
    elif port_busy "$PORT"; then
      warn "A $PORT port foglalt."
      PORT=$((PORT + 1))
    else
      break
    fi
    [ "$NON_INTERACTIVE" = 1 ] && [ "$PORT" -gt 9000 ] && die "Nem találtam szabad portot."
  done
  GROQ="${GROQ_API_KEY:-}"
  [ -n "$GROQ" ] || ask_secret GROQ "Groq API-kulcs (console.groq.com/keys) – opcionális, később az admin felületen is megadható (Enter = kihagyás):"
  USDA="${USDA_API_KEY:-}"
  [ -n "$USDA" ] || ask_secret USDA "USDA FoodData Central API-kulcs – opcionális (Enter = kihagyás):"

  tmp="$(mktemp)"
  sed -e "s#^APP_PORT=.*#APP_PORT=$PORT#" \
    -e "s#^RP_ID=.*#RP_ID=$DOMAIN#" \
    -e "s#^ORIGIN=.*#ORIGIN=https://$DOMAIN#" \
    -e "s#^MASTER_KEY=.*#MASTER_KEY=$(rand_key)#" \
    -e "s#^SESSION_SECRET=.*#SESSION_SECRET=$(rand_key)#" \
    "$KALORIA_DIR/.env.example" >"$tmp"
  # kulcsok: sed-escaping helyett soronként cseréljük
  awk -v x="$GROQ" -v u="$USDA" '
    /^GROQ_API_KEY=/ { print "GROQ_API_KEY=" x; next }
    /^USDA_API_KEY=/ { print "USDA_API_KEY=" u; next }
    { print }' "$tmp" | $SUDO tee "$ENV_FILE" >/dev/null
  rm -f "$tmp"
  unset GROQ USDA
  ok ".env létrehozva"
fi
$SUDO chmod 600 "$ENV_FILE"
$SUDO chown root:root "$ENV_FILE" 2>/dev/null || true

# --------------------------------------------------------------- 4. indítás
title "4/6 Indítás"
info "Image letöltése (ghcr.io/$REPO)…"
if ! compose pull --quiet; then
  img="$(compose config --images | head -n1)"
  $SUDO docker image inspect "$img" >/dev/null 2>&1 || die "Az image nem tölthető le: $img"
  warn "Letöltés sikertelen – a helyben meglévő image-t használom ($img)."
fi
compose up -d --remove-orphans
info "Várakozás az alkalmazásra…"
if wait_health 120; then
  ok "A Kalória fut: http://127.0.0.1:$PORT"
else
  compose logs --tail 40 app || true
  die "Az alkalmazás nem indult el. Napló: cd $KALORIA_DIR && sudo docker compose logs app"
fi

# --------------------------------------------------------------- 5. cloudflared
title "5/6 Cloudflare Tunnel"
if [ -z "$(cf_bin)" ] && ! cf_find_config >/dev/null 2>&1; then
  warn "Nem találtam cloudflaredet ezen a gépen."
  info "A Tunnelben irányítsd a https://$DOMAIN címet ide: http://127.0.0.1:$PORT"
elif cf_token_mode && ! cf_find_config >/dev/null 2>&1; then
  warn "A cloudflared tokennel fut (a Cloudflare felületéről kezelt tunnel)."
  info "Zero Trust → Networks → Tunnels → a tunneled → Public Hostname → Add:"
  info "  Subdomain/Domain: $DOMAIN   Service: HTTP → 127.0.0.1:$PORT"
else
  want="${KALORIA_CLOUDFLARED:-}"
  if [ "$want" = igen ] || { [ -z "$want" ] && confirm "Felvegyem a $DOMAIN szabályt a cloudflared konfigurációba (mentéssel, validálással)?" i; }; then
    rc=0
    cf_add_rule "$DOMAIN" "$PORT" || rc=$?
    case "$rc" in
      0) ok "cloudflared szabály felvéve és újraindítva" ;;
      2) ok "A $DOMAIN szabály már szerepel a konfigurációban" ;;
      *) warn "A cloudflared beállítása nem sikerült – a korábbi állapot visszaállítva. Vedd fel kézzel." ;;
    esac
    tunnel="$(cf_tunnel_name || true)"
    if [ -n "$tunnel" ] && [ -n "$(cf_bin)" ] && confirm "Létrehozzam a DNS-rekordot? (cloudflared tunnel route dns $tunnel $DOMAIN)" n; then
      if $SUDO "$(cf_bin)" tunnel route dns "$tunnel" "$DOMAIN"; then ok "DNS-rekord kész"
      else warn "A DNS-rekord létrehozása nem sikerült (lehet, hogy már létezik)."; fi
    fi
  else
    info "Kihagyva. Szabály kézzel: hostname: $DOMAIN → service: http://127.0.0.1:$PORT"
  fi
fi

# --------------------------------------------------------------- 6. mentés-időzítő
title "6/6 Mentés"
info "Az alkalmazás naponta magától ment ($KALORIA_DIR/backups, 14 napig megőrizve)."
want="${KALORIA_BACKUP_TIMER:-}"
if command -v systemctl >/dev/null 2>&1 && [ -d /etc/systemd/system ]; then
  if [ "$want" = igen ] || { [ -z "$want" ] && confirm "Kérsz emellett rendszerszintű napi mentés-időzítőt (systemd, 04:30)?" n; }; then
    $SUDO tee /etc/systemd/system/kaloria-backup.service >/dev/null <<UNIT
[Unit]
Description=Kalória adatbázis-mentés
After=docker.service

[Service]
Type=oneshot
Environment=KALORIA_DIR=$KALORIA_DIR NON_INTERACTIVE=1
ExecStart=$KALORIA_DIR/scripts/backup.sh
UNIT
    $SUDO tee /etc/systemd/system/kaloria-backup.timer >/dev/null <<'UNIT'
[Unit]
Description=Kalória napi mentés

[Timer]
OnCalendar=*-*-* 04:30:00
Persistent=true
RandomizedDelaySec=5min

[Install]
WantedBy=timers.target
UNIT
    $SUDO systemctl daemon-reload
    $SUDO systemctl enable --now kaloria-backup.timer >/dev/null
    ok "kaloria-backup.timer engedélyezve"
  fi
fi

# --------------------------------------------------------------- frissítő ügynök
title "Frissítés az admin felületről"
want="${KALORIA_UPDATE_AGENT:-}"
if command -v systemctl >/dev/null 2>&1 && [ -d /etc/systemd/system ] && [ -d /run/systemd/system ]; then
  if [ "$want" = igen ] || { [ -z "$want" ] && confirm "Engedélyezed, hogy az admin felületről egy kattintással frissíthess (systemd-ügynök)?" i; }; then
    $SUDO tee /etc/systemd/system/kaloria-update.service >/dev/null <<UNIT
[Unit]
Description=Kalória frissítés (az admin felület kérésére)
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
Environment=KALORIA_DIR=$KALORIA_DIR NON_INTERACTIVE=1 NO_COLOR=1
ExecStart=$KALORIA_DIR/scripts/update.sh --from-request
TimeoutStartSec=30min
UNIT
    $SUDO tee /etc/systemd/system/kaloria-update.path >/dev/null <<UNIT
[Unit]
Description=Kalória frissítési kérés figyelése

[Path]
PathExists=$KALORIA_DIR/control/inbox/request.json

[Install]
WantedBy=paths.target
UNIT
    $SUDO systemctl daemon-reload
    $SUDO systemctl enable --now kaloria-update.path >/dev/null
    printf '{"installed":true,"type":"systemd","installedAt":"%s"}\n' "$(date -Iseconds)" |
      $SUDO tee "$KALORIA_DIR/control/agent.json" >/dev/null
    $SUDO chmod 644 "$KALORIA_DIR/control/agent.json"
    ok "Frissítő ügynök engedélyezve (kaloria-update.path)"
  else
    $SUDO systemctl disable --now kaloria-update.path >/dev/null 2>&1 || true
    $SUDO rm -f "$KALORIA_DIR/control/agent.json"
    info "Kihagyva – frissítés kézzel: sudo $KALORIA_DIR/scripts/update.sh"
  fi
else
  warn "Nincs systemd – az admin felületről nem indítható frissítés. Kézzel: sudo $KALORIA_DIR/scripts/update.sh"
fi

title "✅ Kész!"
printf '  Nyisd meg: %shttps://%s%s – az első regisztráló lesz az admin.\n' "$C_BOLD" "$DOMAIN" "$C_RESET"
printf '  Frissítés: sudo %s/scripts/update.sh   Mentés: sudo %s/scripts/backup.sh\n' "$KALORIA_DIR" "$KALORIA_DIR"
printf '  Visszaállítás: sudo %s/scripts/restore.sh   Eltávolítás: sudo %s/scripts/uninstall.sh\n' "$KALORIA_DIR" "$KALORIA_DIR"
