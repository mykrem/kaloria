# Változásnapló

A formátum a [Keep a Changelog](https://keepachangelog.com/hu/1.1.0/) ajánlását követi,
a verziózás [Semantic Versioning](https://semver.org/lang/hu/).

## [Unreleased]

### Hozzáadva

- Projektváz: Fastify + SQLite (WAL) backend, React + Vite frontend, npm workspaces.
- `/api/health` végpont, szigorú CSP és biztonsági fejlécek, CSRF-védelem.
- Indításkori konfiguráció-ellenőrzés (`RP_ID`, `ORIGIN`, kulcsok) érthető hibaüzenettel.
- Multi-arch Docker image (arm64/amd64), `docker-compose.yml` csak 127.0.0.1-re kötve.
- CI: lint, Prettier, típusellenőrzés, tesztek, gitleaks, shellcheck, Docker build.
- Pre-commit titokellenőrzés (secretlint), Dependabot.
