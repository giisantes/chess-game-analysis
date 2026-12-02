# Game Ledger for Firefox

Game Ledger reviews finished chess games from your Chess.com archive or a pasted PGN. The extension opens its own tab and runs the full, single-threaded Stockfish 18 NNUE build in a Web Worker. Analysis runs locally. It shows a replay board, an evaluation timeline, up to three ranked lines per position, and a grade for the played move.

## Build and load

1. Run `npm ci` and `npm run build` from this directory.
2. In Firefox, open `about:debugging#/runtime/this-firefox` and choose **Load Temporary Add-on**. Select `build/extension/manifest.json`.
3. Open **Game Ledger** from the Extensions menu. Expand **Automatic Chess.com review**, enter your public username, and choose **Enable**. You can also paste a PGN or use the built-in sample.

The unpacked engine is about 113 MB. The temporary add-on lasts until Firefox restarts. A persistent install requires Mozilla signing.

## Automatic review

With Firefox open, Game Ledger checks the [public Chess.com archive](https://www.chess.com/news/view/published-data-api) about every two minutes. Finished standard games played after you enabled the feature open in a background tab and start reviewing automatically. When several games appear in a single check, the newest starts automatically and the others are available from the **Finished games** menu. The archive can lag behind the game screen. Automatic review looks back up to two days while checking for newly published games.

Enabling the feature sends your public username only to Chess.com’s published API. Sign-in credentials and cookies are unnecessary. **Turn off** stops the checks and removes the saved username. Game Ledger is an independent extension and is not affiliated with Chess.com.

## Scoring and rating

Game Ledger converts Stockfish’s evaluation to an expected score using the curve published by Lichess. Ordinary move grades use Chess.com’s published loss thresholds. Search settings and the evaluation model can give different grades or engine lines from Chess.com. This build uses six ordinary grades from Best through Blunder.

The performance estimate uses the amount and frequency of expected-score loss in competitive positions after the first four full moves. It requires at least ten such positions for each player’s estimate. The supplied model is calibrated separately for bullet, blitz and rapid on the Lichess scale. It uses engine-annotated rated standard games from the first 24,000,000 compressed bytes of the October 2026 archive. A deterministic player split assigns rated examples to training or validation. The displayed typical range comes from the 10th and 90th percentiles of held-out errors. The validation uses archived evaluations at mixed depths, so the measured errors may differ from those in the add-on at a fixed search depth. The add-on does not use the PGN’s Elo tags to calculate an estimate.

Rebuild the calibration model with Node.js 24 or later using `node calibrate.mjs path/to/archive.pgn.zst`. The script’s output includes the number of analyzed player-games and the mean absolute validation error for each control.
