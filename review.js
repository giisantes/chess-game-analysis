import { Chess } from './chess.mjs';
import { createEngine, describeLine, readGame, reviewGame } from './analysis.mjs';
import { expectedScore, performanceFeatures, ratingFor, reverseScore, timeClass } from './rating.mjs';
import { archivePermission, archiveSettingsKey, handoffPrefix } from './archive.mjs';

const byId = (id) => document.getElementById(id);
const pgn = byId('pgn');
const depth = byId('depth');
const status = byId('status');
const error = byId('error');
const moveList = byId('moves');
const graph = byId('graph');
const control = byId('time-control');
const pieces = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };
const pieceNames = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const files = 'abcdefgh';
let models;
let game;
let engine;
let moveButtons = [];
let results = [];
let selection = 0;
let flipped = false;

fetch('rating-model.json').then((response) => {
  if (!response.ok) throw new Error('Missing rating model');
  return response.json();
}).then((data) => {
  models = data;
  if (game) drawRatings();
}).catch(() => {
  models = null;
  if (game) drawRatings();
});

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function player(color) {
  const side = color === 'w' ? 'White' : 'Black';
  return game.headers[side] && game.headers[side] !== '?' ? game.headers[side] : side;
}

function moveLabel(move) {
  return `${move.before.split(' ').at(-1)}${move.color === 'w' ? '.' : '…'} ${move.san}`;
}

function formatScore(score, color) {
  const whiteScore = color === 'w' ? score : reverseScore(score);
  if (whiteScore.mate !== undefined) return `${whiteScore.mate < 0 ? '−' : '+'}M${Math.abs(whiteScore.mate)}`;
  const value = (whiteScore.cp / 100).toFixed(2);
  return whiteScore.cp > 0 ? `+${value}` : value;
}

function drawBoard(move) {
  const board = byId('board');
  const position = new Chess(move?.after ?? game.initial).board();
  const squareNodes = [];
  const descriptions = [];
  const coordinates = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  for (const [rowIndex, row] of coordinates.entries()) {
    for (const [columnIndex, column] of coordinates.entries()) {
      const rank = 8 - row;
      const square = `${files[column]}${rank}`;
      const node = element('div', undefined, 'square');
      if ((row + column) % 2) node.classList.add('dark');
      if (move && (move.from === square || move.to === square)) node.classList.add('highlight');
      const piece = position[row][column];
      if (piece) {
        const isWhite = piece.color === 'w';
        node.append(element('span', pieces[piece.type], `piece${isWhite ? ' white' : ''}`));
        descriptions.push(`${isWhite ? 'white' : 'black'} ${pieceNames[piece.type]} on ${square}`);
      }
      if (rowIndex === 7) node.append(element('span', files[column], 'file'));
      if (columnIndex === 0) node.append(element('span', rank, 'rank'));
      squareNodes.push(node);
    }
  }
  board.replaceChildren(...squareNodes);
  board.setAttribute('aria-label', `Chess position. ${descriptions.join(', ')}`);
  byId('top-player').textContent = player(flipped ? 'w' : 'b');
  byId('bottom-player').textContent = player(flipped ? 'b' : 'w');
}

function whiteExpected(score, index) {
  return expectedScore(game.moves[index].color === 'w' ? score : reverseScore(score));
}

function drawGraph() {
  if (!game) return;
  const width = graph.clientWidth;
  const height = graph.clientHeight;
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  graph.width = Math.round(width * scale);
  graph.height = Math.round(height * scale);
  const ctx = graph.getContext('2d');
  ctx.scale(scale, scale);
  const x = (index) => 1 + (width - 2) * index / game.moves.length;
  const y = (score) => 4 + (height - 8) * (1 - score);
  ctx.strokeStyle = '#50616d';
  ctx.beginPath();
  ctx.moveTo(0, y(0.5));
  ctx.lineTo(width, y(0.5));
  ctx.stroke();
  if (results.length) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#9ce2d0';
    ctx.beginPath();
    ctx.moveTo(x(0), y(whiteExpected(results[0].alternatives[0].score, 0)));
    results.forEach(({ played }, i) => ctx.lineTo(x(i + 1), y(whiteExpected(played.score, i))));
    ctx.stroke();
  }
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#f3c570';
  ctx.beginPath();
  ctx.moveTo(x(selection), 0);
  ctx.lineTo(x(selection), height);
  ctx.stroke();
}

function drawRatings() {
  const ratings = byId('ratings');
  const note = byId('rating-note');
  ratings.replaceChildren();
  if (results.length !== game.moves.length) {
    note.textContent = 'The estimate needs a complete analysis.';
    return;
  }
  if (models === undefined) {
    note.textContent = 'Loading the rating model…';
    return;
  }
  if (models === null) {
    note.textContent = 'The rating model could not load.';
    return;
  }
  if (!control.value || !models[control.value]) {
    note.textContent = control.value ? 'Calibration is available for bullet, blitz and rapid.' : 'Choose the game’s time control to estimate performance.';
    return;
  }
  const evaluations = results.map(({ alternatives }, index) => whiteExpected(alternatives[0].score, index));
  const firstIsBlack = game.moves[0].color === 'b';
  for (const [index, side] of ['w', 'b'].entries()) {
    const estimate = ratingFor(performanceFeatures(evaluations, firstIsBlack ? 1 - index : index, firstIsBlack), models[control.value]);
    const card = element('div');
    card.append(element('span', player(side)), element('strong', estimate ? estimate[0] : 'Too few close positions'));
    if (estimate) card.append(element('span', `Typical range ${estimate[1]}–${estimate[2]}`, 'muted'));
    ratings.append(card);
  }
  note.textContent = 'Single-game estimate on the Lichess scale. Ranges are based on held-out rated games.';
}

function drawMove(move) {
  const alternatives = byId('alternatives');
  const detail = byId('move-detail');
  alternatives.replaceChildren();
  if (!move) {
    byId('current-move').textContent = 'Starting position';
    detail.textContent = 'Select a move to compare it with Stockfish’s choices.';
    return;
  }
  const result = results[selection - 1];
  byId('current-move').textContent = `${moveLabel(move)}${result ? ` · ${result.grade}` : ''}`;
  detail.textContent = result ? `Played move ${formatScore(result.played.score, move.color)} · Scores from White’s perspective` : 'Analysis is unavailable for this move.';
  if (!result) return;
  for (const { line, score } of result.alternatives) {
    const item = element('li');
    item.append(element('strong', formatScore(score, move.color)), document.createTextNode(describeLine(move.before, line)));
    alternatives.append(item);
  }
}

function selectMove(ply, scroll = false) {
  if (!game) return;
  moveButtons[selection - 1]?.removeAttribute('aria-current');
  selection = Math.max(0, Math.min(game.moves.length, ply));
  const move = game.moves[selection - 1];
  const button = moveButtons[selection - 1];
  if (button) {
    button.setAttribute('aria-current', 'step');
    if (scroll) {
      const offset = button.offsetTop;
      if (offset < moveList.scrollTop || offset + button.offsetHeight > moveList.scrollTop + moveList.clientHeight) {
        moveList.scrollTop = offset;
      }
    }
  }
  byId('position').textContent = `${selection} / ${game.moves.length}`;
  byId('first').disabled = byId('previous').disabled = selection === 0;
  byId('next').disabled = byId('last').disabled = selection === game.moves.length;
  drawBoard(move);
  drawMove(move);
  drawGraph();
}

function setBusy(busy) {
  for (const input of [pgn, depth, byId('sample'), byId('analyze'), byId('archive-games')]) input.disabled = busy;
  byId('stop').hidden = !busy;
}

byId('import-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (engine) return;
  error.hidden = true;
  try {
    game = readGame(pgn.value);
  } catch (problem) {
    error.textContent = `PGN could not be read. ${problem.message}`;
    error.hidden = false;
    return;
  }

  results = [];
  flipped = false;
  control.value = timeClass(game.headers.TimeControl);
  moveButtons = game.moves.map((move, i) => {
    const button = element('button', moveLabel(move));
    button.addEventListener('click', () => selectMove(i + 1));
    return button;
  });
  moveList.replaceChildren(...moveButtons);
  byId('review').hidden = false;
  selectMove(0);
  drawRatings();
  setBusy(true);
  status.hidden = false;
  status.textContent = 'Starting Stockfish 18…';
  let stopped = false;
  const stop = () => {
    stopped = true;
    engine?.close();
  };
  byId('stop').addEventListener('click', stop, { once: true });

  try {
    engine = createEngine(new Worker('stockfish-18-single.js'));
    await engine.start();
    await reviewGame(game, engine, Number(depth.value), (result, index) => {
      results.push(result);
      const button = moveButtons[index];
      button.dataset.grade = result.grade;
      button.setAttribute('aria-label', `${button.textContent} · ${result.grade}`);
      button.title = result.grade;
      status.textContent = `Analyzed ${results.length} of ${game.moves.length} moves…`;
      if (selection === index + 1) drawMove(game.moves[index]);
      drawGraph();
    });
    status.textContent = `Analyzed all ${game.moves.length} moves.`;
  } catch (problem) {
    status.textContent = stopped ? `Stopped after ${results.length} of ${game.moves.length} moves.` : 'Analysis ended early.';
    if (!stopped) {
      error.textContent = problem.message;
      error.hidden = false;
    }
  } finally {
    engine?.close();
    engine = undefined;
    byId('stop').removeEventListener('click', stop);
    setBusy(false);
    drawRatings();
  }
});

byId('sample').addEventListener('click', () => {
  pgn.value = '[Event "Example game"]\n[White "White"]\n[Black "Black"]\n[TimeControl "600+0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3# 0-1';
  pgn.focus();
});
byId('first').addEventListener('click', () => selectMove(0, true));
byId('previous').addEventListener('click', () => selectMove(selection - 1, true));
byId('next').addEventListener('click', () => selectMove(selection + 1, true));
byId('last').addEventListener('click', () => selectMove(game.moves.length, true));
byId('flip').addEventListener('click', () => {
  flipped = !flipped;
  drawBoard(game.moves[selection - 1]);
});
control.addEventListener('change', drawRatings);
graph.addEventListener('click', ({ offsetX }) => selectMove(Math.round(offsetX / graph.clientWidth * game.moves.length), true));
new ResizeObserver(drawGraph).observe(graph);
document.addEventListener('keydown', (event) => {
  if (!game || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target.matches('textarea, select, input')) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    selectMove(selection + (event.key === 'ArrowLeft' ? -1 : 1), true);
  }
});

const archiveUsername = byId('archive-username');
const archiveStatus = byId('archive-status');
const archiveEnable = byId('archive-enable');
const archiveDisable = byId('archive-disable');

async function renderArchiveSettings(fillUsername = false) {
  const settings = (await browser.storage.local.get(archiveSettingsKey))[archiveSettingsKey];
  const enabled = settings && await browser.permissions.contains(archivePermission);
  if (fillUsername) archiveUsername.value = settings?.username ?? '';
  archiveEnable.textContent = enabled ? 'Update username' : 'Enable';
  archiveDisable.hidden = !settings;
  archiveStatus.textContent = settings
    ? enabled ? settings.status ?? `Watching ${settings.username} for finished games. Chess.com may take time to publish them.` : 'Automatic review is paused. Enable archive access to resume.'
    : '';
}

async function changeArchiveSettings(type, username) {
  archiveEnable.disabled = archiveDisable.disabled = true;
  try {
    if (username && !await browser.permissions.request(archivePermission)) {
      throw new Error('Allow archive access to turn on automatic review.');
    }
    const { error: problem } = await browser.runtime.sendMessage({ type, username });
    if (problem) throw new Error(problem);
    await renderArchiveSettings(true);
  } catch (problem) {
    archiveStatus.textContent = problem.message;
  } finally {
    archiveEnable.disabled = archiveDisable.disabled = false;
  }
}

byId('archive-form').addEventListener('submit', (event) => {
  event.preventDefault();
  changeArchiveSettings('enable-automatic-review', archiveUsername.value);
});
archiveDisable.addEventListener('click', () => changeArchiveSettings('disable-automatic-review'));
browser.storage.local.onChanged.addListener((changes) => {
  if (changes[archiveSettingsKey]) renderArchiveSettings().catch(console.warn);
});
browser.permissions.onRemoved.addListener(() => renderArchiveSettings().catch(console.warn));
renderArchiveSettings(true).catch(console.warn);

async function openArchivedReview() {
  const id = new URLSearchParams(location.search).get('archive');
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return;
  const key = `${handoffPrefix}${id}`;
  const games = (await browser.storage.session.get(key))[key];
  if (!games?.length) return;
  await browser.storage.session.remove(key);
  const picker = byId('archive-games');
  if (games.length > 1) {
    const label = (pgn, side) => new RegExp(`^\\[${side} "([^"]+)"\\]`, 'm').exec(pgn)?.[1] ?? side;
    picker.replaceChildren(...games.map((pgn, index) => {
      const option = element('option', `${label(pgn, 'White')} vs ${label(pgn, 'Black')}`);
      option.value = index;
      return option;
    }));
    byId('archive-games-label').hidden = false;
  }
  const startReview = (index) => {
    pgn.value = games[index];
    byId('import-form').requestSubmit();
  };
  picker.addEventListener('change', () => startReview(Number(picker.value)));
  startReview(0);
}

openArchivedReview().catch((problem) => {
  error.textContent = `The automatic review could not open. ${problem.message}`;
  error.hidden = false;
});
