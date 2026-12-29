# AI integration

`src/lib/ai/` holds everything for talking to LLMs. The Next.js route `/api/ai` is a thin proxy; all message construction, tool dispatch, and streaming logic is on the client.

## Providers and adapters

`src/lib/ai/providers.ts` enumerates supported providers. Provider-specific request/response shaping lives in `src/lib/ai/adapters/`:

- `anthropic-adapter.ts` — Anthropic Messages API.
- `openai-adapter.ts` — OpenAI Chat/Responses.
- `google-adapter.ts` — Google Gemini.
- `helpers.ts` — shared adapter utilities: `extractTextContent`, `parseBase64ImageDataUrl`, `generateToolUseId` (every adapter mints its own tool-call ids through this, including Google), `REASONING_EFFORT_SCALE` (the reasoning-effort-to-coarser-scale map Anthropic's `output_config.effort` and OpenRouter's Claude-4.6 `verbosity` workaround both use), and `toAiUsage()` (builds the `AiUsage` object each adapter would otherwise assemble by hand in both `complete()` and `stream()`).
- `types.ts` — `CompletionParams` / `ProviderAdapter` shared types. Besides `complete` / `stream`, an adapter may offer `tts`, `listModels` and `listTtsModels` (see Model lists below).
- `index.ts` — exports the three adapter factories, `PROVIDER_ADAPTERS` (the live adapter for each fixed-endpoint provider), and `resolveChatAdapter(provider, customProvider)`, which the route dispatches chat requests through. Pulls in the provider SDKs (Node-only) — never import it from `"use client"` code; only `/api/ai/route.ts` should.

Each adapter normalizes streaming into a single internal event format so the rest of the codebase doesn't branch on provider.

Protocol rules every adapter follows:

- **`tool_use` finish reason.** When a turn yields any tool call, the final `stop` chunk and `complete()` report `finishReason: "tool_use"`, whatever the upstream said. Gemini always says `STOP`, and some OpenAI-compatible routes say `stop` or nothing. The runner only loops on `tool_use`. One exception: the OpenAI adapter never emits calls from a turn that ended in `length` or `content_filter`, and keeps that reason.
- **Parallel tool results.** Consecutive `role: "tool"` messages become ONE user turn: one Anthropic `user` message with several `tool_result` blocks, or one Gemini `user` turn with several `functionResponse` parts. Each block keeps its own `cache_control`.
- **Malformed tool arguments.** Streamed or returned argument JSON goes through `parseToolArguments` (`helpers.ts`). A call whose arguments aren't a JSON object, usually one cut off by `max_tokens`, is dropped with a warning. It is never run on fabricated input, and since it never enters history it can't orphan a tool_use id.
- **Thinking replay.** Anthropic thinking and redacted-thinking blocks stream out as `thinking_block` chunks (with their accumulated `signature_delta`) and come back on `AiMessage.thinkingBlocks` (schema: `src/lib/ai/thinking.ts`). They live only in the accessor's per-run buffer and are not saved on `ChatMessage`, because only the current tool loop needs them. The adapter puts them first on the assistant turn, and only when thinking is enabled. Gemini's per-call `thoughtSignature` round-trips the same way on `AiToolCall`.
- **Anthropic thinking budget.** `budget_tokens` is shrunk to fit under `max_tokens` (minus a 1024-token reply reserve) rather than `max_tokens` being raised past the model's output cap.
- **OpenAI dialects.** `createOpenAiAdapter({ dialect })`:
  - `"openrouter"` (OpenRouter, Grok, z.ai) sends `max_tokens` and OpenRouter's `reasoning` object.
  - `"openai"` (direct OpenAI) sends `max_completion_tokens`. For reasoning models (`o*`, `gpt-5*`) it also sends `reasoning_effort` and no `temperature`. On `o*` models, `minimal` is clamped to `low` and `xhigh` to `high`; for other models it sends `temperature` and no reasoning params.
  - `"compatible"` (the Custom provider) is described below.

## Model lists

The model ID fields (Settings → AI → Preferred Model and TTS Model, and the agent editor's Model Override) are `ModelPicker`s (`src/components/ai/ModelPicker.tsx`). They suggest the provider's models but accept any typed ID.

- **Wire.** `fetchModelOptions()` (`client.ts`) posts `{ action: "models", kind, provider, apiKey, customProvider? }` to `/api/ai`. Shapes are in `model-list.ts`. The route calls the adapter's `listModels` (chat) or `listTtsModels` (`kind: "tts"`), and answers 400 when the adapter has neither. It returns `{ models: { id, name? }[] }` sorted by `id`.
- **Readiness.** `getEndpointError()` (`providers.ts`) is `getConnectionError()` without the Custom model check, since the model is what is being picked.
- **Fetching.** `useModelOptions()` (`src/hooks/ai/`) fetches only while a picker's list is open, so typing in the key field doesn't fetch. Each provider, kind, key and base URL is fetched once per page load. Failures aren't cached, so Retry and reopening ask again. The settings dialog lists with the unsaved draft key and URL; the agent editor uses the saved key of the override provider.
- **Per provider.** Every call has a 15-second timeout (`MODEL_LIST_TIMEOUT_MS`) and no SDK retries; the picker's Retry button asks again.
  - OpenAI-compatible (OpenRouter, OpenAI, Grok, z.ai, Custom): `GET /models` through the SDK client, so Custom keeps its keyless placeholder. Rows are read with Zod; OpenRouter's `name` becomes the label. OpenAI's list has no capability data and is shown unfiltered.
  - OpenRouter TTS: `output_modalities=speech`. OpenRouter files `/audio/speech` models as `speech`; its `audio` models are chat models.
  - Anthropic: all pages, minus `lifecycle: "retired"` models, read with Zod because the installed SDK predates the field.
  - Google and Vertex: base models whose `supportedActions` include `generateContent`, or that report none (Vertex). The `models/` resource prefix is stripped to the ID chat sends.

## Custom provider

The `custom` provider talks to any OpenAI-compatible endpoint the user configures, such as a local model server, a proxy, or a hosted service. There is one Custom endpoint. Its API key and model live in `providerApiKeys.custom` / `providerModels.custom` like every other provider. Its base URL, reasoning format and output cap live in `AppSettings.customProvider` (`CustomProviderSettingsSchema`).

- **Wire.** `resolveConnection()` (`providers.ts`) attaches `customProvider` to the connection only for `custom`, and the runner and one-shot helpers send it in the request body. The route checks the base URL against `CustomBaseUrlSchema` (`http(s)` only, `localhost` and IPs allowed) and builds a `"compatible"` adapter for that one request.
- **Readiness.** `getConnectionError()` is the single "can this be sent?" check every caller uses. Custom needs a valid base URL and a model, but no key; every other provider needs a key.
- **What the `compatible` dialect sends.** `model`, `messages`, `temperature`, `tools`, `stream_options.include_usage` when streaming, and:
  - `max_tokens` only when `maxOutputTokens` is set, as the smaller of it and the request's own cap. The runner asks for 24k tokens, and a server that checks `max_tokens` against a smaller context window rejects the request.
  - The reasoning parameter in the user's `reasoningFormat`: nothing (`none`), `reasoning_effort` clamped to `low`/`medium`/`high`, or OpenRouter's `reasoning` object. Effort `none` never sends one.
- **No `anthropic/` sniffing.** Message content stays in plain string form and tools carry no `cache_control`, whatever the model is named.
- **Reasoning text.** Reasoning is also read from `reasoning_content`, the field DeepSeek-style servers use. Only the `compatible` dialect does this.
- **Credentials.** A blank key is sent as the placeholder bearer `not-needed`, because the SDK throws on a blank key. `organization` and `project` are set to `null`, so the SDK's `OPENAI_*` env fallbacks never reach the user-chosen host.
- **No TTS.** The route answers a Custom TTS request with "TTS not supported".

## Errors while streaming

The route pulls the first chunk before it opens the SSE response, so an early upstream failure is a JSON error with its HTTP status. A later failure is sent as a final `{ type: "error", message }` event (`AiStreamEvent` in `types.ts`). The runner keeps the partial assistant message with `error` set, and `MessageList` shows the error at the bottom of that message. The list-level error banner covers runs that failed with no partial message.

## Client (`client.ts`)

Single entry point for sending an AI request. Features:

- Streams events through an async generator (`streamAi()`).
- Handles tool-call rounds: model emits a tool call → client dispatches via the tool registry → result is fed back to the model → loop.
- Caches prompt context where the provider supports it.
- `describeImage` and `summarizeChapter` are one-shot, non-streaming helpers that bypass the agent runner entirely; both go through the shared `postChat(body, signal)`, which does the `/api/ai` POST and upstream-error extraction once.

## Prompts (`prompts.ts`)

Builds system prompts that include the relevant slice of the story bible: characters, locations, style guide entries, and outline-grid context for the active scene. Tested in `prompts.test.ts`.

## Tool calling (`src/lib/ai/tool-calling/`)

Tools are registered in a central registry (`tool-calling/tools.ts`) and dispatched from the AI client. Each tool validates its arguments with Zod and returns a structured payload the model can ingest.

A tool's `parameters` — the JSON Schema sent to the model — is derived from its Zod `inputSchema` rather than hand-written: `defineTool()` (in `tool-calling/types.ts`) calls `zodToToolParameters()` whenever a tool omits `parameters`, which runs `z.toJSONSchema()` and reduces the result to the `ToolParametersSchema` subset the API route and adapters expect (no `$schema`, `additionalProperties`, `minLength`, etc.). A tool built on `z.discriminatedUnion()` (the outline-grid tools) gets its branches flattened into one object schema — a property is required only when every branch requires it, and enum-valued discriminant fields union their literal values across branches. Put a field's description on `.describe()` in the Zod schema, not in a separate `parameters` block.

Tools (`tool-calling/tools/`):

- `registry.ts` — the consolidated `list` / `get` read tools spanning all bible categories, plus per-agent category scoping.
- `chapters.ts` — chapter CRUD and content reads (`read_chapter`, `read_chapter_range`, `search_chapter`, `get_chapter_structure`, `search_chapters`).
- `characters.ts` — character CRUD.
- `locations.ts` — location CRUD.
- `timeline.ts` — timeline event CRUD.
- `worldbuilding.ts` — worldbuilding doc CRUD + move.
- `scenes.ts` — scene metadata read/write.
- `scratchpad.ts` — `read_scratchpad` (list, or read one doc by id) / `write_scratchpad` (create, replace, or append) / `delete_scratchpad` (children are promoted) for the binder's Scratchpad section. Every tool resolves its target through one guard that rejects manuscript rows, separators, and other projects' rows. Writes go through `setChapterContent`, so AI-written words don't record a writing session, and they reseed the open editor via `reseedIfActive` (`src/lib/editor/reseed-if-active.ts`). `read_scratchpad` is in the shared chat read baseline; write/delete are opt-in via the agent tool picker.
- `outline.ts` — outline grid column/row/cell management.
- `proposedEdits.ts` — `propose_edit`, staging a developmental edit for the user to apply.
- `comments.ts` — `add_comment` / `reply_to_comment` for Beta Reader (auto-execute, persona-attributed inline editor comments).
- `delegate.ts` — `delegate`, running a named sub-agent to completion.
- `presentChoice.ts` — `present_choice`, pausing to ask the user to pick an option.
- `search.ts` — project-wide full-text search.
- `edit-locator.ts` — shared anchor-locating logic for `propose_edit` / `add_comment`.
- `helpers.ts` — shared validation/formatting.

## Serialization (`serialize.ts`)

Serializes style guide entries, guardrail entries, and the outline grid to the XML blocks `prompts.ts` embeds in the system context.

## Chat panel (`src/components/ai/AiPanel.tsx`, `src/hooks/ai/`)

`AiPanel` is composition only: layout, `MessageList`, `PromptInput`, and wiring between them. The supporting logic lives in `src/hooks/ai/`:

- `useDelegationHost` — builds the `DelegationHost` a chat agent's `agentContext.delegation` uses so its `delegate` and `present_choice` tool calls can run named sub-agents and bubble user prompts to the panel.
- `usePendingGates` — the `PendingGatesBar` state: `pushGate` (used both by `useDelegationHost` and directly for the nested-accessor's tool approval) and `resolveGate`/`resetGates`.
- `useModelOptions` — a `ModelPicker`'s model list: fetches while enabled, caches per provider/kind/key/base URL, and reports `unavailable` / `loading` / `ready` / `error` with a `retry` (see Model lists).
- `useAgentRun` — one run's loading/error/elapsed-time state, the abort controller, and the per-tool approval gate (`awaitToolApproval`/`resolveToolApproval`) that drives the inline Approve/Deny buttons on a pending tool call in `MessageList`.

## Conventions

- New AI features should add a tool in `tool-calling/tools/` rather than embedding logic in prompts. The tool registry is the seam.
- Use `streamAi()` so the UI can render incremental tokens; don't await full responses.
- When changing prompt structure, update both the snapshot in `prompts.test.ts` and any agent system prompts in `src/lib/ai/agents/builtins/`.
