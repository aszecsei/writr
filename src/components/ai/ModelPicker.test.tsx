// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModelPicker } from "./ModelPicker";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Each test uses its own key: fetched lists are cached per key for the page.
function renderPicker(apiKey: string) {
  render(
    <>
      <label htmlFor="model">Model</label>
      <ModelPicker
        id="model"
        connection={{ provider: "openrouter", apiKey }}
        value=""
        onChange={() => {}}
      />
    </>,
  );
  return screen.getByRole("combobox", { name: "Model" });
}

describe("ModelPicker", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists the provider's models through /api/ai when opened", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        models: [{ id: "openai/gpt-5", name: "OpenAI: GPT-5" }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const input = renderPicker("sk-or-lists");

    fireEvent.click(input);

    expect(
      await screen.findByRole("option", { name: /OpenAI: GPT-5/ }),
    ).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/ai");
    expect(JSON.parse(init.body)).toEqual({
      action: "models",
      kind: "chat",
      provider: "openrouter",
      apiKey: "sk-or-lists",
    });
  });

  it("asks for an API key instead of fetching when none is set", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const input = renderPicker("");

    fireEvent.click(input);

    expect(screen.getByText(/No API key configured/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows why a fetch failed and fetches again on Retry", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: "Anthropic API error",
            details: '401 {"type":"error","error":{"message":"invalid key"}}',
            upstream: {
              type: "error",
              error: { type: "authentication_error", message: "invalid key" },
            },
          },
          401,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ models: [{ id: "openai/gpt-5" }] }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const input = renderPicker("sk-or-retry");

    fireEvent.click(input);
    expect(
      await screen.findByText("Couldn't load models: invalid key"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByRole("option", { name: "openai/gpt-5" }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
