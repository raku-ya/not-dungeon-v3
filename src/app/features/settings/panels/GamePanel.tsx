import { Flex, Text } from "@/app/components";
import { PanelLabel } from "../PanelLabel";
import { settingsStore } from "@/store";
import { AiOutlineInfoCircle } from "solid-icons/ai";
import { Show } from "solid-js";
import { warmupEmbeddings } from "@/services/embeddings";

export function GamePanel() {
  return (
    <Flex direction={"col"} class="gap-2 w-full">
      <PanelLabel>Game Settings</PanelLabel>
      <Flex direction={"col"} class="px-4 gap-2">
        <label class="flex gap-6 items-center cursor-pointer">
          <Text class="flex gap-2 items-center">
            <span>Count Input as an action</span>

            <div
              class="tooltip"
              data-tip="When enabled, turns makes two separate deltas for the user input and the AI's response."
            >
              <AiOutlineInfoCircle />
            </div>
          </Text>
          <input
            class="checkbox checkbox-primary"
            type="checkbox"
            checked={settingsStore.settings.Game.countInputsAsActions}
            onChange={(e) => {
              settingsStore.patch({
                Game: { countInputsAsActions: e.currentTarget.checked },
              });
            }}
          />
        </label>
        <label class="flex gap-6 items-center cursor-pointer">
          <Text class="flex gap-2 items-center">
            <span>Preserve Textbox on Fail</span>

            <div
              class="tooltip"
              data-tip="When enabled, if the current response fails, the old response is preserved and restored on the input."
            >
              <AiOutlineInfoCircle />
            </div>
          </Text>
          <input
            class="checkbox checkbox-primary"
            type="checkbox"
            checked={settingsStore.settings.Game.preserveTextboxOnFail}
            onChange={(e) => {
              settingsStore.patch({
                Game: { preserveTextboxOnFail: e.currentTarget.checked },
              });
            }}
          />
        </label>
        <label class="flex gap-6 items-center justify-between cursor-pointer">
          <Text class="flex gap-2 items-center">
            <span>Story card token budget</span>

            <div
              class="tooltip"
              data-tip="Max tokens of matched story-card content injected per request. Cards fill by priority until the budget is hit; the rest are dropped that turn. 0 = unlimited."
            >
              <AiOutlineInfoCircle />
            </div>
          </Text>
          <input
            class="input input-sm w-28"
            type="number"
            min={0}
            value={settingsStore.settings.Game.storyCardTokenBudget}
            onInput={(e) => {
              settingsStore.patch({
                Game: {
                  storyCardTokenBudget: Number(e.currentTarget.value) || 0,
                },
              });
            }}
          />
        </label>
        <label class="flex gap-6 items-center justify-between cursor-pointer">
          <Text class="flex gap-2 items-center">
            <span>Semantic story-card matching</span>

            <div
              class="tooltip"
              data-tip="Also match story cards by meaning (on-device embeddings), not just keyword triggers. Downloads a small model once on first use."
            >
              <AiOutlineInfoCircle />
            </div>
          </Text>
          <input
            class="checkbox checkbox-primary"
            type="checkbox"
            checked={settingsStore.settings.Game.semanticStoryCards}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              settingsStore.patch({ Game: { semanticStoryCards: on } });
              // Start the (one-time) model download in the background so the
              // first turn isn't stalled by it.
              if (on) warmupEmbeddings().catch(() => {});
            }}
          />
        </label>
        <Show when={settingsStore.settings.Game.semanticStoryCards}>
          <label class="flex gap-6 items-center justify-between cursor-pointer">
            <Text class="flex gap-2 items-center">
              <span>Semantic match threshold</span>

              <div
                class="tooltip"
                data-tip="Cosine-similarity cutoff (0–1). Higher = stricter, fewer matches. ~0.5 is a good start."
              >
                <AiOutlineInfoCircle />
              </div>
            </Text>
            <input
              class="input input-sm w-28"
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={settingsStore.settings.Game.semanticThreshold}
              onInput={(e) => {
                settingsStore.patch({
                  Game: { semanticThreshold: Number(e.currentTarget.value) || 0 },
                });
              }}
            />
          </label>
        </Show>
      </Flex>
    </Flex>
  );
}
