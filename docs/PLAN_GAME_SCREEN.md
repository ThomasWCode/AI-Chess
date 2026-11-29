# AI Chess: plan for the game screen (1.1.0 to 1.7.0)

> **Status: built, 1.1.0 to 1.7.0.** Written on 29 Nov 2026 against 1.0.1. Each release below changes this line and marks its own section in the same pull request that builds it. Where a release differs from what is written here, its section says so at its head.

The app works, and the game screen is where it is weakest: parts of it leave the window on a laptop, the engine's view misleads while it catches up, and the thing the app is for, watching what a model says and thinks, is given the smallest box on the screen. This plan fixes what is broken first, then rebuilds the side of the screen around the model's words, then adds the features that make a game worth leaving to run.

## What was measured

Everything in this section was measured on the built 1.0.1 app, driven with its window hidden, using the scripted stand-in model, Stockfish and the random mover. No real model was called.

| What                                                                | Measured                                                                                                                  |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Width of the row of buttons while a model thinks                    | 695 px, against 648 px for the board and the engine's bar                                                                 |
| Where the side column starts, at the default 1280 × 860             | x = 943, 320 px wide: it fits with 17 px to spare                                                                         |
| The same, with "End the game…" open                                 | the row is 1064 px, the side column starts at x = 1312: all of it is outside the window, and the page cannot be scrolled  |
| The same, at the smallest window the app allows (980 × 640)         | the side column starts at x = 943: 37 px of it show, and the lower seat plate overlaps the move's detail                  |
| The same, at 1100 × 700                                             | about half of the side column shows                                                                                       |
| Replay from the library (fewer buttons)                             | fits at 1100 and wider; 115 px past the edge at 980                                                                       |
| Setup, Library, Series, Rankings, Settings at 980, 1100, 1280, 1366 | nothing past the right edge                                                                                               |
| Height of the box holding the model's reply                         | 156 px at 1280 × 860, 100 px at 1366 × 768                                                                                |
| A person's legal-move dots                                          | the `move-dest` squares are drawn, with a background of `none`: they cannot be seen                                       |
| The engine's bar after a move                                       | empty and grey at 50% until the move is judged; with fast players, nearly all the time                                    |
| The engine's graph                                                  | every move not yet judged is drawn as a straight slide to "Black is winning"; still there 8 s after a 140-move game ended |

**Why a laptop shows it.** A game being played needs about 1265 px of window. A 1920 × 1080 screen at 150% scaling is 1280 px wide, so it only just fits, and one click on "End the game…" needs about 1650.

**Why the buttons decide the width.** The grid's first column is `max-content` (`game.css`), and the widest thing in that column is not the board but the row of buttons, measured unwrapped. Every button added to the row moves the side column to the right.

## What stays as it is

- **Nothing the engine thinks is ever shown to a model.** Every addition below is on the admin's side of the glass.
- **The rules for which games count for ratings are unchanged.** Who counts as one competitor changes in one way: whether it was asked for its reasoning (decision 3). That changes the ratings shown, once, for anyone who has played such games (1.4.0, section 5).
- **Game files stay version 1.** Every new field is optional, so a game saved by 1.0.1 opens in 1.7.0 and a game saved by 1.7.0 opens in 1.0.1 with the new parts ignored. Ratings are worked out from the files each time and are not kept in them, so an older version shown newer games rates them by its own rules.
- **No new dependencies.** Sounds are made in the browser, menus and tabs are plain React.
- **The look.** The tokens in `tokens.css`, one typeface, the wording of the existing screens. New text follows the words the app already uses: seat, admin, let stand, the engine's view.
- **Keyboard and screen reader.** Everything new is reachable by keyboard, has a name a screen reader can say, and respects `prefers-reduced-motion`.
- **Code that is not being changed keeps its order and names.** The one planned exception is splitting `LiveGame.tsx` (see 1.3.0).

## Decisions taken

Taken on 29 Nov 2026, before building.

1. **End-to-end checks run in CI.** CI runs formatting, lint, types, unit tests and a build, and never opens the app, which is how both layout faults reached a release. The end-to-end run becomes a second job beside the first, under `xvfb-run`. It builds the app for itself and does not wait for the first job, so the wait for CI stays about the same (1.1.0, section 10).
2. **The smallest window stays 980 × 640,** and the screen is made to fit it (a board of about 350 px).
3. **Being asked for a line of reasoning is part of who a competitor is,** like the information level, and the choice moves from the game to the seat. Until now such a game counted for ratings and was pooled with games where no reason was asked for, though the setup screen says it changes how a model plays (1.4.0, section 5).
4. **The engine's best-move arrow is never drawn while a person is to move** in a game being played. The bar and graph stay as they are today.
5. **Sounds are off unless switched on.** Settings offers two ways of switching them on: only for what needs the admin (an illegal move, a usage limit, the end of the game), or for everything (1.4.0, section 1).
6. **`LiveGame.tsx` is split.** It is 730 lines and 1.3.0 would take it past 1100. Its components move to files of their own, unchanged, in the first commit of 1.3.0, so the move and the changes can be read apart.
7. **A move the engine marks down comes with its reason,** taken from the engine's own line of play and from counting the pieces along it. Where that shows no reason, the app says so and shows the line: it never makes one up (1.2.0, section 2).
8. **The engine's bar keeps up with a fast game and sharpens during a slow one.** A new position gets a look of 50 ms at once, and the engine then keeps looking at it for as long as the next move takes (1.2.0, section 1).
9. **The fixes are two releases, not one.** The screen (1.1.0) and the engine's view (1.2.0) share almost no files, and one pull request holding both would be twice the size of any so far.

## The releases

| Version | What it does                                                                 | Size                   |
| ------- | ---------------------------------------------------------------------------- | ---------------------- |
| 1.1.0   | Fixes: the screen fits its window, the words, keys, end-to-end checks in CI  | one                    |
| 1.2.0   | The engine's view: keeps pace, sharpens with time, says why a move was bad   | one                    |
| 1.3.0   | Watching: the model's words at the centre, the whole conversation, the board | one, on the large side |
| 1.4.0   | Leaving it to run: being told, changing the rules mid-game, pace, the result | one, on the large side |
| 1.5.0   | Thinking shown as it arrives                                                 | one, with probes first |
| 1.6.0   | What a blind model believes the board is                                     | one                    |
| 1.7.0   | A spending cap for a single game                                             | one, small             |

Each release is a branch `vX.Y.Z`, the version raised in `package.json`, the README brought up to date in the same pull request, and the pull request titled `X.Y.Z: what it does`.

---

## 1.1.0: fixes

> **Built.** Beyond what is written: "Pause" now says "Pausing…" while the move being thought about is waited for, and can be called off, since Space has to know which it is doing. Stockfish 19 renamed its Linux and macOS downloads, so the setup script knows both names. The side column is 320 to 360 px by the window's width.

### 1. The screen fits its window

**Files:** `assets/game.css`, `assets/library.css` (the bar), `pages/LiveGame.tsx`, `scripts/e2e.mjs`.

- **The buttons stop deciding the width.** The row of buttons takes the width of the board's column and wraps inside it (`width: 0; min-width: 100%` on `.game-controls`), so the column is as wide as the board and its bar and nothing else.
- **One figure for the side column.** The board's size is worked out by subtracting 360 px for the side column, which is then allowed to shrink to 320. Both use one variable, `--side-min`.
- **"End the game…" becomes a menu.** It opens upwards from the button with the four results in it and closes on Escape or a click outside. The row no longer grows by four buttons. `role="menu"`, arrow keys between the items, focus returned to the button on close.
- **"Stop waiting" stays where it is.** It is always in the row and disabled when nothing is being waited for, so "Move for…" and "Take back" stop jumping sideways on every move.
- **Short windows.** When the side column is under about 460 px tall, the seat plates fold to one line each (name, colour, clock; the figures move to the plate's tooltip and to the Thinking tab in 1.3.0), using a container query on the column (these need Chromium 105 or later, and the app's Electron 44 is well past that). This is what stops the lower plate overlapping the move's detail at 980 × 640.
- **The seat's setup line wraps** instead of ending in "…", and the information level becomes a small label of its own beside the name (`Blind`, `Board`): it is the thing being compared.

**Checks.** A new end-to-end check opens a game with a model thinking and, at 980 × 640, 1100 × 700, 1280 × 720 and 1366 × 768, with the end-game menu shut and open, requires that:

- the right edge of `.game-side` is inside the window;
- `.page` cannot be scrolled sideways;
- the lower seat plate and the move's detail do not overlap.

### 2. A person can see where a piece may go

**Files:** `assets/game.css`.

- The board library's base stylesheet carries layout only; the colours for a square a piece can move to are in its theme file, which the app does not load because it draws its own board. `game.css` styles `last-move`, `selected` and `check`, and gets `move-dest` (a dot), `move-dest.oc` (a ring round a piece that can be taken) and the hover state to go with them.
- **Check:** in the end-to-end game with a human seat, after picking up the e2 pawn, the squares it can go to have a background that is not `none`.

### 3. The engine's view stops misleading

**Files:** `components/Eval.tsx`, `pages/LiveGame.tsx`, a new `shared/display.ts` with tests in `shared/shared.test.ts`.

The two faults that can be put right in the window alone. Making the engine keep up is 1.2.0.

- **The bar holds its last value,** dimmed, while the move on show waits to be judged, in place of going grey at 50%. It still shows nothing where the engine will never have a view: before the first judged move of a game from a custom position, and after an illegal move was let stand.
- **The graph ends where the engine has got to.** The filled shape closes under the last judged move, not at the far corner, and the stretch not yet judged is left plain.
- The points of the graph are worked out by a function in `shared/display.ts` so they can be tested: no judged moves, a gap at the start, a gap at the end, one move.

### 4. Words that fit who is playing

**Files:** `pages/LiveGame.tsx`, `lib/format.ts`.

- A person's turn reads "Your move" (or "White to move" when both seats are people), on the status line and the plate, not "is thinking".
- "Illegal answers" is shown only for a model.
- The empty box under the side column says "Choose a move to see it" when no model is playing.

### 5. Following the move on show

**Files:** `pages/LiveGame.tsx`, `assets/game.css`.

- **The sheet scrolls to the move on show**, not only to the newest: stepping back through a long game with the arrow keys keeps the highlighted move in view.
- **A way back to the live position.** While an earlier move is on show in a game still being played, a bar above the sheet says "Looking at move 12. 3 newer." with a button "Back to the live position". The style for it (`.game-back-live`) is already in `game.css` and was never used.

### 6. Knowing when a game stops counting

**Files:** `pages/LiveGame.tsx`, `lib/format.ts`.

- "Does not count for ratings" and the reason appear the moment a flag is set, not when the game ends.
- Each action that sets one says so in its tooltip: "Move for…", "Take back", the results in the end-game menu, "Play it anyway", "Move it by hand", and "In the game" in the conversation.
- **"Take back" is disabled, with the reason,** when a seat plays blind or the last move is from the opening. Today it is offered and then refused.

### 7. Keys

**Files:** `pages/LiveGame.tsx`, `README.md`.

| Key       | Does                                        |
| --------- | ------------------------------------------- |
| ← →       | one move back or forward (as now)           |
| Home, End | the start, the latest move                  |
| Space     | pause or resume                             |
| N         | play one move, while paused or in step mode |
| E         | show or hide the engine's view              |
| F         | turn the board round                        |
| Escape    | back to the live position; closes a menu    |
| ?         | lists these                                 |

- No key acts while something is being typed, and Space is left alone when a button has the focus.
- A key held with Ctrl, Alt or the Windows key is left alone, so copying and selecting all still work.
- Each key is named in its button's tooltip.

### 8. Nothing a model says is thrown away

**Files:** `shared/types.ts`, `main/core/gameRunner.ts`, `main/core/gameRunner.test.ts`, `pages/LiveGame.tsx`.

- **An illegal answer keeps its thinking.** `Attempt` and `PendingIllegal` gain `reasoningSummary?`. Today the reply text is kept and the summary of the thinking behind it is dropped, which is the thinking most worth reading. It is shown under the illegal move while it waits for a decision and with the move afterwards.
- **Thinking tokens are shown** beside the tokens in and out wherever a route reports them. On the Claude CLI they are the only sign of how hard a model thought.

### 9. Versions and docs

- `package.json` to 1.1.0. The README gains the keys.

### 10. End-to-end checks in CI

**Files:** `.github/workflows/ci.yml`, `scripts/e2e.mjs`.

- A second job, `e2e`, beside `build` and not waiting for it: `npm run e2e` builds the app for itself. Its steps: the same checkout, Node and `npm ci`; `xvfb` installed with `apt-get` (a runner usually has it, and the step costs a second when it does); `npm run engine`; `xvfb-run -a npm run e2e`.
- **The app starts without its sandbox in that job, from the first run.** A Linux runner does not give Electron's sandbox the permissions it wants. `scripts/e2e.mjs` passes `--no-sandbox` when `CI` is set and nowhere else.
- **The engine is downloaded there too** (the setup script knows the Linux build), so the engine's checks run in CI and are not skipped. If the download fails the checks skip, as they do on a computer without it.
- **When a check fails,** the pictures of each step are kept with the run (`npm run e2e -- shots`).
- **Risk.** A check that proves unsteady on the runner is fixed, not run again until it passes.

### Check on the real app before merging 1.1.0

- One short game per kind of seat that is to hand, at the default window size and at the smallest.
- A game with a person in a seat: dots, "Your move".
- An illegal move: the panel, the menu, the keys.

---

## 1.2.0: the engine's view

> **Built.** Where it differs: the looks at a game are in a file of their own, `main/engine/watch.ts`, and the analyst keeps the queue. A standard look gives way to a glance at a new position and starts again after it, and a long look gives way to anything. A draw made from ahead is told before the other reasons, since it ends the game, and says "a game it was ahead in". A piece lost is the reason only when the engine's own choice loses less. "The engine is N moves behind" shows from two up, so it does not flicker at every move. The lines and the position before are kept only for marked moves.

Built on the branch of 1.1.0 while that is in review. It is nearly all in the main process, where 1.1.0 is nearly all in the window.

### 1. The engine's view keeps pace, and sharpens while there is time

**Files:** `main/engine/uci.ts`, `main/engine/analyst.ts`, `main/engine/engine.test.ts`, `main/index.ts`, `main/games.ts`, `shared/settings.ts`, `pages/Settings.tsx`, `shared/types.ts`, `components/Eval.tsx`, `pages/LiveGame.tsx`.

Today every position gets one look of one length (400 ms unless changed), in the order the moves were played. Two fast players leave it behind, and a model that thinks for a minute gets a bar no better founded than one that answered at once.

**Three looks at a position, each replacing the one before:**

| Look     | How long                                           | Which positions                                                             |
| -------- | -------------------------------------------------- | --------------------------------------------------------------------------- |
| Quick    | 50 ms                                              | every new position, at once, the newest first                               |
| Standard | the time set in Settings (400 ms)                  | every position, as soon as the engine is free                               |
| Long     | until the next move, up to a cap (15 s by default) | the position on the board of a game being played; not the games of a series |

- **The bar moves as each look lands.** During the long look it moves again each time the engine reports a deeper, exact score, at most four times a second. Its tooltip says how deep the engine has looked.
- **A move stops the long look at once.** What it had found is kept, and the new position gets its quick look before anything else.
- **So does anything else that takes the position off the board or the game out of play:** a move taken back, the game deleted, the app closing. A pause does not: a paused game is when there is time to look, and the cap still ends it. The last position of a finished game gets its long look like any other.
- **In a fast game the newest position comes first.** Older ones are caught up afterwards, the end of the game included, so the bar shows the board and never trails it.
- **The standard looks catch up from the newest position backwards.** A move's mark needs the standard look at the position before it and after it, so in a fast game the latest move is marked first and the marks fill in behind it, towards the start. A mark is either whole or not there.
- **Every position still gets at least the standard look,** so a stored verdict never rests on less than it does today.
- **A move's verdict is worked out again when a better look arrives** at the position before it or after it. Its mark (`?!`, `?`, `??`) and its accuracy are shown only once both have had the standard look, so a mark does not appear on a 50 ms guess and vanish.
- **One engine, one search at a time:** quick before standard before long. A long look never holds up a quick one.
- **The game's file is written as often as now and no oftener:** at each move, and when a standard or a long look ends and has changed a verdict. A long look stopped by a move has ended. A quick look alone writes nothing, and nor does a deepening.

**How it is built.**

- `UciEngine.search` gains a way to report each score as the search deepens. The long look is a search with the cap as its time, cut short by the signal it already takes.
- The analyst remembers the best look it has had at each position, where it now remembers one answer per length of look, and keeps the queue described above.
- **The app knows how far behind the engine is.** `GameView` gains `judging?: number`, the count of positions still waiting for their standard look. Under the graph, while it is above zero: "The engine is N moves behind."
- **Settings** gains "Keep looking while a move is being thought about, for up to [15] seconds", with 0 to switch the long look off.

**What it costs.**

- **The engine works through most of a slow game,** where it now works for 0.4 s a move: two processor threads, which matters on battery. The cap and the switch are for that.
- **A Stockfish seat has a process of its own** and is slowed only if the computer runs short of cores.
- **Positions a player thought long over get a longer look than ones answered at once,** so the accuracy figures of slow and fast players rest on slightly different depths. The standard look is the floor for both, and "Analyse again" still gives every move the same longer look.

**Checks.** With a stand-in for the engine:

- the newest position is looked at first;
- a long look is stopped by a move, and by a move taken back, and what it found is kept;
- a pause does not stop it, and the cap does;
- the standard look catches up afterwards, from the newest position backwards;
- the file is written once for a move and its looks, not once a deepening;
- a verdict is worked out again when a deeper look lands;
- no mark is given before the standard look;
- a look that failed is asked for again.

With Stockfish, where it is installed: a search reports scores of rising depth.

### 2. Why a move was marked down

**Files:** `main/engine/uci.ts`, `main/engine/protocol.test.ts`, `main/engine/analyst.ts`, new `main/engine/reason.ts` with tests, `shared/types.ts`, `components/Eval.tsx`, `lib/format.ts`.

Today a marked move says how much it gave up and which move the engine preferred ("A blunder. The engine preferred Ne5. It gave up 37 points of winning chance."). It never says why. The engine does know: with every score it prints the line of play it expects, and the app reads the score and throws the line away.

**Every inaccuracy, mistake and blunder gets a reason,** made from two lines the engine gives and from counting the pieces along them, and from nothing else:

- **the answer:** the engine's line after the move that was played;
- **the better way:** the engine's own choice in place of the move, and how it expected play to go on.

| What the lines show                                                       | What the move is told                                                                              |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| The answer ends in mate                                                   | "It allows mate in 3: Qh5+ Ke7 Qf7#."                                                              |
| The better way was mate, and the move played is not                       | "It missed mate in 2: Qxf7+ Kd8 Qf8#."                                                             |
| The answer takes the piece that moved, and it is not won back             | "The knight it moved to e5 can be taken for nothing: dxe5."                                        |
| The answer takes another piece, and it is not won back                    | "It leaves the bishop on c4 to be taken: Qa4+ Nc6 Qxc4."                                           |
| The answer wins material by force some other way                          | "It loses a rook for a bishop in four moves: …"                                                    |
| The better way won material, and the move played does not                 | "It missed winning a rook: Nxf7 Kxf7 Qxd8."                                                        |
| The game was drawn by the move (stalemate, a third repetition) from ahead | "It draws a won game by repeating the position."                                                   |
| None of these                                                             | "No material is lost in the engine's line: Nd5 c6 Nb6 Rb8 Nxc8. It is the position that is worse." |

- **The first row that fits is the one told,** reading the table from the top: a mate is told before lost material, and what the move allows before what it missed.
- **Always beside it, how far the game swung:** "from winning (+6.7) to level (0.0)".
- **The last row is not a failure, and is never dressed up.** When pieces are not lost within the line, the app says so and shows the line and the figures. It does not make up a reason such as a weak king: that would take a model to write, and this app exists to show how wrong a model can be about a board.
- **Material is counted where no capture is still in the air,** so the first half of an exchange is not told as a lost piece. That is the last point in the line where the move just made was not a capture and the next is not one either. A line of eight moves can end in the middle of an exchange: the count is then taken at the last such point before it, and if the line has none, the last row is told.
- **A reason needs the standard look at both positions,** like the mark itself, and is worked out again when a longer look changes the line.

**How it is built.**

- `parseInfo` reads the line of play (`pv`) as well as the score, and a search hands back the line belonging to the score it kept.
- `MoveEval` gains `line?` and `bestLine?` (each up to eight moves, in standard notation) and `why?`, which names the kind of reason and the piece, square or number of moves in it. The words are put together in the window from that, so they can change without judging a game again.
- `main/engine/reason.ts` holds the rules in the table as one function of the two positions and the two lines, with a test for each row, for two rows that both fit, for an exchange that ends level, and for a line that stops in the middle of one.

**Where it is shown.**

- 1.2.0: with the move's verdict.
- 1.3.0: on the Moves tab's line about the move on show and on its card in the Thinking tab, with the answer playable on the board (1.3.0, section 5).
- 1.4.0: in the result card, as a list of each side's marked moves.

**A game judged before 1.2.0 has no lines kept.** Its marked moves say what they say today until "Analyse again" is used on it.

### 3. Versions and docs

- `package.json` to 1.2.0. The README gains the engine's three looks, and what a reason for a marked move is and is not.

### Check on the real app before merging 1.2.0

- Two fast players: the bar follows the board. One slow model: the bar settles while it thinks.
- A game with blunders in it: each reason read against the board, and one of each kind found.
- A move taken back during a long look.

---

## 1.3.0: watching

> **Built.** Where it differs: the step buttons, "Engine" and the button that turns the board stay under the tabs, whichever is open, since they act on the board. A plate shows the pieces its side has taken, and what it is ahead by. A ready question is asked at once when it is asked aside, and only put in the box when it would go into the game. The positions of an engine's line are worked out in the main process. The plates fold below 600 px of side column, which now runs the whole height.

### 1. `LiveGame.tsx` in parts

The first commit moves `SeatPlate`, `MoveSheet`, `MoveDetail` and `IllegalPanel` to `components/`, each to a file of its own, with no other change. Everything after is built on that.

### 2. The side of the screen, rebuilt round three tabs

**Files:** `pages/LiveGame.tsx`, new `components/SidePanel.tsx`, `components/Thinking.tsx`, `components/Chat.tsx`, `assets/game.css`.

The side column takes the full height beside the board and the buttons. The box under it goes: what was in it moves into a tab.

```
status                                   opening · move 14 · +1.3 · game cost
board (with the engine's bar)     |  seat plate (top)
                                  |  [ Moves ] [ Thinking ] [ Chat ]
                                  |  ...the chosen tab, as tall as is left...
buttons                           |  seat plate (bottom)
```

- **Moves:** the sheet, the graph, the step buttons, and one line about the move on show ("12… Rb8, 0.3 s, a blunder: the engine preferred Ne5").
- **Thinking:** see the next section.
- **Chat:** the conversation that today replaces the moves. "Talk" on a plate opens this tab with that seat chosen. Three ready questions sit above the box: "Why that move?", "What is your plan?", "Where are the pieces?".
- The tabs are a real tab list (`role="tablist"`, arrow keys between them), and the one last used is remembered.
- An illegal move waiting for a decision sits above the tabs, whichever is open.

### 3. The Thinking tab: everything a model said, move by move

**Files:** new `components/Thinking.tsx`, `assets/game.css`.

One card per move, oldest at the top, following the game while the latest move is on show and holding still once the admin scrolls up.

Each card holds, in this order:

- the move, who made it, how long it took, and the engine's mark when the engine's view is on;
- its line of reasoning, when commentary was asked for;
- **the summary of its thinking**, open on the card for the move on show and cut to two lines on the others;
- **its full reply**, when it is more than the move alone;
- **each illegal answer before it**: what it gave, why it was refused, its reply and its thinking;
- time, tokens in and out, thinking tokens, cached tokens, cost;
- **what it was sent**, closed until asked for (section 4);
- a button to copy the card as text.

Around the cards:

- Choosing a card shows that move on the board, and choosing a move anywhere scrolls to its card.
- A choice of both sides, White only or Black only.
- Where a route gives no thinking, the card says so once in plain words ("The Claude CLI gives no summary of its thinking") instead of leaving a gap.
- Long games: cards off the screen are not laid out (`content-visibility: auto`).
- Text can be selected, grows with the window, and is never only on hover.
- A screen reader is told the move as it is played, never the whole reply.

### 4. The whole conversation

**Files:** `shared/types.ts`, `shared/ipc.ts`, `preload/index.ts`, `main/index.ts`, `main/games.ts`, `main/players/llmPlayer.ts`, `main/players/llmPlayer.test.ts`, new `components/Conversation.tsx`.

What a model was sent each turn is already kept in the game's file, and never shown.

- **A new call, `getTranscript(id)`**, answers from the game in memory while it is being played and from its file afterwards.
- **Each line says which move it belongs to.** `TranscriptEntry` gains `ply?`, set from the number of moves played when the line was written. Counting lines would go wrong as soon as a request was stopped and asked again.
- **The instructions are part of it.** The system prompt is written to the transcript as its first line (a new kind, `system`), so the record is what the model was really given.
- **"What it was sent"** on a card is the lines for that move.
- **"Whole conversation"**, on each model's plate and in the Thinking tab, opens the full record for that seat in a dialog: instructions, every message, every reply, every conversation with the admin, in order, with "Copy all" and "Save as text…". It works on a game from the library too. A game from a PGN file has none and is not offered it.

### 5. The board

**Files:** `components/Board.tsx`, `pages/LiveGame.tsx`, `shared/types.ts`, `main/engine/analyst.ts`, `main/engine/engine.test.ts`, `shared/display.ts`.

- **The engine's choice as an arrow**, with the engine's view on. `Board` already draws an arrow of the kind `best`; nothing has ever passed it one.
  - `MoveEval` gains `nextBest?`, the engine's choice in the position after the move, which the analyst already has in hand and does not keep. A game judged by an older version falls back to the next move's `bestMove`.
  - Never drawn while a person is to move in a game being played (decision 4).
- **What has been taken, and who is ahead**, on each plate: the pieces each side has lost and the difference in points (`+3`). Worked out from the position against the game's starting position, in `shared/display.ts`, with tests for a promotion and a custom start.
- **The engine's line, played on the board.** Choosing a move in the reason for a marked move (1.2.0, section 2) shows the position the line reaches there, with a bar across the board saying it is the engine's line and not the game, and a button back to the game.
- **Turn the board round**: a button by the step buttons, and F.
- **The admin's own arrows**: right-drag draws, a click clears, as the board library provides.

### 6. Time, and the top line

**Files:** `pages/LiveGame.tsx`, `components/SeatPlate.tsx`.

- A plate shows the time on **this move** while its side thinks, beside the total.
- The top line gains the opening's name, the move number, the engine's figure at a size that can be read (it is 10 px today, inside the bar) and what the game has cost so far.

### Check on the real app before merging 1.3.0

- A real game at each information level, reading the Thinking tab against the game's file.
- The whole conversation for a blind seat and for a seat asked afresh each move.
- The tabs and cards by keyboard alone.

---

## 1.4.0: leaving it to run

> **Built.** Where it differs: the end of a game the admin brought about is not announced, and nor is each game of a series, only the series' own end or a pause it made by itself. While a game's rule is automatic its top line says so and offers "Ask me instead". The result is a tab of its own, which opens by itself as a game being watched ends. The games being played are offered in the rail, under the sections, so they are in reach from every page. "Stop waiting" while a move is held plays the move and pauses after it, since the player has given it. A script driving the app makes no sound and shows nothing on the person's screen.

### 1. Being told when a game needs the admin

**Files:** `main/index.ts`, new `main/attention.ts` with tests, `shared/settings.ts`, `pages/Settings.tsx`, new `renderer/src/lib/sounds.ts`, `App.tsx`.

A game needs the admin when a model's illegal move waits for a decision, when a usage limit is hit, and when it ends.

- **When the window is not in front:** the taskbar button flashes until the window is looked at, and the window's title says what is wanted ("AI Chess: an illegal move is waiting"). Both are silent and always on. A notice from the system is shown as well, when notices are switched on.
- **In the app:** "Game on" in the rail becomes "Needs you", in the colour used for what needs the arbiter.
- **A series shows its progress** on the taskbar button (games played out of the total).
- **Sounds,** made in the browser, with no sound files: a tick for a move, a different one for a capture and for check, a chime for "needs you" and for the end. Never more than a few a second, so two fast players do not rattle.
- **Settings** gains "Sounds" (off, only what needs me, everything) and "Notices" (off, on). Both start off (decision 5).
- What decides whether a change in a game needs the admin is a function of the game before and after, in `main/attention.ts`, so it can be tested without a window.

### 2. Changing the rule for illegal moves mid-game

**Files:** `shared/types.ts`, `main/core/gameRunner.ts`, `main/games.ts`, `components/IllegalPanel.tsx`.

- A new action, `set-illegal-policy`. The runner keeps the rule in force itself, as it already does for step mode, and the snapshot says what it is.
- In the panel for an illegal move: "Do this for the rest of the game: ask again up to [3] times, then forfeit." A decision that is waiting when the rule changes is settled by the new rule.
- It does not stop a game counting: a series plays under the same rule.

### 3. Pace

**Files:** `shared/types.ts`, `main/core/gameRunner.ts`, `pages/Setup.tsx`.

- `GameConfig` gains `minMoveMs?`. A move that comes back sooner waits out the rest before it is played. The wait can be cut short by anything that cuts a request short, and is not counted as thinking time.
- Setup: "Slow fast players down: at least [0.8] seconds a move", off by default. A series does not use it.

### 4. The end of a game

**Files:** new `components/ResultCard.tsx`, `shared/stats.ts`, `shared/ipc.ts`, `main/index.ts`, `pages/LiveGame.tsx`.

- **A card when the game is over:** the result and how it came, the number of moves, how long it took, and for each side its thinking time, cost, tokens, accuracy, the count of each of the engine's marks, and its illegal answers.
- **Each side's marked moves, each with its reason** (1.2.0, section 2). Choosing one goes to it.
- **Whether it counted,** and if not, why.
- **What it did to the ratings:** each competitor's rating before and after. A new call works the ratings out twice, with and without the game.
- **On the Play screen as well as from the library:** "Save as PGN…" and "Analyse again". Today they appear only when the game is opened from the library.

### 5. Commentary (decision 3)

**Files:** `shared/types.ts`, `shared/stats.ts`, `main/games.ts`, `main/store/store.ts`, `main/players/factory.ts`, `pages/Setup.tsx`, `pages/Series.tsx`, tests beside each.

- `SeatSpec` gains `commentary?`, and the choice moves into each seat's picker.
- A competitor's key gains a last part only when it is on, so every existing key is unchanged. Its label gains "with reasons".
- **Games already played with it on are re-keyed** from the game's own `commentary` setting when figures are worked out, and the index is rebuilt once (its schema version goes up), so old and new games agree.
- **The ratings shown change once, on the first start after the upgrade,** for anyone who has played games with it on: a competitor that was one becomes two, each with fewer games and a wider ± than before. The README and the release's notes say so. Nobody who never switched it on sees any change.
- **An older version shown the same games pools them again,** since it works ratings out by its own rules. Nothing is lost either way: the games are unchanged.
- The words on the setup screen say what it does: the reason is written before the move.

### 6. More than one game at once

**Files:** `App.tsx`, `assets/shell.css`.

- When more than one game is being played (a series game and one started by hand), the Play screen offers them by name and move number. Today the window shows whichever it picked up first.

### Check on the real app before merging 1.4.0

- An illegal move with the window minimised: the flash and the title with everything off; the notice and the chime once switched on.
- A rule changed mid-game, then left alone to a forfeit.
- A finished rated game: the card's rating figures against the Rankings screen.

---

## 1.5.0: thinking shown as it arrives

> **Built.** The probes (one move a route, 29 Nov 2026) found: on the Anthropic API a running summary through the whole of the think; on the OpenAI API a summary in bursts, after about ten seconds of a fifteen-second think; on the Codex CLI no reasoning at all on that move, so its card shows the clock unless the program prints some. Where it differs: each piece says where in the whole it starts, so a window that comes late or misses one puts it together right. The OpenAI call is streamed only for a move; a conversation is asked for whole, as before. The test for the API's refusal of summaries knows both ways it is worded.

For the seconds or minutes a model thinks, the screen shows a clock. Three of the four routes can say more while they work.

| Route         | What can be shown while it thinks                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------ |
| Anthropic API | the summary of its thinking, as it is written. The call is already streamed and the text thrown away until the end |
| OpenAI API    | the summary of its reasoning, as it is written, where the account is allowed summaries                             |
| Codex CLI     | each piece of reasoning as the program prints it                                                                   |
| Claude CLI    | nothing: it gives no thinking. The card shows the clock, and the thinking tokens afterwards                        |

**Probes first.** One real move on each API route, printing the kinds of event that arrive, before any code is written. This plan names no events on purpose: they are to be read from the versions of the SDKs and programs that are installed, not from memory. A few cents, made once, by hand, kept in `private/` and never committed.

**Files:** `main/players/types.ts`, the four route files and their tests, `main/players/cli/run.ts`, `main/players/llmPlayer.ts`, `main/core/gameRunner.ts`, `main/games.ts`, `main/index.ts`, `shared/ipc.ts`, `preload/index.ts`, `main/testing/scriptedRoute.ts`, `lib/hooks.ts`, `components/Thinking.tsx`.

- **A second, lighter channel.** A game's snapshot is sent whole after every change, every move included, so text arriving many times a second does not belong in it. A new event, `onThinking`, carries the game, the side, the move number and the new text only. The main process gathers what arrives and sends at most ten times a second.
- **From the route to the runner:** `LlmSession.send` and `Player.requestMove` take an optional function to call with each piece of text. A route that has nothing to give never calls it.
- **Codex CLI:** `run` gains a way to hand over output as it arrives, and the lines are read one at a time as well as all at the end.
- **In the Thinking tab:** a card at the foot for the move being thought about, with the clock and the text as it comes. When the move is played it becomes that move's card.
- **Not kept twice:** the finished summary is already stored with the move. The text in flight is not stored.
- **The scripted model sends pieces of text too,** so the end-to-end checks cover it.

**Risks.**

- A request cut short part-way must leave nothing behind on the screen.
- A blind seat on the Anthropic API needs its thinking blocks kept whole for the next turn, exactly as now.
- OpenAI's refusal of summaries on some accounts must still fall back to asking without them.

---

## 1.6.0: what a blind model believes the board is

> **Built.** Where it differs: it is asked on a fresh copy of the model's own game each time, and not on the conversation the admin may be having with it aside, since that may have told it where the pieces are. It is told the moves played since its last turn, as an aside is, and the answer is compared with the board as it stood when it was asked. It can be asked once it has made a move.

A model playing blind is being tested on its memory, and the app shows only the moment that memory fails: an illegal move. This shows how far it has drifted before then.

**Files:** `shared/types.ts`, `shared/display.ts` with tests, `main/core/gameRunner.ts`, `main/games.ts`, `shared/ipc.ts`, `components/SeatPlate.tsx`, `components/Thinking.tsx`, `components/Board.tsx`.

- **A button, never automatic:** "Ask where it thinks the pieces are", on the plate of a seat that plays blind or from the move list. It says that it costs one call.
- **Asked aside.** It goes to a copy of the model's conversation, as every aside does, so the game never sees it and still counts.
- **The question is fixed:** give the position as you remember it, as FEN, on one line.
- **The answer is compared with the real board,** square by square, by a function in `shared/display.ts`: how many squares are wrong, and for each, what is there and what it believes is there. An answer that cannot be read as a position is shown as it came.
- **Only where the pieces are is compared.** Whose move it is, the castling rights and the move counters are left out: a model can get those wrong without having lost the board.
- **On the board:** "Show what it believes" marks the squares that differ, with the piece it believes in drawn faintly.
- **Kept with the game:** `GameSnapshot` gains `recalls?`, each with the time, the side, the move number, what it said and how many squares were wrong. It appears as a card in the Thinking tab.
- **Cost:** counted to the seat like any conversation, and against a series' cap.

---

## 1.7.0: a spending cap for a single game

> **Built.** Where it differs: the cap is met before every request and not only between moves, so an illegal answer is not asked again past it. Reaching it is one of the things the admin is told of. A model with no price can still be seated in a game with a cap: setup says that what it costs cannot be counted.

A series has a cap. A single game at a high effort on a large model has none.

**Files:** `shared/types.ts`, `main/core/gameRunner.ts`, `main/games.ts`, `pages/Setup.tsx`, `pages/LiveGame.tsx`, tests beside each.

- `GameConfig` gains `budgetUsd?`. Setup offers it when a seat is billed per call.
- When the two seats' cost reaches it, the game pauses and says so, as a series does: "The spending cap of $0.50 was reached ($0.52 spent). Raise it to carry on." A new action raises it.
- Conversations with a model count towards it.
- A seat whose model has no price cannot be capped, and setup says so before the game starts.
- Pausing does not stop a game counting.
- The top line shows "$0.12 of $0.50".

---

## Not planned

- **Piece sets, board colours, a switch for light and dark.** The app follows the system, and none of it helps anyone watch a model.
- **Premoves.**
- **Several lines from the engine, or a long look with no cap.** It would take the processor from a Stockfish seat for little gain.
- **A model asked to explain a marked move in its own words.** It costs a call each time and can be wrong about the board. The playing model can already be asked "Why that move?" aside.
- **Several boards on one screen.** A series plays one game at a time.
- **Streaming on the Claude CLI.** It would show one line, the move.
- **Asking a blind model for the board by itself every few moves.** A loop of paid calls.

## Tests

- **Unit tests** for everything worked out from a game alone: the graph's points, what has been taken, the comparison of two positions, what needs the admin, the rating before and after a game, the key of a competitor with commentary on. And for the order of the engine's looks, with a stand-in for the engine. They live in `src/shared` and `src/main`, which is where the test run looks.
- **End-to-end checks** added with each release, and run in CI from 1.1.0:
  - 1.1.0: the four window sizes, the dots, the menu, the keys.
  - 1.2.0: a bar that is never empty during a fast game, a marked move that says why.
  - 1.3.0: the tabs, a card for each move, the whole conversation.
  - 1.4.0: the rule changed mid-game, the result card.
  - 1.5.0: text arriving before a move.
  - 1.6.0: a scripted answer with a wrong square.
  - 1.7.0: a game that stops at its cap.
- **Real models** are called only for the probes in 1.5.0 and one short game per route before a release that changes what a model is sent or how its reply is read: 1.4.0 (commentary moves to the seat) and 1.5.0.

```
npm run format:check
npm run lint
npm run typecheck
npm test
npm run e2e
```

## Order and time

The times are clock time for a pull request with its review rounds, from what the first seven took (most of them 20 to 35 minutes).

| #   | Release | Estimate                     | Depends on                           |
| --- | ------- | ---------------------------- | ------------------------------------ |
| 1   | 1.1.0   | 40 min                       | nothing                              |
| 2   | 1.2.0   | 35 min                       | 1.1.0                                |
| 3   | 1.3.0   | 45 min                       | 1.2.0                                |
| 4   | 1.4.0   | 45 min                       | 1.3.0                                |
| 5   | 1.5.0   | 50 min                       | 1.3.0 (the Thinking tab); the probes |
| 6   | 1.6.0   | 30 min                       | 1.3.0                                |
| 7   | 1.7.0   | 25 min                       | 1.1.0                                |
|     | **All** | **about 4 hours 30 minutes** |                                      |

- **1.1.0 goes first:** it is what is broken, and everything after is laid out on top of it.
- **1.2.0 is built on its branch while 1.1.0 is in review** (decision 9), and is pointed at `main` before 1.1.0 is merged.
- **The larger releases are larger than any of the first seven,** which is why their estimates are above the 20 to 35 minutes those took.
- **1.6.0 and 1.7.0 do not depend on each other or on 1.4.0 and 1.5.0,** so they can be built while those are in review.
- **The estimate most likely to be wrong is 1.5.0,** which rests on how four outside programs behave.
