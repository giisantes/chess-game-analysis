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

export function archiveMonths(now = new Date()) {
  const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return [now, previous].map((date) => date.toISOString().slice(0, 7).replace('-', '/'));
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

export function isFinishedPgn(pgn) {
  if (typeof pgn !== 'string') return false;
  const result = /^\[Result "(1-0|0-1|1\/2-1\/2)"\]\s*$/m.exec(pgn)?.[1];
  return Boolean(result) && /(?:^|\s)(1-0|0-1|1\/2-1\/2)\s*$/.exec(pgn)?.[1] === result;
}

export function importArchivePgn(pgn, key) {
  const link = /^\[Link "([^"]+)"\]\s*$/m.exec(pgn)?.[1];
  if (!isFinishedPgn(pgn)) throw new Error('Choose the PGN for a finished chess game.');
  if (chessGameKey(link) !== key) throw new Error('Download the PGN from this game’s Share menu and choose that file.');
  return pgn;
}
