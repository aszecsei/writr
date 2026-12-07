import {
  type AiProvider,
  type AppSettings,
  CustomBaseUrlSchema,
  type CustomReasoningFormat,
  type ReasoningEffort,
} from "@/db/schemas";
import type { AiSettings } from "./types";

export interface ProviderConfig {
  id: AiProvider;
  label: string;
  defaultModel: string;
  apiKeyPrefix: string;
}

export const PROVIDERS: Record<AiProvider, ProviderConfig> = {
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    defaultModel: "openai/gpt-4o",
    apiKeyPrefix: "sk-or-...",
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    defaultModel: "claude-sonnet-4-5-20250929",
    apiKeyPrefix: "sk-ant-...",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    defaultModel: "gpt-4o",
    apiKeyPrefix: "sk-...",
  },
  grok: {
    id: "grok",
    label: "Grok (xAI)",
    defaultModel: "grok-3",
    apiKeyPrefix: "xai-...",
  },
  zai: {
    id: "zai",
    label: "z.ai (Zhipu AI)",
    defaultModel: "glm-4.7",
    apiKeyPrefix: "",
  },
  google: {
    id: "google",
    label: "Google AI Studio",
    defaultModel: "gemini-2.5-flash",
    apiKeyPrefix: "AIza...",
  },
  vertex: {
    id: "vertex",
    label: "Vertex AI",
    defaultModel: "gemini-2.5-flash",
    apiKeyPrefix: "project-id:location",
  },
  custom: {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    defaultModel: "",
    apiKeyPrefix: "Optional",
  },
};

/** Provider select-field options, derived from {@link PROVIDERS}. */
export const PROVIDER_OPTIONS: { value: AiProvider; label: string }[] =
  Object.values(PROVIDERS).map((p) => ({ value: p.id, label: p.label }));

export const REASONING_EFFORT_OPTIONS: {
  value: ReasoningEffort;
  label: string;
}[] = [
  { value: "xhigh", label: "Extra High" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
  { value: "minimal", label: "Minimal" },
  { value: "none", label: "None" },
];

export const CUSTOM_REASONING_FORMAT_OPTIONS: {
  value: CustomReasoningFormat;
  label: string;
}[] = [
  { value: "none", label: "Don't send" },
  { value: "reasoning_effort", label: "reasoning_effort (OpenAI-style)" },
  { value: "openrouter", label: "reasoning object (OpenRouter-style)" },
];

/**
 * The provider, key, model, and (for `custom`) endpoint settings a request to
 * `provider` needs. Defaults to the active provider and its preferred model.
 */
export function resolveConnection(
  settings: AppSettings,
  provider: AiProvider = settings.aiProvider,
  model: string = settings.providerModels[provider],
): AiSettings {
  return {
    provider,
    model,
    apiKey: settings.providerApiKeys[provider],
    ...(provider === "custom"
      ? { customProvider: settings.customProvider }
      : {}),
  };
}

/**
 * Why `conn` can't reach its provider at all, as a user-facing message, or
 * null when it can. Custom endpoints need a valid http(s) base URL but no key;
 * every other provider needs a key. Listing models needs only this much.
 */
export function getEndpointError(
  conn: Omit<AiSettings, "model">,
): string | null {
  if (conn.provider !== "custom") {
    return conn.apiKey
      ? null
      : `No API key configured. Add your ${PROVIDERS[conn.provider].label} API key in App Settings.`;
  }
  const baseUrl = conn.customProvider?.baseUrl ?? "";
  if (!baseUrl) {
    return "No base URL configured. Add the Custom provider's base URL in App Settings.";
  }
  if (!CustomBaseUrlSchema.safeParse(baseUrl).success) {
    return `The Custom provider's base URL "${baseUrl}" is not a valid http(s) URL.`;
  }
  return null;
}

/**
 * Why `conn` can't be sent yet, as a user-facing message, or null when it can:
 * {@link getEndpointError}, plus a model for Custom, which has no default.
 */
export function getConnectionError(conn: AiSettings): string | null {
  const endpointError = getEndpointError(conn);
  if (endpointError) return endpointError;
  if (conn.provider === "custom" && !conn.model) {
    return "No model configured. Add a model for the Custom provider in App Settings.";
  }
  return null;
}

export function getDefaultProviderModels(): Record<AiProvider, string> {
  return Object.fromEntries(
    Object.values(PROVIDERS).map((p) => [p.id, p.defaultModel]),
  ) as Record<AiProvider, string>;
}

/** A `Record<AiProvider, string>` with every provider mapped to `""`. */
function emptyProviderRecord(): Record<AiProvider, string> {
  return Object.fromEntries(
    Object.values(PROVIDERS).map((p) => [p.id, ""]),
  ) as Record<AiProvider, string>;
}

/**
 * Empty defaults for TTS model/voice records. The Read Aloud button stays
 * hidden until the user fills these in for a TTS-capable provider
 * (OpenRouter today).
 */
export function getDefaultProviderTtsModels(): Record<AiProvider, string> {
  return emptyProviderRecord();
}

export function getDefaultProviderTtsVoices(): Record<AiProvider, string> {
  return emptyProviderRecord();
}
