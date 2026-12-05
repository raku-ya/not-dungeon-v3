import { cn } from "@/utils";
import { marked } from "marked";
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";
// @ts-ignore
import TextareaAutosize from "solid-textarea-autosize";
import { sessionStore } from "@/store";
import { Flex, Text } from "@/app/components";
import type { HistoryMessage } from "@/core/types/stories";
import { retry, streamingText, streamingThinking } from "@/core/engine/engine";
import {
  FiCheck,
  FiChevronLeft,
  FiChevronRight,
  FiEdit2,
  FiRefreshCw,
  FiTrash2,
  FiX,
} from "solid-icons/fi";
import { toast } from "solid-sonner";
import { usePlay } from "./context";
import { BsThreeDots } from "solid-icons/bs";

export function HistoryView() {
  return (
    <div class="w-full max-w-3xl h-fit flex flex-col">
      <For each={sessionStore.activePath}>
        {(item) => <HistoryEntry message={item} />}
      </For>
      <Show when={streamingText() || streamingThinking()}>
        <HistoryEntry
          message={{
            id: "optimistic-stream",
            role: "assistant",
            text: streamingText(),
            thinkingBlocks: streamingThinking()
              ? [
                  {
                    id: "temp-think",
                    messageId: "optimistic-stream",
                    content: streamingThinking(),
                  },
                ]
              : [],
            createdAt: Date.now(),
            parentId: sessionStore.story?.currentLeafId || null,
          }}
          disableEdits
          openThoughts
        />
      </Show>
    </div>
  );
}

function HistoryEntry(props: {
  message: HistoryMessage;
  openThoughts?: boolean;
  disableEdits?: boolean;
}) {
  const [editing, setEditing] = createSignal(false);
  const [draft, setDraft] = createSignal(props.message.text);
  const [steeringEditing, setSteeringEditing] = createSignal(false);
  const [steeringDraft, setSteeringDraft] = createSignal(
    props.message.steeringNotes ?? "",
  );
  const [savingSteering, setSavingSteering] = createSignal(false);
  const { onLog, onChunk } = usePlay();
  const id = createUniqueId();

  const branches = createMemo(() => {
    const story = sessionStore.story;
    if (!story) return [];

    const activePath = sessionStore.activePath;
    const activePathIds = new Set(activePath.map((message) => message.id));
    const childrenByParent = new Map<string, HistoryMessage[]>();
    for (const message of story.messages) {
      if (message.parentId) {
        const children = childrenByParent.get(message.parentId) ?? [];
        children.push(message);
        childrenByParent.set(message.parentId, children);
      }
    }

    const siblings = story.messages
      .filter((message) => message.parentId === props.message.parentId)
      .sort((a, b) => a.createdAt - b.createdAt);

    return siblings.map((root) => {
      if (activePathIds.has(root.id)) {
        const leaf = story.messages.find(
          (message) => message.id === story.currentLeafId,
        );
        return { root, leaf: leaf ?? root };
      }

      const stack = [root];
      let latestLeaf: HistoryMessage | undefined;
      while (stack.length > 0) {
        const current = stack.pop()!;
        const children = childrenByParent.get(current.id) ?? [];
        if (children.length === 0) {
          if (!latestLeaf || current.createdAt >= latestLeaf.createdAt) {
            latestLeaf = current;
          }
        } else {
          stack.push(...children);
        }
      }
      return { root, leaf: latestLeaf ?? root };
    });
  });

  const branchIndex = createMemo(() =>
    branches().findIndex((branch) => branch.root.id === props.message.id),
  );

  const startEdit = () => {
    setDraft(props.message.text);
    setEditing(true);
    setSteeringEditing(false);
  };

  const save = () => {
    const next = draft().trim();
    if (next && next !== props.message.text) {
      sessionStore.editMessage(props.message.id, next);
    }
    setEditing(false);
  };

  const cancel = () => {
    setDraft(props.message.text);
    setEditing(false);
  };

  const startSteeringEdit = () => {
    setSteeringDraft(props.message.steeringNotes ?? "");
    setSteeringEditing(true);
    setEditing(false);
  };

  const cancelSteeringEdit = () => {
    setSteeringDraft(props.message.steeringNotes ?? "");
    setSteeringEditing(false);
  };

  const retryMessage = async (notes?: string) => {
    if (sessionStore.isGenerating) return false;
    try {
      await retry({
        messageId: props.message.id,
        notes,
        onLog,
        onChunk,
      });
      return true;
    } catch (error) {
      toast.error(
        `Retry failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  };

  const saveSteeringAndRetry = async () => {
    if (savingSteering() || sessionStore.isGenerating) return;
    setSavingSteering(true);
    try {
      if (await retryMessage(steeringDraft())) {
        setSteeringEditing(false);
      }
    } finally {
      setSavingSteering(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") cancel();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
  };

  return (
    <Flex
      direction={"col"}
      class={cn(
        "w-full rounded-lg gap-0 group px-4 py-2",
        "transition duration-100 ease-linear",
        editing() || steeringEditing()
          ? "bg-base-200 shadow"
          : "md:pb-12 md:hover:pb-0 [@media(hover:none)]:md:pb-0",
      )}
    >
      <Show when={steeringEditing()}>
        <div class="flex flex-col gap-2 pb-3">
          <Text variant={"overline"} color={"subtle"}>
            User Notes
          </Text>
          <TextareaAutosize
            class="textarea w-full resize-none bg-transparent focus:outline-none"
            value={steeringDraft()}
            onInput={({
              currentTarget,
            }: InputEvent & {
              currentTarget: HTMLTextAreaElement;
              target: HTMLTextAreaElement;
            }) => setSteeringDraft(currentTarget.value)}
            onKeyDown={(e: KeyboardEvent) => {
              if (e.key === "Escape") cancelSteeringEdit();
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                saveSteeringAndRetry();
              }
            }}
            autoFocus
          />
          <div class="flex gap-2 justify-end">
            <button class="btn" onClick={cancelSteeringEdit}>
              <Text>
                <FiX />
              </Text>
              Cancel
            </button>
            <button
              class="btn btn-primary"
              disabled={savingSteering() || sessionStore.isGenerating}
              onClick={saveSteeringAndRetry}
            >
              <Text>
                <FiCheck />
              </Text>
              Save &amp; Retry
            </button>
          </div>
        </div>
      </Show>
      <Show when={!steeringEditing() && props.message.steeringNotes?.length}>
        <div
          class={cn("collapse", props.openThoughts && "collapse-open")}
          onClick={(e) => e.stopPropagation()}
        >
          <input id={`collapse-notes-${id}`} type="checkbox" class="peer" />
          <div class="collapse-title font-semibold p-0 h-fit">
            <Text variant={"overline"} color={"subtle"}>
              User Notes
            </Text>
          </div>
          <div class="collapse-content text-sm z-1">
            {props.message.steeringNotes}
          </div>
        </div>
      </Show>
      <Show when={!editing() && props.message.thinkingBlocks.length > 0}>
        <div
          class={cn("collapse", props.openThoughts && "collapse-open")}
          onClick={(e) => e.stopPropagation()}
        >
          <input id={`collapse-${id}`} type="checkbox" class="peer" />
          <div class="collapse-title font-semibold p-0 h-fit">
            <Text variant={"overline"} color={"subtle"}>
              Thoughts
            </Text>
          </div>
          <div class="collapse-content text-sm z-1">
            <For each={props.message.thinkingBlocks}>
              {(block) => (
                <Text
                  as="p"
                  variant={"bodySm"}
                  color={"subtle"}
                  innerHTML={marked(block.content) as string}
                />
              )}
            </For>
          </div>
        </div>
      </Show>
      <Show when={editing()}>
        <div class="flex flex-col gap-2 w-full">
          <Text variant={"h5"} class="pb-3">
            <TextareaAutosize
              class={cn(
                "textarea w-full resize-none bg-transparent",
                "focus:outline-none",
                props.message.role === "user" ? "text-primary" : "",
              )}
              value={draft()}
              onInput={({
                currentTarget,
              }: InputEvent & {
                currentTarget: HTMLTextAreaElement;
                target: HTMLTextAreaElement;
              }) => setDraft(currentTarget.value)}
              onKeyDown={handleKeyDown}
              autoFocus
            />
          </Text>
          <Flex class="gap-2 justify-end">
            <button class="btn" onClick={cancel}>
              Cancel
            </button>
            <button
              class="btn btn-primary"
              disabled={draft().trim() === ""}
              onClick={save}
            >
              <Text>
                <FiCheck />
              </Text>
              Save
            </button>
          </Flex>
        </div>
      </Show>
      <Show when={!editing()}>
        <div
          class={cn(
            "flex w-full",
            props.message.role === "user" ? "justify-end" : "justify-start",
          )}
        >
          <Text
            class={cn(
              "prose max-w-full flex flex-col gap-4",
              props.message.role === "user" ? "text-primary" : "text-inherit",
            )}
            variant="h5"
            as="div"
            innerHTML={marked(props.message.text) as string}
          />
        </div>
      </Show>
      <Show when={!editing() && !steeringEditing() && !props.disableEdits}>
        <div
          class={cn(
            "flex [@media(hover:none)]:flex md:hidden md:group-hover:flex gap-2 pb-2 pt",
            props.message.role === "assistant"
              ? "justify-start"
              : "justify-end",
          )}
        >
          <Show when={branchIndex() >= 0 && branches().length > 1}>
            <div class="join">
              <button
                class="btn rounded-l-full btn-ghost join-item px-2 opacity-60 hover:opacity-100"
                title="Switch to previous branch"
                disabled={sessionStore.isGenerating || branchIndex() === 0}
                onClick={() =>
                  sessionStore.switchBranch(
                    branches()[branchIndex() - 1].leaf.id,
                  )
                }
              >
                <Text>
                  <FiChevronLeft />
                </Text>
              </button>
              <Text
                class="join-item hidden md:inline-flex md:btn btn btn-ghost no-animation pointer-events-none text-sm"
                color={"muted"}
              >
                {branchIndex() + 1} / {branches().length}
              </Text>
              <button
                class="btn rounded-r-full btn-ghost join-item px-2 opacity-70 hover:opacity-100"
                title="Switch to next branch"
                disabled={
                  sessionStore.isGenerating ||
                  branchIndex() === branches().length - 1
                }
                onClick={() =>
                  sessionStore.switchBranch(
                    branches()[branchIndex() + 1].leaf.id,
                  )
                }
              >
                <Text>
                  <FiChevronRight />
                </Text>
              </button>
            </div>
          </Show>
          <button
            class="btn btn-circle btn-ghost opacity-70 hover:opacity-100"
            title="Edit message"
            disabled={sessionStore.isGenerating}
            onClick={startEdit}
          >
            <Text class="text-sm">
              <FiEdit2 />
            </Text>
          </button>
          <Show when={props.message.role === "assistant"}>
            <div class="dropdown dropdown-start">
              <div
                tabIndex={0}
                role="button"
                class="btn btn-ghost btn-circle items-center justify-center opacity-70 hover:opacity-100"
                title="Retry options"
              >
                <BsThreeDots />
              </div>
              <ul
                tabindex={-1}
                class="dropdown-content menu bg-base-300 z-1 w-48 p-2 gap-0.5 shadow-sm rounded-box"
              >
                <li>
                  <button
                    class="flex gap-2 items-center"
                    disabled={sessionStore.isGenerating}
                    onClick={() => retryMessage()}
                  >
                    <Text class="text-sm" color={"muted"}>
                      <FiRefreshCw />
                    </Text>
                    <span class="text-sm">Retry</span>
                  </button>
                </li>
                <li>
                  <button
                    class="flex gap-2 items-center"
                    disabled={sessionStore.isGenerating}
                    onClick={startSteeringEdit}
                  >
                    <Text class="text-sm" color={"muted"}>
                      <FiEdit2 />
                    </Text>
                    <span class="text-sm">Retry with steering</span>
                  </button>
                </li>
              </ul>
            </div>
          </Show>
          <Show when={props.message.parentId != null}>
            <button
              class="btn btn-circle btn-ghost btn-error"
              title="Delete message and descendants"
              disabled={sessionStore.isGenerating}
              onClick={() => sessionStore.deleteMessage(props.message.id)}
            >
              <Text class="text-sm">
                <FiTrash2 />
              </Text>
            </button>
          </Show>
        </div>
      </Show>
    </Flex>
  );
}
