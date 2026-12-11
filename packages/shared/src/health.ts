import { z } from 'zod';

export const HealthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  version: z.string(),
  uptimeSec: z.number(),
  db: z.boolean(),
  ai: z.boolean(),
});
export type Health = z.infer<typeof HealthSchema>;
