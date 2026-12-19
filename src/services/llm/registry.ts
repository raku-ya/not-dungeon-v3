import type { LLMProvider } from "./types";
import { LLMError } from "./errors";
import { LLMErrorCode } from "./types";

const _registry = new Map<string, LLMProvider>();

const BUILT_IN_PROVIDERS = [
  {
    id: "openai",
    label: "OpenAI / Compatible",
    baseURL: "https://api.openai.com/v1",
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    baseURL: "https://api.anthropic.com/v1",
  },
  {
    id: "ollama",
    label: "Ollama Proxy (local)",
    baseURL: "http://localhost:11434",
  },
  {
    id: "mistral",
    label: "Mistral AI",
    baseURL: "https://api.mistral.ai/",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseURL: "https://openrouter.ai/api/v1",
  },
] satisfies Pick<LLMProvider, "id" | "label" | "baseURL">[];

const providerLoaders: Record<string, () => Promise<unknown>> = {
  openai: () => import("./providers/openai"),
  anthropic: () => import("./providers/anthropic"),
  ollama: () => import("./providers/ollama"),
  mistral: () => import("./providers/mistral"),
  openrouter: () => import("./providers/openrouter"),
};
const providerLoads = new Map<string, Promise<LLMProvider>>();

export function register(provider: LLMProvider): void {
  _registry.set(provider.id, provider);
}

export function get(id: string): LLMProvider {
  const provider = _registry.get(id);
  if (!provider) {
    throw new LLMError(
      LLMErrorCode.UnknownProvider,
      `No LLM provider registered with id "${id}". ` +
      `Available: ${list().map((provider) => provider.id).join(", ") || "none"}`
    );
  }
  return provider;
}

/** Loads the selected adapter and its SDK on demand. */
export async function load(id: string): Promise<LLMProvider> {
  const registered = _registry.get(id);
  if (registered) return registered;

  const loader = providerLoaders[id];
  if (!loader) return get(id);

  let pending = providerLoads.get(id);
  if (!pending) {
    pending = loader()
      .then(() => get(id))
      .catch((err: unknown) => {
        if (err instanceof LLMError) throw err;
        throw new LLMError(
          LLMErrorCode.NetworkError,
          `Failed to load the ${id} provider: ${(err as Error).message}`,
        );
      })
      .finally(() => providerLoads.delete(id));
    providerLoads.set(id, pending);
  }

  return pending;
}

/** Metadata is available without loading the provider SDK. */
export function getInfo(
  id: string,
): Pick<LLMProvider, "id" | "label" | "baseURL"> {
  const provider = _registry.get(id);
  if (provider) return provider;

  const info = BUILT_IN_PROVIDERS.find((candidate) => candidate.id === id);
  if (!info) return get(id);
  return info;
}

/** All registered provider ids and labels — for the settings UI dropdown. */
export function list(): Array<{ id: string; label: string }> {
  const providers = new Map(
    BUILT_IN_PROVIDERS.map((provider) => [provider.id, provider]),
  );
  for (const provider of _registry.values()) {
    providers.set(provider.id, provider);
  }
  return [...providers.values()].map(({ id, label }) => ({ id, label }));
}