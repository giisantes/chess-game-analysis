import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('./', import.meta.url);
const engine = new URL('node_modules/stockfish/src/', root);
const output = new URL('build/extension/', root);
const engineFiles = (await readdir(engine)).filter((file) => /^stockfish-18-single(?:[.-].*)?\.(?:js|wasm)$/.test(file));
if (!engineFiles.includes('stockfish-18-single.js') || !engineFiles.some((file) => file.endsWith('.wasm'))) {
  throw new Error('The full single-threaded Stockfish 18 build is missing. Run npm ci.');
}

await mkdir(output, { recursive: true });
await Promise.all([
  ...['manifest.json', 'background.js', 'archive.mjs', 'chess-com.js', 'chess-com.css', 'review.html', 'review.css', 'review.js', 'analysis.mjs', 'rating.mjs', 'rating-model.json', 'THIRD-PARTY.md'].map((file) =>
    copyFile(new URL(file, root), new URL(file, output))),
  ...engineFiles.map((file) => copyFile(new URL(file, engine), new URL(file, output))),
  copyFile(new URL('node_modules/chess.js/dist/esm/chess.js', root), new URL('chess.mjs', output)),
  copyFile(new URL('node_modules/chess.js/LICENSE', root), new URL('LICENSE-chess.js.txt', output)),
  copyFile(new URL('node_modules/stockfish/Copying.txt', root), new URL('LICENSE-Stockfish.txt', output)),
]);
console.log(`Load ${fileURLToPath(new URL('manifest.json', output))} as a temporary Firefox add-on.`);
