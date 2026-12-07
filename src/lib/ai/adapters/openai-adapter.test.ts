import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolDefinitionForModel } from "../tool-calling";
import type { AiMessage } from "../types";
import type { CompletionParams } from "./types";

// Mock the openai module
const mockCreate = vi.fn();
const mockConstructor = vi.fn();
const mockModelsList = vi.fn();

vi.mock("openai", () => {
  class MockOpenAI {
    chat = { completions: { create: mockCreate } };
    models = { list: mockModelsList };
    constructor(options: unknown) {
      mockConstructor(options);
    }
  }
  return { default: MockOpenAI };
});

import { createOpenAiAdapter } from "./openai-adapter";

function okResponse(overrides: Record<string, unknown> = {}) {
  return {
    choices: [
      {
        message: { role: "assistant", content: "ok" },
        finish_reason: "stop",
      },
    ],
    model: "gpt-4o",
    ...overrides,
  };
}

function tool(id: string): ToolDefinitionForModel {
  return {
    id,
    name: id,
    description: id,
    parameters: { type: "object", properties: {} },
  };
}

describe("createOpenAiAdapter", () => {
  const adapter = createOpenAiAdapter({
    baseURL: "https://test.api.com/v1",
    dialect: "openrouter",
    defaultHeaders: { "X-Custom": "header" },
  });

  beforeEach(() => {
    mockCreate.mockReset();
  });

  const baseParams: CompletionParams = {
    model: "gpt-4o",
    messages: [
      { role: "system", content: "You are helpful." },
      { role: "user", content: "Hello" },
    ],
    temperature: 0.7,
    maxTokens: 2048,
  };

  describe("complete", () => {
    it("maps response to AiResponse", async () => {
      mockCreate.mockResolvedValueOnce(
        okResponse({
          choices: [
            {
              message: { role: "assistant", content: "Hello there!" },
              finish_reason: "stop",
            },
          ],
          model: "gpt-4o-2024",
          usage: {
            prompt_tokens: 10,
            completion_tokens: 5,
            total_tokens: 15,
          },
        }),
      );

      const result = await adapter.complete("sk-test", baseParams);

      expect(result).toEqual({
        content: "Hello there!",
        reasoning: undefined,
        model: "gpt-4o-2024",
        usage: {
          prompt_tokens: 10,
          completion_tokens: 5,
          total_tokens: 15,
        },
        finishReason: "stop",
      });
    });

    it("includes reasoning when present", async () => {
      mockCreate.mockResolvedValueOnce(
        okResponse({
          choices: [
            {
              message: {
                role: "assistant",
                content: "Result",
                reasoning: "I thought about it",
              },
              finish_reason: "stop",
            },
          ],
          model: "o1",
          usage: {
            prompt_tokens: 10,
            completion_tokens: 20,
            total_tokens: 30,
          },
        }),
      );

      const result = await adapter.complete("sk-test", {
        ...baseParams,
        reasoning: { effort: "high" },
      });

      expect(result.reasoning).toBe("I thought about it");
    });

    it("strips cache_control from messages", async () => {
      mockCreate.mockResolvedValueOnce(okResponse());

      const messages: AiMessage[] = [
        {
          role: "system",
          content: [
            {
              type: "text",
              text: "system prompt",
              cache_control: { type: "ephemeral" },
            },
          ],
        },
        { role: "user", content: "hello" },
      ];

      await adapter.complete("sk-test", { ...baseParams, messages });

      const createCall = mockCreate.mock.calls[0][0];
      const systemMsg = createCall.messages[0];
      // cache_control should be stripped
      expect(systemMsg.content[0]).toEqual({
        type: "text",
        text: "system prompt",
      });
      expect(systemMsg.content[0].cache_control).toBeUndefined();
    });

    it("preserves tool message content when wrapped in a cache_control text part", async () => {
      // `withTrailingCacheControl` wraps the most recent tool result into a
      // TextContentPart array. The tool branch must not check
      // `typeof content === "string"` and drop the array, or the tool
      // result comes through empty.
      mockCreate.mockResolvedValueOnce(okResponse());

      const messages: AiMessage[] = [
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_1", name: "list", arguments: {} }],
        },
        {
          role: "tool",
          toolCallId: "call_1",
          content: [
            {
              type: "text",
              text: '{"success":true,"chapters":["one"]}',
              cache_control: { type: "ephemeral" },
            },
          ],
        },
      ];

      await adapter.complete("sk-test", { ...baseParams, messages });

      const createCall = mockCreate.mock.calls[0][0];
      expect(createCall.messages[1]).toEqual({
        role: "tool",
        tool_call_id: "call_1",
        content: '{"success":true,"chapters":["one"]}',
      });
    });

    it("preserves cache_control on tool messages for Anthropic-via-OpenRouter models", async () => {
      // For OpenRouter routing to Anthropic, cache_control on tool result
      // messages must survive the conversion — otherwise the trailing
      // breakpoint set by withTrailingCacheControl is dropped on every
      // tool-calling iteration, busting the prompt cache.
      mockCreate.mockResolvedValueOnce(
        okResponse({ model: "anthropic/claude-sonnet-4-5" }),
      );

      const messages: AiMessage[] = [
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_1", name: "list", arguments: {} }],
        },
        {
          role: "tool",
          toolCallId: "call_1",
          content: [
            {
              type: "text",
              text: '{"success":true,"chapters":["one"]}',
              cache_control: { type: "ephemeral" },
            },
          ],
        },
      ];

      await adapter.complete("sk-test", {
        ...baseParams,
        model: "anthropic/claude-sonnet-4-5",
        messages,
      });

      const createCall = mockCreate.mock.calls[0][0];
      expect(createCall.messages[1]).toEqual({
        role: "tool",
        tool_call_id: "call_1",
        content: [
          {
            type: "text",
            text: '{"success":true,"chapters":["one"]}',
            cache_control: { type: "ephemeral" },
          },
        ],
      });
    });

    it("sends tool messages as content arrays even without cache_control (Anthropic route)", async () => {
      // Wire shape must stay stable across tool-calling iterations: a tool
      // result that was the trailing message on iter N (with cache_control,
      // sent as array) and is no longer trailing on iter N+1 (no cache_control)
      // must still serialize as an array, not flip back to a string. The
      // string flip would change the prefix bytes Anthropic uses to look up
      // the prompt cache, busting the cache between iterations.
      mockCreate.mockResolvedValueOnce(
        okResponse({ model: "anthropic/claude-sonnet-4-5" }),
      );

      const messages: AiMessage[] = [
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_1", name: "list", arguments: {} }],
        },
        {
          role: "tool",
          toolCallId: "call_1",
          content: '{"success":true,"chapters":["one"]}',
        },
      ];

      await adapter.complete("sk-test", {
        ...baseParams,
        model: "anthropic/claude-sonnet-4-5",
        messages,
      });

      const createCall = mockCreate.mock.calls[0][0];
      const toolMsg = createCall.messages[1];
      expect(toolMsg.content).toEqual([
        { type: "text", text: '{"success":true,"chapters":["one"]}' },
      ]);
    });

    it("attaches cache_control to last tool entry only for Anthropic models", async () => {
      mockCreate.mockResolvedValueOnce(
        okResponse({ model: "anthropic/claude-sonnet-4-5" }),
      );

      await adapter.complete("sk-test", {
        ...baseParams,
        model: "anthropic/claude-sonnet-4-5",
        tools: [tool("a"), tool("b")],
      });

      const createCall = mockCreate.mock.calls[0][0];
      expect(createCall.tools).toHaveLength(2);
      expect(createCall.tools[0].cache_control).toBeUndefined();
      expect(createCall.tools[1].cache_control).toEqual({ type: "ephemeral" });
    });

    it("surfaces OpenRouter cache stats on usage", async () => {
      mockCreate.mockResolvedValueOnce(
        okResponse({
          model: "anthropic/claude-sonnet-4-5",
          usage: {
            prompt_tokens: 1000,
            completion_tokens: 50,
            total_tokens: 1050,
            prompt_tokens_details: { cached_tokens: 800 },
            cache_write_tokens: 200,
          },
        }),
      );

      const result = await adapter.complete("sk-test", {
        ...baseParams,
        model: "anthropic/claude-sonnet-4-5",
      });

      expect(result.usage).toEqual({
        prompt_tokens: 1000,
        completion_tokens: 50,
        total_tokens: 1050,
        cache_creation_tokens: 200,
        cache_read_tokens: 800,
      });
    });

    it("passes reasoning parameter through for non-Claude-4.6 models", async () => {
      mockCreate.mockResolvedValueOnce(okResponse({ model: "o1" }));

      await adapter.complete("sk-test", {
        ...baseParams,
        reasoning: { effort: "high" },
      });

      const createCall = mockCreate.mock.calls[0][0];
      expect(createCall.reasoning).toEqual({ effort: "high" });
    });

    it("maps reasoning effort to verbosity for Claude 4.6 via OpenRouter", async () => {
      mockCreate.mockResolvedValueOnce(
        okResponse({ model: "anthropic/claude-sonnet-4.6" }),
      );

      await adapter.complete("sk-test", {
        ...baseParams,
        model: "anthropic/claude-sonnet-4.6",
        reasoning: { effort: "high" },
      });

      const createCall = mockCreate.mock.calls[0][0];
      expect(createCall.reasoning).toEqual({ enabled: true });
      expect(createCall.verbosity).toBe("high");
    });

    it.each([
      ["stop", "stop"],
      ["length", "length"],
      ["content_filter", "content_filter"],
      ["other", "unknown"],
      [null, "stop"],
    ] as const)("normalizes finish_reason %s to %s", async (raw, expected) => {
      mockCreate.mockResolvedValueOnce(
        okResponse({
          choices: [
            {
              message: { role: "assistant", content: "ok" },
              finish_reason: raw,
            },
          ],
        }),
      );

      const result = await adapter.complete("sk-test", baseParams);
      expect(result.finishReason).toBe(expected);
    });

    it("reports tool_use and drops calls with malformed arguments", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      mockCreate.mockResolvedValueOnce(
        okResponse({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "u1",
                    type: "function",
                    function: { name: "broken", arguments: '{"q": "tr' },
                  },
                  {
                    id: "u2",
                    type: "function",
                    function: { name: "ok", arguments: '{"q":1}' },
                  },
                ],
              },
              finish_reason: "stop",
            },
          ],
        }),
      );

      const result = await adapter.complete("sk-test", baseParams);
      warn.mockRestore();

      expect(result.finishReason).toBe("tool_use");
      expect(result.toolCalls).toEqual([
        { id: expect.any(String), name: "ok", arguments: { q: 1 } },
      ]);
    });
  });

  describe("openai dialect", () => {
    const openai = createOpenAiAdapter({
      baseURL: "https://api.openai.com/v1",
      dialect: "openai",
    });

    it.each(["gpt-5", "o3-mini"])(
      "sends max_completion_tokens and reasoning_effort, and no temperature, for reasoning model %s",
      async (model) => {
        mockCreate.mockResolvedValueOnce(okResponse());

        await openai.complete("sk-test", {
          ...baseParams,
          model,
          reasoning: { effort: "high" },
        });

        const createCall = mockCreate.mock.calls[0][0];
        expect(createCall.max_completion_tokens).toBe(2048);
        expect(createCall.reasoning_effort).toBe("high");
        expect(createCall).not.toHaveProperty("max_tokens");
        expect(createCall).not.toHaveProperty("temperature");
        expect(createCall).not.toHaveProperty("reasoning");
      },
    );

    it.each([
      ["o3", "xhigh", "high"],
      ["o4-mini", "minimal", "low"],
      ["gpt-5", "minimal", "minimal"],
    ] as const)(
      "maps %s effort %s to reasoning_effort %s",
      async (model, effort, expected) => {
        mockCreate.mockResolvedValueOnce(okResponse());

        await openai.complete("sk-test", {
          ...baseParams,
          model,
          reasoning: { effort },
        });

        expect(mockCreate.mock.calls[0][0].reasoning_effort).toBe(expected);
      },
    );

    it("sends temperature and no reasoning params to a non-reasoning model", async () => {
      mockCreate.mockResolvedValueOnce(okResponse());

      await openai.complete("sk-test", {
        ...baseParams,
        model: "gpt-4o",
        reasoning: { effort: "high" },
      });

      const createCall = mockCreate.mock.calls[0][0];
      expect(createCall.max_completion_tokens).toBe(2048);
      expect(createCall.temperature).toBe(0.7);
      expect(createCall).not.toHaveProperty("reasoning_effort");
      expect(createCall).not.toHaveProperty("reasoning");
      expect(createCall).not.toHaveProperty("max_tokens");
    });
  });

  describe("compatible dialect", () => {
    function compatible(
      overrides: {
        reasoningFormat?: "none" | "reasoning_effort" | "openrouter";
        maxOutputTokens?: number | null;
      } = {},
    ) {
      return createOpenAiAdapter({
        baseURL: "http://localhost:11434/v1",
        dialect: "compatible",
        reasoningFormat: overrides.reasoningFormat ?? "none",
        maxOutputTokens: overrides.maxOutputTokens ?? null,
      });
    }

    function streamOf(chunks: unknown[]) {
      return {
        [Symbol.asyncIterator]: async function* () {
          for (const chunk of chunks) yield chunk;
        },
      };
    }

    beforeEach(() => {
      mockConstructor.mockReset();
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("sends temperature and no reasoning params when the format is none", async () => {
      mockCreate.mockResolvedValueOnce(okResponse());

      await compatible().complete("", {
        ...baseParams,
        reasoning: { effort: "high" },
      });

      const createCall = mockCreate.mock.calls[0][0];
      expect(createCall.temperature).toBe(0.7);
      expect(createCall).not.toHaveProperty("reasoning_effort");
      expect(createCall).not.toHaveProperty("reasoning");
      expect(createCall).not.toHaveProperty("max_completion_tokens");
    });

    it.each([
      ["xhigh", "high"],
      ["high", "high"],
      ["medium", "medium"],
      ["minimal", "low"],
    ] as const)(
      "sends reasoning effort %s as reasoning_effort %s",
      async (effort, expected) => {
        mockCreate.mockResolvedValueOnce(okResponse());

        await compatible({ reasoningFormat: "reasoning_effort" }).complete("", {
          ...baseParams,
          reasoning: { effort },
        });

        const createCall = mockCreate.mock.calls[0][0];
        expect(createCall.reasoning_effort).toBe(expected);
        expect(createCall).not.toHaveProperty("reasoning");
      },
    );

    it("sends the OpenRouter reasoning object when that format is chosen", async () => {
      mockCreate.mockResolvedValueOnce(okResponse());

      await compatible({ reasoningFormat: "openrouter" }).complete("", {
        ...baseParams,
        reasoning: { effort: "low" },
      });

      const createCall = mockCreate.mock.calls[0][0];
      expect(createCall.reasoning).toEqual({ effort: "low" });
      expect(createCall).not.toHaveProperty("reasoning_effort");
    });

    it("sends no reasoning param for effort none in any format", async () => {
      mockCreate.mockResolvedValueOnce(okResponse());

      await compatible({ reasoningFormat: "reasoning_effort" }).complete("", {
        ...baseParams,
        reasoning: { effort: "none" },
      });

      expect(mockCreate.mock.calls[0][0]).not.toHaveProperty(
        "reasoning_effort",
      );
    });

    it("omits max_tokens when no cap is set", async () => {
      mockCreate.mockResolvedValueOnce(okResponse());

      await compatible().complete("", { ...baseParams, maxTokens: 24576 });

      expect(mockCreate.mock.calls[0][0]).not.toHaveProperty("max_tokens");
    });

    it.each([
      [24576, 4096],
      [256, 256],
    ])(
      "sends max_tokens as the smaller of the request (%i) and the cap",
      async (maxTokens, expected) => {
        mockCreate.mockResolvedValueOnce(okResponse());

        await compatible({ maxOutputTokens: 4096 }).complete("", {
          ...baseParams,
          maxTokens,
        });

        expect(mockCreate.mock.calls[0][0].max_tokens).toBe(expected);
      },
    );

    it("keeps plain message shapes and no cache_control for an anthropic/ model name", async () => {
      mockCreate.mockResolvedValueOnce(okResponse());

      await compatible().complete("", {
        ...baseParams,
        model: "anthropic/claude-sonnet-4.5",
        messages: [
          { role: "user", content: "Hello" },
          {
            role: "assistant",
            content: "",
            toolCalls: [{ id: "t1", name: "list", arguments: {} }],
          },
          { role: "tool", content: "result", toolCallId: "t1" },
        ],
        tools: [tool("list"), tool("get")],
      });

      const createCall = mockCreate.mock.calls[0][0];
      expect(createCall.messages[0].content).toBe("Hello");
      expect(createCall.messages[2].content).toBe("result");
      expect(createCall.tools.some((t: object) => "cache_control" in t)).toBe(
        false,
      );
    });

    it("sends a placeholder key, never the server's env key, when the key is blank", async () => {
      vi.stubEnv("OPENAI_API_KEY", "sk-server-secret");
      mockCreate.mockResolvedValueOnce(okResponse());

      await compatible().complete("", baseParams);

      expect(mockConstructor).toHaveBeenCalledWith(
        expect.objectContaining({
          apiKey: "not-needed",
          organization: null,
          project: null,
          baseURL: "http://localhost:11434/v1",
        }),
      );
    });

    it("passes a user-supplied key through", async () => {
      mockCreate.mockResolvedValueOnce(okResponse());

      await compatible().complete("gsk-user", baseParams);

      expect(mockConstructor).toHaveBeenCalledWith(
        expect.objectContaining({ apiKey: "gsk-user" }),
      );
    });

    it("reads reasoning_content from a complete response", async () => {
      mockCreate.mockResolvedValueOnce(
        okResponse({
          choices: [
            {
              message: {
                role: "assistant",
                content: "Answer",
                reasoning_content: "Thinking it over",
              },
              finish_reason: "stop",
            },
          ],
        }),
      );

      const result = await compatible().complete("", baseParams);

      expect(result.reasoning).toBe("Thinking it over");
    });

    it("streams reasoning_content as reasoning chunks", async () => {
      mockCreate.mockResolvedValueOnce(
        streamOf([
          {
            choices: [
              { delta: { reasoning_content: "Hmm" }, finish_reason: null },
            ],
          },
          { choices: [{ delta: { content: "Hi" }, finish_reason: "stop" }] },
        ]),
      );

      const results: unknown[] = [];
      for await (const chunk of compatible().stream("", baseParams)) {
        results.push(chunk);
      }

      expect(results).toEqual([
        { type: "reasoning", text: "Hmm" },
        { type: "content", text: "Hi" },
        { type: "stop", finishReason: "stop" },
      ]);
    });

    it("ignores reasoning_content on the openrouter dialect", async () => {
      mockCreate.mockResolvedValueOnce(
        streamOf([
          {
            choices: [
              { delta: { reasoning_content: "Hmm" }, finish_reason: "stop" },
            ],
          },
        ]),
      );

      const results: unknown[] = [];
      for await (const chunk of adapter.stream("sk-test", baseParams)) {
        results.push(chunk);
      }

      expect(results).toEqual([{ type: "stop", finishReason: "stop" }]);
    });
  });

  describe("stream", () => {
    it("yields content chunks", async () => {
      const chunks = [
        { choices: [{ delta: { content: "Hello" }, finish_reason: null }] },
        { choices: [{ delta: { content: " world" }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ];

      mockCreate.mockResolvedValueOnce({
        [Symbol.asyncIterator]: async function* () {
          for (const chunk of chunks) yield chunk;
        },
      });

      const results: unknown[] = [];
      for await (const chunk of adapter.stream("sk-test", baseParams)) {
        results.push(chunk);
      }

      expect(results).toEqual([
        { type: "content", text: "Hello" },
        { type: "content", text: " world" },
        { type: "stop", finishReason: "stop" },
      ]);
    });

    it.each([
      [
        "reasoning_details",
        { reasoning_details: [{ text: "thinking..." }] },
        "thinking...",
      ],
      ["direct reasoning field", { reasoning: "I think..." }, "I think..."],
    ] as const)(
      "yields a reasoning chunk from %s",
      async (_label, delta, expectedText) => {
        const chunks = [
          { choices: [{ delta, finish_reason: null }] },
          { choices: [{ delta: {}, finish_reason: "stop" }] },
        ];

        mockCreate.mockResolvedValueOnce({
          [Symbol.asyncIterator]: async function* () {
            for (const chunk of chunks) yield chunk;
          },
        });

        const results: unknown[] = [];
        for await (const chunk of adapter.stream("sk-test", baseParams)) {
          results.push(chunk);
        }

        expect(results[0]).toEqual({ type: "reasoning", text: expectedText });
      },
    );

    it("requests usage stats via stream_options.include_usage", async () => {
      mockCreate.mockResolvedValueOnce({
        [Symbol.asyncIterator]: async function* () {
          yield { choices: [{ delta: {}, finish_reason: "stop" }] };
        },
      });

      const consumed: unknown[] = [];
      for await (const chunk of adapter.stream("sk-test", baseParams)) {
        consumed.push(chunk);
      }

      const createCall = mockCreate.mock.calls[0][0];
      expect(createCall.stream).toBe(true);
      expect(createCall.stream_options).toEqual({ include_usage: true });
    });

    it("attaches usage from final stream chunk to the stop event", async () => {
      const chunks = [
        { choices: [{ delta: { content: "Hi" }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
        // OpenAI emits a final usage-only chunk (empty choices) after the
        // finish_reason chunk when stream_options.include_usage is set.
        {
          choices: [],
          usage: {
            prompt_tokens: 42,
            completion_tokens: 7,
            total_tokens: 49,
          },
        },
      ];

      mockCreate.mockResolvedValueOnce({
        [Symbol.asyncIterator]: async function* () {
          for (const chunk of chunks) yield chunk;
        },
      });

      const results: unknown[] = [];
      for await (const chunk of adapter.stream("sk-test", baseParams)) {
        results.push(chunk);
      }

      expect(results.at(-1)).toEqual({
        type: "stop",
        finishReason: "stop",
        usage: {
          prompt_tokens: 42,
          completion_tokens: 7,
          total_tokens: 49,
        },
      });
    });

    it.each([
      ["stop", "stop"],
      ["no finish reason", null],
    ])(
      "emits accumulated tool calls with tool_use when upstream reports %s",
      async (_label, finishReason) => {
        const chunks = [
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, function: { name: "get", arguments: '{"a"' } },
                  ],
                },
                finish_reason: null,
              },
            ],
          },
          {
            choices: [
              {
                delta: {
                  tool_calls: [{ index: 0, function: { arguments: ":1}" } }],
                },
                finish_reason: finishReason,
              },
            ],
          },
        ];

        mockCreate.mockResolvedValueOnce({
          [Symbol.asyncIterator]: async function* () {
            for (const chunk of chunks) yield chunk;
          },
        });

        const results: unknown[] = [];
        for await (const chunk of adapter.stream("sk-test", baseParams)) {
          results.push(chunk);
        }

        expect(results).toEqual([
          {
            type: "tool_use",
            id: expect.any(String),
            name: "get",
            input: { a: 1 },
          },
          { type: "stop", finishReason: "tool_use" },
        ]);
      },
    );

    it("drops a streamed tool call with malformed arguments instead of throwing", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const chunks = [
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    function: { name: "get", arguments: '{"a": "tr' },
                  },
                ],
              },
              finish_reason: "length",
            },
          ],
        },
      ];

      mockCreate.mockResolvedValueOnce({
        [Symbol.asyncIterator]: async function* () {
          for (const chunk of chunks) yield chunk;
        },
      });

      const results: unknown[] = [];
      for await (const chunk of adapter.stream("sk-test", baseParams)) {
        results.push(chunk);
      }
      warn.mockRestore();

      expect(results).toEqual([{ type: "stop", finishReason: "length" }]);
    });

    it("does not emit a call truncated right after its name when the turn hit length", async () => {
      const chunks = [
        {
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { name: "delete_thing" } }],
              },
              finish_reason: "length",
            },
          ],
        },
      ];

      mockCreate.mockResolvedValueOnce({
        [Symbol.asyncIterator]: async function* () {
          for (const chunk of chunks) yield chunk;
        },
      });

      const results: unknown[] = [];
      for await (const chunk of adapter.stream("sk-test", baseParams)) {
        results.push(chunk);
      }

      expect(results).toEqual([{ type: "stop", finishReason: "length" }]);
    });
  });
});

describe("listing models", () => {
  const openrouter = createOpenAiAdapter({
    baseURL: "https://openrouter.ai/api/v1",
    dialect: "openrouter",
  });

  beforeEach(() => {
    mockModelsList.mockReset();
  });

  it("keeps OpenRouter display names and skips rows without an id", async () => {
    mockModelsList.mockReturnValue([
      {
        id: "anthropic/claude-sonnet-4.5",
        name: "Anthropic: Claude Sonnet 4.5",
      },
      { id: "llama3.1:8b", object: "model", owned_by: "library" },
      { id: "", name: "Blank" },
      { name: "No id" },
    ]);

    const models = await openrouter.listModels?.("sk-or-test");

    expect(models).toEqual([
      {
        id: "anthropic/claude-sonnet-4.5",
        name: "Anthropic: Claude Sonnet 4.5",
      },
      { id: "llama3.1:8b" },
    ]);
  });

  it("asks OpenRouter for speech models when listing text-to-speech models", async () => {
    mockModelsList.mockReturnValue([
      { id: "openai/gpt-4o-mini-tts", name: "OpenAI: GPT-4o mini TTS" },
    ]);

    await openrouter.listTtsModels?.("sk-or-test");

    expect(mockModelsList).toHaveBeenCalledWith(
      expect.objectContaining({ query: { output_modalities: "speech" } }),
    );
  });
});
