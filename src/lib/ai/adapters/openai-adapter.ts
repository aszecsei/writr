import OpenAI from "openai";
import { match, P } from "ts-pattern";
import { z } from "zod/v4";
import type { CustomReasoningFormat } from "@/db/schemas";
import type { ModelOption } from "../model-list";
import type {
  AiMessage,
  AiToolCall,
  ContentPart,
  FinishReason,
} from "../types";
import {
  extractTextContent,
  generateToolUseId,
  MODEL_LIST_TIMEOUT_MS,
  parseToolArguments,
  REASONING_EFFORT_SCALE,
  toAiUsage,
} from "./helpers";
import type {
  CompletionParams,
  ProviderAdapter,
  TtsParams,
  TtsResult,
} from "./types";

/**
 * Request dialect.
 * - `openrouter` sends OpenRouter's `reasoning` object and `max_tokens` (also
 *   used for Grok and z.ai, unchanged).
 * - `openai` speaks the native Chat Completions API: `max_completion_tokens`,
 *   and `reasoning_effort` for reasoning models only.
 * - `compatible` is the user-configured custom endpoint. It sends only fields
 *   generic OpenAI-compatible servers accept, with `max_tokens` and the
 *   reasoning parameter controlled by the user's settings.
 */
type OpenAiAdapterConfig = {
  baseURL: string;
  defaultHeaders?: Record<string, string>;
} & (
  | { dialect: "openrouter" | "openai" }
  | {
      dialect: "compatible";
      reasoningFormat: CustomReasoningFormat;
      /** Caps `max_tokens`; null omits the field. */
      maxOutputTokens: number | null;
    }
);

type CompatibleConfig = Extract<OpenAiAdapterConfig, { dialect: "compatible" }>;

/**
 * Sent as the bearer token when a custom endpoint has no key. The SDK throws
 * on a blank key, and local servers such as Ollama ignore the header.
 */
const KEYLESS_API_KEY = "not-needed";

/**
 * A `/models` row. The SDK types only OpenAI's fields; OpenRouter adds a
 * display `name`, and other compatible servers may send anything there.
 */
const UpstreamModelSchema = z.object({
  id: z.string().min(1),
  name: z.string().nullish().catch(undefined),
});

function normalizeFinishReason(raw: string | null | undefined): FinishReason {
  return match(raw)
    .with("stop", (): FinishReason => "stop")
    .with("length", (): FinishReason => "length")
    .with("content_filter", (): FinishReason => "content_filter")
    .with("tool_calls", (): FinishReason => "tool_use")
    .with(P.union(null, undefined, ""), (): FinishReason => "stop")
    .otherwise((): FinishReason => "unknown");
}

function isAnthropicModel(model: string): boolean {
  return model.startsWith("anthropic/");
}

/**
 * Extract cache token counts from an OpenAI-compatible usage object.
 *
 * OpenRouter exposes prompt-cache stats two different ways depending on the
 * upstream route:
 *   - `prompt_tokens_details.cached_tokens` — OpenAI-style "cached input"
 *     count (what was *read* from the cache).
 *   - `cache_write_tokens` — top-level field on the OpenRouter response,
 *     mapping to Anthropic's `cache_creation_input_tokens`.
 *
 * Both are optional — non-OpenRouter providers won't return them, and
 * OpenRouter omits them on routes that don't support caching.
 */
function extractCacheUsage(usage: unknown): {
  cacheCreationTokens?: number;
  cacheReadTokens?: number;
} {
  const u = usage as
    | {
        prompt_tokens_details?: { cached_tokens?: number };
        cache_write_tokens?: number;
      }
    | null
    | undefined;
  if (!u) return {};
  return {
    cacheCreationTokens: u.cache_write_tokens,
    cacheReadTokens: u.prompt_tokens_details?.cached_tokens,
  };
}

function isClaude46(model: string): boolean {
  return isAnthropicModel(model) && (/4\.6/.test(model) || /4-6/.test(model));
}

/**
 * OpenAI reasoning models (o-series, GPT-5 family). They accept
 * `reasoning_effort` and reject a non-default `temperature`; every other
 * OpenAI model rejects `reasoning_effort`.
 */
function isOpenAiReasoningModel(model: string): boolean {
  return /^(o\d|gpt-5)/.test(model);
}

/** Clamp the repo's wider effort scale onto `low` / `medium` / `high`. */
function clampReasoningEffort(effort: string): string {
  if (effort === "minimal") return "low";
  if (effort === "xhigh") return "high";
  return effort;
}

/**
 * o-series models accept only `low` / `medium` / `high`; clamp the repo's
 * wider scale onto that range. GPT-5 models take the value as-is.
 */
function toOpenAiReasoningEffort(model: string, effort: string): string {
  return /^o\d/.test(model) ? clampReasoningEffort(effort) : effort;
}

function buildOpenAiSamplingParams(params: CompletionParams): object {
  if (!isOpenAiReasoningModel(params.model)) {
    return { temperature: params.temperature };
  }
  return params.reasoning
    ? {
        reasoning_effort: toOpenAiReasoningEffort(
          params.model,
          params.reasoning.effort,
        ),
      }
    : {};
}

/**
 * A turn cut off by `max_tokens` or a content filter may carry partial tool
 * calls — even one with a complete name and no arguments yet. Its calls are
 * never run, and its finish reason is kept.
 */
function isTruncated(reason: FinishReason): boolean {
  return reason === "length" || reason === "content_filter";
}

function buildOpenRouterReasoningParam(params: CompletionParams): object {
  if (!params.reasoning) return {};
  if (isClaude46(params.model)) {
    // OpenRouter ignores reasoning.effort for Claude 4.6;
    // use verbosity (maps to output_config.effort) instead
    return {
      reasoning: { enabled: true },
      verbosity: REASONING_EFFORT_SCALE[params.reasoning.effort] ?? "medium",
    };
  }
  return { reasoning: params.reasoning };
}

/**
 * The `compatible` dialect's reasoning parameter, in the format the user chose.
 * `reasoning_effort` is clamped to `low` / `medium` / `high`, the values every
 * server that takes the field understands.
 */
function buildCompatibleReasoningParam(
  params: CompletionParams,
  format: CustomReasoningFormat,
): object {
  const reasoning = params.reasoning;
  if (!reasoning || reasoning.effort === "none") return {};
  return match(format)
    .with("none", () => ({}))
    .with("reasoning_effort", () => ({
      reasoning_effort: clampReasoningEffort(reasoning.effort),
    }))
    .with("openrouter", () => buildOpenRouterReasoningParam(params))
    .exhaustive();
}

/**
 * Sampling params for the `compatible` dialect. `max_tokens` is sent only when
 * the user set a cap: the runner asks for more than many local models' context
 * windows, and a server that checks the field against the window rejects the
 * request outright.
 */
function buildCompatibleParams(
  params: CompletionParams,
  config: CompatibleConfig,
): object {
  return {
    temperature: params.temperature,
    ...(config.maxOutputTokens === null
      ? {}
      : { max_tokens: Math.min(params.maxTokens, config.maxOutputTokens) }),
    ...buildCompatibleReasoningParam(params, config.reasoningFormat),
  };
}

function toolCallsToOpenAI(
  toolCalls: AiToolCall[],
): OpenAI.ChatCompletionMessageToolCall[] {
  return toolCalls.map((tc) => ({
    id: tc.id,
    type: "function" as const,
    function: {
      name: tc.name,
      arguments: JSON.stringify(tc.arguments),
    },
  }));
}

/**
 * Convert a single AiMessage to an OpenAI chat-completion message param.
 *
 * For non-Anthropic models, strips `cache_control` from content parts —
 * OpenAI-compatible APIs don't support it and the SDK types may reject it.
 *
 * For Anthropic models routed through OpenRouter, sends history-bound message
 * content (user, tool, assistant-with-tool-calls) as a content-block ARRAY
 * regardless of whether `cache_control` is currently attached. The wire shape
 * must be byte-stable across tool-calling iterations — Anthropic's prompt
 * cache is a prefix-byte match, so a previously-trailing message that flips
 * from array form (iter N, with cache_control) to string form (iter N+1, no
 * cache_control) silently busts the cache. Always-array preserves the prefix.
 * `cache_control` itself is a directive and not part of the cache key, so
 * adding/removing the marker between iterations is safe — but the surrounding
 * structure must stay identical.
 *
 * System messages stay as bare strings: the chat flow never marks the system
 * message with cache_control, so its shape is already stable.
 *
 * The `as unknown as` casts are unavoidable: the OpenAI SDK types model `tool`
 * content as `string` and reject extra fields on text parts, while OpenRouter's
 * Anthropic route accepts the richer shapes — the cast lives here so callers
 * don't have to think about it.
 */
function toOpenAIMessage(
  msg: AiMessage,
  isAnthropic: boolean,
): OpenAI.ChatCompletionMessageParam {
  return match(msg)
    .with({ role: "tool" }, (m): OpenAI.ChatCompletionMessageParam => {
      const { text, cacheControl } = extractTextContent(m.content);
      if (isAnthropic) {
        // Always array-form for Anthropic so wire shape stays stable across
        // iterations. cache_control is added only when present.
        const part: Record<string, unknown> = { type: "text", text };
        if (cacheControl) part.cache_control = cacheControl;
        return {
          role: "tool",
          tool_call_id: m.toolCallId ?? "",
          content: [part],
        } as unknown as OpenAI.ChatCompletionMessageParam;
      }
      return {
        role: "tool",
        tool_call_id: m.toolCallId ?? "",
        content: text,
      };
    })
    .with(
      { role: "assistant", toolCalls: P.nonNullable },
      // Empty toolCalls array falls through to the default branch.
      (m) => m.toolCalls.length > 0,
      (m): OpenAI.ChatCompletionMessageParam => {
        const { text, cacheControl } = extractTextContent(m.content);
        if (isAnthropic) {
          // Always array-form for Anthropic. Empty `text` is allowed — the
          // assistant message can be tool_calls only, with no preamble — but
          // an empty text part is odd shape, so omit `content` in that case
          // to match how Anthropic's SDK natively serializes a tool-call-only
          // turn (content: null).
          const part: Record<string, unknown> = { type: "text", text };
          if (cacheControl) part.cache_control = cacheControl;
          return {
            role: "assistant",
            content: text ? [part] : null,
            tool_calls: toolCallsToOpenAI(m.toolCalls),
          } as unknown as OpenAI.ChatCompletionMessageParam;
        }
        return {
          role: "assistant",
          content: text || null,
          tool_calls: toolCallsToOpenAI(m.toolCalls),
        };
      },
    )
    .otherwise((m): OpenAI.ChatCompletionMessageParam => {
      // System messages stay as plain strings — the chat flow never marks the
      // system message with cache_control, so its shape is already stable.
      // Wrapping system in a content array would change the wire shape and
      // could itself bust the prompt cache, which keys on a byte-stable
      // prefix.
      if (m.role === "system") {
        if (typeof m.content === "string") {
          return { role: "system", content: m.content };
        }
        // Array-form system message (rare): pass parts through verbatim for
        // Anthropic, strip cache_control for non-Anthropic.
        if (isAnthropic) {
          return {
            role: "system",
            content: m.content,
          } as unknown as OpenAI.ChatCompletionMessageParam;
        }
        // System messages only allow text parts; drop any image parts that
        // somehow ended up here (the chat flow never emits them).
        const parts: OpenAI.ChatCompletionContentPartText[] = m.content
          .filter((p): p is typeof p & { type: "text" } => p.type === "text")
          .map((p) => ({ type: "text" as const, text: p.text }));
        return { role: "system", content: parts };
      }

      // User / assistant-without-tool-calls messages.
      if (isAnthropic) {
        // Always array-form for Anthropic so wire shape stays stable across
        // iterations, even when a previously-trailing message no longer
        // carries cache_control.
        const parts: ContentPart[] =
          typeof m.content === "string"
            ? [{ type: "text", text: m.content }]
            : m.content;
        return {
          role: m.role,
          content: parts,
        } as unknown as OpenAI.ChatCompletionMessageParam;
      }
      if (typeof m.content === "string") {
        return {
          role: m.role as "user" | "assistant",
          content: m.content,
        };
      }
      const parts: OpenAI.ChatCompletionContentPart[] = m.content.map((part) =>
        part.type === "text"
          ? { type: "text" as const, text: part.text }
          : {
              type: "image_url" as const,
              image_url: { url: part.image_url.url },
            },
      );
      return {
        role: m.role,
        content: parts,
      } as OpenAI.ChatCompletionMessageParam;
    });
}

function convertMessages(
  messages: AiMessage[],
  isAnthropic: boolean,
): OpenAI.ChatCompletionMessageParam[] {
  return messages.map((msg) => toOpenAIMessage(msg, isAnthropic));
}

function buildToolsParam(
  params: CompletionParams,
  isAnthropic: boolean,
): object {
  if (!params.tools?.length) return {};
  // For Anthropic via OpenRouter, attach cache_control to the LAST tool entry
  // so the entire tools section is cached as a single breakpoint. Tools are
  // stable across iterations — high-leverage cache target. Other providers
  // don't honor cache_control on tools, so leave them alone.
  const lastIdx = params.tools.length - 1;
  return {
    tools: params.tools.map((t, i) => ({
      type: "function" as const,
      function: {
        name: t.id,
        description: t.description,
        parameters: t.parameters,
      },
      ...(isAnthropic && i === lastIdx
        ? { cache_control: { type: "ephemeral" as const } }
        : {}),
    })),
  } as unknown as { tools: OpenAI.ChatCompletionTool[] };
}

export function createOpenAiAdapter(
  config: OpenAiAdapterConfig,
): ProviderAdapter {
  const isCompatible = config.dialect === "compatible";

  // The SDK fills any option left undefined from OPENAI_* env vars. A custom
  // endpoint is a user-chosen host, so it gets explicit values: the placeholder
  // for a blank key, and no organization or project.
  const createClient = (apiKey: string) =>
    new OpenAI({
      apiKey: isCompatible ? apiKey || KEYLESS_API_KEY : apiKey,
      ...(isCompatible ? { organization: null, project: null } : {}),
      baseURL: config.baseURL,
      defaultHeaders: config.defaultHeaders,
    });

  function buildRequestPayload(
    params: CompletionParams,
    stream: boolean,
  ):
    | OpenAI.ChatCompletionCreateParamsNonStreaming
    | OpenAI.ChatCompletionCreateParamsStreaming {
    // The `anthropic/` prefix is OpenRouter's naming. On a custom endpoint the
    // array-form content and cache_control it triggers break generic servers.
    const isAnthropic = !isCompatible && isAnthropicModel(params.model);
    return {
      model: params.model,
      messages: convertMessages(params.messages, isAnthropic),
      ...match(config)
        .with({ dialect: "openai" }, () => ({
          max_completion_tokens: params.maxTokens,
          ...buildOpenAiSamplingParams(params),
        }))
        .with({ dialect: "openrouter" }, () => ({
          temperature: params.temperature,
          max_tokens: params.maxTokens,
          ...buildOpenRouterReasoningParam(params),
        }))
        .with({ dialect: "compatible" }, (c) =>
          buildCompatibleParams(params, c),
        )
        .exhaustive(),
      stream,
      // Ask for usage on streaming responses. Without this, OpenAI-compatible
      // APIs omit the usage object entirely from the stream.
      ...(stream ? { stream_options: { include_usage: true } } : {}),
      ...buildToolsParam(params, isAnthropic),
    };
  }

  async function tts(
    apiKey: string,
    params: TtsParams,
    signal?: AbortSignal,
  ): Promise<TtsResult> {
    const format = params.format ?? "mp3";
    const url = `${config.baseURL.replace(/\/+$/, "")}/audio/speech`;
    const response = await fetch(url, {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...(config.defaultHeaders ?? {}),
      },
      body: JSON.stringify({
        model: params.model,
        input: params.text,
        voice: params.voice,
        response_format: format,
      }),
    });

    if (!response.ok) {
      // Bubble the upstream body up so the route handler can include details.
      const text = await response.text().catch(() => "");
      const error = new Error(
        `TTS request failed (status ${response.status}): ${text || response.statusText}`,
      ) as Error & { status?: number; error?: unknown };
      error.status = response.status;
      try {
        error.error = JSON.parse(text);
      } catch {
        // body wasn't JSON — leave error.error undefined
      }
      throw error;
    }

    // /audio/speech returns raw audio bytes, not a JSON envelope.
    const bytes = new Uint8Array(await response.arrayBuffer());
    const mime = format === "wav" ? "audio/wav" : "audio/mpeg";
    return { audio: new Blob([bytes], { type: mime }) };
  }

  async function listModelsMatching(
    apiKey: string,
    query: Record<string, string> | undefined,
    signal?: AbortSignal,
  ): Promise<ModelOption[]> {
    const models: ModelOption[] = [];
    const page = createClient(apiKey).models.list({
      query,
      signal,
      timeout: MODEL_LIST_TIMEOUT_MS,
      maxRetries: 0,
    });
    for await (const raw of page) {
      const parsed = UpstreamModelSchema.safeParse(raw);
      if (!parsed.success) continue;
      const { id, name } = parsed.data;
      models.push(name ? { id, name } : { id });
    }
    return models;
  }

  return {
    tts,
    listModels: (apiKey, signal) =>
      listModelsMatching(apiKey, undefined, signal),
    // OpenRouter files `/audio/speech` models under the `speech` modality;
    // its `audio` models are chat models that emit audio.
    ...(config.dialect === "openrouter"
      ? {
          listTtsModels: (apiKey: string, signal?: AbortSignal) =>
            listModelsMatching(apiKey, { output_modalities: "speech" }, signal),
        }
      : {}),
    async complete(apiKey, params, signal) {
      const client = createClient(apiKey);

      const response = (await client.chat.completions.create(
        buildRequestPayload(
          params,
          false,
        ) as OpenAI.ChatCompletionCreateParamsNonStreaming,
        { signal },
      )) as OpenAI.ChatCompletion;

      const choice = response.choices[0];
      const message = choice?.message as OpenAI.ChatCompletionMessage & {
        reasoning?: string;
        reasoning_content?: string;
      };

      const upstreamReason = normalizeFinishReason(choice?.finish_reason);
      const toolCalls: AiToolCall[] = [];
      const rawToolCalls = isTruncated(upstreamReason)
        ? []
        : (message?.tool_calls ?? []);
      for (const tc of rawToolCalls) {
        if (tc.type !== "function" || !("function" in tc)) continue;
        const args = parseToolArguments(
          tc.function.name,
          tc.function.arguments,
        );
        if (!args) continue;
        toolCalls.push({
          id: generateToolUseId(),
          name: tc.function.name,
          arguments: args,
        });
      }
      const hasToolCalls = toolCalls.length > 0;

      return {
        content: message?.content ?? "",
        reasoning:
          message?.reasoning ??
          (isCompatible ? message?.reasoning_content : undefined),
        model: response.model,
        usage: response.usage
          ? toAiUsage({
              promptTokens: response.usage.prompt_tokens,
              completionTokens: response.usage.completion_tokens ?? 0,
              totalTokens: response.usage.total_tokens,
              ...extractCacheUsage(response.usage),
            })
          : undefined,
        // Some routes report `stop` on a turn that ended in tool calls; the
        // runner only loops on `tool_use`.
        finishReason: hasToolCalls ? "tool_use" : upstreamReason,
        toolCalls: hasToolCalls ? toolCalls : undefined,
      };
    },

    async *stream(apiKey, params, signal) {
      const client = createClient(apiKey);

      const stream = await client.chat.completions.create(
        buildRequestPayload(
          params,
          true,
        ) as OpenAI.ChatCompletionCreateParamsStreaming,
        { signal },
      );

      // Accumulate tool calls across streaming chunks (keyed by upstream
      // index). Ids are minted at emit time, not tracked here.
      const toolCallAccumulator = new Map<
        number,
        { name: string; args: string }
      >();

      // Capture the finish reason and emit tool_use/stop ONCE at end of stream.
      // OpenRouter (notably the Azure-via-Anthropic route) sometimes emits the
      // finalization chunk twice; emitting per-chunk would duplicate tool_use
      // payloads downstream.
      let finalFinishReason: string | null = null;
      // Captured from the final chunk when `stream_options.include_usage` is
      // honored upstream. May remain null if a provider strips it.
      let finalUsage: OpenAI.CompletionUsage | null = null;

      for await (const chunk of stream) {
        if (chunk.usage) {
          finalUsage = chunk.usage;
        }
        const choice = chunk.choices[0];
        const delta = choice?.delta as
          | (OpenAI.ChatCompletionChunk.Choice.Delta & {
              reasoning?: string;
              reasoning_details?: { text?: string }[];
              reasoning_content?: string;
            })
          | undefined;

        if (delta) {
          // Reasoning tokens (OpenRouter extension)
          if (Array.isArray(delta.reasoning_details)) {
            for (const detail of delta.reasoning_details) {
              if (detail?.text) {
                yield { type: "reasoning" as const, text: detail.text };
              }
            }
          } else if (delta.reasoning) {
            yield { type: "reasoning" as const, text: delta.reasoning };
          } else if (isCompatible && delta.reasoning_content) {
            // DeepSeek-style servers stream reasoning here.
            yield { type: "reasoning" as const, text: delta.reasoning_content };
          }

          if (delta.content) {
            yield { type: "content" as const, text: delta.content };
          }

          // Accumulate tool call deltas keyed by index. Some providers
          // (notably OpenRouter relaying Anthropic) split the name across
          // chunks rather than putting it on the first delta — fill it in
          // opportunistically. The upstream id is discarded; we mint our own
          // at emit time so it can never be empty or collide.
          if (delta.tool_calls) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index;
              const existing = toolCallAccumulator.get(idx);
              if (existing) {
                if (!existing.name && tc.function?.name) {
                  existing.name = tc.function.name;
                }
                existing.args += tc.function?.arguments ?? "";
              } else {
                toolCallAccumulator.set(idx, {
                  name: tc.function?.name ?? "",
                  args: tc.function?.arguments ?? "",
                });
              }
            }
          }
        }

        if (choice?.finish_reason && !finalFinishReason) {
          finalFinishReason = choice.finish_reason;
        }
      }

      // Emit accumulated calls whether the route reported `tool_calls`,
      // `stop`, or nothing at all — but never from a truncated turn.
      const upstreamReason = normalizeFinishReason(finalFinishReason);
      const pendingCalls = isTruncated(upstreamReason)
        ? []
        : [...toolCallAccumulator.entries()].sort((a, b) => a[0] - b[0]);
      let emittedToolCall = false;
      for (const [, tc] of pendingCalls) {
        const input = parseToolArguments(tc.name, tc.args);
        if (!input) continue;
        emittedToolCall = true;
        yield {
          type: "tool_use" as const,
          id: generateToolUseId(),
          name: tc.name,
          input,
        };
      }

      if (finalFinishReason || emittedToolCall) {
        yield {
          type: "stop" as const,
          finishReason: emittedToolCall ? "tool_use" : upstreamReason,
          ...(finalUsage
            ? {
                usage: toAiUsage({
                  promptTokens: finalUsage.prompt_tokens,
                  completionTokens: finalUsage.completion_tokens ?? 0,
                  totalTokens: finalUsage.total_tokens,
                  ...extractCacheUsage(finalUsage),
                }),
              }
            : {}),
        };
      }
    },
  };
}
