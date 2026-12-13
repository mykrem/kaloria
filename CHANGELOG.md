# Változásnapló

A formátum a [Keep a Changelog](https://keepachangelog.com/hu/1.1.0/) ajánlását követi,
a verziózás [Semantic Versioning](https://semver.org/lang/hu/).

## [Unreleased]

## [2.6.0] – 2026-12-13

### Új

- Profil → Újdonságok: a változásnapló verziónként, minden felhasználónak; új verzió után „új” jelzés.
- AI-étel: ha már vannak változatai (pl. „csirkemell” → Csirkemell, Roston sült csirkemell…), a varázsló
  előbb ezeket sorolja fel – a keresett megnyitható, vagy „Új változat létrehozása”. Új változatnál az AI
  ismeri a meglévőket, és az eltérésre kérdez. Duplikátum nem jön létre: azonos elkészítésű, közel azonos
  tápértékű meglévő változatnál azt adja vissza.
- Duplikáció-figyelő: az eltérő nevű, de azonos tápértékű tételeket is csoportosítja (pl. a sült változat
  a nyers értékeivel).
- „AI-vizsgálat” a duplikáció-figyelőben: a hasonló nevű tételeket az AI nézi át – jelzi a valódi,
  összevonható duplikátumokat és a nevükhöz / elkészítésükhöz nem illő tápértékeket (javasolt értékkel).

### Módosítva

- Az admin Ételadatbázisból kikerült az AI-étel generálása; AI-ételt a keresőoldalon lehet létrehozni.

### Javítva

- AI-étel: ha a nyers változat már megvolt, a sült (főtt, rántott…) változatra is a nyers tápértéket adta,
  mert az AI ugyanazon a néven („Csirkemell”) adta vissza, és a meglévőt kaptuk. Most a nem nyers elkészítés
  a névbe kerül („Roston sült csirkemell”), és meglévő ételt csak azonos elkészítésnél ad vissza.
- Pontosabb tápérték az elkészített formákra: a prompt viszonyítási értékeket kap (pl. csirkemell nyers
  ≈ 110, roston sült ≈ 165, rántott ≈ 240 kcal / 100 g; rizs nyers ≈ 350, főtt ≈ 130 kcal), és
  alaposabban gondolkodik.

## [2.5.0] – 2026-12-13

### Új

- Interaktív AI-étel: létrehozás előtt az AI pontosító kérdéseket tesz fel (elkészítés módja, melyik rész,
  zsírtartalom…), a válasz gombbal vagy saját szöveggel adható meg. Ha már van ilyen nevű étel,
  felajánlja a meglévőt, vagy kérésre másik változatot készít.
  Csak arra kérdez, ami a tápértéket érdemben változtatja (érettségre, méretre nem); főzhető ételnél
  (pl. csirkemell, rizs, burgonya) mindig rákérdez az elkészítés módjára, ha a név nem adja meg.
- Darabos AI-ételnél egy étel készül kis / közepes / nagy darab adaggal (pl. Banán: kis db 90 g, db 120 g,
  nagy db 150 g) – nem külön „kis” és „nagy” változat azonos tápértékkel.
- Elkészítés módja mező az ételeknél (pl. nyers, roston sült, panírozott, olajban sült): az AI-ételeknél
  mindig kitöltve, az adatlapon és a találati listában látszik, az űrlapon szerkeszthető.
- Admin Ételadatbázis: „Felhasználói” és „AI ételek” fül külön, „Csak az ellenőrzésre várók” szűrővel. Az
  AI-étel szerkesztés / ellenőrzés után is az AI ételek között marad.

### Javítva

- Étel szerkesztésekor a „db”-n kívüli egyedi egységek (pl. az adagbecslővel mentett szelet) elvesztek.

## [2.4.0] – 2026-12-12

### Új

- Mentett menük: egy étkezés tételei („szokásos reggeli”) menüként menthetők, és a Hozzáadás oldalon egy
  kattintással rögzíthetők. Az adatbázisban lévő ételek a mostani tápértékükkel kerülnek a naplóba.
- Másolás bármelyik napról: az egész nap vagy csak egy étkezés (az étkezés „…” menüjéből is).
- Megszokott adag: az étel a leggyakrabban rögzített mennyiséggel és egységgel nyílik.
- AI-adagbecslés az étel adatlapján („1 vékony szelet”, „egy marék”) → gramm; az eredmény egyedi
  egységként menthető (pl. 1 szelet = 32 g), így legközelebb a listából választható.
- Statisztika: adaptív TDEE (a valós fenntartó kalória a naplózott bevitelből és a testsúly-trendből, az
  utolsó 28 nap alapján), testsúly mozgóátlaggal, átlagos eltérés a céltól (napi bontás a táblázatban),
  mikrotápanyagok (rost, cukor, telített zsír, só) a célhoz mérve, energia étkezésenként.
- Víz egyéni mennyiséggel.
- Hibás adat jelzése ételenként; az admin Ételadatbázis oldalon a jelzések lezárhatók.
- Admin: lehetséges duplikátumok listája (azonos név vagy vonalkód) csoportonként, egy kattintásos
  összevonással; a naplóbejegyzések, receptek, kedvencek, menük és egységek átkerülnek a megmaradó tételre.

### Javítva

- Az AI-étel alapadagja 1 g lehetett (a modell darabszámot adott adagméretnek): darabos ételnél (banán)
  1 db, egyébként (csirkemell) 100 g az alap. A meglévő hibás AI-ételeket a migráció kijavítja.
- Két egymásra nyitott lap azonos címazonosítót kapott (akadálymentesség).

## [2.3.0] – 2026-12-12

### Új

- Duplikáció-ellenőrzés minden új ételnél: azonos név+márka (kis-/nagybetűtől és ékezettől függetlenül,
  pl. „alma” = „Alma” = „ÁLMA”) vagy azonos vonalkód esetén figyelmeztetés; a meglévő megnyitható, vagy
  kérésre mégis létrehozható. A JSON-import a duplikált új tételeket kihagyja.
- AI-étel létrehozása a „Hiányzik egy étel?” kártyán (névből, általános ételekhez).

### Változott

- A szöveges AI-rögzítés nem ment új ételt az adatbázisba: a helyben megtalált ételeket onnan számolja,
  a többi AI-becslésként csak a naplóba kerül.
- Az admin Ételadatbázisból kikerült a „Nem ellenőrzött” fül (fülek: Ellenőrzött, AI ételek, Mind).

## [2.2.2] – 2026-12-12

### Javítva

- A Frissítés oldalon a lenyitott napló kicsit túllógott, ezért az egész oldal görgethetővé vált; most
  pontosan kitölti a szabad helyet.

## [2.2.1] – 2026-12-12

### Javítva

- Az admin felületről indított frissítés néha azonnal leállt (255-ös kód): az image-név kiolvasása
  `| head -n1` miatt véletlenszerűen hibát adott. Emellett a frissítő, a telepítő és az eltávolító szkript
  a PostgreSQL image-ét vette az app image-ének – ez a visszaállást és az image törlését rontotta el.

## [2.2.0] – 2026-12-12

### Új

- Név alapú AI-étel vonalkód nélküli, általános ételekhez (pl. banán, natúr csirkemell): a keresőben
  „AI-étel” gombbal, az admin Ételadatbázis „AI ételek” fülén generáló mezővel. Ha már van ilyen nevű étel,
  azt adja AI-hívás nélkül.
- Szöveges AI-rögzítés: előbb a helyi adatbázisban keres; a megtalált ételt onnan számolja, az újat közös
  AI-ételként menti, így legközelebb kereshető.
- Étel felvitele / szerkesztése: „Beolvasás képről” (tápérték-táblázat vagy -szöveg) mindig a tápérték
  fölött; kamerás vonalkód-beolvasás a vonalkód mező jobb szélén.
- Saját megerősítő ablakok a böngésző felugró ablakai helyett.
- Vissza nyíl a Profil minden aloldalán (célok, testsúly, receptek, passkey-ek, adataim).
- A frissítési napló kitölti a képernyő szabad részét.

### Változott

- A külső keresések (Open Food Facts, USDA) találatai nem kerülnek az adatbázisba; csak ellenőrzés után,
  ellenőrzött tételként. A már elmentett, nem ellenőrzött külső tételek a frissítéskor törlődnek (a
  naplóbejegyzések megmaradnak).
- Vonalkódnál előbb a helyi adatbázis, a külső API-t csak akkor kérdezi, ha helyben nincs találat.
- Minden felvitt étel mindenkinek elérhető; a „Hozzáadás a közös adatbázishoz” jelölő megszűnt.
- Hiányzó ételnél egyetlen „Új étel hozzáadása” belépő (a képről beolvasás az űrlapon van).

### Eltávolítva

- Ételfotó alapú AI-elemzés és a külön címkebeolvasó mód – az AI-rögzítés csak szöveges.

### Javítva

- Az elmentett, ellenőrzött termék vonalkódját újra beolvasva (vagy a keresőbe írva) ismét a mentett tétel
  jelenik meg.

## [2.1.0] - 2026-12-12

### Új

- **Gyors hozzáadás a keresésből:** minden találat (és a top / legutóbbi / kedvenc lista) mellett „+” gomb, ami
  az alapmennyiséggel (adag / darab / 100 g, illetve a legutóbbi mennyiséggel) azonnal a naplóba teszi –
  visszavonható. A Keresés fülön is választható az étkezés, és hozzáadás után az oldalon marad.
- **Ellenőrzött tápértékek:** új jelző az ételeken. A felhasználók által felvitt tételek ellenőrzöttek; a külső
  adatbázisból (Open Food Facts, USDA) jött tételnél felugró ablak kéri az ellenőrzést. Az ellenőrző
  szerkesztőben a csomagolás címkéje be is olvasható (AI), mentéskor ellenőrzött tételként a saját adatbázisba
  kerül, és onnantól a vonalkód és a keresés is ezt adja.
- **„Ellenőrzött tápértékek” szűrő** a keresőben (a „Csak magyar” helyett): csak a felhasználói tételek.
- **Admin aloldalak:** Felhasználók (regisztráció, meghívók), Ételadatbázis, AI, Rendszer és mentések, Frissítés.
- **Ételadatbázis (admin):** fülek (ellenőrzött / külső / mind), kuka ikon minden sor mellett, tömeges
  kijelölés, törlés, ellenőrzöttnek jelölés, összevonás, JSON export (szűrő vagy kijelölés szerint) és import
  (azonosító alapján frissít, egyébként új tétel). Törlés után a lista ugyanott marad.

### Módosítva

- **0-s AI-limit = korlátlan:** ilyenkor a felhasználók nem látnak AI-számlálót.
- Open Food Facts: a termék-lekérés a v3 API-t használja (a keresés a Search-a-licious végpontot).
- A „Képek megőrzése” beállítás megszűnt: az elemzett fotók elemzés után mindig eldobódnak.

### Eltávolítva

- Az Open Food Facts magyar termékeinek tömeges letöltése (admin) és a „Csak magyar” szűrő.

## [2.0.0] - 2026-12-12

### Módosítva (nem visszafelé kompatibilis)

- **PostgreSQL az SQLite helyett.** Új `db` szolgáltatás (PostgreSQL 17, Raspberry Pi-re hangolva) a
  `docker-compose.yml`-ben; az adatok a `pgdata/` mappában. A Postgres-nek nincs hálózata és portja, csak az app
  éri el egy közös Unix-socketen – jelszó nélkül, titok nélkül.
- **Automatikus átállás:** az első induláskor az app átveszi az 1.x SQLite-adatbázist (`data/kaloria.db`),
  ha az új adatbázis még üres. A régi fájl megmarad, így a visszaállás az 1.x verzióra is működik.
- **Mentések JSON-ban** (`kaloria-…json.gz`): az összes tábla egy konzisztens pillanatképből. A
  visszaállítás (`restore.sh`, admin, frissítés utáni visszaállás) a sémát a futó verzió migrációival hozza
  létre, majd betölti az adatokat; az 1.x `.db.gz` mentései is visszaállíthatók.
- Fejlesztéshez és tesztekhez beágyazott Postgres (PGlite): `DATABASE_URL` nélkül a `data/pg` mappába ír.

### Frissítés

- Az admin felületről vagy `sudo /opt/kaloria/scripts/update.sh`-val: a frissítés letölti az új
  `docker-compose.yml`-t és a Postgres image-et, az app az első induláskor átveszi az adatokat. Előtte
  automatikus mentés készül; ha az új verzió nem indul el, minden visszaáll az 1.x-re.

## [1.5.0] - 2026-12-11

### Hozzáadva

- **Admin → Ételek szerkesztése és összevonása:** a helyi adatbázis böngészése (felhasználói tételek vagy a
  teljes adatbázis, keresés névre/vonalkódra), bármely tétel szerkesztése, a duplikátumok összevonása: a
  naplóbejegyzések, receptek, kedvencek és mértékegységek a megmaradó tételre kerülnek, a hiányzó vonalkódot átveszi.
- Keresés üres mezővel: **Top ételeim** (a leggyakrabban választottak), Legutóbbiak, Kedvencek, és egy
  „Hiányzik egy étel?” blokk: felvétel a közös adatbázisba címkebeolvasással vagy begépeléssel.
- Az étel adatlapja megnyitáskor mutatja a **vonalkódot** (EAN-13/EAN-8/UPC-A képpel és számmal).

### Módosítva

- A középső navigációs gomb AI-ikont kapott (AI-rögzítés: fotó, címke, szöveg).

### Javítva

- Saját étel szerkesztésekor a „közös adatbázis” beállítás nem állt vissza bekapcsoltra.

## [1.4.0] - 2026-12-11

### Javítva

- iPhone PWA: az értesítések (és a frissítési sáv) a státuszsor alá kerülnek, nem lóg ki a felső harmaduk.

### Módosítva

- A nagyítás tiltva (csípés és dupla koppintás is), az app natív alkalmazásként viselkedik.
- Görgetéskor a felső sor a helyén marad: a napló dátumsora, az oldalcímek és a keresősáv.
- A tápértékek mindenhol teljes névvel (Fehérje, Szénhidrát, Zsír, mértékegységgel) jelennek meg: keresési
  találatok, AI-elemzés tételei, statisztika-táblázat, napló. A napló bejegyzéseinél a „Részletes tápérték”
  kattintásra az összes értéket mutatja (cukor, telített zsír, rost, só is).

## [1.3.0] - 2026-12-11

### Hozzáadva

- **Frissítés az admin felületről:** az Admin → Frissítés kártya a GitHub-kiadások alapján jelzi az új verziót
  a változásokkal, és egy kattintással frissít. A hoston futó systemd-ügynök (`kaloria-update.path`)
  futtatja az `update.sh`-t; az állapot és a napló élőben látszik, a végén az oldal az új verzióval töltődik újra.
  A konténer továbbra sem fér hozzá a Dockerhez: csak egy kérésfájlt ír a `control/inbox` mappába, amelyből
  a hoston futó szkript kizárólag az ellenőrzött verziószámot veszi át (symlinket nem követ).
- Az `update.sh` a kiadás `docker-compose.yml`-jét és szkriptjeit is frissíti (hiba esetén visszaállítja),
  az állapotot `control/status.json`-ba, a naplót `control/update.log`-ba írja.

### Módosítva

- A `docker-compose.yml` új kötete: `./control:/control` (frissítési kérés és állapot).

### Megjegyzés

- Meglévő telepítésnél az admin felületről frissítéshez egyszer futtasd újra az `install.sh`-t (vagy az
  `update.sh`-t), hogy az ügynök és az új compose-beállítás felkerüljön.

## [1.2.0] - 2026-12-11

### Hozzáadva

- **„Csak magyar” szűrő** a keresésben: hazai termékek (Open Food Facts: Magyarországon kapható, magyar
  nevű vagy 599-es vonalkódú) és a saját ételek; az USDA ilyenkor kimarad. A választás megmarad.
- **Open Food Facts magyar termékimport** (Admin → Élelmiszer-adatbázis): népszerűség szerint 2 000 /
  5 000 / 20 000 termék letöltése a saját adatbázisba, folyamatjelzővel, leállíthatóan, az OFF
  keresési korlátját betartva; a meglévő tételeket frissíti.
- A napló összesítője a cukrot, a telített zsírt, a rostot és a sót is mutatja (rost- és sócéllal).
- Feltűnő frissítési ablak, amikor új verzió jelenik meg; „Később” után a következő megnyitáskor újra kérdez.

### Módosítva

- A víz a napló tetején, közvetlenül az összesítő alatt van.
- A PWA indításkor, minden előtérbe hozáskor és 15 percenként keres frissítést (korábban óránként), és
  összeveti a saját verzióját a szerverével.

## [1.1.0] - 2026-12-11

### Módosítva

- **Az AI-szolgáltató xAI Grokról [Groq](https://groq.com)-ra váltott** (OpenAI-kompatibilis Chat Completions
  API, szigorú JSON Schema kimenet). Alapmodellek: képekhez `qwen/qwen3.8-27b`, szöveghez `openai/gpt-oss-120b`
  (mindkettő felülírható env-ből vagy az admin felületen).
- Új környezeti változók: `GROQ_API_KEY`, `GROQ_BASE_URL`, `GROQ_VISION_MODEL`, `GROQ_TEXT_MODEL`; az `XAI_*` /
  `GROK_*` változók megszűntek. Az `install.sh` újrafuttatása a meglévő `.env`-et automatikusan átalakítja.
- Külön tokenár a szöveges és a képes modellhez (Groq-árlista szerinti alapértékekkel).

### Hozzáadva

- Ha a beállított modell nem támogatja a szigorú sémát, az app egyszer JSON-módban újrapróbálja (a séma a
  promptba kerül); a gondolkodó modellek `<think>` blokkját és a levágott válaszokat is kezeli.

### Eltávolítva

- A tárolt xAI-kulcsok (admin és saját) és a Grok-modellbeállítások törlődnek a frissítéskor (adatmigráció),
  mert a Groqnál nem érvényesek – a Groq-kulcsot újra meg kell adni.

## [1.0.0] - 2026-12-11

### Hozzáadva

- Projektváz: Fastify + SQLite (WAL) backend, React + Vite frontend, npm workspaces.
- `/api/health` végpont, szigorú CSP és biztonsági fejlécek, CSRF-védelem.
- Indításkori konfiguráció-ellenőrzés (`RP_ID`, `ORIGIN`, kulcsok) érthető hibaüzenettel.
- Multi-arch Docker image (arm64/amd64), `docker-compose.yml` csak 127.0.0.1-re kötve.
- CI: lint, Prettier, típusellenőrzés, tesztek, gitleaks, shellcheck, Docker build.
- Pre-commit titokellenőrzés (secretlint), Dependabot.
- Jelszó nélküli belépés passkey-jel (WebAuthn): regisztráció, belépés felhasználónévvel és
  anélkül (discoverable credential, conditional UI autofill).
- Több passkey felhasználónként: hozzáadás, átnevezés, törlés (az utolsó nem törölhető),
  utolsó használat ideje.
- 10 egyszer használatos helyreállító kód (csak HMAC-lenyomat tárolva); kóddal belépve kötelező
  új passkey, a többi session megszűnik.
- Meghívókódok, kapcsolható regisztrációs mód (meghívó / nyitott / zárt), az első felhasználó admin.
- Szerveroldali session (httpOnly, Secure, SameSite=Lax, `__Host-` süti), 30 napos csúszó lejárat.
- Rate limiting és felhasználónév-felsorolás elleni védelem a hitelesítési végpontokon.
- Admin felület: felhasználók (szerep, letiltás, törlés), meghívók, regisztrációs mód.
- Integrációs tesztek szoftveres WebAuthn authenticatorral, Playwright E2E virtuális authenticatorral.
- Élelmiszer-adatbázis rétegzett kereséssel: saját/közösségi → Open Food Facts (magyar termékek
  előnyben, egyedi User-Agent, 10/perc keresési korlát) → USDA FoodData Central (kulcs fejlécben).
  Külső találatok helyi gyorsítótárban; forrás- és megbízhatósági jelvény.
- Vonalkód-olvasás kamerával (natív BarcodeDetector, ZXing tartalék), EAN-13/EAN-8/UPC-A,
  ellenőrzőjegy-vizsgálat, kézi bevitel, vaku.
- Kézi élelmiszer-felvitel és -szerkesztés, makró–energia plauzibilitás-ellenőrzés, kedvencek.
- Mértékegység-átváltás (g, dkg, kg, ml, cl, dl, l, evőkanál, kávéskanál, bögre, pohár, adag, darab)
  sűrűséggel; tápérték-skálázás és -összegzés (Vitest-tel tesztelve).
- Napló: testreszabható étkezések, napi összesítő kalóriagyűrűvel és makrócsíkokkal, szerkesztés,
  törlés visszavonással, másolás az előző napról, vízbevitel.
- Hozzáadás a naplóhoz keresésből, legutóbbiakból és kedvencekből, egységátváltással.
- Offline-biztos rögzítés: IndexedDB-sor (outbox), kliensoldali azonosítók, idempotens szerveroldali
  upsert, automatikus szinkron visszakapcsoláskor.
- Célok: Mifflin–St Jeor javaslat (biztonságos deficitkorláttal), kézi felülírás, dátumtól érvényes.
- Testsúly és testméretek mozgóátlag-trenddel (Recharts, lusta betöltéssel).
- Receptek: tápérték az összetevőkből (főzés utáni tömeggel is), adagonként naplózható.
- iOS-en telepített PWA: a státuszsor alatti elmosott árnyék eltakarása (`#status-bar-tint`).
- xAI Grok-integráció (Responses API, strict JSON séma + Zod-validálás): ételfotó-elemzés, tápérték-címke
  leolvasása (vonalkóddal együtt az adatbázisba), szöveges / diktált (Web Speech API, magyar) rögzítés,
  heti AI-összefoglaló csak összesített adatokból, magyar→angol fordítás az USDA-kereséshez.
- Az AI-eredmények szerkeszthető javaslatok megbízhatósági jelzéssel és plauzibilitás-ellenőrzéssel.
- Kulcskezelés: env / Docker secret, vagy admin által megadott (AES-256-GCM titkosítva), „Kapcsolat tesztelése”,
  opcionális saját kulcs felhasználónként; a kulcs soha nem kerül a kliensre.
- Költségkontroll: hívásnaplózás tokenekkel és becsült költséggel, felhasználónkénti napi limit, havi admin-összesítő.
- Képek: kliensoldali kicsinyítés (1600 px, JPEG 0,8), szerveroldali típus/méret-ellenőrzés és EXIF/GPS-eltávolítás;
  elemzés után nem tároljuk, csak ha a felhasználó bekapcsolja.
- Telepíthető PWA: manifest (maskable ikonokkal, gyorsindító parancsokkal), Workbox service worker
  (injectManifest): előre gyorsítótárazott app shell, NetworkFirst API-gyorsítótár, offline indulás.
- Telepítés gomb (beforeinstallprompt) és iOS-útmutató; értesítés új verzióról („Frissítés”).
- Offline/szinkron jelző, Background Sync támogatás; kijelentkezéskor a helyi adatok törlése.
- Statisztika (7/30/90 nap): napi energia a célvonallal, átlagok, makróarány, testsúly, legtöbb energiát adó
  ételek, táblázatnézet; heti AI-összefoglaló. Diagramszínek validált, színtévesztő-barát palettával.
- Adataim: napló CSV-ben (magyar Excelhez: BOM, pontosvessző, tizedesvessző), teljes JSON-export és -import
  (idempotens, más szerverről is), fiók végleges törlése megerősítéssel.
- Napi automatikus SQLite online mentés gzip-pel, 14 napos megőrzéssel; admin: rendszerinfó, „Mentés most”,
  mentések letöltése; `node dist/server.js backup` parancs a szkriptekhez.
- `install.sh` (curl | bash): rendszerellenőrzés, Docker-telepítés engedéllyel, interaktív `.env`
  (rejtett kulcsbevitel, portfoglaltság-ellenőrzés, véletlen kulcsok), health-várakozás, cloudflared-szabály
  mentéssel, validálással és visszaállítással, `route dns` felajánlása, opcionális systemd mentés-időzítő;
  `--non-interactive` mód.
- Üzemeltető szkriptek: `update.sh` (mentés, health-ellenőrzés, automatikus visszaállás), `backup.sh`,
  `restore.sh` (előtte-mentéssel), `uninstall.sh` (adatok megtartásával, `--purge`).
- Release workflow: `vX.Y.Z` címkére multi-arch (amd64 + arm64) image a GHCR-re (`latest`, `X.Y.Z`, `X.Y`,
  `X`), SBOM és provenance, GitHub Release a változásnaplóból.
- Biztonsági tesztek: fejlécek/CSP, CSRF, jogosultság nélküli hozzáférés, méretkorlát, titokszivárgás.

### Javítva

- Az offline sor (outbox) a szinkron közben érkezett tételeket is azonnal elküldi.
- Felhasználó törlésekor a privát ételei és receptjei is törlődnek (korábban tulajdonos nélkül
  mindenki számára láthatóvá váltak volna).
- A service worker CSP-je engedi az Open Food Facts termékképek gyorsítótárazását (`connect-src`).
- A mentésfájlok neve másodpercet is tartalmaz, így az egy percen belüli mentések nem írják felül egymást.

### Biztonság

- A JSON-import mérethatára 30 MB-ról 10 MB-ra csökkent.

[Unreleased]: https://github.com/mykrem/kaloria/compare/v2.1.0...HEAD
[2.1.0]: https://github.com/mykrem/kaloria/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/mykrem/kaloria/compare/v1.5.0...v2.0.0
[1.5.0]: https://github.com/mykrem/kaloria/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/mykrem/kaloria/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/mykrem/kaloria/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/mykrem/kaloria/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/mykrem/kaloria/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/mykrem/kaloria/releases/tag/v1.0.0
