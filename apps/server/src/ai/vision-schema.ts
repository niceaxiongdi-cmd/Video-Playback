import { z } from 'zod';

export const frameObservation = z.object({
  description: z.string().trim().min(1).max(1200),
  ocr: z.array(z.object({ text: z.string().trim().min(1).max(500), uncertain: z.boolean() })).max(24),
  uncertain: z.boolean(),
});
export const visualAnswer = z.object({ answer: z.string().trim().min(1).max(2000),
  frameIds: z.array(z.string().min(1).max(40)).min(1).max(2), uncertain: z.boolean() });
export type VisualImage = { id: string; timeMs: number; image: Buffer };
export const visualIndex = z.object({ version: z.literal(1), analysisId: z.string().regex(/^[a-f0-9]{64}$/),
  durationMs: z.number().int().positive(), sceneDetection: z.enum(['available', 'unavailable']),
  sampled: z.literal(true), generatedAt: z.string().datetime(),
  frames: z.array(frameObservation.extend({ id: z.string().regex(/^f\d{3}$/), timeMs: z.number().int().nonnegative(),
    requestedMs: z.number().int().nonnegative(), reason: z.enum(['coverage', 'scene']) })).min(1).max(12),
});
export type VisualIndex = z.infer<typeof visualIndex>;
