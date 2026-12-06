import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import type { ProjectId } from "@/db/schemas";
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
});
