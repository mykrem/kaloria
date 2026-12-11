#!/usr/bin/env bash
# Kalória – azonnali adatbázis-mentés (online, a futó alkalmazás mellett).
#   sudo /opt/kaloria/scripts/backup.sh [--copy-to /mnt/usb/kaloria]
set -euo pipefail
# shellcheck source=scripts/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

COPY_TO=''
while [ $# -gt 0 ]; do
  case "$1" in
    --copy-to)
      COPY_TO="${2:-}"
      shift 2
      ;;
    --non-interactive | -y)
      NON_INTERACTIVE=1
      shift
      ;;
    *) die "Ismeretlen kapcsoló: $1" ;;
  esac
done

require_install
title "Kalória mentés"
name="$(compose exec -T app node dist/server.js backup | tail -n1 | tr -d '\r')"
grep -Eq '^kaloria-.*\.(json|db)\.gz$' <<<"$name" || die "A mentés nem sikerült."
ok "Elkészült: $KALORIA_DIR/backups/$name"
if [ -n "$COPY_TO" ]; then
  $SUDO mkdir -p "$COPY_TO"
  $SUDO cp -p "$KALORIA_DIR/backups/$name" "$COPY_TO/"
  ok "Másolat: $COPY_TO/$name"
fi
