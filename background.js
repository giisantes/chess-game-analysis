import { createEngine, describeLine, formatScore, readGame, reviewGame } from './analysis.mjs';
import { archiveMonths, archivePermission, archiveSettingsKey, chessGameKey, normalizeUsername, requestArchive, selectNewGames } from './archive.mjs';
import { expectedScore, performanceFeatures, ratingFor, reverseScore, timeClass } from './rating.mjs';

const reviewUrl = browser.runtime.getURL('review.html');
const getSettings = async () => (await browser.storage.local.get(archiveSettingsKey))[archiveSettingsKey];
const models = fetch('rating-model.json').then((response) => response.json()).catch(() => ({}));

async function findGame(key) {
  const settings = await getSettings();
  if (!settings || !await browser.permissions.contains(archivePermission)) return { type: 'setup' };
  const now = Math.floor(Date.now() / 1000);
  for (const month of archiveMonths(now, now - 2 * 86400)) {
    const archive = await requestArchive(`${settings.username}/games/${month}`);
    const games = archive?.games?.filter(({ url }) => chessGameKey(url) === key) ?? [];
    const [game] = selectNewGames(games, settings.username, 0, []);
    if (game) return { pgn: game.pgn };
  }
  return { type: 'waiting' };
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
  port.onMessage.addListener(async ({ link, page }) => {
    const key = chessGameKey(page) ?? chessGameKey(link) ?? chessGameKey(port.sender.url);
    if (!key) {
      publish({ type: 'unknown' });
      return;
    }
    try {
      const found = await findGame(key);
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
          type: 'move', index, san: move.san, grade, score: formatScore(played.score, move.color),
          label: `${move.before.split(' ').at(-1)}${move.color === 'w' ? '.' : '…'} ${move.san}`,
          alternatives: alternatives.map(({ score, line }) => ({
            score: formatScore(score, move.color), continuation: describeLine(move.before, line),
          })),
        });
      });
      publish({ type: 'done', ratings: estimateRatings(game, evaluations, (await models)[timeClass(game.headers.TimeControl)]) });
    } catch (problem) {
      publish({ type: 'error', text: problem.message });
    } finally {
      engine?.close();
    }
  });
});
