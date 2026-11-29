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
- **0.3.0:** the live game in the app.
  - **Play** seats two players (a model on any of the four routes, the random mover, or you) and starts a game.
  - The board, each side's time, tokens, cost and illegal answers, and the moves as they are played. Click a move to see that position and what the model wrote.
  - Admin controls: pause and resume, play one move at a time, stop waiting for a move, move a piece for either side (within the rules or against them), take a move back, and end the game with a result or none.
  - An illegal move stops the game and shows the move, how the app reads it, and the model's reply. You choose: ask again, play it anyway, move it by hand, or forfeit.
  - A game that was bent (an illegal move let stand, a move forced, a result decided by you) is marked as not counting for ratings.
- **0.4.0:** the engine, and the library.
  - Stockfish looks at every move as it is played: an evaluation bar beside the board, a graph of the game, a mark on each inaccuracy (`?!`), mistake (`?`) and blunder (`??`), and an accuracy figure for each side. One button hides all of it. None of it is ever shown to a player.
  - Stockfish can also take a seat, at full strength or limited to a rating, which ties the models' results to a known scale.
  - **Library** lists every game. Open one to replay it: step with the buttons or the arrow keys, play it through, save it as PGN, have the engine look again for longer, or delete it. PGN files from elsewhere can be brought in.
- **0.5.0:** talking to the models, and series.
  - **Talk** on a model's plate opens a conversation with it. Said aside, it goes to a copy of the model's conversation and the game never sees it. Said in the game, the model remembers it as it plays, and the game stops counting for ratings. A model can still be asked about a game after it is over, until the app is closed.
  - **Series** queues many games between two or more competitors and plays them without you watching. Every pair meets in every round, swapping colours from round to round. A series never stops to ask about an illegal move: it asks again a set number of times, then that side forfeits.
  - A series with a paid seat shows what it is likely to cost, from what those competitors' earlier games cost, and takes a spending cap. It pauses at the cap, and when a game stops on an error, and waits for you; it comes back paused if the app was closed while it ran.
- **0.6.0:** rankings, openings and starting positions.
  - **Rankings** rates every competitor by Glicko-2, which keeps beside each rating how unsure it is: shown as `1642 ± 86`, and wide until a competitor has played many games. Stockfish at a set strength keeps the rating it was set to, so anyone who has played it is tied to a known scale.
  - Click a competitor for its figures: score by colour, accuracy and errors a game, illegal answers, forfeits, how many moves it lasted before its first illegal answer, time and tokens a move, cost, and its record against each opponent.
  - Results and ratings count only games that count: one with an illegal move let stand, a forced move, a result you decided, a tool used, or words said into it is left out. How a competitor played is taken over all its finished games.
  - A game can start after one of 26 named openings, or from any position given as FEN. A series can use the whole set of openings in turn, or the ones you tick, with each pair playing each opening from both sides.

## Running it from source

You need [Node.js](https://nodejs.org) 24 or newer.

```
npm install
npm run engine
npm run dev
```

`npm run engine` downloads the latest official [Stockfish](https://stockfishchess.org) into `engines/`, which git ignores. The app runs without it, but then there is no evaluation and no engine to play against.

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

`npm run e2e` builds the app and drives it end to end with its window hidden: it starts games with a scripted stand-in model, answers an illegal move each way, steps, forces a move, plays as a person and ends a game by hand. No real model is called and nothing is spent. Give it a folder to keep a screenshot of each step: `npm run e2e -- shots`.

To see a section without opening the app on screen, build it and save a screenshot:

```
npx electron-vite build
node scripts/shot.mjs shot.png Settings --dark
```

## Layout

- `src/main`: the main process. All game logic lives here and has no UI in it.
  - `core`: the rules, reading a model's reply, the prompts, and the game runner.
  - `players`: the four model routes, the random mover and the human seat.
  - `engine`: talking to Stockfish, and turning its scores into a verdict on each move.
  - `series`: who plays whom in a series, and running one.
  - `store`: the game files and the SQLite index beside them.
- `src/preload`: the one door between the UI and the main process.
  - `games.ts`: the games being played now; `index.ts` connects it to the window.
- `src/renderer`: the UI (React). The board is [chessground](https://github.com/lichess-org/chessground).
- `src/shared`: types both sides use, and what is worked out from games alone: ratings, statistics and the set of openings.

## Licence

GPL-3.0. See [LICENSE](LICENSE).

Stockfish is also GPL-3.0. It is not part of this repository: the setup script downloads it, and the app runs it as a separate program.
