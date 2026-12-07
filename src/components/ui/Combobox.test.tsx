// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Combobox, type ComboboxOption } from "./Combobox";
import { Modal } from "./Modal";

const OPTIONS: ComboboxOption[] = [
  { value: "anthropic/claude-sonnet-4.5", label: "Claude Sonnet 4.5" },
  { value: "anthropic/claude-haiku-4.5", label: "Claude Haiku 4.5" },
  { value: "openai/gpt-5" },
];

function ModelField({
  initial = "",
  onChange,
}: {
  initial?: string;
  onChange?: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="model">Model</label>
      <Combobox
        id="model"
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
        options={OPTIONS}
      />
    </>
  );
}

function input() {
  return screen.getByRole("combobox", { name: "Model" });
}

describe("Combobox", () => {
  it("shows every option on open, even when a value is already set", () => {
    render(<ModelField initial="openai/gpt-5" />);

    fireEvent.click(input());

    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  it("narrows the options to those matching every typed word", () => {
    render(<ModelField />);

    fireEvent.change(input(), { target: { value: "claude sonnet" } });

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("Claude Sonnet 4.5");
  });

  it("keeps typed text that matches no option as the value", () => {
    const onChange = vi.fn();
    render(<ModelField onChange={onChange} />);

    fireEvent.change(input(), { target: { value: "my-local-model" } });

    expect(onChange).toHaveBeenLastCalledWith("my-local-model");
    expect(screen.getByText("No matches")).toBeInTheDocument();
  });

  it("picks the highlighted option with Enter and keeps the keypress from the form", () => {
    render(<ModelField />);

    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    const enterNotCancelled = fireEvent.keyDown(input(), { key: "Enter" });

    expect(enterNotCancelled).toBe(false);
    expect(input()).toHaveValue("anthropic/claude-haiku-4.5");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("closes the list on Enter without submitting the search words", () => {
    render(<ModelField />);
    fireEvent.change(input(), { target: { value: "claude" } });

    const enterNotCancelled = fireEvent.keyDown(input(), { key: "Enter" });

    expect(enterNotCancelled).toBe(false);
    expect(input()).toHaveValue("claude");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("keeps focus on the input when a row other than an option is pressed", () => {
    render(<ModelField />);
    fireEvent.change(input(), { target: { value: "no such model" } });

    const pressNotCancelled = fireEvent.mouseDown(
      screen.getByText("No matches"),
    );

    expect(pressNotCancelled).toBe(false);
  });

  it("closes only its list on Escape inside a dialog", () => {
    const onClose = vi.fn();
    render(
      <Modal onClose={onClose}>
        <ModelField />
      </Modal>,
    );
    fireEvent.click(input());

    fireEvent.keyDown(input(), { key: "Escape" });

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(input(), { key: "Escape" });

    expect(onClose).toHaveBeenCalledOnce();
  });
});
