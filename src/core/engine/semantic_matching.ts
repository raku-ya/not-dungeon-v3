import type { StoryCard } from "@/core/types/stories";
import { embedTexts, cosineSimilarity } from "@/services/embeddings";

interface CachedVector {
  hash: string;
  vec: number[];
}

// Card vectors persist across turns, keyed by card id. Re-embedded only when a
// card's text changes (detected via a content hash), so per-turn work is one
// query embedding plus a handful of dot products.
const cardVectors = new Map<string, CachedVector>();

/** The text used to represent a card for embedding (title + triggers + body). */
function cardText(card: StoryCard): string {
  return [card.title, card.triggers.join(", "), card.content]
    .filter((s) => s.trim())
    .join("\n");
}

/** Cheap, stable string hash (djb2) to detect when a card's text changed. */
function hashText(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return h.toString(36);
}

/**
 * Returns the ids of cards whose meaning is close to the recent context, using
 * on-device embeddings (cosine similarity ≥ `threshold`). Additive to keyword
 * matching — callers union this with keyword matches. Only cards that could
 * *newly* match are considered (enabled, not already always-active, non-empty);
 * `alwaysActive` cards are always injected anyway.
 */
export async function semanticallyMatchCards(
  cards: StoryCard[],
  queryText: string,
  threshold: number,
): Promise<Set<string>> {
  const matched = new Set<string>();
  const query = queryText.trim();
  if (!query) return matched;

  const candidates = cards.filter(
    (c) => c.enabled && !c.alwaysActive && cardText(c).trim().length > 0,
  );
  if (candidates.length === 0) return matched;

  // Re-embed only cards whose text changed since we last saw them.
  const stale = candidates.filter((c) => {
    const cached = cardVectors.get(c.id);
    return !cached || cached.hash !== hashText(cardText(c));
  });
  if (stale.length > 0) {
    const vecs = await embedTexts(stale.map(cardText));
    stale.forEach((c, i) =>
      cardVectors.set(c.id, { hash: hashText(cardText(c)), vec: vecs[i] }),
    );
  }

  const [queryVec] = await embedTexts([query]);
  if (!queryVec) return matched;

  for (const c of candidates) {
    const cached = cardVectors.get(c.id);
    if (cached && cosineSimilarity(queryVec, cached.vec) >= threshold) {
      matched.add(c.id);
    }
  }
  return matched;
}
