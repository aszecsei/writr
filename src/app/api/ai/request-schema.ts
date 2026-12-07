import { z } from "zod/v4";
import {
  type AiProvider,
  AiProviderEnum,
  CustomBaseUrlSchema,
  type CustomProviderSettings,
  CustomProviderSettingsSchema,
} from "@/db/schemas";
import { ModelListKindSchema } from "@/lib/ai/model-list";
import { ThinkingBlockSchema } from "@/lib/ai/thinking";
import type {
  ToolDefinitionForModel,
  ToolParameterProperty,
  ToolParametersSchema as ToolParametersType,
} from "@/lib/ai/tool-calling";

const TextPartSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
  cache_control: z.object({ type: z.literal("ephemeral") }).optional(),
});

const ImageUrlPartSchema = z.object({
  type: z.literal("image_url"),
  image_url: z.object({ url: z.string() }),
});

const ContentPartSchema = z.union([TextPartSchema, ImageUrlPartSchema]);

const ToolCallSchema = z.object({
  id: z.string(),
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()),
  thoughtSignature: z.string().optional(),
});

const ToolParameterPropertySchema: z.ZodType<ToolParameterProperty> = z.lazy(
  () =>
    z.object({
      type: z.string(),
      description: z.string().optional(),
      enum: z.array(z.string()).optional(),
      items: ToolParameterPropertySchema.optional(),
      properties: z.record(z.string(), ToolParameterPropertySchema).optional(),
      required: z.array(z.string()).optional(),
    }),
);

const ToolParametersSchema: z.ZodType<ToolParametersType> = z.object({
  type: z.literal("object"),
  properties: z.record(z.string(), ToolParameterPropertySchema),
  required: z.array(z.string()).optional(),
});

const ToolDefinitionSchema: z.ZodType<ToolDefinitionForModel> = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  parameters: ToolParametersSchema,
});

/** The stored settings with the base URL held to http(s) at request time. */
const CustomProviderRequestSchema = CustomProviderSettingsSchema.extend({
  baseUrl: CustomBaseUrlSchema,
});

/**
 * Custom needs endpoint settings but no key; every other provider needs a key.
 * Shared by every action that reaches a provider's chat endpoint.
 */
function requireCredentials(
  req: {
    provider: AiProvider;
    apiKey: string;
    customProvider?: CustomProviderSettings;
  },
  ctx: z.RefinementCtx,
) {
  if (req.provider === "custom") {
    if (!req.customProvider) {
      ctx.addIssue({
        code: "custom",
        path: ["customProvider"],
        message: "The custom provider needs a base URL.",
      });
    }
  } else if (!req.apiKey) {
    ctx.addIssue({
      code: "custom",
      path: ["apiKey"],
      message: `An API key is required for provider "${req.provider}".`,
    });
  }
}

export const ChatRequestSchema = z
  .object({
    action: z.literal("chat"),
    // Required for every provider except `custom`; see the refinement below.
    apiKey: z.string(),
    model: z.string().min(1),
    provider: AiProviderEnum.default("openrouter"),
    customProvider: CustomProviderRequestSchema.optional(),
    messages: z.array(
      z.object({
        role: z.enum(["system", "user", "assistant", "tool"]),
        content: z.union([z.string(), z.array(ContentPartSchema)]),
        toolCalls: z.array(ToolCallSchema).optional(),
        toolCallId: z.string().optional(),
        thinkingBlocks: z.array(ThinkingBlockSchema).optional(),
      }),
    ),
    temperature: z.number().min(0).max(2).optional(),
    max_tokens: z.number().int().positive().optional(),
    stream: z.boolean().optional(),
    reasoning: z
      .object({
        effort: z.enum(["xhigh", "high", "medium", "low", "minimal", "none"]),
      })
      .optional(),
    tools: z.array(ToolDefinitionSchema).optional(),
  })
  .superRefine(requireCredentials);

export const TtsRequestSchema = z.object({
  action: z.literal("tts"),
  apiKey: z.string().min(1),
  provider: AiProviderEnum,
  model: z.string().min(1),
  voice: z.string().min(1),
  // Hard cap to keep individual requests well within OpenRouter's input
  // limits. The client chunker should keep these to ~4000.
  text: z.string().min(1).max(8000),
  format: z.enum(["mp3", "wav"]).optional(),
});

const ModelsRequestSchema = z
  .object({
    action: z.literal("models"),
    // Required for every provider except `custom`; see the refinement below.
    apiKey: z.string(),
    provider: AiProviderEnum,
    kind: ModelListKindSchema.default("chat"),
    customProvider: CustomProviderRequestSchema.optional(),
  })
  .superRefine(requireCredentials);

export const AiRequestSchema = z.discriminatedUnion("action", [
  ChatRequestSchema,
  TtsRequestSchema,
  ModelsRequestSchema,
]);

export {
  ToolDefinitionSchema,
  ToolParameterPropertySchema,
  ToolParametersSchema,
};
