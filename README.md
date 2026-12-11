# Kalória

Saját szerveren futó, telepíthető (PWA) **étel-analizátor és kalóriakövető**, magyar felülettel.
Egy Raspberry Pi 4-en (arm64) is kényelmesen elfut, Docker Compose-zal.

> ⚠️ **Fejlesztés alatt** – a `v1.0.0` kiadásig a funkciók folyamatosan érkeznek. A
> haladás a [CHANGELOG.md](CHANGELOG.md) fájlban követhető.

## Tervezett funkciók

- 🔐 **Jelszó nélküli belépés passkey-jel** (WebAuthn), több eszköz, helyreállító kódok, meghívókódok
- 📸 **Ételfotó-elemzés** Grok (xAI) képfelismeréssel – összetevők, adag, kalória, makrók
- 🏷️ **Tápérték-címke beolvasása** (OCR) és mentése vonalkóddal
- 🗣️ **Szöveges / diktált rögzítés** („reggelire 2 tojásos rántotta…”)
- 🔎 **Rétegzett tápérték-keresés**: saját adatbázis → Open Food Facts → USDA FoodData Central
- 📷 **Vonalkód-olvasás** kamerával (EAN-13, EAN-8, UPC-A)
- 📒 Napi napló, célok (Mifflin–St Jeor), testsúly- és testméret-követés, víz, receptek
- 📊 Statisztikák, export/import (CSV, JSON), teljes fióktörlés
- 📱 Telepíthető PWA, offline rögzítés és automatikus szinkron
- 🛠️ Admin felület, napi automatikus mentés, API-költségkontroll

## Architektúra röviden

| Réteg     | Technológia                                                                |
| --------- | -------------------------------------------------------------------------- |
| Backend   | Node.js 26 LTS, TypeScript, Fastify, Drizzle ORM + better-sqlite3, Zod     |
| Adatbázis | SQLite (WAL mód) Docker volume-on                                          |
| Frontend  | React, Vite, Tailwind CSS, TanStack Query, Recharts, vite-plugin-pwa       |
| Hitelesít | `@simplewebauthn/server` + `@simplewebauthn/browser`                       |
| Futtatás  | Egyetlen konténer (API + statikus frontend), csak `127.0.0.1:8090`         |
| HTTPS     | A hoston már futó **cloudflared** (Cloudflare Tunnel) – nincs nyitott port |

## Gyors indítás fejlesztéshez

Szükséges: Node.js ≥ 24 (ajánlott 26 LTS).

```bash
npm install
cp .env.example .env
# .env: RP_ID=localhost, ORIGIN=http://localhost:5173,
#       MASTER_KEY és SESSION_SECRET: openssl rand -base64 32
npm run db:generate   # csak sémaváltozás után
npm run dev:server    # API: http://localhost:8090
npm run dev:web       # Frontend: http://localhost:5173
```

Hasznos parancsok:

```bash
npm run lint        # ESLint
npm run typecheck   # TypeScript
npm test            # Vitest
npm run build       # frontend + szerver bundle
npm run secrets     # titokkeresés (secretlint)
```

## Docker

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

Az image multi-arch (`linux/arm64`, `linux/amd64`), a Pi-n is lefordul, de a kiadott
verziókat a GitHub Container Registry-ből (`ghcr.io/mykrem/kaloria`) érdemes lehúzni.

## Beállítások

Minden beállítás környezeti változóból jön, lásd [.env.example](.env.example). Hibás
`RP_ID` / `ORIGIN` / kulcs esetén az app érthető üzenettel leáll.

## Biztonság

Lásd [SECURITY.md](SECURITY.md). A repóba titok nem kerülhet: a pre-commit hook
(secretlint) és a CI (gitleaks) is ellenőrzi.

## Licenc

[MIT](LICENSE)
