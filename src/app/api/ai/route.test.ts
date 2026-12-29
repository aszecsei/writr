import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectId } from "@/db/schemas";
import { PROVIDER_ADAPTERS } from "@/lib/ai/adapters";
import { getToolDefinitionsForAgent } from "@/lib/ai/agents/tool-filter";
import type { Agent } from "@/lib/ai/agents/types";
import { AI_TOOL_MAP } from "@/lib/ai/tool-calling";
import { AiRequestSchema, ToolDefinitionSchema } from "./request-schema";
import { POST } from "./route";

const projectId = "a1111111-1111-4111-a111-111111111111" as ProjectId;

function makeAgent(allowed: string[] | undefined): Agent {
  return {
    kind: "custom",
    enableToolCalling: true,
    allowedToolIds: allowed,
    buildMessages: () => [],
    agentContext: { projectId },
  };
}

describe("ToolDefinitionSchema", () => {
  it("round-trips the get tool's nested items/properties schema", () => {
    const tool = AI_TOOL_MAP.get("get");
    if (!tool) throw new Error("get tool not registered");
    const input = {
      id: tool.id,
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    };

    const parsed = ToolDefinitionSchema.parse(input);

    expect(parsed).toEqual(input);
  });

  it("preserves the narrowed get requests[].category enum inside items", () => {
    const defs = getToolDefinitionsForAgent(
      makeAgent(["get:summary", "get:outline"]),
    );
    const get = defs?.find((d) => d.id === "get");
    if (!get) throw new Error("get tool not surfaced for scoped agent");

    const parsed = ToolDefinitionSchema.parse(get);

    expect(
      parsed.parameters.properties.requests?.items?.properties?.category?.enum,
    ).toEqual(["outline", "summary"]);
    expect(parsed).toEqual(get);
  });
});

describe("chat request provider credentials", () => {
  const chat = {
    action: "chat",
    model: "llama3.1:8b",
    messages: [{ role: "user", content: "Hi" }],
  };
  const endpoint = (baseUrl: string) => ({
    baseUrl,
    reasoningFormat: "none",
    maxOutputTokens: null,
  });

  it("accepts a custom request with a blank API key", () => {
    const result = AiRequestSchema.safeParse({
      ...chat,
      provider: "custom",
      apiKey: "",
      customProvider: endpoint("http://localhost:11434/v1"),
    });

    expect(result.success).toBe(true);
  });

  it("rejects a custom request without endpoint settings", () => {
    const result = AiRequestSchema.safeParse({
      ...chat,
      provider: "custom",
      apiKey: "",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["customProvider"]);
  });

  it("rejects a blank API key for a fixed provider", () => {
    const result = AiRequestSchema.safeParse({
      ...chat,
      provider: "openai",
      apiKey: "",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["apiKey"]);
  });

  it.each([
    "http://localhost:11434/v1",
    "http://127.0.0.1:1234/v1",
    "https://api.groq.com/openai/v1",
  ])("accepts base URL %s", (baseUrl) => {
    const result = AiRequestSchema.safeParse({
      ...chat,
      provider: "custom",
      apiKey: "",
      customProvider: endpoint(baseUrl),
    });

    expect(result.success).toBe(true);
  });

  it.each(["ftp://example.com/v1", "file:///etc/passwd", "localhost:11434"])(
    "rejects base URL %s",
    (baseUrl) => {
      const result = AiRequestSchema.safeParse({
        ...chat,
        provider: "custom",
        apiKey: "",
        customProvider: endpoint(baseUrl),
      });

      expect(result.success).toBe(false);
    },
  );
});

describe("models request", () => {
  it("accepts a custom listing that sends only the base URL", () => {
    const result = AiRequestSchema.safeParse({
      action: "models",
      provider: "custom",
      apiKey: "",
      customProvider: { baseUrl: "http://localhost:11434/v1" },
    });

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ action: "models", kind: "chat" });
  });

  it("rejects a blank API key for a fixed provider", () => {
    const result = AiRequestSchema.safeParse({
      action: "models",
      provider: "anthropic",
      apiKey: "",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["apiKey"]);
  });
});

describe("POST /api/ai", () => {
  function post(body: unknown) {
    return POST(
      new NextRequest("http://localhost/api/ai", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    );
  }

  it("returns 400 for a custom chat request without endpoint settings", async () => {
    const response = await post({
      model: "llama3.1:8b",
      provider: "custom",
      apiKey: "",
      messages: [{ role: "user", content: "Hi" }],
    });

    expect(response.status).toBe(400);
  });

  it("returns 400 for text-to-speech on the custom provider", async () => {
    const response = await post({
      action: "tts",
      provider: "custom",
      apiKey: "key",
      model: "tts-1",
      voice: "alloy",
      text: "Hello",
    });

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("TTS not supported");
  });

  it("delivers streamed chunks, then an error event, when the upstream fails mid-stream", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(PROVIDER_ADAPTERS.anthropic, "stream").mockImplementation(
      async function* () {
        yield { type: "content", text: "partial" };
        throw new Error("Overloaded");
      },
    );

    const response = await post({
      model: "claude-sonnet-4-5",
      provider: "anthropic",
      apiKey: "sk-ant-test",
      messages: [{ role: "user", content: "Hi" }],
      stream: true,
    });
    const events = (await response.text())
      .trim()
      .split("\n\n")
      .map((e) => JSON.parse(e.replace("data: ", "")));
    vi.restoreAllMocks();

    expect(events).toEqual([
      { type: "content", text: "partial" },
      { type: "error", message: "Overloaded" },
    ]);
  });

  describe("models", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("returns the adapter's models sorted by id", async () => {
      vi.spyOn(PROVIDER_ADAPTERS.anthropic, "listModels").mockResolvedValue([
        { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
        { id: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
      ]);

      const response = await post({
        action: "models",
        provider: "anthropic",
        apiKey: "sk-ant-test",
      });

      expect(response.status).toBe(200);
      expect(
        (await response.json()).models.map((m: { id: string }) => m.id),
      ).toEqual(["claude-haiku-4-5", "claude-sonnet-4-5"]);
    });

    it("returns 400 for text-to-speech models on a provider without TTS listing", async () => {
      const response = await post({
        action: "models",
        kind: "tts",
        provider: "custom",
        apiKey: "",
        customProvider: { baseUrl: "http://localhost:11434/v1" },
      });

      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("Model listing not supported");
    });
  });
});
