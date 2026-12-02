import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { openingPosition } from './opening-book.mjs';

const root = new URL('./', import.meta.url);
const engine = new URL('node_modules/stockfish/src/', root);
const output = new URL('build/extension/', root);
const engineFiles = (await readdir(engine)).filter((file) => /^stockfish-18-single(?:[.-].*)?\.(?:js|wasm)$/.test(file));
if (!engineFiles.includes('stockfish-18-single.js') || !engineFiles.some((file) => file.endsWith('.wasm'))) {
  throw new Error('The full single-threaded Stockfish 18 build is missing. Run npm ci.');
}

const openingFiles = await Promise.all([...'abcde', 'supplement'].map((part) => readFile(new URL(`data/openings/${part}.tsv`, root), 'utf8')));
const openingPositions = new Map();
const board = new Chess();
for (const file of openingFiles) {
  const rows = file.trimEnd().split(/\r?\n/).slice(1);
  for (const row of rows) {
    const [, name, pgn] = row.split('\t');
    try {
      board.loadPgn(pgn, { strict: true });
      for (const move of board.history({ verbose: true })) {
        const position = openingPosition(move.before);
        if (!openingPositions.has(position)) openingPositions.set(position, new Set());
        openingPositions.get(position).add(`${move.from}${move.to}${move.promotion ?? ''}`);
      }
    } catch (error) {
      throw new Error(`Invalid PGN in the opening book for ${name}`, { cause: error });
    }
  }
}
const openingBook = Object.fromEntries([...openingPositions].map(([position, moves]) => [position, [...moves]]));

await mkdir(output, { recursive: true });
await Promise.all([
  ...['manifest.json', 'background.js', 'archive.mjs', 'chess-com.js', 'chess-com.css', 'review.html', 'review.css', 'review.js', 'analysis.mjs', 'opening-book.mjs', 'rating.mjs', 'rating-model.json', 'THIRD-PARTY.md'].map((file) =>
    copyFile(new URL(file, root), new URL(file, output))),
  ...engineFiles.map((file) => copyFile(new URL(file, engine), new URL(file, output))),
  copyFile(new URL('node_modules/chess.js/dist/esm/chess.js', root), new URL('chess.mjs', output)),
  copyFile(new URL('node_modules/chess.js/LICENSE', root), new URL('LICENSE-chess.js.txt', output)),
  copyFile(new URL('node_modules/stockfish/Copying.txt', root), new URL('LICENSE-Stockfish.txt', output)),
  writeFile(new URL('opening-book.json', output), JSON.stringify(openingBook)),
]);
console.log(`Load ${fileURLToPath(new URL('manifest.json', output))} as a temporary Firefox add-on.`);
