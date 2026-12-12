-- minden tétel közös: a szerver minden felhasználója látja (a receptek saját sora privát marad)
UPDATE "foods" SET "shared" = true WHERE "shared" = false AND "source" <> 'recipe';--> statement-breakpoint
-- a külső keresések (OFF/USDA) gyorsítótárazott, nem ellenőrzött tételei nem maradnak az adatbázisban
-- (a naplóbejegyzések tápérték-pillanatképe megmarad; a receptben használtak maradnak)
DELETE FROM "foods"
WHERE "verified" = false
  AND "source" IN ('off', 'usda')
  AND "id" NOT IN (SELECT "food_id" FROM "recipe_items");
