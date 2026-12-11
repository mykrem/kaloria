#!/usr/bin/env bash
# Kalória – frissítés a legújabb (vagy megadott) image-re, hiba esetén automatikus visszaállással.
#   sudo /opt/kaloria/scripts/update.sh [v1.2.3]
set -euo pipefail
# shellcheck source=scripts/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

TAG=''
for a in "$@"; do
  case "$a" in
    --yes | -y | --non-interactive) NON_INTERACTIVE=1 ;;
    v[0-9]* | [0-9]*) TAG="${a#v}" ;; # a GHCR-címkék "v" nélküliek: 1.2.3
    latest) TAG="$a" ;;
    *) die "Ismeretlen argumentum: $a" ;;
  esac
done

require_install
title "Kalória frissítés"
ENV_FILE="$KALORIA_DIR/.env"
cur_tag="$(env_get IMAGE_TAG)"
cur_tag="${cur_tag:-latest}"
if [ -n "$TAG" ] && [ "$TAG" != "$cur_tag" ]; then
  $SUDO sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$TAG/" "$ENV_FILE"
  grep -q '^IMAGE_TAG=' "$ENV_FILE" || printf 'IMAGE_TAG=%s\n' "$TAG" | $SUDO tee -a "$ENV_FILE" >/dev/null
fi
new_tag="${TAG:-$cur_tag}"
image="$(compose config --images | head -n1)"
old_id="$($SUDO docker inspect --format '{{.Image}}' kaloria 2>/dev/null || true)"

info "Mentés a frissítés előtt…"
pre="$(compose exec -T app node dist/server.js backup update 2>/dev/null | tail -n1 | tr -d '\r' || true)"
if [ -n "$pre" ]; then ok "Mentés: backups/$pre"; else warn "Nem sikerült menteni (nem fut az app?) – folytatás."; fi

info "Új image letöltése…"
compose pull --quiet
new_id="$($SUDO docker image inspect --format '{{.Id}}' "$image" 2>/dev/null || true)"
if [ -n "$old_id" ] && [ "$old_id" = "$new_id" ]; then
  ok "Már a legfrissebb verzió fut ($new_tag)."
  exit 0
fi

compose up -d --remove-orphans
if wait_health 120; then
  ok "Frissítve: $(curl -fsS "$(health_url)" | sed -E 's/.*"version":"([^"]*)".*/\1/')"
  $SUDO docker image prune -f >/dev/null 2>&1 || true
  exit 0
fi

err "Az új verzió nem indult el – visszaállás az előzőre."
compose logs --tail 30 app || true
[ -n "$old_id" ] || die "Nincs korábbi image a visszaálláshoz."
compose stop app || true
# az adatbázis visszaállítása (az új verzió migrációja már lefuthatott)
if [ -n "$pre" ] && [ -f "$KALORIA_DIR/backups/$pre" ]; then
  DB="$KALORIA_DIR/data/kaloria.db"
  $SUDO rm -f "$DB-wal" "$DB-shm"
  gzip -dc "$KALORIA_DIR/backups/$pre" | $SUDO tee "$DB" >/dev/null
  $SUDO chown 1000:1000 "$DB"
  ok "Adatbázis visszaállítva: $pre"
fi
$SUDO docker tag "$old_id" "$image"
[ -n "$TAG" ] && $SUDO sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$cur_tag/" "$ENV_FILE"
compose up -d --pull never
wait_health 90 || die "A visszaállás sem sikerült – nézd meg: docker compose logs app"
warn "Visszaállva az előző verzióra."
exit 1
