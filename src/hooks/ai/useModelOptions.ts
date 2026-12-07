import { useEffect, useState } from "react";
import { fetchModelOptions } from "@/lib/ai/client";
import type { ModelListKind, ModelOption } from "@/lib/ai/model-list";
import { getEndpointError } from "@/lib/ai/providers";
import type { AiSettings } from "@/lib/ai/types";

type ModelOptionsState =
  | { status: "unavailable"; message: string }
  | { status: "loading" }
  | { status: "ready"; models: ModelOption[] }
  | { status: "error"; message: string };

type ModelOptions = ModelOptionsState & { retry: () => void };

type Settled =
  | { models: ModelOption[]; error?: never }
  | { models?: never; error: string };

/**
 * One fetch per provider, kind, key and endpoint for the page's lifetime. A
 * failure is dropped so the next attempt asks again.
 */
const cache = new Map<string, Promise<ModelOption[]>>();

function loadModelOptions(
  key: string,
  source: Parameters<typeof fetchModelOptions>[0],
  kind: ModelListKind,
): Promise<ModelOption[]> {
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = fetchModelOptions(source, kind);
  cache.set(key, pending);
  pending.catch(() => {
    if (cache.get(key) === pending) cache.delete(key);
  });
  return pending;
}

/**
 * The models `conn`'s provider offers. Fetches only while `enabled`, so a
 * picker can pass "my list is open" and editing the key elsewhere doesn't
 * fetch per keystroke. The result is shared by every picker on the same
 * provider, key and endpoint.
 */
export function useModelOptions(
  conn: Omit<AiSettings, "model">,
  kind: ModelListKind,
  enabled: boolean,
): ModelOptions {
  const { provider, apiKey } = conn;
  const baseUrl =
    provider === "custom" ? (conn.customProvider?.baseUrl ?? "") : "";
  const unavailable = getEndpointError(conn);
  const key = JSON.stringify([provider, kind, apiKey, baseUrl]);

  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<
    (Settled & { key: string; attempt: number }) | null
  >(null);

  useEffect(() => {
    if (!enabled || unavailable) return;
    let current = true;
    loadModelOptions(key, { provider, apiKey, baseUrl }, kind).then(
      (models) => {
        if (current) setSettled({ key, attempt, models });
      },
      (error: unknown) => {
        if (!current) return;
        setSettled({
          key,
          attempt,
          error: error instanceof Error ? error.message : String(error),
        });
      },
    );
    return () => {
      current = false;
    };
  }, [enabled, unavailable, key, provider, apiKey, baseUrl, kind, attempt]);

  const retry = () => setAttempt((n) => n + 1);

  if (unavailable)
    return { status: "unavailable", message: unavailable, retry };
  if (settled?.key !== key || settled.attempt !== attempt) {
    return { status: "loading", retry };
  }
  return settled.models
    ? { status: "ready", models: settled.models, retry }
    : { status: "error", message: settled.error, retry };
}
