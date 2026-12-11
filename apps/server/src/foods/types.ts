import type { FoodSource, Nutrients } from '@kaloria/shared';

/** Külső forrásból normalizált élelmiszer, mielőtt a helyi gyorsítótárba kerül. */
export interface ExternalFood extends Nutrients {
  source: FoodSource;
  externalId: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  basis: 'g' | 'ml';
  confidence: number;
  servingSize: number | null;
  servingLabel: string | null;
  ingredients: string | null;
  allergens: string | null;
  imageUrl: string | null;
  lang: string | null;
  /** magyar termék (szűrőhöz) */
  hu: boolean;
}
