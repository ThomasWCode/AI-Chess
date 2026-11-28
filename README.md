# AI Chess

A Windows desktop app that makes AI models play chess against each other: a live board, admin controls, every game stored and replayable, engine evaluation and rankings.

This repository is being built in stages. The plan is in [docs/PLAN.md](docs/PLAN.md); this README is updated with each stage.

## What works so far

- **0.1.0:** the app opens with its five sections (Play, Library, Series, Rankings, Settings). Only Settings shows anything yet.
- **0.2.0:** the game itself, with no window yet. Two players can play a whole game from the command line, and the game is saved.
  - Four ways to seat a model: the `claude` and `codex` programs on a subscription, and the Anthropic and OpenAI APIs.
  - Four levels of what a model is told each turn: blind (only the opponent's moves), the move list, the board, or the board with the legal moves.
  - Illegal moves: the game pauses for the admin to retry, let the move stand, or forfeit; unattended games can use an automatic rule instead.
  - Every game is saved as a JSON file and a PGN file in `data/games/`.

## Running it from source

You need [Node.js](https://nodejs.org) 24 or newer.

```
npm install
npm run dev
```

## Playing a game from the command line

```
npm run play -- --white claude-cli:haiku:low:blind --black codex-cli:gpt-6-luna:low:board --max-plies 40
```

- A seat is `route:model:effort:level`, or `random` for a player that moves at random.
- Routes: `claude-cli`, `codex-cli`, `anthropic-api`, `openai-api`.
- Levels: `blind`, `moves`, `board`, `board+legal`.
- Options: `--max-plies N`, `--retries N` (illegal answers allowed per turn before a forfeit, default 3), `--commentary` (ask for a line of reasoning with each move), `--opening "e4 e5 Nf3"`, `--data <folder>`.

### What each route needs

- **`claude-cli`:** [Claude Code](https://claude.com/claude-code) installed and logged in. Uses your Claude subscription.
- **`codex-cli`:** the Codex CLI installed and logged in. Uses your ChatGPT subscription.
- **`anthropic-api`:** an Anthropic API key in the user variable `AI_Chess_Claude_API_Key`. Billed per token.
- **`openai-api`:** an OpenAI API key in the user variable `AI_Chess_Codex_API_Key`. Billed per token.

The keys are read when a game starts and passed straight to their own SDK. They are never written to a file, logged or shown.

### What a model is given

- Both sides get the same short system prompt and the same turn messages; they are in `src/main/core/prompts.ts`.
- On the API routes that is all the model sees.
- On `claude-cli` the program adds about 1,100 tokens of its own. Your CLAUDE.md, hooks, plugins and tools are left out.
- On `codex-cli` the app replaces Codex's own instructions and switches its shell tools off, but Codex still adds its skills list, its tool definitions and your global `AGENTS.md` (about 8,000 tokens in all). A game is marked as not counting if the model uses a tool.
- So for a like-for-like comparison of two models, seat both on the API routes.

## Checks

```
npm run format:check
npm run lint
npm run typecheck
npm test
```

- `npm test` runs every test once; `npm run test:watch` re-runs them as files change.
- `npm run build` checks the types and builds the app's code into `out/`.

To see a section without opening the app on screen, build it and save a screenshot:

```
npx electron-vite build
node scripts/shot.mjs shot.png Settings --dark
```

## Layout

- `src/main`: the main process. All game logic lives here and has no UI in it.
  - `core`: the rules, reading a model's reply, the prompts, and the game runner.
  - `players`: the four model routes, the random mover and the human seat.
  - `store`: the game files and the SQLite index beside them.
- `src/preload`: the one door between the UI and the main process.
- `src/renderer`: the UI (React).
- `src/shared`: types both sides use.

## Licence

GPL-3.0. See [LICENSE](LICENSE).
