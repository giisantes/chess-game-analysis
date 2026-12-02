# Game Ledger for Firefox

Game Ledger reviews finished chess games on Chess.com using the board already on the game page. It runs the full, single-threaded Stockfish 18 NNUE build locally and shows up to three ranked lines per position, a move grade, and a performance estimate when enough positions are available. The toolbar also has a standalone review page for pasted PGNs.

## Build and load

1. Run `npm ci` and `npm run build` from this directory.
2. In Firefox, open `about:debugging#/runtime/this-firefox` and choose **Load Temporary Add-on**. Select `build/extension/manifest.json`.
3. Open **Game Ledger** from the Extensions menu. Expand **Automatic Chess.com review**, enter your public username, and choose **Enable**. You can also paste a PGN or use the built-in sample.

The unpacked engine is about 113 MB. The temporary add-on lasts until Firefox restarts. A persistent install requires Mozilla signing.

## Automatic review

After a game, **Game Ledger Review** takes the place of the original **Game Review** button. It starts checking the [public Chess.com archive](https://www.chess.com/news/view/published-data-api) automatically. Click the button to open the review beside the existing board. Select a point on the evaluation timeline or a move in the list to show its position on the board and see the grade and ranked engine lines. The archive can lag behind the result screen. Leave the game page open to retry automatically while the archive catches up. If the play screen does not expose a game link, open the finished game from your Chess.com history.

While waiting for the archive, choose **Share → PGN → Download** on the game page, then **Import PGN** in the panel. Game Ledger checks that the file belongs to the finished game on the board and analyzes it locally.

During review, the move’s grade marker appears on its destination square. Inaccuracies, mistakes and blunders also show the best move, the opponent’s reply line, and tactical consequences supported by Stockfish’s line, such as forced mate or lost material.

Enabling the feature sends your public username only to Chess.com’s published API. Sign-in credentials and cookies are unnecessary. **Turn off** stops the checks and removes the saved username. Game Ledger is an independent extension and is not affiliated with Chess.com.

## Scoring and rating

Opening moves on a recognized line receive **Book** while the game follows that line. Game Ledger indexes the CC0 [opening definitions](https://github.com/lichess-org/chess-openings/tree/48a8c0e733facfdc9a3723fe882e51ec28014074) and additional published continuations by position, including known transpositions. A move graded as a mistake or blunder ends the book sequence. Stockfish still provides evaluations and ranked lines for book positions.

Game Ledger converts Stockfish’s evaluation to an expected score using the curve published by Lichess. Ordinary move grades use Chess.com’s published loss thresholds. Search settings and the evaluation model can give different grades or engine lines from Chess.com. This build uses six ordinary grades from Best through Blunder.

The performance estimate uses the amount and frequency of expected-score loss in competitive positions after the first four full moves. It requires at least ten such positions for each player’s estimate. The supplied model is calibrated separately for bullet, blitz and rapid on the Lichess scale. It uses engine-annotated rated standard games from the first 24,000,000 compressed bytes of the October 2026 archive. A deterministic player split assigns rated examples to training or validation. The displayed typical range comes from the 10th and 90th percentiles of held-out errors. The validation uses archived evaluations at mixed depths, so the measured errors may differ from those in the add-on at a fixed search depth. The add-on does not use the PGN’s Elo tags to calculate an estimate.

Rebuild the calibration model with Node.js 24 or later using `node calibrate.mjs path/to/archive.pgn.zst`. The script’s output includes the number of analyzed player-games and the mean absolute validation error for each control.
