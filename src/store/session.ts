import {
  createStore,
  produce,
  reconcile,
  StoreSetter,
  unwrap,
} from "solid-js/store";
import { createMemo } from "solid-js";
import { saveStory, saveThumbnail, touchStory } from "@/services/db";
import { libraryStore } from "./library";
import type {
  Story,
  HistoryMessage,
  Memory,
  StoryCard,
  ScriptBundle,
} from "@/core/types/stories";
import type { Session, Delta, DeltaTransaction } from "@/core/types/sessions";
import type { EnabledPlugin } from "@/core/types/plugins";
import { validateActiveMemories } from "@/core/engine/context_builder";
import {
  coerceScriptState,
  pruneUnreachableMessages,
  pruneDanglingMemories,
  normalizeStoryCard,
} from "@/core/utils/storyIO";
import { isEqual } from "lodash";

interface SessionState {
  story: Story | null;
  session: Session | null;
}

const [state, setState] = createStore<SessionState>({
  story: null,
  session: null,
});

/**
 * The ordered list of messages on the currently active branch,
 * from root to current leaf. Recomputed whenever currentLeafId
 * or the messages array changes.
 */
const activePath = createMemo<HistoryMessage[]>(() => {
  const story = state.story;
  if (!story || story.currentLeafId === null) return [];

  const byId = new Map(story.messages.map((m) => [m.id, m]));
  const path: HistoryMessage[] = [];
  let current = byId.get(story.currentLeafId);

  while (current) {
    path.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }

  return path;
});

/**
 * The memories whose messageIds are all present in the current
 * active path and form contiguous segments. Irrelevant branch
 * memories and memories with broken ID sequences are excluded.
 */
const activeMemories = createMemo<Memory[]>(() => {
  const story = state.story;
  if (!story) return [];
  const path = activePath();
  return validateActiveMemories(story.memories, path);
});

const siblingLeaves = createMemo<HistoryMessage[]>(() => {
  const story = state.story;
  if (!story || !story.currentLeafId) return [];

  const currentLeaf = story.messages.find((m) => m.id === story.currentLeafId);
  if (!currentLeaf) return [];

  return story.messages.filter(
    (m) => m.parentId === currentLeaf.parentId && m.id !== story.currentLeafId,
  );
});

let _saveTimer: ReturnType<typeof setTimeout> | null = null;
const SAVE_DEBOUNCE_MS = 1000;

function scheduleSave(): void {
  if (_saveTimer !== null) clearTimeout(_saveTimer);
  _saveTimer = setTimeout(async () => {
    _saveTimer = null;
    if (!state.story) return;
    await saveStory(unwrap(state.story));
    libraryStore.syncStory(state.story);
  }, SAVE_DEBOUNCE_MS);
}

async function open(story: Story): Promise<void> {
  _activeMutation = null;
  const now = Date.now();
  await touchStory(story.id);

  // Repair referential integrity as the story enters the session — the single
  // choke point for both DB-loaded and freshly-created stories. Older builds
  // could leave orphaned message branches (dangling parentId) and memories
  // pointing at deleted messages; drop both. Also migrate legacy string
  // scriptState. The healed story is re-persisted by the normal save path.
  const prunedMessages = pruneUnreachableMessages(
    story.messages,
    story.currentLeafId,
  );
  const prunedMemories = pruneDanglingMemories(
    story.memories,
    prunedMessages.messages,
  );
  if (prunedMessages.removed > 0 || prunedMemories.removed > 0) {
    console.warn(
      `[session] Repaired story on open: pruned ${prunedMessages.removed} orphaned message(s) and ${prunedMemories.removed} dangling memory/memories.`,
    );
  }

  const activeStory = {
    ...story,
    messages: prunedMessages.messages,
    currentLeafId: prunedMessages.currentLeafId,
    memories: prunedMemories.memories,
    storyCards: story.storyCards.map(normalizeStoryCard),
    scriptState: coerceScriptState(story.scriptState),
    lastPlayedAt: now,
  };
  libraryStore.syncStory(activeStory);

  const session: Session = {
    storyId: activeStory.id,
    activePath: [],
    undoStack: [],
    redoStack: [],
    isGenerating: false,
    isProcessing: false,
    pendingTransactionId: null,
  };

  setState(reconcile({ story: activeStory, session }));

  if (activeStory.openingPrompt.trim() && activeStory.messages.length === 0) {
    const openingMessage: HistoryMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text: activeStory.openingPrompt,
      parentId: null,
      thinkingBlocks: [],
      createdAt: Date.now(),
    };
    sessionStore.beginTransaction("Opening prompt");
    sessionStore.enqueue({ type: "message:add", message: openingMessage });
    sessionStore.commit();
  }
}

function close(): void {
  _activeMutation = null;
  if (_saveTimer !== null) {
    clearTimeout(_saveTimer);
    _saveTimer = null;
  }
  setState(reconcile({ story: null, session: null }));
}

function applyDeltaToStory(story: Story, delta: Delta): void {
  switch (delta.type) {
    case "message:add":
      story.messages.push(delta.message);
      story.currentLeafId = delta.message.id;
      break;
    case "message:edit": {
      const msg = story.messages.find((m) => m.id === delta.messageId);
      if (msg) {
        msg.text = delta.next;
        msg.editedAt = Date.now();
      }
      break;
    }
    case "message:remove":
      story.messages = story.messages.filter((m) => m.id !== delta.message.id);
      if (story.currentLeafId === delta.message.id) {
        story.currentLeafId = delta.message.parentId;
      }
      break;
    case "memory:add":
      story.memories.push(delta.memory);
      break;
    case "memory:edit": {
      const mem = story.memories.find((m) => m.id === delta.memoryId);
      if (mem) {
        mem.content = delta.next;
        mem.editedAt = Date.now();
      }
      break;
    }
    case "memory:remove":
      story.memories = story.memories.filter((m) => m.id !== delta.memory.id);
      break;
    case "storyCard:add":
      story.storyCards.push(delta.card);
      break;
    case "storyCard:edit": {
      const card = story.storyCards.find((c) => c.id === delta.cardId);
      if (card) Object.assign(card, delta.next, { updatedAt: Date.now() });
      break;
    }
    case "storyCard:remove":
      story.storyCards = story.storyCards.filter((c) => c.id !== delta.card.id);
      break;
    case "essentials:edit":
      story.essentials = delta.next;
      break;
    case "scriptState:edit":
      story.scriptState = delta.next;
      break;
    default:
      delta satisfies never;
  }
}

function isRemovalDelta(
  delta: Delta,
): delta is Extract<
  Delta,
  { type: "message:remove" | "memory:remove" | "storyCard:remove" }
> {
  return (
    delta.type === "message:remove" ||
    delta.type === "memory:remove" ||
    delta.type === "storyCard:remove"
  );
}

function applyRemovalBatch(
  story: Story,
  deltas: Extract<
    Delta,
    { type: "message:remove" | "memory:remove" | "storyCard:remove" }
  >[],
): void {
  const first = deltas[0];
  if (!first) return;

  if (first.type === "message:remove") {
    const removedIds = new Set<string>();
    for (const delta of deltas) {
      if (delta.type !== "message:remove") break;
      removedIds.add(delta.message.id);
      if (story.currentLeafId === delta.message.id) {
        story.currentLeafId = delta.message.parentId;
      }
    }
    story.messages = story.messages.filter(
      (message) => !removedIds.has(message.id),
    );
  } else if (first.type === "memory:remove") {
    const removedIds = new Set(
      deltas.flatMap((delta) =>
        delta.type === "memory:remove" ? [delta.memory.id] : [],
      ),
    );
    story.memories = story.memories.filter((memory) => !removedIds.has(memory.id));
  } else {
    const removedIds = new Set(
      deltas.flatMap((delta) =>
        delta.type === "storyCard:remove" ? [delta.card.id] : [],
      ),
    );
    story.storyCards = story.storyCards.filter((card) => !removedIds.has(card.id));
  }
}

function applyDeltas(deltas: Delta[]): void {
  setState(
    "story",
    produce((story) => {
      if (!story) return;

      for (let index = 0; index < deltas.length; index++) {
        const delta = deltas[index];
        if (isRemovalDelta(delta)) {
          const batch = [delta];
          while (
            index + 1 < deltas.length &&
            isRemovalDelta(deltas[index + 1]) &&
            deltas[index + 1].type === delta.type
          ) {
            batch.push(deltas[++index] as typeof delta);
          }
          applyRemovalBatch(story, batch);
        } else {
          applyDeltaToStory(story, delta);
        }
      }
    }),
  );
}

function applyDelta(delta: Delta): void {
  applyDeltas([delta]);
}

function invertDelta(delta: Delta): Delta {
  switch (delta.type) {
    case "message:add":
      return { type: "message:remove", message: delta.message };
    case "message:remove":
      return { type: "message:add", message: delta.message };
    case "message:edit":
      return {
        type: "message:edit",
        messageId: delta.messageId,
        prev: delta.next,
        next: delta.prev,
      };
    case "memory:add":
      return { type: "memory:remove", memory: delta.memory };
    case "memory:remove":
      return { type: "memory:add", memory: delta.memory };
    case "memory:edit":
      return {
        type: "memory:edit",
        memoryId: delta.memoryId,
        prev: delta.next,
        next: delta.prev,
      };
    case "storyCard:add":
      return { type: "storyCard:remove", card: delta.card };
    case "storyCard:remove":
      return { type: "storyCard:add", card: delta.card };
    case "storyCard:edit":
      return {
        type: "storyCard:edit",
        cardId: delta.cardId,
        prev: delta.next,
        next: delta.prev,
      };
    case "essentials:edit":
      return { type: "essentials:edit", prev: delta.next, next: delta.prev };
    case "scriptState:edit":
      return { type: "scriptState:edit", prev: delta.next, next: delta.prev };
    default:
      delta satisfies never;
      return delta;
  }
}

/**
 * Opens a new pending transaction. The engine calls this when a
 * turn begins. Returns the transaction id.
 */
function beginTransaction(description: string): string {
  const id = crypto.randomUUID();
  setState("session", "pendingTransactionId", id);

  _pendingDescription = description;
  _pendingDeltas = [];
  return id;
}

let _pendingDescription = "";
let _pendingDeltas: Delta[] = [];

/**
 * Enqueues a delta into the pending transaction and immediately
 * applies it to the story. The engine calls this for each
 * individual mutation during a turn.
 */
function enqueue(delta: Delta): void {
  _pendingDeltas.push(delta);
  applyDelta(delta);
}

function enqueueMany(deltas: Delta[]): void {
  _pendingDeltas.push(...deltas);
  applyDeltas(deltas);
}

/**
 * Commits the pending transaction onto the undo stack and
 * clears the redo stack. Schedules a DB save.
 */
function commit(): void {
  if (!state.session?.pendingTransactionId) return;

  const transaction: DeltaTransaction = {
    id: state.session.pendingTransactionId,
    description: _pendingDescription,
    deltas: _pendingDeltas,
    timestamp: Date.now(),
  };

  setState(
    "session",
    produce((session) => {
      if (session) {
        session.undoStack.push(transaction);
        session.redoStack = [];
        session.pendingTransactionId = null;
      }
    }),
  );

  _pendingDeltas = [];
  _pendingDescription = "";
  scheduleSave();
}

/**
 * Discards the pending transaction and reverts its applied deltas.
 * Called when a turn errors out mid-way.
 */
function rollback(): void {
  applyDeltas([..._pendingDeltas].reverse().map(invertDelta));
  _pendingDeltas = [];
  _pendingDescription = "";
  setState("session", "pendingTransactionId", null);
}

let _activeMutation: symbol | null = null;

async function runMutation(action: () => void): Promise<void> {
  if (!state.session || state.session.isGenerating || _activeMutation) return;

  const token = Symbol();
  _activeMutation = token;
  setState("session", "isProcessing", true);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  try {
    if (_activeMutation === token && state.session?.isProcessing) action();
  } finally {
    if (_activeMutation === token) {
      _activeMutation = null;
      if (state.session) setState("session", "isProcessing", false);
    }
  }
}

function undo(): Promise<void> {
  return runMutation(() => {
    const session = state.session;
    const transaction = session?.undoStack.at(-1);
    if (!session || !transaction) return;

    applyDeltas([...transaction.deltas].reverse().map(invertDelta));
    setState(
      "session",
      produce((current) => {
        if (current) {
          current.undoStack.pop();
          current.redoStack.push(transaction);
        }
      }),
    );
    scheduleSave();
  });
}

function redo(): Promise<void> {
  return runMutation(() => {
    const session = state.session;
    const transaction = session?.redoStack.at(-1);
    if (!session || !transaction) return;

    applyDeltas(transaction.deltas);
    setState(
      "session",
      produce((current) => {
        if (current) {
          current.redoStack.pop();
          current.undoStack.push(transaction);
        }
      }),
    );
    scheduleSave();
  });
}

function setGenerating(value: boolean): void {
  setState("session", "isGenerating", value);
}

/**
 * Switches the active branch by setting currentLeafId directly.
 * Used when the user clicks a sibling branch (retry).
 * Not a delta operation — branch selection is not undoable.
 */
function switchBranch(leafId: string | null): void {
  setState("story", "currentLeafId", leafId);
  scheduleSave();
}

function deleteMessage(messageId: string): void {
  void runMutation(() => deleteMessageNow(messageId));
}

function deleteMessageNow(messageId: string): void {
  const story = sessionStore.story;
  if (!story) return;

  const target = story.messages.find((m) => m.id === messageId);
  if (!target) return;

  const childrenByParent = new Map<string, HistoryMessage[]>();
  for (const m of story.messages) {
    if (m.parentId) {
      const siblings = childrenByParent.get(m.parentId);
      if (siblings) siblings.push(m);
      else childrenByParent.set(m.parentId, [m]);
    }
  }

  const subtree: HistoryMessage[] = [];
  const queue: HistoryMessage[] = [target];
  for (let index = 0; index < queue.length; index++) {
    const m = queue[index];
    subtree.push(m);
    for (const child of childrenByParent.get(m.id) ?? []) queue.push(child);
  }

  const removedIds = new Set(subtree.map((m) => m.id));
  const staleMemories = story.memories.filter((mem) =>
    mem.messageIds.some((id) => removedIds.has(id)),
  );

  sessionStore.beginTransaction("Delete message");
  enqueueMany([
    ...staleMemories.map(
      (memory): Delta => ({ type: "memory:remove", memory: unwrap(memory) }),
    ),
    ...subtree.reverse().map(
      (message): Delta => ({
        type: "message:remove",
        message: unwrap(message),
      }),
    ),
  ]);
  sessionStore.commit();
}

function eraseLastMessage(): void {
  const currentLeafId = sessionStore.story?.currentLeafId;
  if (currentLeafId) deleteMessage(currentLeafId);
}

/**
 * Edits an existing message in-place without generating a new response.
 * Useful for fixing typos or manually tweaking the AI's response.
 * Because it uses deltas, this action is fully undoable.
 */
export function editMessage(messageId: string, newText: string): void {
  const story = sessionStore.story;
  if (!story) return;

  const msg = story.messages.find((m) => m.id === messageId);
  if (!msg || msg.text === newText) return;

  sessionStore.beginTransaction("Edit message");
  sessionStore.enqueue({
    type: "message:edit",
    messageId,
    prev: msg.text,
    next: newText,
  });
  sessionStore.commit();
}

/**
 * Edits the essentials (world/story details) section of the current story.
 * Changes are tracked as deltas and fully undoable.
 * Used for maintaining important world/character/setting information.
 */
export function editEssentials(newText: string): void {
  const story = sessionStore.story;
  if (!story || story.essentials === newText) return;

  sessionStore.beginTransaction("Edit essentials");
  sessionStore.enqueue({
    type: "essentials:edit",
    prev: story.essentials,
    next: newText,
  });
  sessionStore.commit();
}

/**
 * Edits the script state (persistent JSON data for hooks) of the current story.
 * Changes are tracked as deltas and fully undoable.
 * Used for maintaining script-controlled game state that persists across turns.
 */
export function editScriptState(newState: Record<string, unknown>): void {
  const story = sessionStore.story;
  if (!story || isEqual(unwrap(story.scriptState), newState)) return;

  sessionStore.beginTransaction("Edit script state");
  sessionStore.enqueue({
    type: "scriptState:edit",
    prev: unwrap(story.scriptState),
    next: newState,
  });
  sessionStore.commit();
}

/**
 * Updates story metadata (name, description, authorNotes, instructions) during play.
 * These changes are NOT tracked as deltas (not essential to gameplay).
 * Pass only the properties you want to update.
 */
export function editStoryMetadata(
  updates: Partial<
    Pick<
      Story,
      "name" | "description" | "authorNotes" | "instructions" | "kvMemory"
    >
  >,
): void {
  const story = sessionStore.story;
  if (!story) return;

  const hasChanges = Object.entries(updates).some(
    ([key, value]) => story[key as keyof typeof updates] !== value,
  );

  if (!hasChanges) return;

  setState("story", updates);
  scheduleSave();
}

export function editKvMemory(data: Record<string, unknown>) {
  const kv = sessionStore.story?.kvMemory;
  if (!kv) return;

  const hasChanges = Object.entries(data).some(
    ([key, value]) => kv[key as keyof typeof data] !== value,
  );

  if (!hasChanges) return;

  setState("story", "kvMemory", data);
  scheduleSave();
}

/**
 * Updates the active story's thumbnail.
 * Saves the new blob to the database to generate an ID, updates the session state,
 * and schedules a background save (which automatically handles garbage collecting the old thumbnail).
 * Pass `null` to clear the current thumbnail.
 */
async function editThumbnail(blob: Blob | null): Promise<void> {
  if (!state.story) return;

  let newThumbnailId: string | undefined = undefined;

  if (blob) {
    newThumbnailId = await saveThumbnail(blob);
  }

  setState("story", "thumbnailId", newThumbnailId);
  scheduleSave();
}

export function editScripts(updates: Partial<ScriptBundle>): void {
  const scripts = sessionStore.story?.scripts;
  if (!scripts) return;

  const hasChanges = Object.entries(updates).some(
    ([key, value]) => scripts[key as keyof typeof updates] !== value,
  );

  if (!hasChanges) return;

  setState("story", "scripts", updates);
  scheduleSave();
}

/**
 * Replaces the story's enabled-plugin list (opt-ins + per-plugin config).
 * Configuration, not gameplay — not delta-tracked, just persisted.
 */
export function setEnabledPlugins(next: EnabledPlugin[]): void {
  const story = sessionStore.story;
  if (!story) return;
  setState("story", "enabledPlugins", next);
  scheduleSave();
}

function editMemory(
  memoryId: string,
  memory: string | ((prev: string) => string),
) {
  const memories = activeMemories();
  if (!memories) return;
  const prev = activeMemories().find((m) => m.id === memoryId)?.content;
  let next: string;
  if (!prev) return;
  beginTransaction(`editing memory: ${memoryId}`);
  if (typeof memory === "function") {
    next = memory(prev);
  } else {
    next = memory;
  }
  enqueue({
    type: "memory:edit",
    prev,
    next,
    memoryId,
  });
  commit();
}

function addStoryCard(card: StoryCard | StoryCard[]) {
  const storyCards = sessionStore.story?.storyCards;
  if (!storyCards) return;
  beginTransaction("adding story card/s");
  if (Array.isArray(card)) {
    card.forEach((c) => {
      enqueue({
        type: "storyCard:add",
        card: c,
      });
    });
  } else {
    enqueue({
      type: "storyCard:add",
      card,
    });
  }
  commit();
}

function editStoryCard(
  cardId: string,
  card: StoryCard | ((prev: StoryCard) => StoryCard),
) {
  const storyCards = sessionStore.story?.storyCards;
  if (!storyCards) return;

  const index = state.story!.storyCards.findIndex((item) => item.id === cardId);

  if (index === -1)
    throw new Error(`Story card with id ${cardId} does not exist`);

  const prev = storyCards[index];
  const next = typeof card === "function" ? card(prev) : card;

  beginTransaction(`Editing story card ${cardId}`);
  enqueue({
    type: "storyCard:edit",
    cardId,
    prev,
    next,
  });
  commit();
}

function removeStoryCard(cardId: string) {
  const storyCards = sessionStore.story?.storyCards;
  if (!storyCards) return;

  const index = state.story!.storyCards.findIndex((item) => item.id === cardId);

  if (index === -1)
    throw new Error(`Story card with id ${cardId} does not exist`);

  const card = storyCards[index];

  beginTransaction(`deleting story card ${cardId}`);
  enqueue({
    type: "storyCard:remove",
    card,
  });
  commit();
}

export const sessionStore = {
  get story() {
    return state.story;
  },
  get session() {
    return state.session;
  },
  get activePath() {
    return activePath();
  },
  get activeMemories() {
    return activeMemories();
  },
  get siblingLeaves() {
    return siblingLeaves();
  },
  get isGenerating() {
    return state.session?.isGenerating ?? false;
  },
  get isBusy() {
    return (
      state.session?.isGenerating === true ||
      state.session?.isProcessing === true
    );
  },
  get canUndo() {
    return (state.session?.undoStack.length ?? 0) > 0;
  },
  get canRedo() {
    return (state.session?.redoStack.length ?? 0) > 0;
  },

  open,
  close,

  beginTransaction,
  enqueue,
  commit,
  rollback,
  setGenerating,

  undo,
  redo,
  switchBranch,
  eraseLastMessage,
  deleteMessage,
  editMessage,
  editEssentials,
  editScriptState,
  editStoryMetadata,
  editScripts,
  editThumbnail,
  addStoryCard,
  editStoryCard,
  removeStoryCard,
  editMemory,
  editKvMemory,
  setEnabledPlugins,
};
