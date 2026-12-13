# Kalória

Saját szerveren futó, telepíthető (PWA) **étel-analizátor és kalóriakövető**, magyar felülettel.
Egy Raspberry Pi 4-en (arm64, 4 GB) is kényelmesen elfut Docker Compose-zal; üresjáratban ~100 MB RAM.

<p align="center">
  <img src="docs/screenshots/07-naplo-light.png" width="200" alt="Napló">
  <img src="docs/screenshots/08-ai-szoveg-dark.png" width="200" alt="Szöveges AI-rögzítés">
  <img src="docs/screenshots/07b-adagbecsles-light.png" width="200" alt="AI-adagbecslés">
  <img src="docs/screenshots/10-statisztika-dark.png" width="200" alt="Statisztika">
</p>

## Funkciók

- 🔐 **Jelszó nélküli belépés passkey-jel** (WebAuthn): több eszköz, 10 helyreállító kód; az első felhasználó
  az admin, utána meghívókóddal lehet regisztrálni
- 🗣️ **Szöveges vagy diktált AI-rögzítés** [Groq](https://groq.com) modellel („reggelire 2 tojásos rántotta és
  egy kakaós csiga”): a tételeket a helyi adatbázisból számolja, a többi AI-becslésként csak a naplóba kerül
- ✨ **Interaktív AI-étel** vonalkód nélküli, általános ételekhez (pl. banán, csirkemell) a „Hiányzik egy
  étel?” részben: előbb rákérdez az elkészítés módjára, méretre stb., az elkészítés módját az ételnél tárolja
- 🧹 **Duplikáció-ellenőrzés**: azonos név+márka (kis-/nagybetű és ékezet nélkül) vagy vonalkód esetén
  figyelmeztet, és felajánlja a meglévő ételt
- 🏷️ **Tápérték beolvasása képről** (táblázat vagy szöveg) az étel felvitelénél és szerkesztésénél
- 🔎 **Rétegzett keresés**: helyi adatbázis → Open Food Facts (v3 API) → USDA FoodData Central (magyar
  fordítással), a találatokból egy gombnyomással a naplóba; a vonalkódot csak akkor kérdezi a külső API-tól,
  ha helyben nincs meg
- ✅ **Ellenőrzött tápértékek**: a külső találat nem kerül az adatbázisba; ellenőrzés után közös, ellenőrzött
  tételként menthető. Minden felvitt étel a szerver minden felhasználójának elérhető
- 📷 **Vonalkód-olvasás** kamerával (a keresőben és az étel űrlapján)
- 📏 **AI-adagbecslés** („1 vékony szelet”, „egy marék”) → gramm, egyedi egységként menthető; az alapadag a
  megszokott adagod, darabos ételnél 1 db, egyébként 100 g
- 📒 Napló étkezésenként, kedvencek, legutóbbiak, **mentett menük** (több tétel egyben), másolás bármelyik napról
  (egész nap vagy egy étkezés), víz (egyéni mennyiséggel is), receptek
- 🎯 Célok Mifflin–St Jeor alapján, testsúly-trend mozgóátlaggal, **adaptív TDEE** (a valós fenntartó kalória a
  naplózott bevitelből és a súlytrendből)
- 📊 Statisztika (7/30/90 nap): eltérés a céltól, mikrotápanyagok (rost, cukor, telített zsír, só), energia
  étkezésenként, heti AI-összefoglaló
- 🚩 **Hibás adat jelzése** ételenként; az admin a jelzéseket és a lehetséges duplikátumokat egy helyen kezeli
- 📱 Telepíthető PWA (iOS-en is), **offline rögzítés automatikus szinkronnal**, világos/sötét téma
- 🎁 **Újdonságok** a profilban: a változásnapló verziónként, új verzió után jelzéssel
- 💾 Export/import (CSV, JSON), teljes fióktörlés, napi automatikus mentés 14 napos megőrzéssel
- 🛠️ Admin felület külön oldalakkal: felhasználók és meghívók, ételadatbázis (felhasználói / AI ételek, ellenőrzésre várók, szerkesztés, duplikátumok – AI-vizsgálattal is – összevonása,
  hibajelzések, tömeges törlés, JSON import/export), AI-kulcs és -limitek (0 = korlátlan), költségek, mentések, frissítés

## Telepítés (Raspberry Pi / Debian / Ubuntu)

Előfeltétel: 64 bites rendszer (arm64 vagy amd64), és ideális esetben egy már futó **cloudflared**
(Cloudflare Tunnel) a hoston. Az app csak a `127.0.0.1`-en hallgat, nyitott port nem kell.

```bash
curl -fsSL https://raw.githubusercontent.com/mykrem/kaloria/main/install.sh | bash
```

A telepítő magyarul kérdez, és többször is futtatható (a meglévő beállításokat és adatokat megtartja):

1. ellenőrzi az architektúrát, a lemezt, a memóriát és a Dockert (ha hiányzik, csak engedéllyel telepíti
   a `get.docker.com` szkripttel);
2. a `/opt/kaloria` mappába teszi a `docker-compose.yml`-t és az üzemeltető szkripteket;
3. létrehozza a `.env`-et (600-as joggal): domain, port (foglaltság-ellenőrzéssel), rejtett bevitellel az
   Groq- és USDA-kulcs, véletlen `MASTER_KEY` és `SESSION_SECRET`;
4. letölti az image-et (`ghcr.io/mykrem/kaloria`), elindítja, és megvárja a `/api/health` választ;
5. **cloudflared:** mentést készít a konfigurációról, a domain szabályát a 404-es catch-all elé szúrja,
   `cloudflared tunnel ingress validate`-tel ellenőrzi, újraindítja; hiba esetén visszaállít. Felajánlja a
   `cloudflared tunnel route dns` futtatását is. Tokennel futó (a Cloudflare felületéről kezelt) tunnelnél
   kiírja, mit kell a Zero Trust felületen felvenni;
6. opcionálisan systemd mentés-időzítőt is beállít.

Nem interaktív mód (pl. automatizáláshoz):

```bash
curl -fsSL https://raw.githubusercontent.com/mykrem/kaloria/main/install.sh \
  | KALORIA_DOMAIN=kaloria.pelda.hu KALORIA_CLOUDFLARED=igen bash -s -- --non-interactive
```

Ezután nyisd meg a `https://<domain>` címet: **az első regisztráló lesz az admin.** A Groq-kulcs ([console.groq.com/keys](https://console.groq.com/keys)) később az
admin felületen is megadható, a „Kapcsolat tesztelése” gombbal ellenőrizhető.

### Üzemeltetés

| Parancs                                             | Mit csinál                                                    |
| --------------------------------------------------- | ------------------------------------------------------------- |
| `sudo /opt/kaloria/scripts/update.sh [v1.2.3]`      | Mentés → új image → health-ellenőrzés; hiba esetén visszaáll  |
| `sudo /opt/kaloria/scripts/backup.sh [--copy-to …]` | Azonnali online mentés (opcionálisan másolat pl. USB-re)      |
| `sudo /opt/kaloria/scripts/restore.sh [fájl]`       | Visszaállítás listából; előtte a jelenlegi állapotot is menti |
| `sudo /opt/kaloria/scripts/uninstall.sh [--purge]`  | Eltávolítás; az adatok alapból megmaradnak                    |
| `cd /opt/kaloria && sudo docker compose logs -f`    | Napló                                                         |

**Frissítés az admin felületről:** az Admin → Frissítés kártya a GitHub-kiadások alapján jelzi az új verziót
(a változásokkal), és a „Frissítés most” gombbal indítható. A konténer biztonsági okból nem fér hozzá a
Dockerhez: a gomb csak egy kérésfájlt ír a `/opt/kaloria/control/inbox` mappába, amit a hoston futó
`kaloria-update.path` systemd-egység észlel, és lefuttatja az `update.sh`-t (mentés, a kiadás
`docker-compose.yml`-je és szkriptjei, új image, health-ellenőrzés, hiba esetén visszaállás). Az állapot és a
napló élőben látszik a felületen. Az ügynököt az `install.sh` telepíti (újrafuttatva meglévő telepítéshez is).

**Adatbázis:** PostgreSQL 17 a `db` konténerben, az adatok a `/opt/kaloria/pgdata` mappában. A Postgres-nek
nincs hálózata és nincs portja: csak az app konténer éri el egy közös Unix-socketen, ezért jelszó sem kell
hozzá. Az 1.x-es SQLite-adatbázist (`data/kaloria.db`) a 2.0 első indításkor automatikusan átveszi; a régi
fájl megmarad, így egy esetleges visszaállás az 1.x verzióra is működik.

A mentések helye: `/opt/kaloria/backups` (`kaloria-ÉÉÉÉ-HH-NN-óóppmm.json.gz` – az összes tábla JSON-ban,
konzisztens pillanatképből). Az app naponta magától ment (`BACKUP_HOUR`, alapból 3:00), és 14 napig őrzi meg
őket (`BACKUP_RETENTION_DAYS`). A `restore.sh` az 1.x SQLite-mentéseit (`.db.gz`) is visszaállítja.

## Beállítások

Minden beállítás környezeti változóból jön, lásd [.env.example](.env.example). Hibás `RP_ID` / `ORIGIN` /
kulcs esetén az app érthető üzenettel leáll. A titkok csak a `.env`-ben vagy Docker secretben lehetnek
(`*_FILE` változók); az AI-kulcs soha nem jut el a böngészőig.

| Változó                                | Leírás                                                 |
| -------------------------------------- | ------------------------------------------------------ |
| `RP_ID`, `ORIGIN`                      | A domain és a teljes HTTPS origin (passkeyekhez)       |
| `APP_PORT`                             | Helyi port (csak `127.0.0.1`), alapból 8090            |
| `MASTER_KEY`, `SESSION_SECRET`         | 32 bájtos véletlen kulcsok (`openssl rand -base64 32`) |
| `GROQ_API_KEY`, `GROQ_*_MODEL`         | Groq-elérés és modellek (az admin felületen is)        |
| `USDA_API_KEY`                         | Opcionális USDA FoodData Central kulcs                 |
| `IMAGE_TAG`                            | `latest` vagy rögzített verzió, pl. `1.0.0`            |
| `BACKUP_HOUR`, `BACKUP_RETENTION_DAYS` | Napi mentés ideje és megőrzése                         |

## Architektúra röviden

| Réteg     | Technológia                                                                                 |
| --------- | ------------------------------------------------------------------------------------------- |
| Backend   | Node.js 26 LTS, TypeScript, Fastify, Drizzle ORM + PostgreSQL 17 (node-postgres), Zod, pino |
| Frontend  | React, Vite, Tailwind CSS, TanStack Query, Recharts, vite-plugin-pwa (Workbox)              |
| Hitelesít | `@simplewebauthn/server` + `@simplewebauthn/browser`, szerveroldali munkamenetek            |
| AI        | Groq Chat Completions API, strict JSON Schema kimenet Zod-validálással                      |
| Futtatás  | Csak olvasható app konténer (API + frontend, `127.0.0.1:8090`) + hálózat nélküli Postgres   |
| HTTPS     | A hoston futó **cloudflared** (Cloudflare Tunnel)                                           |

## Fejlesztés

Szükséges: Node.js ≥ 24 (ajánlott 26 LTS).

```bash
npm install
cp .env.example .env
# .env: RP_ID=localhost, ORIGIN=http://localhost:5173,
#       MASTER_KEY és SESSION_SECRET: openssl rand -base64 32
npm run dev:server    # API: http://localhost:8090 – adatbázis: beágyazott Postgres (PGlite) a data/pg-ben,
                      # vagy DATABASE_URL=postgres://… egy valódi szerverhez
npm run dev:web       # Frontend: http://localhost:5173
```

```bash
npm run lint        # ESLint
npm run typecheck   # TypeScript
npm test            # Vitest (egység + API, memóriabeli PGlite-on)
npm run e2e         # Playwright (passkey, keresés, vonalkód, AI-mock, offline szinkron)
npm run build       # frontend + szerver bundle
```

Docker-image helyben: `docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build`.
Kiadás: a `vX.Y.Z` címke push-a után a CI multi-arch (amd64 + arm64) image-et tesz a GHCR-re
(`latest`, `X.Y.Z`, `X.Y`, `X`), és GitHub Release-t készít a CHANGELOG alapján.

## Biztonság

Lásd [SECURITY.md](SECURITY.md). Szigorú CSP, CSRF-védelem, rate limit, EXIF-mentes képkezelés (a képeket
elemzés után eldobjuk, nem tároljuk), titokkeresés pre-commit hookkal (secretlint) és CI-ben (gitleaks).

## Licenc

[MIT](LICENSE)
