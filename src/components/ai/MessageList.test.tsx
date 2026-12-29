// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { assistantMsg, userMsg } from "./chat/test-helpers";
import type { ChatMessage } from "./chat/types";
import { MessageList } from "./MessageList";

function renderList(messages: ChatMessage[], error: string | null) {
  render(
    <MessageList
      messages={messages}
      loading={false}
      elapsedMs={0}
      error={error}
      onInspectPrompt={vi.fn()}
      onDeleteMessage={vi.fn()}
      onEditMessage={vi.fn()}
      onRegenerate={vi.fn()}
      onContinue={vi.fn()}
      editingMessageId={null}
      editingContent=""
      onEditingContentChange={vi.fn()}
      onCancelEdit={vi.fn()}
      onConfirmEdit={vi.fn()}
    />,
  );
}

describe("MessageList run errors", () => {
  it("shows a mid-response error once, below the partial text in its message", () => {
    renderList(
      [
        userMsg(),
        assistantMsg({
          content: "partial reply",
          durationMs: 5,
          error: "Overloaded",
        }),
      ],
      "Overloaded",
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Overloaded");
    expect(alert.parentElement).toHaveTextContent(/partial reply.*Overloaded/);
  });

  it("shows an error with no partial message at the end of the list", () => {
    renderList([userMsg()], "Invalid API key");
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid API key");
  });
});
