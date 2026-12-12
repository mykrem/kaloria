import { ShieldCheck } from 'lucide-react';
import { SOURCE_LABELS, type FoodDto } from '@kaloria/shared';
import { Button, Sheet } from './ui';
import { MacroLine } from './food';
import { num } from '../lib/format';

/**
 * Külső adatbázisból (Open Food Facts, USDA) jött tétel: a tápértéket ellenőrizni kell, mielőtt a saját
 * adatbázisba kerül. Az „Ellenőrzés” egy szerkesztő nézetet nyit (címkebeolvasással).
 */
export function VerifyPrompt({
  food,
  onVerify,
  onSkip,
  onClose,
  skipLabel = 'Használat ellenőrzés nélkül',
}: {
  food: FoodDto | null;
  onVerify: (f: FoodDto) => void;
  /** hiányában csak az ellenőrzés választható (pl. recept összetevőjénél) */
  onSkip?: (f: FoodDto) => void;
  onClose: () => void;
  skipLabel?: string;
}) {
  return (
    <Sheet
      open={!!food}
      onClose={onClose}
      title="Ellenőrizd a tápértékeket"
      footer={
        food && (
          <div className="space-y-2">
            <Button block size="lg" icon={<ShieldCheck className="h-5 w-5" />} onClick={() => onVerify(food)}>
              Ellenőrzés és mentés
            </Button>
            {onSkip && (
              <Button block variant="ghost" onClick={() => onSkip(food)}>
                {skipLabel}
              </Button>
            )}
          </div>
        )
      }
    >
      {food && (
        <div className="space-y-4" data-testid="verify-prompt">
          <p className="text-sm text-muted">
            A(z) <strong className="text-ink">{food.name}</strong> adatai külső adatbázisból (
            {SOURCE_LABELS[food.source].title}) származnak, és hibásak lehetnek. Vesd össze a csomagolás
            címkéjével – akár be is olvashatod –, és mentés után ellenőrzött tételként a közös adatbázisba
            kerül. Ellenőrzés nélkül csak a naplóba kerül, az adatbázisba nem.
          </p>
          <div className="rounded-2xl bg-surface p-3 text-sm">
            <p className="font-medium">
              {num(food.kcal)} kcal <span className="font-normal text-muted">/ 100 {food.basis}</span>
            </p>
            <MacroLine n={food} kcal={false} />
          </div>
        </div>
      )}
    </Sheet>
  );
}
