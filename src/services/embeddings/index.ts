import * as Comlink from "comlink";
import EmbeddingWorker from "./embedding.worker?worker";
import type { EmbeddingApi } from "./embedding.worker";

// The embedding worker is created lazily on first use, so nothing about
// transformers.js (a large dependency + model download) loads unless the
// semantic-matching feature is actually enabled.
let api: Comlink.Remote<EmbeddingApi> | null = null;

function getApi(): Comlink.Remote<EmbeddingApi> {
  if (!api) {
    api = Comlink.wrap<EmbeddingApi>(new EmbeddingWorker());
  }
  return api;
}

/** Embeds each text into an L2-normalized vector (mean-pooled). */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  return getApi().embed(texts);
}

/** Kicks off model loading ahead of the first real embedding call. */
export async function warmupEmbeddings(): Promise<void> {
  return getApi().warmup();
}

/** Cosine similarity for L2-normalized vectors — a plain dot product. */
export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) dot += a[i] * b[i];
  return dot;
}
