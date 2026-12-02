import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';
import { expectedScore, performanceFeatures, timeClass } from './rating.mjs';

const [input, output = 'rating-model.json'] = process.argv.slice(2);
if (!input) throw new Error('Usage: node calibrate.mjs archive.pgn.zst [rating-model.json]');
const inputStream = createReadStream(input);
const decompressed = inputStream.pipe(createZstdDecompress());
inputStream.on('error', (error) => decompressed.destroy(error));
const groups = {};
let headers = {};

function validationPlayer(name) {
  let hash = 0;
  for (const character of name.toLowerCase()) hash = (Math.imul(31, hash) + character.charCodeAt(0)) >>> 0;
  return hash % 5 === 0;
}

try {
  for await (const line of createInterface({ input: decompressed })) {
    const tag = /^\[(\w+) "(.*)"\]$/.exec(line);
    if (tag) {
      if (tag[1] === 'Event') headers = {};
      headers[tag[1]] = tag[2];
      continue;
    }
    if (!line.startsWith('1.') || !line.includes('[%eval') || !headers.Event?.startsWith('Rated ')) continue;
    const control = timeClass(headers.TimeControl);
    if (!control) continue;
    const evaluations = [0.5];
    const withoutMoveNumbers = line.replace(/\b\d+\.{1,3}\s*/g, (match, offset) => {
      // Decimal evaluations are inside comments and must be preserved.
      return line.lastIndexOf('{', offset) > line.lastIndexOf('}', offset) ? match : '';
    });
    for (const token of withoutMoveNumbers.matchAll(/([^\s{}]+)(?:\s+\{([^}]+)\})?/g)) {
      if (/^(?:[01]-(?:[01])|1\/2-1\/2|\*)$/.test(token[1])) break;
      const score = /\[%eval (#?-?\d+(?:\.\d+)?)\]/.exec(token[2] ?? '')?.[1];
      evaluations.push(score === undefined ? NaN : expectedScore(score.startsWith('#') ? { mate: Number(score.slice(1)) } : { cp: Number(score) * 100 }));
    }
    evaluations.pop(); // A live review has a root score for each position before a move.
    const group = groups[control] ??= { train: [], validation: [] };
    for (const [offset, side] of ['White', 'Black'].entries()) {
      const rating = Number(headers[`${side}Elo`]);
      const features = performanceFeatures(evaluations, offset);
      if (!features || !Number.isFinite(rating) || !headers[side]) continue;
      const dataset = validationPlayer(headers[side]) ? group.validation : group.train;
      dataset.push({ features, rating });
    }
  }
} catch (error) {
  if (error.code !== 'Z_BUF_ERROR' && !/unexpected end/i.test(error.message)) throw error;
  // A byte-range sample can end inside a compressed frame.
}

function fit(rows) {
  const size = rows[0].features.length;
  const matrix = Array.from({ length: size }, () => Array(size + 1).fill(0));
  for (const { features, rating } of rows) {
    for (let i = 0; i < size; i++) {
      for (let j = 0; j < size; j++) matrix[i][j] += features[i] * features[j];
      matrix[i][size] += features[i] * rating;
    }
  }
  for (let column = 0; column < size; column++) {
    const pivot = matrix[column][column];
    if (Math.abs(pivot) < 1e-9) throw new Error('The calibration features are degenerate.');
    matrix[column] = matrix[column].map((value) => value / pivot);
    for (let row = 0; row < size; row++) {
      if (row === column) continue;
      const factor = matrix[row][column];
      matrix[row] = matrix[row].map((value, index) => value - factor * matrix[column][index]);
    }
  }
  return matrix.map((row) => row[size]);
}

const models = {};
for (const [control, { train, validation }] of Object.entries(groups)) {
  if (train.length < 500 || validation.length < 100) continue;
  const weights = fit(train);
  const residuals = validation.map(({ features, rating }) => rating - features.reduce((sum, feature, i) => sum + feature * weights[i], 0)).sort((a, b) => a - b);
  const quantile = (p) => Math.round(residuals[Math.floor(p * (residuals.length - 1))]);
  models[control] = {
    weights: weights.map((weight) => Number(weight.toFixed(6))),
    residuals: [quantile(0.1), quantile(0.9)],
    train: train.length,
    validation: validation.length,
    meanAbsoluteError: Math.round(residuals.reduce((sum, error) => sum + Math.abs(error), 0) / residuals.length),
  };
}
if (!Object.keys(models).length) throw new Error('Insufficient annotated rated games for calibration.');
await writeFile(output, `${JSON.stringify(models, null, 2)}\n`);
console.log(models);
