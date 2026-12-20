// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateAppSettings } from "@/db/operations";
import type { Character, ProjectId } from "@/db/schemas";
import { useCharacterForm } from "@/hooks/forms/useCharacterForm";
import { makeCharacter, makeCharacterQuestion } from "@/test/helpers";
import { CharacterQuestions } from "./CharacterQuestions";

const projectId = "a1111111-1111-4111-a111-111111111111" as ProjectId;

type Payload = ReturnType<
  ReturnType<typeof useCharacterForm>["getUpdatePayload"]
>;

function Harness({
  character,
  readOnly = false,
  onSave = () => {},
}: {
  character: Character;
  readOnly?: boolean;
  onSave?: (payload: Payload) => void;
}) {
  const {
    form,
    addQuestion,
    updateQuestion,
    removeQuestion,
    getUpdatePayload,
  } = useCharacterForm(character);
  return (
    <>
      <CharacterQuestions
        questions={form.questions}
        readOnly={readOnly}
        onAdd={addQuestion}
        onUpdate={updateQuestion}
        onRemove={removeQuestion}
      />
      <button type="button" onClick={() => onSave(getUpdatePayload())}>
        Save
      </button>
    </>
  );
}

function expand() {
  fireEvent.click(screen.getByRole("button", { name: /In-character Q&A/ }));
}

function addQuestionBox() {
  return screen.getByRole("combobox", { name: "Add a question" });
}

beforeEach(async () => {
  await updateAppSettings({
    characterQuestions: ["What do you fear?", "Who do you trust?"],
  });
});

describe("CharacterQuestions", () => {
  it("adding a default question takes it out of the suggestions", async () => {
    render(<Harness character={makeCharacter({ projectId, name: "Ada" })} />);
    expand();

    fireEvent.click(addQuestionBox());
    fireEvent.click(
      await screen.findByRole("option", { name: "What do you fear?" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(screen.getByDisplayValue("What do you fear?")).toBeInTheDocument();
    fireEvent.click(addQuestionBox());
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Who do you trust?"]);
  });

  it("adds a write-in question on Enter and saves it with its answer", () => {
    const onSave = vi.fn();
    render(
      <Harness
        character={makeCharacter({ projectId, name: "Ada" })}
        onSave={onSave}
      />,
    );
    expand();

    fireEvent.change(addQuestionBox(), {
      target: { value: "What song is stuck in your head?" },
    });
    fireEvent.keyDown(addQuestionBox(), { key: "Enter" });
    fireEvent.change(screen.getByPlaceholderText("Answer in their voice…"), {
      target: { value: "Something my mother hummed." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave.mock.calls[0][0].questions).toEqual([
      expect.objectContaining({
        question: "What song is stuck in your head?",
        answer: "Something my mother hummed.",
      }),
    ]);
  });

  it("saves only the questions left after a removal", () => {
    const onSave = vi.fn();
    const kept = makeCharacterQuestion({
      question: "Who do you trust?",
      answer: "My sister.",
    });
    const character = makeCharacter({
      projectId,
      name: "Ada",
      questions: [
        makeCharacterQuestion({ question: "What are you hiding?" }),
        kept,
      ],
    });
    render(<Harness character={character} onSave={onSave} />);
    expand();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove question: What are you hiding?",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave.mock.calls[0][0].questions).toEqual([kept]);
  });

  it("read-only shows answers without editing controls, and nothing when empty", () => {
    const character = makeCharacter({
      projectId,
      name: "Ada",
      questions: [
        makeCharacterQuestion({
          question: "What do you fear?",
          answer: "Deep water.",
        }),
      ],
    });
    const { rerender } = render(<Harness character={character} readOnly />);
    expand();

    expect(screen.getByText("What do you fear?")).toBeInTheDocument();
    expect(screen.getByText("Deep water.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();

    rerender(
      <Harness
        character={makeCharacter({ projectId, name: "Bea" })}
        readOnly
      />,
    );
    expect(
      screen.queryByRole("button", { name: /In-character Q&A/ }),
    ).toBeNull();
  });
});
