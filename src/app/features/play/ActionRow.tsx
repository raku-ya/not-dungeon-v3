import { Text } from "@/app/components";
import { cancel, continueStory, run } from "@/core/engine/engine";
import { settingsStore, sessionStore } from "@/store";
import { cn } from "@/utils";
import { FiPlay, FiSend, FiSkipForward } from "solid-icons/fi";
import { FaSolidStop } from "solid-icons/fa";
import { Match, Show, Switch, createSignal, onCleanup } from "solid-js";
import { toast } from "solid-sonner";
import { usePlay, type PlayModes } from "./context";
// @ts-ignore
import TextareaAutosize from "solid-textarea-autosize";

export function ActionRow() {
  const { onLog, onChunk } = usePlay();
  const [currentMode, setCurrentMode] = createSignal<PlayModes>("next");
  const [input, setInput] = createSignal("");

  const send = async () => {
    const message = input().trim();
    setInput("");
    try {
      if (currentMode() === "next") {
        await run(message, onLog, onChunk);
      } else {
        await continueStory({
          notes: message,
          onLog,
          onChunk,
        });
      }
    } catch (e) {
      toast.error(`Error [${(e as any).code}]: ${(e as any).message}`);
      if (settingsStore.settings.Game.preserveTextboxOnFail) {
        setInput(message);
      }
    } finally {
      setCurrentMode("next");
    }
  };

  onCleanup(cancel);

  return (
    <div class="w-full bg-base-200 p-3 md:p-4 rounded-xl flex items-center gap-2">
      <button
        class={cn(
          "btn btn-soft flex-none max-md:btn-circle rounded-xl",
          currentMode() === "next" && "btn-active btn-accent",
          input() !== ""
            ? currentMode() !== "next"
              ? "hidden"
              : "btn-circle"
            : "",
        )}
        onClick={() => setCurrentMode("next")}
        disabled={sessionStore.isBusy}
      >
        <Text>
          <FiPlay />
        </Text>
        <Show when={input() === ""}>
          <Text class={"hidden md:flex"}>Turn</Text>
        </Show>
      </button>
      <button
        class={cn(
          "btn btn-soft flex-none max-md:btn-circle rounded-xl",
          currentMode() === "continue" && "btn-active btn-accent",
          input() !== ""
            ? currentMode() !== "continue"
              ? "hidden"
              : "btn-circle"
            : "",
        )}
        onClick={() => setCurrentMode("continue")}
        disabled={sessionStore.isBusy}
      >
        <Text>
          <FiSkipForward />
        </Text>
        <Show when={input() === ""}>
          <Text class="hidden md:flex">Continue</Text>
        </Show>
      </button>
      <div class="flex-1 min-w-0">
        <TextareaAutosize
          placeholder={
            currentMode() === "next"
              ? "What happens next..."
              : "Notes for continuing..."
          }
          class="textarea textarea-ghost textarea-lg resize-none overflow-y-auto flex-1 max-h-40 w-full focus:outline-none min-h-0! bg-transparent p-0"
          maxRows={5}
          cacheMeasurements
          value={input()}
          onInput={({
            currentTarget,
          }: InputEvent & {
            currentTarget: HTMLTextAreaElement;
            target: HTMLTextAreaElement;
          }) => setInput(currentTarget.value)}
          onKeyDown={(
            e: KeyboardEvent & {
              currentTarget: HTMLTextAreaElement;
              target: Element;
            },
          ) => {
            if (input().trim() !== "" && !sessionStore.isBusy) {
              if (e.key === "Enter" && e.ctrlKey) {
                e.preventDefault();
                send();
              }
            }
          }}
        />
      </div>
      <Show
        when={!sessionStore.isGenerating}
        fallback={
          <button
            class="btn btn-primary btn-circle hover:btn-error flex-none"
            onClick={cancel}
          >
            <Text>
              <FaSolidStop />
            </Text>
          </button>
        }
      >
        <button
          class="btn btn-primary btn-circle hover:btn-accent flex-none"
          disabled={
            sessionStore.isBusy ||
            (currentMode() === "next" && input().trim() === "")
          }
          onClick={send}
        >
          <Text>
            <Switch>
              <Match when={currentMode() === "next"}>
                <FiSend />
              </Match>
              <Match when={currentMode() === "continue"}>
                <FiSkipForward />
              </Match>
            </Switch>
          </Text>
        </button>
      </Show>
    </div>
  );
}
