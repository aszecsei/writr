"use client";

import { type ReactNode, useState } from "react";
import { match } from "ts-pattern";
import { Combobox } from "@/components/ui/Combobox";
import { useModelOptions } from "@/hooks/ai/useModelOptions";
import type { ModelListKind } from "@/lib/ai/model-list";
import type { AiSettings } from "@/lib/ai/types";

interface ModelPickerProps {
  id: string;
  /** Where to list models from: a provider, its key, and Custom's endpoint. */
  connection: Omit<AiSettings, "model">;
  kind?: ModelListKind;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
}

/**
 * A model ID field that suggests the provider's models, fetched through
 * `/api/ai` while the list is open. Any typed ID is still accepted, so a
 * provider that can't list models leaves a plain text field.
 */
export function ModelPicker({
  id,
  connection,
  kind = "chat",
  value,
  onChange,
  placeholder,
  required,
}: ModelPickerProps) {
  const [listOpen, setListOpen] = useState(false);
  const models = useModelOptions(connection, kind, listOpen);

  const status: ReactNode = match(models)
    .with({ status: "unavailable" }, (m) => m.message)
    .with({ status: "loading" }, () => "Loading models…")
    .with({ status: "error" }, (m) => (
      <span className="flex items-start justify-between gap-2">
        <span>Couldn't load models: {m.message}</span>
        <button
          type="button"
          onClick={m.retry}
          className="shrink-0 font-medium text-primary-600 hover:underline dark:text-primary-400"
        >
          Retry
        </button>
      </span>
    ))
    .with({ status: "ready" }, () => null)
    .exhaustive();

  return (
    <Combobox
      id={id}
      value={value}
      onChange={onChange}
      options={
        models.status === "ready"
          ? models.models.map((m) => ({ value: m.id, label: m.name }))
          : []
      }
      onOpenChange={(open) => {
        setListOpen(open);
        if (open && models.status === "error") models.retry();
      }}
      status={status}
      placeholder={placeholder}
      required={required}
    />
  );
}
