(() => {
  const replacements = new Map();
  const nativeControls = 'button, a[href*="/analysis/game/"], [role="button"]';
  const moveListSelector = 'wc-simple-move-list, wc-mode-swap-move-list';
  let queued;
  let review;

  function gameKey(url) {
    const match = /\/(?:analysis\/)?(?:game\/(live|daily)|(live|daily)\/game)\/(\d+)(?=[/?#]|$)/.exec(url ?? '');
    return match ? `${match[1] ?? match[2]}:${match[3]}` : undefined;
  }

  function isGameReview(control) {
    return !control.classList.contains('game-ledger-review') && (
      /^\/analysis\/game\/(?:live|daily)\/\d+\?tab=review(?:&|$)/.test(control.getAttribute('href') ?? '') ||
      [control.getAttribute('aria-label'), control.textContent].some((label) =>
        /^(?:Start )?Game Review$/i.test(label?.trim().replace(/\s+/g, ' ')))
    );
  }

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function positionOnBoard(ply, session) {
    const pageGame = gameKey(location.href);
    if (pageGame && pageGame !== session.key) return false;
    const lists = document.querySelectorAll(moveListSelector);
    for (const list of lists) {
      const mainLine = list.querySelectorAll('.main-line-ply');
      if (mainLine.length !== session.total || !list.getClientRects().length) continue;
      mainLine[ply].click();
      return true;
    }
    return false;
  }

  function showMove(session, index, navigate) {
    const move = session.moves[index];
    if (!move) return;
    if (navigate) session.picker.value = index;
    session.index = index;
    session.previous.disabled = index === 0;
    session.next.disabled = index >= session.moves.length - 1;
    session.grade.textContent = move.grade;
    session.grade.dataset.grade = move.grade;
    session.score.textContent = `Played ${move.score}`;
    session.lines.replaceChildren(...move.alternatives.map(({ score, continuation }) => {
      const row = node('li');
      row.append(node('span', score, 'gl-line-score'), node('span', continuation, 'gl-line-moves'));
      return row;
    }));
    session.boardStatus.textContent = navigate && !positionOnBoard(index, session)
      ? 'Open the Moves tab on Chess.com to jump to this position.' : '';
  }

  function updateStatus(session, state, text, { retry = false, settings = false, importPgn = false } = {}) {
    session.state.textContent = state;
    session.status.textContent = text;
    session.retryButton.hidden = !retry;
    session.setup.hidden = !settings;
    session.fileButton.hidden = !importPgn;
    session.fileHint.hidden = !importPgn;
    session.actions.hidden = !retry && !settings && !importPgn;
  }

  function makeReview(key, link) {
    const panel = node('section', '', 'game-ledger-inline');
    panel.hidden = true;
    panel.setAttribute('aria-label', 'Game Ledger');
    const header = node('header', '', 'gl-header');
    const state = node('span', '', 'gl-state');
    header.append(node('h2', 'Game Ledger'), state);
    const status = node('p', '', 'gl-status');
    status.setAttribute('role', 'status');
    const progress = node('progress');
    progress.setAttribute('aria-label', 'Moves analyzed');
    progress.hidden = true;
    const actions = node('div', '', 'gl-actions');
    const retryButton = node('button', 'Check again');
    const setup = node('button', 'Archive settings');
    const fileButton = node('button', 'Import PGN', 'gl-primary');
    for (const button of [retryButton, setup, fileButton]) button.type = 'button';
    actions.append(fileButton, retryButton, setup);
    const fileHint = node('p', 'On this game page, use Share → PGN → Download.', 'gl-hint');
    const input = node('input');
    input.type = 'file';
    input.accept = '.pgn';
    input.hidden = true;
    fileButton.addEventListener('click', () => input.click());
    setup.addEventListener('click', () => browser.runtime.sendMessage({ type: 'open-review-settings' }).catch(() => {
      status.textContent = 'Open Game Ledger from Zen’s extension menu to change your settings.';
    }));

    const results = node('div', '', 'gl-results');
    results.hidden = true;
    const navigation = node('div', '', 'gl-navigation');
    const previous = node('button', '‹');
    previous.type = 'button';
    previous.setAttribute('aria-label', 'Previous reviewed move');
    const next = node('button', '›');
    next.type = 'button';
    next.setAttribute('aria-label', 'Next reviewed move');
    const picker = node('select');
    picker.setAttribute('aria-label', 'Select a move to show on the board');
    navigation.append(previous, picker, next);
    const details = node('div', '', 'gl-details');
    const grade = node('strong', '', 'gl-grade');
    const score = node('span', '', 'gl-played-score');
    details.append(grade, score);
    const boardStatus = node('p', '', 'gl-hint');
    boardStatus.setAttribute('role', 'status');
    const lines = node('ol', '', 'gl-lines');
    const ratings = node('div', '', 'gl-ratings');
    results.append(navigation, details, boardStatus, node('h3', 'Engine lines'), lines, ratings);
    panel.append(header, status, progress, actions, fileHint, input, results);
    const session = { key, link, panel, state, status, progress, actions, retryButton, setup, fileButton, fileHint, results,
      picker, previous, next, grade, score, boardStatus, lines, ratings, moves: [], total: 0, index: 0 };
    retryButton.addEventListener('click', () => connectReview(session));
    picker.addEventListener('change', () => showMove(session, Number(picker.value), true));
    previous.addEventListener('click', () => showMove(session, session.index - 1, true));
    next.addEventListener('click', () => showMove(session, session.index + 1, true));
    input.addEventListener('change', async () => {
      const [file] = input.files;
      input.value = '';
      if (!file) return;
      try {
        if (file.size > 2 * 1024 * 1024) throw new Error('Choose the PGN download for this single game.');
        connectReview(session, await file.text());
      } catch (problem) {
        updateStatus(session, 'Import failed', problem.message, { retry: true, importPgn: true });
      }
    });
    return session;
  }

  function connectReview(session, filePgn) {
    if ((session.port && filePgn === undefined) || session.finished || review !== session) return;
    clearTimeout(session.retry);
    if (session.port) {
      const previousPort = session.port;
      session.port = undefined;
      previousPort.disconnect();
    }
    const port = browser.runtime.connect({ name: 'inline-game-review' });
    session.port = port;
    updateStatus(session, filePgn === undefined ? 'Checking archive' : 'Importing PGN', '');
    port.onDisconnect.addListener(() => {
      if (session.port !== port) return;
      session.port = undefined;
      session.progress.hidden = true;
      if (!session.finished) updateStatus(session, 'Review stopped', 'Start the review again to continue.', { retry: true, importPgn: true });
    });
    port.onMessage.addListener((message) => {
      if (review !== session || session.port !== port) return;
      if (message.type === 'start') {
        session.total = message.total;
        session.moves = [];
        const placeholder = node('option', 'Choose a move to replay');
        placeholder.value = '';
        placeholder.disabled = true;
        placeholder.selected = true;
        session.picker.replaceChildren(placeholder);
        session.results.hidden = true;
        session.progress.hidden = false;
        session.progress.max = message.total;
        session.progress.value = 0;
        updateStatus(session, `0 / ${session.total} moves`, 'Analyzing with Stockfish…');
        return;
      }
      if (message.type === 'move') {
        session.moves[message.index] = message;
        const option = node('option', `${message.label} · ${message.grade}`);
        option.value = message.index;
        session.picker.append(option);
        if (message.index === 0) showMove(session, 0, false);
        session.next.disabled = session.index >= session.moves.length - 1;
        session.results.hidden = false;
        session.progress.value = session.moves.length;
        session.state.textContent = `${session.moves.length} / ${session.total} moves`;
        return;
      }
      session.port = undefined;
      port.disconnect();
      session.progress.hidden = true;
      if (message.type === 'done') {
        session.finished = true;
        updateStatus(session, `${session.total} moves reviewed`, '');
        const ratings = message.ratings.filter(({ estimate }) => estimate).map(({ name, estimate }) => {
          const card = node('div');
          card.append(node('span', name), node('strong', String(estimate[0])), node('small', `${estimate[1]}–${estimate[2]}`));
          return card;
        });
        if (ratings.length) {
          const cards = node('div', '', 'gl-rating-cards');
          cards.append(...ratings);
          session.ratings.append(node('h3', 'Estimated performance · Lichess scale'), cards);
        }
      } else if (message.type === 'setup') {
        updateStatus(session, 'Archive setup', 'Add your Chess.com username to import finished games automatically.', { settings: true, importPgn: true });
        session.retry = setTimeout(() => connectReview(session), 15000);
      } else if (message.type === 'waiting') {
        updateStatus(session, 'Waiting for archive', `This game hasn’t appeared in ${message.username}’s public archive yet. Game Ledger will check again automatically.`,
          { retry: true, settings: true, importPgn: true });
        session.retry = setTimeout(() => connectReview(session), 120000);
      } else if (message.type === 'unknown') {
        updateStatus(session, 'Game link unavailable', 'Open the finished game from your Chess.com history to review it on the board.');
      } else if (message.type === 'unsupported') {
        updateStatus(session, 'Unsupported game', 'Game Ledger supports standard chess.');
      } else {
        updateStatus(session, message.fromFile ? 'Import failed' : 'Review unavailable', message.text, { retry: true, importPgn: true });
        if (!message.fromFile) session.retry = setTimeout(() => connectReview(session), 120000);
      }
    });
    port.postMessage({ link: session.link, page: location.href, filePgn });
  }

  function dropReview() {
    if (!review) return;
    clearTimeout(review.retry);
    review.port?.disconnect();
    review.panel.remove();
    review = undefined;
  }

  function mountReview(sidebarButton) {
    if (!review) return;
    const anchor = sidebarButton ?? document.querySelector('wc-mode-swap-move-list, wc-simple-move-list');
    if (anchor && review.panel.previousElementSibling !== anchor) anchor.after(review.panel);
  }

  function replaceControls() {
    queued = undefined;
    for (const [native, replacement] of replacements) {
      if (native.isConnected && replacement.isConnected && native.parentElement === replacement.parentElement && isGameReview(native)) continue;
      native.removeAttribute('data-game-ledger-replaced');
      replacement.remove();
      replacements.delete(native);
    }
    for (const native of document.querySelectorAll(nativeControls)) {
      if (replacements.has(native) || !native.getClientRects().length || !isGameReview(native)) continue;
      const replacement = node('button', 'Game Ledger Review', 'game-ledger-review');
      replacement.type = 'button';
      replacement.addEventListener('click', () => {
        if (!review) return;
        const close = document.querySelector('.game-over-modal-header-close');
        if (close?.getClientRects().length) close.click();
        review.panel.hidden = false;
        mountReview(replacement.isConnected && !close ? replacement : undefined);
        review.panel.scrollIntoView({ block: 'nearest' });
        connectReview(review);
      });
      native.before(replacement);
      native.setAttribute('data-game-ledger-replaced', '');
      replacements.set(native, replacement);
    }

    const visible = [...replacements].filter(([, replacement]) => replacement.getClientRects().length);
    const visibleNative = visible[0]?.[0];
    const pageGame = gameKey(location.href);
    const link = visibleNative?.getAttribute('href');
    const currentGame = pageGame ?? gameKey(link);
    if (review && review.key !== currentGame) dropReview();
    if (!review && visibleNative) {
      review = makeReview(currentGame, link);
      connectReview(review);
    }
    const sidebarButton = visible.find(([native]) => !native.closest('[role="dialog"], [class*="game-over-modal"]'))?.[1];
    mountReview(sidebarButton);
  }

  new MutationObserver(() => {
    queued ??= setTimeout(replaceControls, 125);
  }).observe(document.documentElement, {
    childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ['aria-label', 'href', 'hidden', 'class'],
  });
  replaceControls();
})();
