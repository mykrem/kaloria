#!/usr/bin/env bash
# Kalória – eltávolítás. Az adatokat alapból MEGTARTJA (pgdata/, data/ és backups/).
#   sudo /opt/kaloria/scripts/uninstall.sh [--purge]
set -euo pipefail
# shellcheck source=scripts/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

PURGE=0
for a in "$@"; do
  case "$a" in
    --purge) PURGE=1 ;;
    --yes | -y | --non-interactive) NON_INTERACTIVE=1 ;;
    *) die "Ismeretlen kapcsoló: $a" ;;
  esac
done

require_install
title "Kalória eltávolítása"
DOMAIN="$(env_get RP_ID)"
confirm "Biztosan leállítod és eltávolítod a Kalóriát?" n || [ "$NON_INTERACTIVE" = 1 ] || die "Megszakítva."

info "Konténer leállítása…"
compose down --remove-orphans || true

if command -v systemctl >/dev/null 2>&1 && [ -f /etc/systemd/system/kaloria-update.path ]; then
  $SUDO systemctl disable --now kaloria-update.path >/dev/null 2>&1 || true
  $SUDO rm -f /etc/systemd/system/kaloria-update.path /etc/systemd/system/kaloria-update.service "$KALORIA_DIR/control/agent.json"
  $SUDO systemctl daemon-reload
  ok "Frissítő ügynök eltávolítva"
fi
if command -v systemctl >/dev/null 2>&1 && [ -f /etc/systemd/system/kaloria-backup.timer ]; then
  $SUDO systemctl disable --now kaloria-backup.timer >/dev/null 2>&1 || true
  $SUDO rm -f /etc/systemd/system/kaloria-backup.timer /etc/systemd/system/kaloria-backup.service
  $SUDO systemctl daemon-reload
  ok "Mentés-időzítő eltávolítva"
fi

if [ -n "$DOMAIN" ] && cf_find_config >/dev/null 2>&1; then
  if confirm "Töröljem a $DOMAIN szabályt a cloudflared konfigurációból?" i; then
    rc=0
    cf_remove_rule "$DOMAIN" || rc=$?
    case "$rc" in
      0) ok "cloudflared szabály törölve" ;;
      2) info "Nem volt $DOMAIN szabály a cloudflared konfigurációban" ;;
      *) warn "Nem sikerült – a konfiguráció változatlan." ;;
    esac
  fi
fi

image="$(compose config --images 2>/dev/null | head -n1 || true)"
[ -n "$image" ] && $SUDO docker image rm "$image" >/dev/null 2>&1 && ok "Image törölve" || true

if [ "$PURGE" = 1 ]; then
  warn "A --purge VÉGLEGESEN törli az adatbázist és az összes mentést: $KALORIA_DIR"
  answer=''
  ask answer "Írd be: TÖRLÉS" ''
  if [ "$answer" = "TÖRLÉS" ] || { [ "$NON_INTERACTIVE" = 1 ] && [ "${KALORIA_PURGE_CONFIRM:-}" = "TÖRLÉS" ]; }; then
    $SUDO rm -rf "$KALORIA_DIR"
    ok "Minden adat törölve."
  else
    info "Az adatok megmaradtak."
  fi
else
  $SUDO rm -f "$KALORIA_DIR/docker-compose.yml" "$KALORIA_DIR/.env.example"
  ok "Eltávolítva. Az adatok és a .env megmaradtak: $KALORIA_DIR (teljes törlés: --purge)"
fi
