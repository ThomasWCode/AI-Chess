# AI Chess: plan

> **Status: built (1.0.0).** This is the plan as agreed before building, kept for the record. The README describes the app as it is. Where the app differs from the plan:
>
> - **A model's reply is one `MOVE:` line**, read leniently, not a forced JSON object: it works the same on all four routes.
> - **Reasoning summaries** are shown where a route gives them: the OpenAI API, the Anthropic API when the model thinks, and the Codex CLI. The Claude CLI gives none.
> - **The random mover is the only yardstick below Stockfish's 1320.** The "few simple bots" were not built.
> - **A series is a round-robin**, one game at a time. There are no knockouts and no games side by side.
> - **A game at the move cap is a draw.** Deciding it by the engine's view was not built.
> - **At a usage limit a game waits and asks again by itself** (the route's own figure, or five minutes doubling up to an hour); a series does not need to pause for it.
> - **Transcripts and conversations are kept in each game's JSON file**, not in database tables: the database is only an index.
> - **Take-back is refused while a seat plays blind**, as planned, since its conversation cannot be rewound.
> - **The estimates of working time below were far too high.**

A Windows desktop app that makes AI models play chess against each other, with a live board, admin controls, a stored game library with replay, engine evaluation and rankings.

## Decisions taken

- **Model access, chosen per seat:** each side of a game is either a subscription CLI model (`claude`, `codex`; free, slower, wrapped in the CLI's own prompt) or an API model (Anthropic and OpenAI APIs; paid per token, faster, no wrapper).
- **API keys:** read from the Windows user variables `AI_Chess_Claude_API_Key` and `AI_Chess_Codex_API_Key`.
- **Stack:** Electron + TypeScript, React UI, Vite build.
- **First version includes:** model vs model, match series and tournaments, Stockfish as an opponent, a human seat, custom start positions and openings.

## What was tested on this PC (28 Nov 2026)

Both CLIs were probed with a real two-move exchange each. Versions: `claude` 2.1.332, `codex-cli` 0.165.0.

|                                            | Claude                                                                                         | Codex                                                                                                                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Command shape                              | `claude -p --safe-mode --tools "" --system-prompt … --model … --effort … --output-format json` | `codex exec --skip-git-repo-check --ignore-user-config --ignore-rules -s read-only --disable shell_tool --disable unified_exec … -m … -c model_reasoning_effort=… --json` |
| Time per move (cheapest model, low effort) | 0.9 to 1.2 s                                                                                   | 3.5 to 4.5 s                                                                                                                                                              |
| Wrapper prompt added by the CLI            | about 1,100 tokens                                                                             | about 12,900 tokens                                                                                                                                                       |
| Resume a session                           | works (`--resume <id>`)                                                                        | works (`codex exec resume <id>`), and it recalled the moves                                                                                                               |
| Returns                                    | move text, session id, token usage, duration                                                   | move text, thread id, token usage                                                                                                                                         |
| Model and effort list                      | aliases (`fable`, `opus`, `sonnet`, `haiku`); efforts low to max                               | `codex debug models` returns the catalogue as JSON: 10 models, each with its own effort list                                                                              |

Both API keys were then probed the same way, through the official TypeScript SDKs (`@anthropic-ai/sdk`, `openai`).

|                                            | Anthropic API                                                       | OpenAI API                                                             |
| ------------------------------------------ | ------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Call                                       | `client.messages.create` with `system`, `output_config: { effort }` | `client.responses.create` with `instructions`, `reasoning: { effort }` |
| Key                                        | valid                                                               | valid                                                                  |
| Time per move (cheapest model, low effort) | 0.6 to 0.75 s                                                       | 2.0 to 3.2 s                                                           |
| Prompt tokens for the first move           | 55                                                                  | 44                                                                     |
| Carrying the game forward                  | the app resends the conversation each turn                          | `previous_response_id` continues it on OpenAI's side                   |
| Models the key can see                     | 14, all Claude chat models                                          | 103, of which most are audio, image and realtime models                |

- **The API route is the level one:** both sides get the same short system prompt and nothing else, against about 1,100 and 12,900 wrapper tokens on the CLIs.
- **More models than the CLIs offer:** the OpenAI key lists older families (GPT-4.1, GPT-5.x) that the Codex CLI's catalogue of 10 does not, and the Anthropic key lists older Claude versions.
- **The keys were not in this session's environment**, only in the saved user variables, because the session started before they were set. The app reads the process environment first and falls back to the saved user variables.

- **Not yet tested:** forking a session for side chat (the flags exist: `--fork-session`, `codex exec fork`), forced JSON replies (CLI `--json-schema` and `--output-schema`; API `output_config.format` and its OpenAI equivalent), reasoning summaries, speed and cost at high effort, and behaviour when a subscription or API rate limit is hit.
- **Codex tools-off is only self-reported:** the model said it had no tools. Stage 1 must confirm this from the event stream, and the app flags any game where a tool call appears.
- **`claude --bare` cannot be used:** it only accepts an API key. `--safe-mode` is the right flag: it keeps the login but leaves out CLAUDE.md, hooks, plugins and mods, so they cannot leak into a game.

## Honest limits

- **A CLI seat measures the model inside its CLI, not the bare model.** Each CLI adds its own prompt, and Codex's is about 11 times larger than Claude's. For a fair Claude against GPT comparison, use API seats on both sides.
- **CLI and API versions of the same model are separate competitors.** They play under different conditions, so their ratings are not merged.
- **CLI games use the same subscription limits as normal Claude Code and Codex work.** A tournament at high effort could use up a limit window. The app needs to detect limit errors, pause the queue and resume later.
- **API games cost money on every move.** At low effort the cheapest models cost well under a cent per game (about 60 tokens in and 5 out per move in the probe). High effort on the top models is unmeasured and could be far more, because reasoning tokens are billed as output. Stage 1 measures it before any series is run.
- **Effort is not uniform across models.** Claude takes `low` to `max`; OpenAI takes `none` to `max`, and not every model accepts every level. Most current Claude models cannot have thinking switched off at all. The picker shows only what each model accepts.
- **Rankings need many games.** With fewer than about 20 games per competitor a rating is mostly noise. The stats screen shows the uncertainty next to every rating.
- **Stockfish's lowest calibrated level is about 1320 Elo** (to be confirmed against the downloaded version). Models may be weaker than that, particularly in blind mode. A random-move bot and a few simple bots are added as lower anchors, but those have no official rating.

## How a game works

- **Competitor:** an access route (CLI or API) + model + effort + information level. Ratings are kept per competitor, so "Fable high, blind" and "Fable high, board shown" are ranked separately.
- **Information levels**, set per game and optionally per side:
  1. **Blind:** one continuous session per model; each turn it is sent only the opponent's move. Tests memory.
  2. **Move list:** each turn it is sent the full move history, no board.
  3. **Board:** each turn it is sent the position (FEN and a text diagram) and the move history.
  4. **Board + legal moves:** as 3, plus the list of legal moves.
- **Levels 2 to 4 use a fresh call per move** (no session), so nothing depends on memory and the context does not grow.
- **Blind mode on an API seat:** the app keeps the conversation and continues it each turn (resent in full to Anthropic, including the model's thinking blocks unchanged; continued by `previous_response_id` on OpenAI). The model still sees only its own past replies and the opponent's moves, the same as a CLI session.
- **Move reply:** the model answers with a move in standard notation; the app accepts SAN or UCI, and validates it with the rules library. Forced JSON replies are used if stage 1 shows they work with tools off.
- **Illegal moves:** the move is shown and the game pauses for the admin, who chooses one of:
  - **Retry:** the model is asked again. In blind mode the retry message says only that the move is illegal, not why, so it leaks nothing about the position.
  - **Play it anyway:** the piece is moved as the model said, against the rules, and the game carries on from that position, unrated. If the app cannot tell which piece was meant, the admin moves it by hand. Engine evaluation is skipped while the position is impossible.
  - **Forfeit:** the game is lost by illegal move.
- **Unattended games** (a series) can instead use an automatic rule, up to 3 retries then forfeit, so a series does not stop and wait. Every attempt is stored either way.
- **Game ends by:** checkmate, stalemate, repetition, 50-move rule, insufficient material, illegal-move forfeit, a move cap with engine adjudication (optional), or admin decision. A crash or limit error marks the game "interrupted": unrated and resumable.
- **Anti-cheat:** tools off, an empty working folder per game, and a check of every reply's event stream for tool calls. API seats are sent no tools at all.
- **Optional commentary:** a per-game switch asking the model for one line of reasoning with each move. Off by default, since it changes how the model plays.
- **Reasoning summaries (API seats):** the APIs can return a summary of the model's thinking without the model being asked to comment, so it does not change play. Shown in the live view if stage 1 confirms it works on both.
- **No model fallback on API seats.** Anthropic's newest models can decline a request and offer to rerun it on another model. That is left off, because a different model would be playing the move. A declined move is recorded and retried, and the game is marked interrupted if it persists.

## API keys and cost

- **Keys:** read in the main process only from `AI_Chess_Claude_API_Key` and `AI_Chess_Codex_API_Key`. Never written to the database, logs or the UI; each is sent only to its own service; request headers are never logged. The settings screen shows "found" or "not found" and nothing else.
- **Cost per move:** token counts come back with every reply; the app turns them into a cost using a price table that is editable in settings, since prices change.
- **Totals:** shown per game, per series and per competitor.
- **Budget caps:** a cap per game and per series. Reaching it pauses the queue.
- **Before a series starts:** the app shows an estimated cost from measured averages and asks for confirmation. A series is a loop of paid calls, so it never starts without that.
- **Rate limits:** the SDKs retry twice by themselves; after that the queue pauses and resumes after the wait the API gives.
- **Model picker:** filled from each API's model list. Anthropic's is usable as it comes; OpenAI's is filtered to chat models, with a box to type any model id by hand.

## Admin controls

- **Pause and resume:** takes effect between moves; an in-flight request can be cancelled and is re-asked on resume.
- **Step mode:** one move per click.
- **Chat with a model, two kinds:**
  - **Side chat (default):** runs on a fork of the model's game session. The model knows the whole game, but the game session is untouched, so the game stays rated. On an API seat this is a copy of the stored conversation, which needs no fork command.
  - **Say it in the game:** goes into the real session. The game is marked "interfered" and left out of ratings by default.
- **Force a move, adjudicate a result, abort.** Each one marks the game as admin-altered.
- **Take back a move:** levels 2 to 4 only in the first version. In blind mode a session cannot be rewound, so it would need the session rebuilt by replaying the game.
- **Live view:** each model's raw reply, time taken, tokens used and illegal attempts, beside the board.

## Evaluation

- **Engine:** Stockfish as a separate program, spoken to over its standard text protocol (UCI). One instance analyses, another plays when Stockfish is a competitor.
- **Eval bar:** updated after every move, with a switch to hide it.
- **Per move:** engine score, best move, centipawn loss and a label (best, good, inaccuracy, mistake, blunder) based on the drop in winning chance.
- **Per game:** accuracy per side and an eval graph; clicking the graph jumps to that move.
- **Stored with each move**, so replays show it without re-analysing. Older games can be re-analysed at a higher depth.
- **Never sent to the models.**

## Storage, replay and stats

- **Game files:** every finished game is written as one JSON file (moves, replies, engine data, chat) and one PGN file in the data folder's `games/`. These are plain text and can be committed.
- **Database:** SQLite (Node's built-in `node:sqlite`, so there is no native module to rebuild) in the data folder, used for fast lists and stats. It is rebuilt from the game files if missing. Tables: competitors, games, moves, model transcripts, chat, series.
- **Data folder:** `data/` in the repo when run from source, the app's own data folder when installed.
- **Per move:** notation, position after, time, tokens, raw reply, illegal attempts, engine data.
- **Replay:** step, autoplay, jump from the eval graph, with the model's reply shown per move. PGN export and import.
- **Ratings:** Glicko-2, which carries an uncertainty figure, anchored by the Stockfish levels at fixed ratings.
- **Stats:** win/draw/loss by colour, head-to-head grid, illegal-move rate, average centipawn loss and accuracy, time, tokens and cost per move, how games ended, and for blind mode the move number of the first illegal move (how long the model held the position).
- **Filters:** by access route, model, effort, information level, date; interfered and interrupted games excluded by default.

## Architecture

```
Renderer (React)                    Main process (Node)
  Live game / Replay / Setup          GameRunner (state machine, one per game)
  Library / Stats / Tournaments  <->  Players: ClaudeCli, CodexCli, ClaudeApi, OpenAiApi,
  Board (chessground)           IPC            Stockfish, Human, RandomBot
                                      EngineService (Stockfish analysis)
                                      QueueRunner (series, tournaments, limit back-off, budget caps)
                                      Store (SQLite)
```

- **Rules and game logic live in the main process** and have no UI dependency, so a whole game can be run and tested from the command line.
- **One `Player` interface** (`start`, `requestMove`, `chat`, `dispose`); the four model players are four classes behind it, and the game runner does not know which kind it is driving.
- **Libraries:** `chess.js` (rules), `chessground` (board, the one Lichess uses), `@anthropic-ai/sdk`, `openai`, `electron-vite`, `electron-builder`, `vitest`.
- **Licence:** the repo is public and GPL-3.0, because `chessground` is GPL-3.0. Stockfish (also GPL-3.0) is downloaded at setup into a git-ignored folder, not committed.

## Stages

Times are rough estimates of agent working time, not measured.

| #   | Stage                                                                                                                                                                                                                                                                 | Estimate       |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 0   | Repo, Electron + Vite scaffold, lint, tests, CI                                                                                                                                                                                                                       | 1 h            |
| 1   | Game core: rules wrapper, the two CLI players and the two API players, key loading, move parsing, all four information levels, illegal-move policy, per-move cost, a full game from the command line; settle the untested items above and measure cost at high effort | 5 h            |
| 2   | SQLite store and schema                                                                                                                                                                                                                                               | 1.5 h          |
| 3   | UI: setup screen with the CLI or API choice per seat, live board, admin controls (pause, step, force, adjudicate)                                                                                                                                                     | 3 h            |
| 4   | Stockfish: analysis, eval bar, move labels, Stockfish and random-bot opponents                                                                                                                                                                                        | 2 h            |
| 5   | Game library, replay, eval graph, PGN export and import                                                                                                                                                                                                               | 1.5 h          |
| 6   | Chat: side chat on a forked session, in-game messages                                                                                                                                                                                                                 | 1.5 h          |
| 7   | Series and tournaments, queue that survives a restart, limit handling, cost estimate and budget caps                                                                                                                                                                  | 3 h            |
| 8   | Ratings and stats screens, cost totals                                                                                                                                                                                                                                | 2.5 h          |
| 9   | Human seat, opening set, custom start positions                                                                                                                                                                                                                       | 1.5 h          |
| 10  | Packaging to an installer, README, polish                                                                                                                                                                                                                             | 1.5 h          |
|     | **Total**                                                                                                                                                                                                                                                             | **about 24 h** |

- **First playable game with a board:** end of stage 3.
- **Stage 1 is the risk:** everything untested is settled there before any UI is built.

## Setup commands

See the README: it has the install, run and test commands for the code as it stands.

## Decided before building

- **Repo:** public; game files can be committed.
- **Board library:** `chessground`, so the repo is GPL-3.0.
- **Stockfish:** downloaded by a setup script.
- **Releases:** one pull request per version, 0.1.0 (scaffold) to 1.0.0 (installer), following the stages above.
