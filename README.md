# Not Dungeon

A local-first, hackable AI text-adventure engine, inspired by AI Dungeon. Write
scenarios, play branching stories, and bend the whole turn pipeline to your will
with scripts and plugins — all running in your browser against whatever model you
point it at.

> Personal project — experimental, opinionated, and under active change. Expect
> rough edges.

## Highlights

- 🧠 **Bring your own model** — OpenAI (and any OpenAI-compatible endpoint),
  Anthropic, Mistral, OpenRouter, and Ollama. Keys and config stay in your
  browser.
- 🗂️ **Scenarios → Stories** — author a reusable scenario (opening prompt,
  instructions, world essentials, story cards, scripts, plugins), then spin off
  individual playthroughs from it.
- 🌳 **Branching history with undo** — every turn is a node in a tree. Retry
  forks a sibling, Continue extends the narrator, Erase prunes cleanly. All of it
  is delta-tracked and fully undoable/redoable, persisted incrementally.
- 📚 **Automatic memory** — old turns are summarized into memories to keep long
  stories inside the model's context window.
- 🃏 **Smart story cards** — inject world/lore on demand via whole-word keyword
  triggers, with priority ordering, a token budget, and optional **on-device
  semantic matching** (embeddings via transformers.js, no server).
- 📝 **Scriptable turns** — `input.js`, `buildContext.js`, and `output.js` hooks
  (plus a shared `library.js`) run in a hardened Web Worker sandbox with a rich
  `ctx` API. Full in-app code editor with TypeScript IntelliSense.
- 🔌 **Plugins** — package the same hook code with a manifest and a per-story
  config UI; install once, enable per story.
- 💾 **Local-first** — everything lives in IndexedDB. Import/export scenarios,
  stories, story cards, and plugins as portable files.

## Tech stack

- **[SolidJS](https://solidjs.com)** + **[Vite](https://vitejs.dev)** +
  TypeScript
- **TailwindCSS v4** + **[daisyUI](https://daisyui.com)** for UI
- **[Dexie](https://dexie.org)** (IndexedDB) for local persistence
- **[Comlink](https://github.com/GoogleChromeLabs/comlink)** Web Workers for the
  script sandbox, the TypeScript language service, and embeddings
- **[gpt-tokenizer](https://github.com/niieani/gpt-tokenizer)** for real BPE
  token budgeting
- **[@huggingface/transformers](https://github.com/huggingface/transformers.js)**
  for on-device sentence embeddings
- **[CodeMirror 6](https://codemirror.net)** + `@typescript/vfs` for the
  scripting editor
- Firebase Hosting for deploys

## Getting started

Requires Node 20+.

```bash
npm install
npm run dev      # dev server on http://localhost:5217
```

Then open the app, go to **Settings → API**, pick a provider, and enter your
endpoint / API key / model. Nothing leaves your machine except the requests you
make to the model provider you choose.

### Other scripts

```bash
npm run build    # production build to dist/
npm run serve    # preview the production build
```

The repo is set up for Firebase Hosting (`firebase.json`); `firebase deploy` ships
`dist/`.

## Core concepts

| Concept | What it is |
| --- | --- |
| **Scenario** | A reusable template: opening prompt, AI instructions, world "essentials", story cards, scripts, and enabled plugins. |
| **Story** | A single playthrough. Owns its own branching message tree, memories, essentials, script state, and story-card edits. |
| **Story card** | A piece of world info injected into context when a trigger matches (keyword and/or semantic), subject to priority and a token budget. |
| **Memory** | A model-generated summary of a contiguous run of old turns, substituted in to save context. |
| **Hook** | `input` / `buildContext` / `output` — user JS that runs at three points in every turn, sandboxed in a worker. |
| **Plugin** | An installable, shareable bundle of hook code + manifest + config schema. |

### How a turn is built

Each request is assembled as: a system message (default prompt + instructions +
essentials + active memories), then a dedicated **story-card block**, then the
branch's message history, capped with a narrator "kicker" instruction — all
budgeted against the model's real tokenizer, with automatic summarization and
truncation when it would overflow.

## Scripting & plugins

Scenario/story scripts and plugins share the exact same sandbox and `ctx` API. In
a hook you can read story state, transform input/output, edit memories and story
cards, persist per-story state, and make secondary model calls (`ctx.ai`) — with
no network access beyond that.

See **[docs/scripting-and-plugins.md](docs/scripting-and-plugins.md)** for the
full reference (the turn lifecycle, the complete `ctx` API, data types, the
plugin manifest, and worked examples).

## Project layout

```
src/
  app/          UI — routes, features (home, play, settings, editors), components
  core/
    engine/     turn pipeline: context builder, script runner + worker,
                summarizer, tokenizer, story-card matching (keyword + semantic)
    types/      shared domain types (stories, scenarios, plugins, hooks)
    utils/      import/export + migration for stories, scenarios, cards, plugins
    defaults/   default prompts, settings, scripts, factory helpers
  services/
    llm/        provider adapters (openai, anthropic, mistral, openrouter, ollama)
    db/         Dexie schema + repositories
    embeddings/ transformers.js worker for semantic matching
  store/        reactive stores (session, library, config, settings, plugins)
docs/           scripting & plugins reference
```

## License

MIT
