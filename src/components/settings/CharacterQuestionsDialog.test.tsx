// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAppSettings, updateAppSettings } from "@/db/operations";
import { DEFAULT_CHARACTER_QUESTIONS } from "@/db/schemas";
import { useUiStore } from "@/store/uiStore";
import { CharacterQuestionsDialog } from "./CharacterQuestionsDialog";

async function openWith(questions: string[]) {
  await updateAppSettings({ characterQuestions: questions });
  useUiStore.getState().openModal({ id: "character-questions" });
  render(<CharacterQuestionsDialog />);
  await screen.findByRole("textbox", { name: "Question 1" });
}

async function savedQuestions() {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(useUiStore.getState().modal.id).toBeNull());
  return (await getAppSettings()).characterQuestions;
}

beforeEach(() => {
  useUiStore.getState().closeModal();
});

afterEach(() => {
  useUiStore.getState().closeModal();
});

describe("CharacterQuestionsDialog", () => {
  it("saves edits trimmed, without blanks or repeats", async () => {
    await openWith(["What do you fear?", "Who raised you?"]);

    fireEvent.change(screen.getByRole("textbox", { name: "Question 1" }), {
      target: { value: "  What do you regret?  " },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Question 2" }), {
      target: { value: "" },
    });
    const newQuestion = screen.getByRole("textbox", { name: "New question" });
    for (const text of ["What do you regret?", "Where is home?"]) {
      fireEvent.change(newQuestion, { target: { value: text } });
      fireEvent.keyDown(newQuestion, { key: "Enter" });
    }

    expect(await savedQuestions()).toEqual([
      "What do you regret?",
      "Where is home?",
    ]);
  });

  it("saves the new order after moving a question down", async () => {
    await openWith(["First?", "Second?"]);

    fireEvent.click(screen.getByRole("button", { name: 'Move "First?" down' }));

    expect(await savedQuestions()).toEqual(["Second?", "First?"]);
  });

  it("resets to the starter questions", async () => {
    await openWith(["Only mine?"]);

    fireEvent.click(screen.getByRole("button", { name: /Reset to defaults/ }));

    expect(await savedQuestions()).toEqual([...DEFAULT_CHARACTER_QUESTIONS]);
  });
});
