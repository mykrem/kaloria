#!/usr/bin/env bash
# Kalória – visszaállítás egy korábbi mentésből.
#   sudo /opt/kaloria/scripts/restore.sh [mentés-fájl.json.gz] [--yes]
# A 2.x JSON-mentései és az 1.x SQLite-mentései (.db.gz) is visszaállíthatók.
# A visszaállítás előtt a jelenlegi adatbázisról is készül biztonsági másolat.
set -euo pipefail
# shellcheck source=scripts/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

FILE=''
for a in "$@"; do
  case "$a" in
    --yes | -y | --non-interactive) NON_INTERACTIVE=1 ;;
    -*) die "Ismeretlen kapcsoló: $a" ;;
    *) FILE="$a" ;;
  esac
done

require_install
BK="$KALORIA_DIR/backups"
title "Kalória visszaállítás"

if [ -z "$FILE" ]; then
  mapfile -t list < <(find "$BK" -maxdepth 1 -regex '.*/kaloria-.*\.\(json\|db\)\.gz' -printf '%T@ %f\n' 2>/dev/null | sort -rn | head -n 15 | cut -d' ' -f2)
  [ "${#list[@]}" -gt 0 ] || die "Nincs mentés itt: $BK"
  i=1
  for f in "${list[@]}"; do
    printf '  %2d) %s  %s\n' "$i" "$f" "$(du -h "$BK/$f" | cut -f1)"
    i=$((i + 1))
  done
  n=''
  ask n "Melyiket állítsam vissza? (szám)" 1
  if ! grep -Eq '^[0-9]+$' <<<"$n" || [ "$n" -lt 1 ] || [ "$n" -gt "${#list[@]}" ]; then die "Érvénytelen választás."; fi
  FILE="${list[$((n - 1))]}"
fi
case "$FILE" in /*) SRC="$FILE" ;; *) SRC="$BK/$(basename "$FILE")" ;; esac
[ -f "$SRC" ] || die "Nincs ilyen fájl: $SRC"

gzip -t "$SRC" 2>/dev/null || die "A mentés sérült (gzip)."
case "$(gzip -dc "$SRC" | head -c 15)" in
  '{"format":"kalo' | 'SQLite format 3') ;;
  *) die "A fájl nem Kalória-mentés." ;;
esac
# a konténer a /backups mappából olvas: más helyről előbb oda másoljuk
if [ "$(dirname "$SRC")" != "$BK" ]; then
  $SUDO cp "$SRC" "$BK/" && $SUDO chown 1000:1000 "$BK/$(basename "$SRC")"
fi
NAME="$(basename "$SRC")"

warn "A jelenlegi adatok helyére a(z) $(basename "$SRC") kerül."
confirm "Folytatod?" n || [ "$NON_INTERACTIVE" = 1 ] || die "Megszakítva."

info "Biztonsági mentés a jelenlegi állapotról…"
name="$(compose exec -T app node dist/server.js backup restore 2>/dev/null | tail -n1 | tr -d '\r' || true)"
if [ -n "$name" ]; then ok "Előtte-mentés: $BK/$name"; else warn "A jelenlegi állapotot nem sikerült menteni (fut az app?)."; fi

compose stop app
# egyszeri konténer ugyanazzal a konfigurációval: a séma újralétrehozása, majd az adatok betöltése
compose run --rm --no-deps -T app node dist/server.js restore "$NAME" || {
  compose start app
  die "A visszaállítás sikertelen – az adatbázis a korábbi mentésből (fent) visszaállítható."
}
compose start app
if wait_health 90; then ok "Visszaállítva és fut."; else die "Az alkalmazás nem indult el a visszaállítás után – nézd meg: docker compose logs app"; fi
