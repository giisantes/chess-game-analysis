import { Chess, DEFAULT_POSITION } from './chess.mjs';
import { loadOpeningBook, openingPosition } from './opening-book.mjs';
import { expectedScore, reverseScore } from './rating.mjs';

export function readGame(pgn) {
  const game = new Chess();
  game.loadPgn(pgn.trim());
  const moves = game.history({ verbose: true });
  if (!moves.length) throw new Error('Enter a PGN containing at least one move.');
  return { moves, initial: moves[0].before, headers: { ...game.getHeaders() } };
}

export const uciMove = (move) => `${move.from}${move.to}${move.promotion ?? ''}`;

export function formatScore(score, color) {
  const whiteScore = color === 'w' ? score : reverseScore(score);
  if (whiteScore.mate !== undefined) return `${whiteScore.mate < 0 ? '−' : '+'}M${Math.abs(whiteScore.mate)}`;
  const value = (whiteScore.cp / 100).toFixed(2);
  return whiteScore.cp > 0 ? `+${value}` : value;
}

function playLine(fen, line) {
  const game = new Chess(fen);
  return line.map((uci) => game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }));
}

export function describeLine(fen, line) {
  return playLine(fen, line.slice(0, 6)).map(({ san }) => san).join(' ');
}

const materialValue = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const pieceName = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };

function materialBalance(fen, color) {
  return new Chess(fen).board().flat().reduce((balance, piece) => {
    if (!piece) return balance;
    return balance + (piece.color === color ? 1 : -1) * materialValue[piece.type];
  }, 0);
}

export function explainMove(move, best, played, grade) {
  if (!['Inaccuracy', 'Mistake', 'Blunder'].includes(grade) || best.line[0] === played.line[0]) return null;
  const length = Math.min(best.line.length, played.line.length, 8);
  const improved = playLine(move.before, best.line.slice(0, length));
  const actual = playLine(move.before, played.line.slice(0, 8));
  const player = move.color === 'w' ? 'White' : 'Black';
  const opponent = move.color === 'w' ? 'Black' : 'White';
  const bestMove = improved[0].san;
  const reply = actual[1]?.san;
  const { mate } = played.score;
  let reason;
  if (mate < 0 && (!(best.score.mate < 0) || mate > best.score.mate)) {
    reason = `${opponent} has a forced mate in ${-mate}${reply ? `, starting with ${reply}` : ''}.`;
  } else if (best.score.mate > 0 && !(mate > 0)) {
    reason = `This misses a forced mate in ${best.score.mate} starting with ${bestMove}.`;
  } else if (materialValue[actual[1]?.captured] >= 3) {
    reason = `${opponent} can take ${player}’s ${pieceName[actual[1].captured]} with ${reply}. Stockfish prefers ${bestMove}.`;
  } else {
    const actualMaterial = materialBalance(actual[length - 1].after, move.color);
    const betterMaterial = materialBalance(improved[length - 1].after, move.color);
    if (betterMaterial - actualMaterial >= 2) {
      reason = `The line after ${move.san} leaves ${player} with ${betterMaterial - actualMaterial} fewer points of material than the line after ${bestMove}.`;
    } else {
      reason = `${reply ? `${opponent} can reply ${reply}. ` : ''}Stockfish prefers ${bestMove}.`;
    }
  }
  return {
    reason,
    comparison: `${bestMove} ${formatScore(best.score, move.color)} · ${move.san} ${formatScore(played.score, move.color)}`,
    replyLine: actual.slice(1, 6).map(({ san }) => san).join(' '),
  };
}

export function classify(best, played, playedUci) {
  if (best.line[0] === playedUci) return 'Best';
  const loss = expectedScore(best.score) - expectedScore(played.score);
  if (loss >= 0.20) return 'Blunder';
  if (loss >= 0.10) return 'Mistake';
  if (loss >= 0.05) return 'Inaccuracy';
  if (loss >= 0.02) return 'Good';
  return 'Excellent';
}

function readLine(message) {
  const match = /^info depth (\d+) .*?\bmultipv (\d+) score (cp|mate) (-?\d+) (.*)$/.exec(message);
  if (!match || /\b(?:upperbound|lowerbound)\b/.test(match[5])) return null;
  const variation = /(?:^| )pv ((?:[a-h][1-8][a-h][1-8][qrbn]?(?: |$))+)/.exec(match[5]);
  if (!variation) return null;
  return { depth: Number(match[1]), rank: Number(match[2]), score: { [match[3]]: Number(match[4]) }, line: variation[1].trim().split(' ') };
}

export function createEngine(worker) {
  let pending;
  let failure;
  const finish = (error) => {
    failure = error;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      pending = undefined;
    }
    worker.terminate();
  };
  worker.onerror = () => finish(new Error('Stockfish could not run. Reload the review tab and try again.'));
  worker.onmessage = ({ data }) => {
    for (const message of String(data).split(/\r?\n/)) {
      if (message.startsWith('info string ERROR') || message.startsWith('Aborted(')) {
        finish(new Error('Stockfish could not load the bundled engine.'));
        return;
      }
      if (!pending || !pending.receive(message)) continue;
      clearTimeout(pending.timer);
      pending.resolve();
      pending = undefined;
    }
  };

  function request(commands, receive) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('Stockfish timed out. Try a lower depth.')), 60000);
      pending = { resolve, reject, receive, timer };
      commands.forEach((command) => worker.postMessage(command));
    });
  }

  return {
    async start() {
      await request(['uci'], (line) => line === 'uciok');
      await request(['isready'], (line) => line === 'readyok');
    },
    async search(position, depth, count, restrictedMove = '') {
      const linesByDepth = new Map();
      let bestMove;
      await request([
        `setoption name MultiPV value ${count}`,
        position,
        `go depth ${depth}${restrictedMove ? ` searchmoves ${restrictedMove}` : ''}`,
      ], (message) => {
        const line = readLine(message);
        if (line) {
          if (!linesByDepth.has(line.depth)) linesByDepth.set(line.depth, new Map());
          linesByDepth.get(line.depth).set(line.rank, line);
        }
        if (!message.startsWith('bestmove ')) return false;
        bestMove = message.split(' ')[1];
        return true;
      });
      const ranks = [...linesByDepth.values()].reverse().find((lines) => lines.get(1)?.line[0] === bestMove && lines.size === count)
        ?? [...linesByDepth.values()].reverse().find((lines) => lines.get(1)?.line[0] === bestMove);
      if (!ranks) throw new Error('Stockfish returned no scored move for this position.');
      return [...ranks.values()].sort((a, b) => a.rank - b.rank);
    },
    close() {
      finish(new Error('Analysis stopped.'));
    },
  };
}

export async function reviewGame(game, engine, depth, onMove) {
  const book = game.initial === DEFAULT_POSITION ? await loadOpeningBook() : null;
  let inBook = Boolean(book);
  const previous = [];
  for (const [index, move] of game.moves.entries()) {
    const position = `position fen ${game.initial}${previous.length ? ` moves ${previous.join(' ')}` : ''}`;
    const playedUci = uciMove(move);
    const alternatives = await engine.search(position, depth, Math.min(3, new Chess(move.before).moves().length));
    const played = alternatives.find(({ line }) => line[0] === playedUci)
      ?? (await engine.search(position, depth, 1, playedUci))[0];
    const grade = classify(alternatives[0], played, playedUci);
    inBook = inBook && book[openingPosition(move.before)]?.includes(playedUci) === true && grade !== 'Mistake' && grade !== 'Blunder';
    onMove({ alternatives, played, grade: inBook ? 'Book' : grade }, index);
    previous.push(playedUci);
  }
}
