# CLAUDE.md

AI Chess is a Windows desktop app that makes AI models play chess against each other. A seat is a model reached through the `claude` or `codex` program, a model on the Anthropic or OpenAI API, Stockfish, a random mover or a person. The admin (the person at the app) watches, pauses, moves pieces, talks to a model and settles illegal moves; every game is kept, judged by an engine and counted in the rankings. Electron, TypeScript, React; the rules are `chess.js`, the board `chessground`, the index SQLite through `node:sqlite`. `README.md` has more.

Every Claude session in this repository reads this file: the reviewer GitHub Actions runs on a pull request, and Claude Code working here. The last two sections are each for one of them, _Working in a local session_ for Claude Code and _Reviewing a pull request in GitHub Actions_ for the reviewer; the rest holds for every session.

## Where things are said

- `README.md`: what the app does, how it is run and tested, and what to know before comparing models. A change in behaviour updates it in the same PR.
- `docs/PLAN.md`: the plan the app was built from (to 1.0.0), with a note at its head of where the app differs.
- `docs/PLAN_GAME_SCREEN.md`: the plan for 1.1.0 to 1.7.0, all of it built, with a note at the head of each release where the app differs. Its _Decisions taken_ are the owner's: something that goes against one is a question for the owner, not a bug to fix. Its _Not planned_ list is settled too.

## What matters most here

- **Nothing the engine thinks ever reaches a player.** No evaluation, best move or mark goes into a prompt, a retry or a conversation with a model.
- **Every seat is told the same words.** What a model is told is in `src/main/core/prompts.ts` and nowhere else. A change to it changes what is being measured, so it is made on purpose, said in the PR, and its test changes with it. Blind means blind: a retry says only that a move is illegal, never why, and nothing else may give the position away.
- **What counts for ratings is exact.** A game stops counting when an illegal move was let stand, the admin moved, took back or decided the result, the admin spoke into a model's game, a model used a tool, or it came from a PGN file; a game with no result never counts. `isRated` in `src/shared/types.ts` is where this is settled. Nothing that bends a game may leave it counting, and nothing that does not may stop it.
- **Who a competitor is** comes from one function, `competitorKey`, given a seat that says for itself whether it is asked for its reasons. A game's file may be from before seats said so: whatever reads a game (ratings, statistics, the index, a PGN) asks `competitorOf`, which puts that right, and never the key kept in the file. A series' schedule and standings use `competitorKey` on seats put right as they are read.
- **No game is ever lost or changed by an upgrade.** A game is one JSON file, at version 1, and a PGN beside it; the database is only an index, rebuilt from the files. A new field is optional, so an older file still opens, and an older app ignores it.
- **Calls to a model cost money or use up a subscription.** None is made without the admin having asked for it, none in a loop, none in a test. A series shows its likely cost and stops at its cap. Every call's cost and tokens are counted to its seat.
- **Keys are never shown, stored or logged.** They are read in the main process from the user's environment and given only to their own SDK. Request headers are never logged.
- **The repository is public.** Nothing personal in code, tests, fixtures, docs, commit messages or a PR's text: no email address, person's name, path with a user name in it, or device identifier. Real games and helpers live in the git-ignored `private/`.

## How the code is laid out

- `src/main` holds all game logic and knows nothing of the window; `src/renderer` draws what it is sent and asks for things through `src/preload`, whose calls are all named in `src/shared/ipc.ts`. `src/shared` is types and what can be worked out from a game alone, and imports nothing from either side.
- `GameRunner` owns a game's position. It tells everyone by a whole snapshot after each change, so anything that changes many times a second does not belong in the snapshot: a model's thinking as it comes goes by `ThinkingFeed` instead.
- A player answers `requestMove` or is cut short by its signal. Anything that waits (a pause, an illegal move, a usage limit, a search) must end when the game does, when a move is taken back, and when the app closes: a promise left waiting is a bug. The way to wake a wait exists before anyone is told of it.
- One Stockfish process judges for every game. It makes one search at a time, and a search cut short must not leave its answer to be taken for the next position's. A Stockfish seat has a process of its own.
- A position no game can reach (after an illegal move was let stand) is never given to the engine and must not throw.
- Programs are started through `players/cli/run.ts` and `launch.ts`, with the text on standard input and one line at most in any argument; the command interpreter is used only for a `.cmd` that cannot be read.

## Tests

- New behaviour comes with tests. Vitest runs `src/**/*.test.ts` in Node: what can be worked out from a game alone lives in `src/shared` or `src/main` so that it can be tested there. Players and engines are stood in for by `src/main/testing`.
- `npm run e2e` builds the app and drives it with a scripted stand-in model (`script:` ids, only with `AI_CHESS_E2E=1`). A change to the window brings a check with it, and the game screen must fit its window at every size the checks try, down to 980 by 640.
- A test is not changed to fit new code without a reason said in the PR.

## Conventions

- Comments say what the code does and why, in the present tense, in plain British English. No review history in comments.
- Text on the screen uses the app's own words (seat, admin, let stand, the engine's view), in whole sentences, and every control can be reached and named by keyboard and screen reader. Colours and sizes come from `tokens.css`; both light and dark are looked at.
- A change matches the code around it. What is already there is not renamed, reordered or reworded without a reason.
- Prettier and ESLint decide layout (`npm run format:check`, `npm run lint`).

## Working in a local session

This section is for Claude Code working here; the reviewer can leave it aside.

- **Fewer, bigger steps.** Chain commands that depend on each other and send independent reads and checks together. A check before anything hard to undo (a push, a reply, a merge) stays a step of its own.
- **The helpers first.** The git-ignored `private/tools/` holds what each PR needs: `pr_status.py` (`--ready` is the merge checklist), `watch_pr.py`, `watch_ci.py`, `watch_claude.py`, `reply_resolve.py`, `merge_up.sh`, `merge_stack.py`, `progress.py`.
- **One full run a push.** While changing code, typecheck and run the tests the change touches. Before a push, one run of what CI runs: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run e2e`.
- **Real models sparingly.** A check that needs one uses the cheapest model, low effort and a small move cap.

## Reviewing a pull request in GitHub Actions

This section is for the reviewer that `.github/workflows/claude.yml` runs on an `@claude` comment; other sessions can leave it aside.

- **What the PR is.** Most are a release (`X.Y.Z: what it does`, the version raised in `package.json`); the rest are docs or tooling alone. Check that it does what its description says, and nothing it does not.
- **Only its own changes.** PRs are often stacked, each on the one before, with another release's branch as its base. Review this PR's own diff against its own base.
- **Whole files.** Read every changed file in full, with the code that calls what changed, not only the diff's hunks. A claim the PR makes about existing code is checked against that code.
- **Look hardest at** the rules under _What matters most here_; a wait that never ends or an answer that arrives after it was cut short; two things happening at once (a move and a take-back, a chat and a turn, a look by the engine and a deleted game); an old game file, stored draft or series read by new code; what a screen does with no engine, no model, a custom position or an illegal move let stand.
- **Moves.** A commit that says it only moves code must change nothing else: compare it with where it came from. A behaviour change inside a move is a finding.
- **Found, not in this PR.** Something wrong that the PR does not touch goes under its own heading.
- **What you can do here.** Read the repository, and use whatever tools the workflow gives you for the diff, its history and CI's results. You do not build the app or run its tests: CI's `build` job and, from 1.1.0, its `e2e` job do, on every push to a PR. Read their results rather than guess.
- **What you don't do.** Push, approve, request changes or merge: the owner does those. Run anything that calls a model.
- **How you report.** Findings ranked, the most serious first, each **Major** (a bug, a game lost or wrongly rated, the engine's view or the position leaked to a player, money spent unasked, a key or something personal exposed, a build or test broken) or **Minor**: the file and line, what is wrong, a concrete case where it goes wrong, and a fix. Where the workflow lets you post inline comments, each line-specific finding is one of its own, as each is answered and resolved on its own. Then one summary comment listing them all, what you read, and what you didn't check. Say how sure you are of a finding you aren't certain of, and what would settle it. Leave alone style the code already uses throughout, and don't pad: no findings is an answer.
