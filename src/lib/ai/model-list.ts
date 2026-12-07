import { z } from "zod/v4";

/** Which models to list: chat models, or OpenRouter's text-to-speech models. */
export const ModelListKindSchema = z.enum(["chat", "tts"]);
export type ModelListKind = z.infer<typeof ModelListKindSchema>;

/** One upstream model: the exact ID requests send, plus a display name when the provider has one. */
const ModelOptionSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
});
export type ModelOption = z.infer<typeof ModelOptionSchema>;

/** The `/api/ai` reply to a `models` request. */
export const ModelListResponseSchema = z.object({
  models: z.array(ModelOptionSchema),
});
