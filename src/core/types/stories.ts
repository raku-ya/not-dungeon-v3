import type { ModelParams, PromptSettings } from "./settings";
import type { EnabledPlugin } from "./plugins";

/**
 * The four "files" shown in the scripts panel.
 *
 *   input     — exports / defines onInput(ctx)
 *   buildContext — exports / defines buildContext(ctx)
 *   output    — exports / defines onOutput(ctx)
 *   library   — shared variables and helpers, executed first,
 *               its scope is available to the other three files
 *
 * All four are plain JS strings executed in a sandbox.
 * Scripts are NOT tracked by the delta/undo system.
 */
export interface ScriptBundle {
  library: string;
  input: string;
  buildContext: string;
  output: string;
}

/**
 * The subset of global settings that a scenario or story
 * is allowed to override. Never contains endpoint / apiKey /
 * model — those are global-only.
 *
 * Resolution order (last write wins):
 *   GlobalSettings → Scenario.override → Story.override
 */
export interface ConfigOverride {
  /** Replaces the global default system prompt when set. */
  prompts: Partial<PromptSettings>
}

/**
 * A single reasoning block emitted by a model that supports
 * extended thinking (e.g. Claude with thinking enabled).
 * Displayed in the thinking panel, collapsible, linked to the
 * message that produced it.
 */
export interface ThinkingBlock {
  id: string;
  /** ID of the HistoryMessage this thinking block belongs to. */
  messageId: string;
  content: string;
}

/**
 * A single "turn" in the story history as stored internally.
 *
 * IMPORTANT — this does NOT map 1-to-1 with messages sent to
 * the API. By default the context builder composes the entire
 * history (or its summarised memories) into a single user
 * message, and the model simply continues. The role field here
 * is for internal bookkeeping only.
 *
 *   role "user"      — player input or injected system text
 *   role "assistant" — model output
 *   role "system"    — injected by a hook (never sent as-is)
 */
export type MessageRole = "user" | "assistant" | "system";

export interface HistoryMessage {
  id: string;
  role: MessageRole;
  parentId: string | null
  /** The final rendered text after all output hooks have run. */
  text: string;
  thinkingBlocks: ThinkingBlock[];
  /**
   * Unix timestamp (ms). Also used to sort messages and to
   * anchor memories to a point in time.
   */
  createdAt: number;
  /**
   * Set when the message was edited after initial generation.
   * Used to show an "edited" indicator in the UI.
   */
  editedAt?: number;
  /**
   * Steering notes provided by the user for retry/continueStory.
   * Stored as metadata (like thinking blocks) but not persisted
   * to history—one-time guidance only.
   */
  steeringNotes?: string;
}

/**
 * A memory is a model-generated summary of a contiguous range
 * of history messages. When building the context for a new
 * request, the context builder substitutes the summarised
 * messages with their memory to stay within the context window.
 *
 * Memories are shown in the memories panel and are editable.
 */
export interface Memory {
  id: string;
  /** Human-readable summary text. Editable by the user. */
  content: string;
  /** IDs of the HistoryMessages this memory covers. */
  messageIds: string[]
  createdAt: number;
  /** Set if the user manually edited the memory content. */
  editedAt?: number;
  /** Estimated token count of the summary (for truncation and margin checks). */
  estimatedTokens?: number;
  /** Track how many times this memory has been included in subsequent summaries (prevent cascading). */
  summarizationDepth?: number;
}

/**
 * A story card is a reusable piece of world information
 * (characters, locations, lore, rules) that is injected into
 * the context when any of its trigger keywords appear in the
 * recent history.
 *
 * Cards are defined on a scenario and can be added/edited/
 * removed per-adventure. All such mutations are tracked as
 * deltas so they can be undone.
 */
export interface StoryCard {
  id: string;
  title: string;
  /** The text injected into context when this card is triggered. */
  content: string;
  /**
   * Case-insensitive keywords. If any appear in the recent
   * context window the card is included in the next request.
   * An empty array means the card is always included.
   */
  triggers: string[];
  /**
   * Free-form tags for grouping cards in the UI.
   * e.g. "character", "location", "lore", "rule"
   */
  tags: string[];
  /** When false the card never triggers — a user-controlled off switch. */
  enabled: boolean;
  /**
   * When true (and enabled) the card is always injected, regardless of triggers.
   * When false the card is injected only when a trigger matches recent context.
   */
  alwaysActive: boolean;
  /**
   * Higher-priority cards are injected first and survive the token budget when
   * many cards match at once. Defaults to 0.
   */
  priority: number;
  createdAt: number;
  updatedAt: number;
}

/**
 * The shape used to create or edit a story card (from the UI, scripts, or the
 * generator) — everything the engine assigns is omitted, and the newer
 * selection fields are optional so callers can rely on defaults.
 */
export type StoryCardInput = Omit<
  StoryCard,
  "id" | "createdAt" | "updatedAt" | "enabled" | "alwaysActive" | "priority"
> &
  Partial<Pick<StoryCard, "enabled" | "alwaysActive" | "priority">>;

/**
 * A Story is a single playthrough of a scenario.
 * It carries its own description, author notes, story card
 * overrides, script overrides, and the full session state.
 */
export interface Story {
  id: string;
  /** The scenario this story was started from. */
  scenarioId?: string;

  name: string;
  thumbnailId?: string;

  /** The prompt at the very beginning of the story. */
  openingPrompt: string;
  
  /**
   * Story-specific description (separate from the scenario's).
   * Shown in the story editing modal.
   */
  description: string;

  /**
   * Story-specific author's notes. Seeded from the scenario's notes when the
   * story is created, but from then on this is the sole source used to build
   * context — the parent scenario's notes are not re-merged at play time.
   */
  authorNotes: string;

  /**
   * Rules, guidelines, and topics to avoid. Injected into the
   * system message after the system prompt. Author-controlled
   * only — not exposed to hooks.
   */
  instructions: string;
 
  /**
   * Important world/story details (setting, characters, etc).
   * Injected into the system message after instructions.
   * Readable and mutable by hooks — mutations are delta-tracked.
   */
  essentials: string;
 
  /**
   * A JSON-serialisable object never sent to the AI.
   * Used by scripts as persistent hook state across turns.
   * Readable and mutable by hooks — mutations are delta-tracked.
   * Not present on Scenario — this is per-playthrough only.
   */
  scriptState: Record<string, unknown>;

  /**
   * key value memory that persists. Does not get tracked by deltas,
   * only use this for storing settings and configurations, otherwise
   * use scriptState
   */
  kvMemory: Record<string, unknown>;

  messages: HistoryMessage[];
  currentLeafId: string | null
  memories: Memory[];
  storyCards: StoryCard[];

  /**
   * Story-level scripts. Each hook function here overrides
   * the corresponding function from the scenario's ScriptBundle.
   * An empty string means "use the scenario's version".
   * The library file is concatenated: scenario.library runs
   * first, then story.library.
   */
  scripts: Partial<ScriptBundle>;

  /**
   * Plugins this story has opted into, with per-story config. Each
   * references a globally-installed plugin by id and runs after the
   * scenario/story scripts. Not delta-tracked (configuration).
   */
  enabledPlugins?: EnabledPlugin[];

  override: ConfigOverride;

  createdAt: number;
  updatedAt: number;
  lastPlayedAt: number;
}

/**
 * The fully resolved configuration for a single AI request.
 * Computed by store/config.ts by merging:
 *   GlobalSettings → Scenario.override → Story.override
 *
 * This is what the engine and API client actually use.
 * Never stored — always derived.
 */
export interface ResolvedConfig {
  providerId: string;
  endpoint: string;
  apiKey: string;
  model: string;
  authorNotes: string;
  params: ModelParams;
  prompts: PromptSettings;
}