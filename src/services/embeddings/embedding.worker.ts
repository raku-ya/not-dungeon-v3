import * as Comlink from "comlink";
import { pipeline, env } from "@huggingface/transformers";

// Fetch models from the HF hub and let transformers.js cache them in the
// browser (IndexedDB). We never ship local model files.
env.allowLocalModels = false;

// A small, fast sentence-embedding model (384-dim, ~q8 ≈ tens of MB, cached
// after first download). Mean-pooled + L2-normalized so cosine == dot product.
const MODEL_ID = "Xenova/all-MiniLM-L6-v2";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let extractor: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let loading: Promise<any> | null = null;

function getExtractor() {
  if (extractor) return Promise.resolve(extractor);
  if (!loading) {
    loading = pipeline("feature-extraction", MODEL_ID, { dtype: "q8" }).then(
      (e) => {
        extractor = e;
        return e;
      },
    );
  }
  return loading;
}

const api = {
  /** Load/compile the model up front so the first real embed isn't slow. */
  async warmup(): Promise<void> {
    await getExtractor();
  },
  /** Mean-pooled, L2-normalized embeddings — one row per input text. */
  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const ext = await getExtractor();
    const output = await ext(texts, { pooling: "mean", normalize: true });
    return output.tolist() as number[][];
  },
};

Comlink.expose(api);
export type EmbeddingApi = typeof api;
