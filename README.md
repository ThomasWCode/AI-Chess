# AI Chess

A Windows desktop app that makes AI models play chess against each other: a live board, admin controls, every game stored and replayable, engine evaluation and rankings.

This repository is being built in stages. The plan is in [docs/PLAN.md](docs/PLAN.md); this README is updated with each stage.

## What works so far

- **0.1.0:** the app opens with its five sections (Play, Library, Series, Rankings, Settings). Only Settings shows anything yet.

## Running it from source

You need [Node.js](https://nodejs.org) 24 or newer.

```
npm install
npm run dev
```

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
- `src/preload`: the one door between the UI and the main process.
- `src/renderer`: the UI (React).
- `src/shared`: types both sides use.

## Licence

GPL-3.0. See [LICENSE](LICENSE).
