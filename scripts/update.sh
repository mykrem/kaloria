#!/usr/bin/env bash
# Kalória – frissítés a legújabb (vagy megadott) verzióra, hiba esetén automatikus visszaállással.
#   sudo /opt/kaloria/scripts/update.sh [1.2.3]
#   sudo /opt/kaloria/scripts/update.sh --from-request   # az admin felület kérésére (systemd indítja)
#
# Lépések: mentés → a docker-compose.yml és a szkriptek frissítése a kiadásból → új image → health-ellenőrzés.
# Hiba esetén az előző image, konfiguráció és adatbázis áll vissza.
# Az állapotot a control/status.json-ba, a naplót a control/update.log-ba írja (ezt mutatja az admin felület).
set -euo pipefail
# shellcheck source=scripts/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

REPO="${KALORIA_REPO:-mykrem/kaloria}"
TAG=''
FROM_REQUEST=0
for a in "$@"; do
  case "$a" in
    --yes | -y | --non-interactive) NON_INTERACTIVE=1 ;;
    --from-request)
      FROM_REQUEST=1
      NON_INTERACTIVE=1
      ;;
    v[0-9]* | [0-9]*) TAG="${a#v}" ;; # a GHCR-címkék "v" nélküliek: 1.2.3
    latest) TAG='' ;;
    *) die "Ismeretlen argumentum: $a" ;;
  esac
done
if [ -n "$TAG" ] && ! grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' <<<"$TAG"; then die "Érvénytelen verzió: $TAG"; fi

require_install
CONTROL="$KALORIA_DIR/control"
ENV_FILE="$KALORIA_DIR/.env"
$SUDO mkdir -p "$CONTROL"

# ------------------------------------------------------------------ állapot az admin felületnek
json_str() { printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr -d '\000-\037')"; }
STARTED="$(date -Iseconds)"
FROM_V=''
TO_V=''
FINAL=''
write_status() { # állapot [üzenet]
  local tmp
  tmp="$(mktemp)"
  printf '{"state":%s,"from":%s,"to":%s,"message":%s,"startedAt":%s,"finishedAt":%s}\n' \
    "$(json_str "$1")" "$(json_str "$FROM_V")" "$(json_str "$TO_V")" "$(json_str "${2:-}")" \
    "$(json_str "$STARTED")" "$(if [ "$1" = running ]; then printf null; else json_str "$(date -Iseconds)"; fi)" >"$tmp"
  $SUDO install -m 644 "$tmp" "$CONTROL/status.json"
  rm -f "$tmp"
}
finish() { # állapot üzenet kilépési_kód
  FINAL="$1"
  write_status "$1" "$2"
  exit "$3"
}
# shellcheck disable=SC2329 # a trap hívja
on_exit() {
  local rc=$?
  if [ -z "$FINAL" ] && [ "$rc" -ne 0 ]; then write_status failed "A frissítés hibával leállt (kód: $rc) – részletek a naplóban."; fi
}
trap on_exit EXIT

# ------------------------------------------------------------------ kérés az admin felületről
if [ "$FROM_REQUEST" = 1 ]; then
  req="$CONTROL/inbox/request.json"
  [ -e "$req" ] || [ -L "$req" ] || exit 0
  # a kérés a konténerből jön: symlinket nem követünk, legfeljebb 2 kB-ot olvasunk,
  # és csak a szigorúan ellenőrzött verziószámot vesszük át belőle
  TAG=''
  if [ -f "$req" ] && [ ! -L "$req" ]; then
    TAG="$(head -c 2048 "$req" | grep -oE '"version" *: *"[0-9]+\.[0-9]+\.[0-9]+"' | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n1 || true)"
  fi
  $SUDO rm -f "$req"
  # napló a felületnek (csak az utolsó futásé)
  $SUDO install -m 644 /dev/null "$CONTROL/update.log"
  exec > >($SUDO tee -a "$CONTROL/update.log") 2>&1
  [ -n "$TAG" ] || finish failed "Érvénytelen frissítési kérés." 1
fi

title "Kalória frissítés"
write_status running "Frissítés indul…"
FROM_V="$(curl -fsS --max-time 5 "$(health_url)" 2>/dev/null | sed -nE 's/.*"version":"v?([^"]*)".*/\1/p' || true)"

# A célverzió: a megadott, különben a legutóbbi GitHub-kiadás
if [ -z "$TAG" ]; then
  TO_V="$(curl -fsSL --max-time 15 "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null |
    sed -nE 's/.*"tag_name" *: *"v?([0-9]+\.[0-9]+\.[0-9]+)".*/\1/p' | head -n1 || true)"
else
  TO_V="$TAG"
fi
info "Jelenlegi verzió: ${FROM_V:-ismeretlen} → cél: ${TO_V:-latest}"
write_status running "Frissítés: ${FROM_V:-?} → ${TO_V:-latest}"

cur_tag="$(env_get IMAGE_TAG)"
cur_tag="${cur_tag:-latest}"
# rögzített verziónál a címkét is átállítjuk; „latest” mellett a latest image-et húzzuk
new_tag="$cur_tag"
if [ "$cur_tag" != latest ] && [ -n "$TO_V" ]; then new_tag="$TO_V"; fi
if [ -n "$TAG" ] && [ "$FROM_REQUEST" = 0 ]; then new_tag="$TAG"; fi

# ------------------------------------------------------------------ biztonsági másolatok
BK_DIR="$(mktemp -d)"
$SUDO cp -p "$KALORIA_DIR/docker-compose.yml" "$ENV_FILE" "$BK_DIR/"
$SUDO cp -rp "$KALORIA_DIR/scripts" "$BK_DIR/scripts"
image_old="$(compose config --images | head -n1)"
old_id="$($SUDO docker inspect --format '{{.Image}}' kaloria 2>/dev/null || true)"

info "Mentés a frissítés előtt…"
pre="$(compose exec -T app node dist/server.js backup update 2>/dev/null | tail -n1 | tr -d '\r' || true)"
if [ -n "$pre" ]; then ok "Mentés: backups/$pre"; else warn "Nem sikerült menteni (nem fut az app?) – folytatás."; fi

# ------------------------------------------------------------------ konfiguráció a kiadásból
if [ -n "$TO_V" ] && [ -z "${KALORIA_SOURCE_DIR:-}" ]; then
  info "A docker-compose.yml és a szkriptek frissítése (v$TO_V)…"
  tmpd="$(mktemp -d)"
  okf=1
  for f in docker-compose.yml .env.example scripts/lib.sh scripts/update.sh scripts/backup.sh scripts/restore.sh scripts/uninstall.sh; do
    mkdir -p "$tmpd/$(dirname "$f")"
    curl -fsSL --retry 2 --max-time 30 "https://raw.githubusercontent.com/$REPO/v$TO_V/$f" -o "$tmpd/$f" || {
      okf=0
      break
    }
  done
  if [ "$okf" = 1 ]; then
    for f in docker-compose.yml .env.example scripts/lib.sh scripts/update.sh scripts/backup.sh scripts/restore.sh scripts/uninstall.sh; do
      # mv: új inode, így a most futó szkriptet nem írjuk felül alatta
      $SUDO install -m "$(case "$f" in *.sh) echo 755 ;; *) echo 644 ;; esac)" "$tmpd/$f" "$KALORIA_DIR/$f.new"
      $SUDO mv -f "$KALORIA_DIR/$f.new" "$KALORIA_DIR/$f"
    done
    ok "Konfiguráció frissítve"
  else
    warn "A kiadás fájljai nem tölthetők le – a meglévő konfigurációval folytatom."
  fi
  rm -rf "$tmpd"
elif [ -n "${KALORIA_SOURCE_DIR:-}" ]; then
  $SUDO cp "$KALORIA_SOURCE_DIR/docker-compose.yml" "$KALORIA_DIR/docker-compose.yml"
fi
ensure_owner

if [ "$new_tag" != "$cur_tag" ]; then
  if grep -q '^IMAGE_TAG=' "$ENV_FILE"; then $SUDO sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$new_tag/" "$ENV_FILE"
  else printf 'IMAGE_TAG=%s\n' "$new_tag" | $SUDO tee -a "$ENV_FILE" >/dev/null; fi
fi
image="$(compose config --images | head -n1)"

info "Új image letöltése ($image)…"
write_status running "Új image letöltése…"
if ! compose pull --quiet; then
  $SUDO docker image inspect "$image" >/dev/null 2>&1 || {
    $SUDO cp -p "$BK_DIR/docker-compose.yml" "$KALORIA_DIR/docker-compose.yml"
    $SUDO cp -p "$BK_DIR/.env" "$ENV_FILE"
    $SUDO cp -rp "$BK_DIR/scripts/." "$KALORIA_DIR/scripts/"
    finish failed "Az új image nem tölthető le – semmi nem változott." 1
  }
  warn "Letöltés sikertelen – a helyben meglévő image-t használom."
fi
new_id="$($SUDO docker image inspect --format '{{.Id}}' "$image" 2>/dev/null || true)"
if [ -n "$old_id" ] && [ "$old_id" = "$new_id" ] && cmp -s "$BK_DIR/docker-compose.yml" "$KALORIA_DIR/docker-compose.yml"; then
  ok "Már a legfrissebb verzió fut (${FROM_V:-$new_tag})."
  rm -rf "$BK_DIR"
  finish up_to_date "Már a legfrissebb verzió fut." 0
fi

write_status running "Újraindítás az új verzióval…"
compose up -d --remove-orphans
if wait_health 180; then
  now_v="$(curl -fsS "$(health_url)" | sed -nE 's/.*"version":"v?([^"]*)".*/\1/p')"
  TO_V="${now_v:-$TO_V}"
  ok "Frissítve: $TO_V"
  $SUDO docker image prune -f >/dev/null 2>&1 || true
  rm -rf "$BK_DIR"
  finish success "Frissítve a(z) $TO_V verzióra." 0
fi

err "Az új verzió nem indult el – visszaállás az előzőre."
write_status running "Hiba – visszaállás az előző verzióra…"
compose logs --tail 30 app || true
compose stop app || true
$SUDO cp -p "$BK_DIR/docker-compose.yml" "$KALORIA_DIR/docker-compose.yml"
$SUDO cp -p "$BK_DIR/.env" "$ENV_FILE"
$SUDO cp -rp "$BK_DIR/scripts/." "$KALORIA_DIR/scripts/"
[ -n "$old_id" ] || finish failed "Az új verzió nem indult el, és nincs korábbi image a visszaálláshoz." 1
$SUDO docker tag "$old_id" "$image_old"
# az adatbázis visszaállítása (az új verzió migrációja már lefuthatott)
case "$pre" in
  *.db.gz) # 1.x: SQLite-fájl
    if [ -f "$KALORIA_DIR/backups/$pre" ]; then
      DB="$KALORIA_DIR/data/kaloria.db"
      $SUDO rm -f "$DB-wal" "$DB-shm"
      gzip -dc "$KALORIA_DIR/backups/$pre" | $SUDO tee "$DB" >/dev/null
      $SUDO chown 1000:1000 "$DB"
      ok "Adatbázis visszaállítva: $pre"
    fi
    ;;
  *.json.gz) # 2.x: PostgreSQL – az előző verzió állítja vissza a saját sémájával
    compose up -d --pull never db
    if compose run --rm --no-deps -T app node dist/server.js restore "$pre"; then ok "Adatbázis visszaállítva: $pre"
    else warn "Az adatbázist nem sikerült visszaállítani – kézzel: sudo $KALORIA_DIR/scripts/restore.sh $pre"; fi
    ;;
esac
compose up -d --pull never
rm -rf "$BK_DIR"
wait_health 120 || finish failed "Az új verzió nem indult el, és a visszaállás sem sikerült – nézd meg: docker compose logs app" 1
warn "Visszaállva az előző verzióra."
finish rolled_back "Az új verzió nem indult el – visszaállt a(z) ${FROM_V:-előző} verzióra." 1
