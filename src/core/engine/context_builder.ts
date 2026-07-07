import type { HistoryMessage, Memory, StoryCard } from "@/core/types/stories";
import type { ResolvedConfig } from "@/core/types/stories";
import type { ContextMessage } from "@/core/types/hooks";
import { countTokens } from "./tokenizer";

export interface ContextBuilderInput {
  /** Ordered root → leaf messages on the active branch. */
  activePath: HistoryMessage[];
  /** Memories whose messageIds are all within the active path. */
  activeMemories: Memory[];
  storyCards: StoryCard[];
  instructions: string;
  essentials: string;
  config: ResolvedConfig;
  /** Max tokens of story-card content to inject. 0 (or less) means unlimited. */
  storyCardBudget: number;
  /**
   * Ids of cards matched by semantic similarity this turn (from the embedding
   * matcher). Unioned with keyword trigger matches. Omit to disable.
   */
  semanticMatchIds?: Set<string>;
  /**
   * System-role messages produced by an input hook's `ctx.inject(...)`.
   * Inserted directly after the default system message and counted in
   * the token budget. Defaults to none.
   */
  injectedMessages?: ContextMessage[];
}

export interface ContextBuilderOutput {
  messages: ContextMessage[];
  /** Token count (model tokenizer). Used by the buildContext hook. */
  estimatedTokens: number;
  /** Story cards actually injected this turn (post budget), highest priority first. */
  activeStoryCards: StoryCard[];
  /** Matched story cards dropped because they didn't fit the token budget. */
  droppedStoryCardCount: number;
  hasOverflow: boolean;
  truncatedMessageCount: number;
}

/**
 * Validates if the current context fits within the model's context window.
 * Returns overflow info for logging and conditional truncation.
 */
export interface ContextFitResult {
  fits: boolean;
  overage: number;
  margin: number;
}

export function validateContextFit(
  estimatedTokens: number,
  contextWindow: number,
): ContextFitResult {
  const margin = contextWindow - estimatedTokens;
  const fits = margin >= 1000;
  const overage = Math.max(0, estimatedTokens - (contextWindow - 1000));

  return { fits, overage, margin };
}

/**
 * Dynamically resolves the trigger window by walking backwards from the most recent
 * message and accumulating tokens until the budget is exhausted.
 * Budget defaults to 10% of context window, minimum 5000 tokens.
 */
export function resolveTriggerWindow(
  activePath: HistoryMessage[],
  contextWindow: number,
): HistoryMessage[] {
  if (activePath.length === 0) return [];

  const tokenBudget = Math.max(Math.floor(contextWindow * 0.1), 5000);
  let accumulatedTokens = 0;
  const window: HistoryMessage[] = [];

  for (let i = activePath.length - 1; i >= 0; i--) {
    const message = activePath[i];
    const msgTokens = countTokens(message.text);

    if (accumulatedTokens + msgTokens > tokenBudget && window.length > 0) {
      break;
    }

    window.unshift(message);
    accumulatedTokens += msgTokens;
  }

  return window.length > 0 ? window : activePath.slice(-1);
}

/**
 * Keeps the most recent history messages that fit within `targetTokens`, always
 * keeping the last message. The preamble (system prompt, injected messages, and
 * the story-card block) is budgeted separately by the caller and never dropped
 * here — recent turns are what get shed under context pressure.
 */
function keepRecentHistory(
  history: ContextMessage[],
  targetTokens: number,
): { kept: ContextMessage[]; removedCount: number } {
  if (history.length === 0) return { kept: history, removedCount: 0 };

  let used = 0;
  const kept: ContextMessage[] = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const cost = countTokens(history[i].text);
    if (i === history.length - 1 || used + cost <= targetTokens) {
      kept.unshift(history[i]);
      used += cost;
    } else {
      return { kept, removedCount: i + 1 };
    }
  }
  return { kept, removedCount: 0 };
}

// Unicode-aware word boundaries: a trigger must not be flanked by another
// letter, number, or underscore, so "art" no longer matches inside "start".
const BOUNDARY_BEFORE = "(?<![\\p{L}\\p{N}_])";
const BOUNDARY_AFTER = "(?![\\p{L}\\p{N}_])";

/** True if `trigger` occurs in `text` as a whole word/phrase (case-insensitive). */
function triggerMatches(text: string, trigger: string): boolean {
  const t = trigger.trim();
  if (!t) return false;
  const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  try {
    return new RegExp(`${BOUNDARY_BEFORE}${escaped}${BOUNDARY_AFTER}`, "iu").test(
      text,
    );
  } catch {
    // Extremely defensive — should never throw since the trigger is escaped.
    return text.toLowerCase().includes(t.toLowerCase());
  }
}

/** The text a single card contributes to the injected story-card block. */
function renderStoryCard(card: StoryCard): string {
  return `[${card.title}]\n${card.content}`;
}

interface StoryCardSelection {
  included: StoryCard[];
  /** Matched-but-omitted cards that didn't fit the token budget this turn. */
  dropped: number;
}

/**
 * Chooses which story cards to inject this turn: skip disabled cards, keep
 * always-active ones and any whose trigger matches the recent window, sort by
 * priority (then recency), and fill up to `tokenBudget` (<= 0 means unlimited).
 */
function selectStoryCards(
  storyCards: StoryCard[],
  triggerWindow: HistoryMessage[],
  tokenBudget: number,
  semanticMatchIds?: Set<string>,
): StoryCardSelection {
  const recentText = triggerWindow.map((m) => m.text).join(" ");

  const matched = storyCards.filter((card) => {
    if (!card.enabled) return false;
    if (card.alwaysActive) return true;
    if (card.triggers.some((t) => triggerMatches(recentText, t))) return true;
    return semanticMatchIds?.has(card.id) ?? false;
  });

  matched.sort(
    (a, b) => (b.priority ?? 0) - (a.priority ?? 0) || b.updatedAt - a.updatedAt,
  );

  if (tokenBudget <= 0) return { included: matched, dropped: 0 };

  const included: StoryCard[] = [];
  let used = 0;
  for (const card of matched) {
    const cost = countTokens(renderStoryCard(card));
    // Skip (don't stop) — a smaller lower-priority card may still fit the budget.
    if (used + cost > tokenBudget) continue;
    included.push(card);
    used += cost;
  }
  return { included, dropped: matched.length - included.length };
}

/**
 * Validates that all memories have message IDs that exist within
 * the active path and form contiguous segments. Filters out broken memories.
 */
export function validateActiveMemories(
  memories: Memory[],
  activePath: HistoryMessage[],
): Memory[] {
  if (memories.length === 0 || activePath.length === 0) return memories;

  const pathIds = new Set(activePath.map((m) => m.id));
  const pathIndex = new Map(activePath.map((m, i) => [m.id, i]));

  return memories.filter((memory) => {
    if (!memory.messageIds.every((id) => pathIds.has(id))) {
      return false;
    }

    if (memory.messageIds.length > 1) {
      const indices = memory.messageIds
        .map((id) => pathIndex.get(id))
        .filter((i): i is number => i !== undefined);

      const sorted = [...indices].sort((a, b) => a - b);
      const isContiguous = sorted.every(
        (idx, i) => i === 0 || idx === sorted[i - 1] + 1,
      );

      if (!isContiguous) {
        return false;
      }
    }

    return true;
  });
}

/** Sums the token counts of every message's text (uses the cached tokenizer). */
function sumTokens(messages: ContextMessage[]): number {
  return messages.reduce((sum, msg) => sum + countTokens(msg.text), 0);
}

/**
 * Formats kicker text adaptively based on available token space.
 * Returns the kicker text and its estimated token count.
 */
export function formatKickerText(
  config: ResolvedConfig,
  availableTokens: number,
  isContinuation: boolean,
): { text: string; estimatedTokens: number } {
  // On a normal turn the last message is the player's action, so the narrator
  // describes its outcome. On a continuation (Continue) the last message is the
  // narrator's own prose — there is no "action above", so instructing it to
  // describe one makes the model invent a player action. Use a distinct
  // reminder that tells it to pick up the narration instead.
  const baseReminder = isContinuation
    ? "[System Note: You are the narrator. Continue the story from where it left off, advancing the scene naturally. DO NOT take any actions or write dialogue for the player.]"
    : "[System Note: You are the narrator. Describe the outcome of the player's action above, but DO NOT take any actions for them.]";

  if (availableTokens < 300) {
    return {
      text: baseReminder,
      estimatedTokens: countTokens(baseReminder),
    };
  }

  const parts: string[] = [];
  if (config.authorNotes.trim()) {
    parts.push(`[System Note: ${config.authorNotes}]`);
  }
  parts.push(baseReminder);

  const fullText = parts.join("\n");
  const tokens = countTokens(fullText);

  return { text: fullText, estimatedTokens: tokens };
}

export function buildDefaultContext(
  input: ContextBuilderInput,
): ContextBuilderOutput {
  const {
    activePath,
    activeMemories,
    storyCards,
    config,
    instructions,
    essentials,
    storyCardBudget,
  } = input;
  const injectedMessages = input.injectedMessages ?? [];

  const validatedMemories = validateActiveMemories(activeMemories, activePath);
  const triggerWindow = resolveTriggerWindow(
    activePath,
    config.params.contextWindow,
  );
  const { included: activeStoryCards, dropped: droppedStoryCardCount } =
    selectStoryCards(
      storyCards,
      triggerWindow,
      storyCardBudget,
      input.semanticMatchIds,
    );

  const systemParts: string[] = [config.prompts.defaultSystemPrompt];

  if (instructions.trim()) {
    systemParts.push(`[Instructions]\n${instructions}`);
  }

  if (essentials.trim()) {
    systemParts.push(`[World State & Essentials]\n${essentials}`);
  }

  if (validatedMemories.length > 0) {
    const memoryContent = validatedMemories.map((m) => m.content).join("\n\n");
    systemParts.push(`[Active Memories]\n${memoryContent}`);
  }

  // Story cards are no longer folded into the system message — they go in a
  // dedicated block placed right after the system/injected preamble (below).

  systemParts.push(
    `[Formatting Rules]\nCRITICAL: You are the narrator. You must describe the world and the consequences of the player's actions. Write in the second person ("You"). DO NOT write dialogue or actions for the player. Stop generating immediately after describing the environment's reaction.`,
  );

  const memorizedIds = new Set(validatedMemories.flatMap((m) => m.messageIds));
  const unsummarized = activePath.filter(
    (m) => !memorizedIds.has(m.id) && m.role !== "system",
  );

  const historyMessages: ContextMessage[] = unsummarized.map((m) => {
    let text = m.text;

    if (m.role === "user") {
      text = text.replace(/^>\s*/, "");
    }

    return { id: m.id, role: m.role as "user" | "assistant", text };
  });

  const systemMsg = systemParts.join("\n\n");

  // The story-card block: a dedicated user-role message (reference material for
  // the narrator), placed right after the system/injected preamble and before
  // the story history.
  const storyCardsMessage: ContextMessage | null =
    activeStoryCards.length > 0
      ? {
          id: null,
          role: "user",
          text: `[Relevant Story Cards]\n${activeStoryCards
            .map(renderStoryCard)
            .join("\n\n")}`,
        }
      : null;

  // Preamble = everything that precedes the history and is never truncated
  // away: the system message, hook-injected messages, and the story-card block.
  const preamble: ContextMessage[] = [
    { id: null, role: "system", text: systemMsg },
    ...injectedMessages,
    ...(storyCardsMessage ? [storyCardsMessage] : []),
  ];
  // Counted once and reused across the pre-/post-kicker and truncation estimates.
  const preambleTokens = sumTokens(preamble);
  const currentEstimate = preambleTokens + sumTokens(historyMessages);

  const availableForKicker =
    config.params.contextWindow - currentEstimate - 1000;
  // A continuation is any generation whose preceding turn is the narrator's own
  // message (Continue). A normal turn / retry ends on the player's message.
  const isContinuation =
    historyMessages.length > 0 &&
    historyMessages[historyMessages.length - 1].role === "assistant";
  const { text: kickerText } = formatKickerText(
    config,
    availableForKicker,
    isContinuation,
  );

  if (historyMessages.length > 0) {
    const lastMsg = historyMessages[historyMessages.length - 1];

    if (lastMsg.role === "user") {
      lastMsg.text += `\n\n---\n${kickerText}`;
    } else {
      historyMessages.push({ id: null, role: "user", text: kickerText });
    }
  } else {
    historyMessages.push({
      id: null,
      role: "user",
      text: `(The story begins.)\n\n---\n${kickerText}`,
    });
  }

  let history = historyMessages;
  let estimatedTokens = preambleTokens + sumTokens(history);

  const fitResult = validateContextFit(
    estimatedTokens,
    config.params.contextWindow,
  );

  let truncatedMessageCount = 0;

  if (!fitResult.fits) {
    // Keep the preamble whole; shed the oldest history to fit the remainder.
    const historyTarget = config.params.contextWindow - 1000 - preambleTokens;
    const { kept, removedCount } = keepRecentHistory(history, historyTarget);
    history = kept;
    truncatedMessageCount = removedCount;
    estimatedTokens = preambleTokens + sumTokens(history);
  }

  const messages: ContextMessage[] = [...preamble, ...history];

  return {
    messages,
    estimatedTokens,
    activeStoryCards,
    droppedStoryCardCount,
    hasOverflow: !fitResult.fits,
    truncatedMessageCount,
  };
}
