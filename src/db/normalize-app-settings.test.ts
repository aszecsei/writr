import { describe, expect, it } from "vitest";
import { normalizeAppSettings } from "@/db/schemas";

describe("normalizeAppSettings", () => {
  it("converts old API key fields to new format", () => {
    const old: Record<string, unknown> = {
      id: "app-settings",
      openRouterApiKey: "key-123",
      anthropicApiKey: "ant-456",
      preferredModel: "custom/model",
    };
    const result = normalizeAppSettings(old);
    expect(result.providerApiKeys).toEqual({
      openrouter: "key-123",
      anthropic: "ant-456",
      openai: "",
      grok: "",
      zai: "",
      google: "",
      vertex: "",
      custom: "",
    });
    expect(result.providerModels).toEqual(
      expect.objectContaining({ openrouter: "custom/model" }),
    );
    expect(result.openRouterApiKey).toBeUndefined();
    expect(result.anthropicApiKey).toBeUndefined();
  });

  it("fills provider keys missing from records already in the new format", () => {
    const data: Record<string, unknown> = {
      providerApiKeys: { openrouter: "x" },
      providerModels: { openrouter: "y" },
      providerTtsVoices: { openrouter: "alloy" },
    };
    const result = normalizeAppSettings(data);
    expect(result.providerApiKeys).toMatchObject({
      openrouter: "x",
      vertex: "",
      custom: "",
    });
    expect(result.providerModels).toMatchObject({
      openrouter: "y",
      vertex: "gemini-2.5-flash",
      custom: "",
    });
    expect(result.providerTtsVoices).toMatchObject({
      openrouter: "alloy",
      custom: "",
    });
    expect(result.providerTtsModels).toBeUndefined();
    expect(data.providerApiKeys).toEqual({ openrouter: "x" });
  });
});
