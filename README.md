# AI Chess

A Windows desktop app that makes AI models play chess against each other. You pick the models and how hard they think, watch the game on a board, and step in whenever you like. Every game is kept and can be replayed, an engine judges every move, and the models are ranked.

## What it does

- **Seats.** Each side of a game is one of:
  - a model on your **Claude or ChatGPT subscription**, through the `claude` or `codex` program;
  - a model on the **Anthropic or OpenAI API**, billed per token;
  - **Stockfish**, at full strength or limited to a rating;
  - a player that **moves at random**;
  - **you**, moving the pieces on the board.
- **What a model is told.** Four levels, chosen per seat: blind (only the opponent's moves, so it has to remember the position), the move list, the board, or the board with the legal moves.
- **Admin controls.** Pause and resume, play one move at a time, stop waiting for a move, move a piece for either side (within the rules or against them), take a move back, and end the game with a result or none.
- **Illegal moves.** The game stops and shows the move, how the app reads it, and what the model wrote. You choose: ask again, play it anyway, move it by hand, or forfeit; or have the app ask again so many times and then forfeit, for the rest of the game. A game with an illegal move let stand carries on from that position and stops counting for ratings.
- **Talking to a model.** Aside, on a copy of its conversation that the game never sees; or in the game, which it remembers as it plays and which stops the game counting.
- **The engine's view.** An evaluation bar, a graph of the game, a mark on each inaccuracy (`?!`), mistake (`?`) and blunder (`??`), and an accuracy figure for each side. A marked move says why: that it allows mate, leaves a piece to be taken, or misses something, with the line of play that shows it, which can be stepped through on the board. An arrow shows the engine's choice, except while a person is to move. One button hides it all. It is never shown to a player.
- **What the models say.** Beside the board, a card for each move: the summary of the model's thinking where its route gives one, its reply, every illegal answer with the thinking behind it, what it was sent, and what it took. While a model thinks, what its route says of it is shown as it comes: a running summary on the Anthropic and OpenAI APIs, seldom anything on the Codex CLI, and nothing on the Claude CLI. The whole conversation with a model, its instructions included, can be read, copied and saved, during a game and from the library.
- **What a blind model remembers.** A model playing blind can be asked where it thinks the pieces are. It is asked of a copy of its conversation, so the game never sees it and still counts, and costs one call. What it has wrong is listed, and can be shown on the board.
- **Being told.** When a game needs you and the window is not in front, the taskbar button flashes and the window's title says why. Sounds and notices are off until you switch them on in **Settings**.
- **The result.** A card when a game ends: how it came, how long it took, each side's time, cost, accuracy and marked moves with their reasons, and what it did to the ratings.
- **Pace.** Fast players can be slowed down to so many seconds a move.
- **Library.** Every game, searchable. Replay one with the buttons or the arrow keys, save it as PGN, have the engine look again for longer, or delete it. PGN files from elsewhere can be brought in.
- **Series.** Many games between two or more competitors, played without you watching: every pair meets in every round and swaps colours from round to round. A series with a paid seat shows its likely cost and takes a spending cap.
- **Rankings.** Glicko-2 ratings, shown with how unsure each one is (`1642 ± 86`), and figures for each competitor: results by colour, accuracy, illegal answers, how long it lasted before its first one, time, tokens and cost.
- **Openings.** A game or a series can start after one of 26 named openings, or a game from any position given as FEN.

### Keys on the game screen

| Key       | Does                                        |
| --------- | ------------------------------------------- |
| ← →       | One move back or forward                    |
| Home, End | The start, the latest move                  |
| Space     | Pause or resume                             |
| N         | Play one move, while paused or in step mode |
| E         | Show or hide the engine's view              |
| F         | Turn the board round                        |
| Escape    | Back to the live position                   |
| ?         | Lists these                                 |

A button that has the focus is pressed by Space, as everywhere.

## Installing it

You need [Node.js](https://nodejs.org) 24 or newer.

```
npm install
npm run engine
npm run dev
```

- `npm run engine` downloads the latest official [Stockfish](https://stockfishchess.org) into `engines/`. The app runs without it, but then there is no evaluation and no engine to play against.
- `npm run dev` opens the app from source.
- `npm run build:win` makes an installer in `dist/`, with the engine inside it if you have downloaded it.

### What each kind of seat needs

- **Claude CLI:** [Claude Code](https://claude.com/claude-code) installed and logged in.
- **Codex CLI:** the Codex CLI installed and logged in.
- **Anthropic API:** a key in the Windows user variable `AI_Chess_Claude_API_Key`.
- **OpenAI API:** a key in the Windows user variable `AI_Chess_Codex_API_Key`.

The keys are read when a game starts and passed straight to their own SDK. They are never written to a file, logged or shown. **Settings** says whether each was found, and takes the path to a CLI program the app cannot find by name.

## Things worth knowing before you compare models

- **No route gives a model's raw thinking.** The Anthropic API, the OpenAI API and the Codex CLI give summaries of it, not always on every move; the Claude CLI gives only how many tokens it took.
- **A CLI seat is the model inside its CLI, not the model alone.** Both sides are sent the same short instructions (they are in `src/main/core/prompts.ts`), but each CLI adds text of its own.
  - `claude` adds about 1,100 tokens. Your CLAUDE.md, hooks, plugins and tools are left out.
  - `codex` has its own instructions replaced and its shell tools switched off, but still adds its skills list, its tool definitions and your global `AGENTS.md`: about 8,000 tokens.
  - On the API routes the model sees only the game. **For a like-for-like comparison, seat both sides on the API.**
- **The same model on a CLI and on the API is ranked as two competitors**, as is the same model at two efforts, at two levels of what it is told, or asked and not asked for its reasons.
- **Asking for a reason changes how a model plays:** it writes the reason first, and the move after it. Until 1.4.0 such games were ranked together with games where none was asked for. They are told apart now, the ones already played included, so the ratings of a competitor that has played both ways change once, on the first start of 1.4.0.
- **A rating means little until a competitor has played many games.** The figure after ± says how little.
- **Ratings only compare the competitors with each other** until one has played Stockfish at a set strength, which is the one fixed point on the scale. Stockfish's lowest setting is 1320, which may be stronger than a model playing blind.
- **The engine looks at each position three times:** a glance of 50 ms, so the bar keeps up with a fast game; a proper look (400 ms unless you change it), on which the marks and the accuracy rest; and then, for the position on the board of a game you play or watch, for as long as the next move takes, up to 15 seconds. The last uses two processor threads while it looks. **Settings** sets its length, and 0 switches it off.
- **The reason for a marked move comes from the engine's own line and from counting the pieces along it,** and from nothing else. Where no piece is lost in the line it says so, and does not make a reason up. A game judged before 1.2.0 has none until you use "Analyse again" on it.
- **API seats cost money on every move.** Each game shows what it cost, and can be given a spending cap: it pauses there until you raise it, and goes on counting for ratings. The call that reaches the cap is still paid for, what you say to a model is counted but not held back, and a model with no price cannot be counted towards it. Prices are in **Settings** and change: check them against the providers' pages.
- **CLI seats use the same subscription limits as your other work.** When a limit is hit the game waits and tries again by itself.
- **A game does not count for ratings** if an illegal move was let stand, you forced a move or took one back, you decided the result, you spoke into a model's game, or a model used a tool.

## Where games are kept

- From source, in `data/` in this folder; installed, in the app's own data folder. **Settings** shows which, and opens it.
- Each game is one JSON file (everything: moves, replies, the engine's view, conversations) and one PGN file, in `games/`. They are plain text and can be committed.
- A SQLite database beside them is only an index for lists and figures. Git ignores it, and it is rebuilt from the game files when it is missing or out of date.

## Playing a game without the window

```
npm run play -- --white claude-cli:haiku:low:blind --black codex-cli:gpt-6-luna:low:board --max-plies 40
```

- A seat is `route:model:effort:level`, or `random`.
- Routes: `claude-cli`, `codex-cli`, `anthropic-api`, `openai-api`. Levels: `blind`, `moves`, `board`, `board+legal`.
- Options: `--max-plies N`, `--retries N` (illegal answers allowed per turn before a forfeit, default 3), `--commentary` (asks both seats for their reasons), `--opening "e4 e5 Nf3"`, `--data <folder>`.

## Working on it

```
npm run format:check
npm run lint
npm run typecheck
npm test
npm run e2e
```

- `npm test` runs the unit tests once; `npm run test:watch` re-runs them as files change. The few that need Stockfish run only where it has been downloaded.
- `npm run e2e` builds the app and drives it end to end with its window hidden, using a scripted stand-in model: no real model is called and nothing is spent. It uses its own data and settings folders, so yours are untouched. Give it a folder to keep a screenshot of each step: `npm run e2e -- shots`.
- `node scripts/shot.mjs shot.png Settings --dark` saves a picture of one section of the built app.
- `node scripts/make-icon.mjs` redraws the icon from `build/icon.svg`.

### Layout

- `src/main`: the main process. All game logic lives here and has no UI in it.
  - `core`: the rules, reading a model's reply, the prompts, and the game runner.
  - `players`: the four model routes, the random mover and the human seat.
  - `engine`: talking to Stockfish, and turning its scores into a verdict on each move.
  - `series`: who plays whom in a series, and running one.
  - `store`: the game files and the SQLite index beside them.
  - `games.ts`: the games being played now; `index.ts` connects everything to the window.
- `src/preload`: the one door between the UI and the main process.
- `src/renderer`: the UI (React). The board is [chessground](https://github.com/lichess-org/chessground).
- `src/shared`: types both sides use, and what is worked out from games alone: ratings, statistics and the set of openings.
- `CLAUDE.md`: what the Claude reviewer on GitHub, and Claude Code, are told about this repository.
- `docs/PLAN.md`: the plan this was built from, with a note of where the app differs.
- `docs/PLAN_GAME_SCREEN.md`: the plan for the game screen, 1.1.0 to 1.7.0, with a note at the head of each release where the app differs.

## Licence

GPL-3.0. See [LICENSE](LICENSE).

Stockfish is also GPL-3.0. It is not part of this repository: the setup script downloads it, and the app runs it as a separate program.
