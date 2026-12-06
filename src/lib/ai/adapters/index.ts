import type { AiProvider, CustomProviderSettings } from "@/db/schemas";
import { createAnthropicAdapter } from "./anthropic-adapter";
import { createGoogleAdapter } from "./google-adapter";
import { createOpenAiAdapter } from "./openai-adapter";
import type { ProviderAdapter } from "./types";

export type { CompletionParams, ProviderAdapter } from "./types";

/**
 * Live provider adapters for the fixed-endpoint providers. Imports the
 * upstream SDKs (Anthropic/OpenAI/Google), which pull in Node-only modules —
 * keep this OUT of any `"use client"` import graph. Only the `/api/ai` route
 * should import it. Provider metadata for the UI lives in `providers.ts`,
 * which is client-safe. The `custom` provider's endpoint comes with each
 * request, so its adapter is built by {@link resolveChatAdapter} instead.
 */
export const PROVIDER_ADAPTERS: Record<
  Exclude<AiProvider, "custom">,
  ProviderAdapter
> = {
  openrouter: createOpenAiAdapter({
    baseURL: "https://openrouter.ai/api/v1",
    dialect: "openrouter",
    defaultHeaders: {
      "HTTP-Referer": "https://writr.app",
      "X-Title": "writr",
    },
  }),
  anthropic: createAnthropicAdapter(),
  openai: createOpenAiAdapter({
    baseURL: "https://api.openai.com/v1",
    dialect: "openai",
  }),
  grok: createOpenAiAdapter({
    baseURL: "https://api.x.ai/v1",
    dialect: "openrouter",
  }),
  zai: createOpenAiAdapter({
    baseURL: "https://api.z.ai/api/paas/v4",
    dialect: "openrouter",
  }),
  google: createGoogleAdapter({ mode: "api-key" }),
  vertex: createGoogleAdapter({ mode: "vertex" }),
};

/**
 * The chat adapter for one request: the fixed adapter, or for `custom` one
 * built against the request's own endpoint. Null when `custom` arrives without
 * endpoint settings.
 */
export function resolveChatAdapter(
  provider: AiProvider,
  customProvider: CustomProviderSettings | undefined,
): ProviderAdapter | null {
  if (provider !== "custom") return PROVIDER_ADAPTERS[provider];
  if (!customProvider) return null;
  return createOpenAiAdapter({
    baseURL: customProvider.baseUrl,
    dialect: "compatible",
    reasoningFormat: customProvider.reasoningFormat,
    maxOutputTokens: customProvider.maxOutputTokens,
  });
}
