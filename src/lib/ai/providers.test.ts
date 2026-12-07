import { describe, expect, it } from "vitest";
import type { ProjectId } from "@/db/schemas";
import { makeAppSettings } from "@/test/helpers";
import { resolveAgentModel } from "./agents";
import type { Agent } from "./agents/types";
import {
  getConnectionError,
  getEndpointError,
  resolveConnection,
} from "./providers";

const LOCAL_ENDPOINT = {
  baseUrl: "http://localhost:11434/v1",
  reasoningFormat: "reasoning_effort" as const,
  maxOutputTokens: 4096,
};

function customSettings(baseUrl: string, model: string) {
  return makeAppSettings({
    aiProvider: "custom",
    providerModels: { ...makeAppSettings().providerModels, custom: model },
    customProvider: { ...LOCAL_ENDPOINT, baseUrl },
  });
}

describe("resolveConnection", () => {
  it("attaches the endpoint settings for the custom provider", () => {
    const settings = customSettings(LOCAL_ENDPOINT.baseUrl, "llama3.1:8b");

    expect(resolveConnection(settings)).toEqual({
      provider: "custom",
      model: "llama3.1:8b",
      apiKey: "",
      customProvider: LOCAL_ENDPOINT,
    });
  });

  it("leaves the endpoint settings off for other providers", () => {
    const settings = makeAppSettings({
      aiProvider: "openai",
      customProvider: LOCAL_ENDPOINT,
    });

    expect(resolveConnection(settings)).not.toHaveProperty("customProvider");
  });
});

describe("getConnectionError", () => {
  it("accepts a keyless custom endpoint with a base URL and model", () => {
    const conn = resolveConnection(
      customSettings(LOCAL_ENDPOINT.baseUrl, "llama3.1:8b"),
    );

    expect(getConnectionError(conn)).toBeNull();
  });

  it.each([
    ["a missing base URL", "", "llama3.1:8b", /No base URL configured/],
    [
      "a non-http base URL",
      "ftp://example.com/v1",
      "llama3.1:8b",
      /not a valid http\(s\) URL/,
    ],
    ["a missing model", LOCAL_ENDPOINT.baseUrl, "", /No model configured/],
  ])("rejects a custom endpoint with %s", (_label, baseUrl, model, message) => {
    const conn = resolveConnection(customSettings(baseUrl, model));

    expect(getConnectionError(conn)).toMatch(message);
  });

  it("names the provider when its API key is missing", () => {
    const conn = resolveConnection(makeAppSettings({ aiProvider: "openai" }));

    expect(getConnectionError(conn)).toBe(
      "No API key configured. Add your OpenAI API key in App Settings.",
    );
  });
});

describe("getEndpointError", () => {
  it("accepts a custom endpoint before a model is chosen", () => {
    const conn = resolveConnection(customSettings(LOCAL_ENDPOINT.baseUrl, ""));

    expect(getEndpointError(conn)).toBeNull();
  });
});

describe("resolveAgentModel", () => {
  it("carries the endpoint settings for a custom per-agent override", () => {
    const agent: Agent = {
      kind: "custom",
      modelOverride: { provider: "custom", model: "qwen3:14b" },
      buildMessages: () => [],
      agentContext: {
        projectId: "a1111111-1111-4111-a111-111111111111" as ProjectId,
      },
    };
    const settings = makeAppSettings({
      aiProvider: "openrouter",
      customProvider: LOCAL_ENDPOINT,
      reasoningEffort: "low",
    });

    expect(resolveAgentModel(agent, settings)).toEqual({
      provider: "custom",
      model: "qwen3:14b",
      apiKey: "",
      customProvider: LOCAL_ENDPOINT,
      reasoningEffort: "low",
    });
  });
});
