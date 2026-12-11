# Biztonsági szabályzat

## Támogatott verziók

Mindig a legutóbbi kiadás (`latest` image) kap biztonsági javítást.

## Sebezhetőség bejelentése

**Kérlek, ne nyiss nyilvános issue-t biztonsági hibáról.**

Használd a GitHub privát bejelentő felületét:
**Security → Report a vulnerability** ebben a repóban
(GitHub Private Vulnerability Reporting).

Kérjük, írd le:

- a hiba rövid leírását és hatását,
- a reprodukálás lépéseit (verzió, beállítások),
- ha van, javasolt javítást.

Igyekszünk 7 napon belül válaszolni, és a javítás kiadása után nyilvánosan
is megköszönjük a bejelentést (ha szeretnéd).

## Hatókör

- A szerveralkalmazás (API, hitelesítés, adatkezelés) és a PWA.
- A telepítő és üzemeltető scriptek (`install.sh`, `update.sh` stb.).

Nem tartozik ide: a saját szervered, a Cloudflare-fiókod vagy a harmadik féltől
származó szolgáltatások (Groq, Open Food Facts, USDA) beállításai.
