import { archiveMonths, archivePermission, archiveSettingsKey, handoffPrefix, normalizeUsername, recentDays, requestArchive, selectNewGames } from './archive.mjs';

const alarmName = 'review-completed-games';
const reviewUrl = browser.runtime.getURL('review.html');
let checking;
let changing = false;

const getSettings = async () => (await browser.storage.local.get(archiveSettingsKey))[archiveSettingsKey];
const saveSettings = (settings) => browser.storage.local.set({ [archiveSettingsKey]: settings });
const secondsNow = () => Math.floor(Date.now() / 1000);

async function pollArchive() {
  const settings = await getSettings();
  if (changing || !settings || !await browser.permissions.contains(archivePermission)) return;
  const now = secondsNow();
  const cutoff = Math.max(settings.started, now - recentDays);
  const seen = settings.seen.filter(({ ended }) => ended >= cutoff);
  const entries = [];
  let status;
  for (const month of archiveMonths(now, cutoff)) {
    try {
      const archive = await requestArchive(`${settings.username}/games/${month}`);
      if (archive && !Array.isArray(archive.games)) throw new Error('Unexpected archive response');
      entries.push(...(archive?.games ?? []));
    } catch {
      status = 'Chess.com’s archive could not be reached. Game Ledger will retry.';
    }
  }

  if (changing || !await browser.permissions.contains(archivePermission)) return;
  const games = selectNewGames(entries, settings.username, cutoff, seen);
  if (games.length) {
    const key = `${handoffPrefix}${crypto.randomUUID()}`;
    await browser.storage.session.set({ [key]: games.map(({ pgn }) => pgn) });
    try {
      await browser.tabs.create({ active: false, url: `${reviewUrl}?archive=${key.slice(handoffPrefix.length)}` });
      seen.push(...games.map(({ url, ended }) => ({ url, ended })));
    } catch {
      await browser.storage.session.remove(key);
      status = 'The review tab could not open. Game Ledger will retry.';
    }
  }
  await saveSettings({ ...settings, seen, status: status ?? null, checked: now });
}

function checkArchive() {
  checking ??= pollArchive().catch((problem) => console.warn('Automatic review could not check the archive.', problem)).finally(() => {
    checking = undefined;
  });
  return checking;
}

async function setUpAlarm() {
  if (await getSettings() && await browser.permissions.contains(archivePermission)) {
    if (!await browser.alarms.get(alarmName)) await browser.alarms.create(alarmName, { periodInMinutes: 2 });
    await checkArchive();
  }
}

async function changeSettings(message) {
  if (changing) return { error: 'Game Ledger is already updating the automatic review settings.' };
  changing = true;
  try {
    await checking;
    if (message.type === 'disable-automatic-review') {
      await browser.alarms.clear(alarmName);
      await browser.storage.local.remove(archiveSettingsKey);
      await browser.permissions.remove(archivePermission);
      return {};
    }
    const username = normalizeUsername(message.username);
    if (!await browser.permissions.contains(archivePermission)) return { error: 'Allow archive access to turn on automatic review.' };
    const previous = await getSettings();
    if (previous?.username !== username) {
      const profile = await requestArchive(username);
      if (!profile || profile.username?.toLowerCase() !== username) return { error: 'Chess.com could not find that username.' };
      await saveSettings({ username, started: secondsNow(), seen: [] });
    }
    return {};
  } catch (problem) {
    return { error: problem.message || 'Automatic review settings could not be saved.' };
  } finally {
    changing = false;
    setUpAlarm().catch(console.warn);
  }
}

browser.action.onClicked.addListener(() => browser.tabs.create({ url: reviewUrl }));
browser.alarms.onAlarm.addListener(({ name }) => {
  if (name === alarmName) return checkArchive();
});
browser.runtime.onStartup.addListener(setUpAlarm);
browser.runtime.onInstalled.addListener(setUpAlarm);
browser.permissions.onRemoved.addListener(() => {
  browser.permissions.contains(archivePermission).then((granted) => {
    if (!granted) return browser.alarms.clear(alarmName);
  }).catch(console.warn);
});
browser.runtime.onMessage.addListener((message) => {
  if (message?.type === 'enable-automatic-review' || message?.type === 'disable-automatic-review') return changeSettings(message);
});
