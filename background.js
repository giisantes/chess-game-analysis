import { createEngine, describeLine, explainMove, formatScore, readGame, reviewGame } from './analysis.mjs';
import { archiveMonths, archivePermission, archiveSettingsKey, chessGameKey, importArchivePgn, isFinishedPgn, normalizeUsername, requestArchive } from './archive.mjs';
import { expectedScore, performanceFeatures, ratingFor, reverseScore, timeClass } from './rating.mjs';

const reviewUrl = browser.runtime.getURL('review.html');
const getSettings = async () => (await browser.storage.local.get(archiveSettingsKey))[archiveSettingsKey];
const models = fetch('rating-model.json').then((response) => response.json()).catch(() => ({}));

async function findGame(key) {
  const settings = await getSettings();
  if (!settings || !await browser.permissions.contains(archivePermission)) return { type: 'setup' };
  for (const month of archiveMonths()) {
    const archive = await requestArchive(`${settings.username}/games/${month}`);
    const game = archive?.games?.find(({ url }) => chessGameKey(url) === key);
    if (!game) continue;
    if (game.rules !== 'chess') return { type: 'unsupported' };
    if (Number.isInteger(game.end_time) && isFinishedPgn(game.pgn)) return { pgn: game.pgn };
  }
  return { type: 'waiting', username: settings.username };
}

async function changeSettings(message) {
  try {
    if (message.type === 'disable-automatic-review') {
      await browser.storage.local.remove(archiveSettingsKey);
      await browser.permissions.remove(archivePermission);
      return {};
    }
    const username = normalizeUsername(message.username);
    if (!await browser.permissions.contains(archivePermission)) return { error: 'Allow archive access to enable Chess.com review.' };
    const profile = await requestArchive(username);
    if (!profile || profile.username?.toLowerCase() !== username) return { error: 'Chess.com could not find that username.' };
    await browser.storage.local.set({ [archiveSettingsKey]: { username } });
    return {};
  } catch (problem) {
    return { error: problem.message || 'Chess.com review settings could not be saved.' };
  }
}

function estimateRatings(game, evaluations, model) {
  if (!model) return [];
  const blackStarts = game.moves[0].color === 'b';
  return ['White', 'Black'].map((side, index) => {
    const offset = blackStarts ? 1 - index : index;
    const features = performanceFeatures(evaluations, offset, blackStarts);
    return { name: game.headers[side] || side, estimate: ratingFor(features, model) };
  });
}

browser.action.onClicked.addListener(() => browser.tabs.create({ url: reviewUrl }));
browser.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === 'open-review-settings' && sender.url?.startsWith('https://www.chess.com/')) {
    return browser.tabs.create({ url: reviewUrl + '#archive-settings' }).then(() => true);
  }
  if (!sender.url?.startsWith(reviewUrl)) return;
  if (message?.type === 'enable-automatic-review' || message?.type === 'disable-automatic-review') return changeSettings(message);
});
browser.runtime.onConnect.addListener((port) => {
  if (port.name !== 'inline-game-review' || !port.sender.url?.startsWith('https://www.chess.com/')) return;
  let disconnected = false;
  let engine;
  const publish = (message) => {
    if (!disconnected) port.postMessage(message);
  };
  port.onDisconnect.addListener(() => {
    disconnected = true;
    engine?.close();
  });
  port.onMessage.addListener(async ({ link, page, filePgn }) => {
    const key = chessGameKey(page) ?? chessGameKey(link) ?? chessGameKey(port.sender.url);
    if (!key) {
      publish({ type: 'unknown' });
      return;
    }
    try {
      const found = typeof filePgn === 'string' ? { pgn: importArchivePgn(filePgn, key) } : await findGame(key);
      if (disconnected) return;
      if (!found.pgn) {
        publish(found);
        return;
      }
      const game = readGame(found.pgn);
      engine = createEngine(new Worker('stockfish-18-single.js'));
      publish({ type: 'start', total: game.moves.length });
      await engine.start();
      const evaluations = [];
      await reviewGame(game, engine, 12, ({ alternatives, played, grade }, index) => {
        const move = game.moves[index];
        const score = alternatives[0].score;
        evaluations.push(expectedScore(move.color === 'w' ? score : reverseScore(score)));
        publish({
          type: 'move', index, san: move.san, square: move.to, color: move.color, grade, score: formatScore(played.score, move.color),
          explanation: explainMove(move, alternatives[0], played, grade),
          advantage: expectedScore(move.color === 'w' ? played.score : reverseScore(played.score)),
          before: evaluations[index],
          label: `${move.before.split(' ').at(-1)}${move.color === 'w' ? '.' : '…'} ${move.san}`,
          alternatives: alternatives.map(({ score, line }) => ({
            score: formatScore(score, move.color), continuation: describeLine(move.before, line),
          })),
        });
      });
      publish({ type: 'done', ratings: estimateRatings(game, evaluations, (await models)[timeClass(game.headers.TimeControl)]) });
    } catch (problem) {
      publish({ type: 'error', text: problem.message, fromFile: typeof filePgn === 'string' });
    } finally {
      engine?.close();
    }
  });
});
