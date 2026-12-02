const api = 'https://api.chess.com';
export const archivePermission = { origins: [`${api}/*`], data_collection: ['authenticationInfo'] };
export const archiveSettingsKey = 'automaticReview';

export function normalizeUsername(input) {
  const name = input.trim().toLowerCase();
  if (!/^[a-z0-9_-]{1,32}$/.test(name)) throw new Error('Enter a Chess.com username.');
  return name;
}

export async function requestArchive(path) {
  const response = await fetch(`${api}/pub/player/${path}`, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Chess.com’s public archive is unavailable.');
  return response.json();
}

export function archiveMonths(now, since) {
  const month = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 7).replace('-', '/');
  return [...new Set([month(now), month(since)])];
}

export function chessGameKey(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value, 'https://www.chess.com');
    if (url.origin !== 'https://www.chess.com' && url.origin !== 'https://chess.com') return null;
    const match = /^\/(?:analysis\/)?(?:game\/(live|daily)|(live|daily)\/game)\/(\d+)(?:\/|$)/.exec(url.pathname);
    return match ? `${match[1] ?? match[2]}:${match[3]}` : null;
  } catch {
    return null;
  }
}

export function selectNewGames(games, username, cutoff, seen) {
  const known = new Set(seen.map(({ url }) => url));
  const found = [];
  for (const game of games) {
    if (game.rules !== 'chess' || !Number.isInteger(game.end_time) || game.end_time < cutoff ||
      typeof game.pgn !== 'string' || !/^\[Result "(?:1-0|0-1|1\/2-1\/2)"\]\s*$/m.test(game.pgn) ||
      typeof game.url !== 'string' || known.has(game.url) ||
      ![game.white, game.black].some((side) => side?.username?.toLowerCase() === username)) continue;
    known.add(game.url);
    found.push({ url: game.url, ended: game.end_time, pgn: game.pgn });
  }
  return found.sort((a, b) => b.ended - a.ended).slice(0, 50);
}
