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
    session.details.textContent = `${move.grade} · ${move.score}`;
    session.lines.replaceChildren(...move.alternatives.map(({ score, continuation }) => node('li', `${score}   ${continuation}`)));
    session.boardStatus.textContent = navigate && !positionOnBoard(index, session)
      ? 'Open the Moves tab on Chess.com to jump to this position.' : '';
  }

  function makeReview(key, link) {
    const panel = node('section', '', 'game-ledger-inline');
    panel.hidden = true;
    panel.setAttribute('aria-label', 'Game Ledger Review');
    const title = node('h2', 'Game Ledger Review');
    const status = node('p', 'Checking the finished game…');
    status.setAttribute('role', 'status');
    const setup = node('button', 'Set up archive access');
    setup.type = 'button';
    setup.hidden = true;
    setup.addEventListener('click', () => browser.runtime.sendMessage({ type: 'open-review-settings' }));
    const picker = node('select');
    picker.hidden = true;
    picker.setAttribute('aria-label', 'Select a move to show on the board');
    const details = node('p');
    const boardStatus = node('p');
    boardStatus.setAttribute('role', 'status');
    const lines = node('ol');
    const ratings = node('p');
    panel.append(title, status, setup, picker, details, boardStatus, lines, ratings);
    const session = { key, link, panel, status, setup, picker, details, boardStatus, lines, ratings, moves: [], total: 0 };
    picker.addEventListener('change', () => showMove(session, Number(picker.value), true));
    return session;
  }

  function connectReview(session) {
    if (session.port || session.finished || review !== session) return;
    clearTimeout(session.retry);
    const port = browser.runtime.connect({ name: 'inline-game-review' });
    session.port = port;
    session.status.textContent = 'Checking the finished game…';
    session.setup.hidden = true;
    port.onDisconnect.addListener(() => {
      if (session.port !== port) return;
      session.port = undefined;
      if (!session.finished) session.status.textContent = 'Review stopped. Click Game Ledger Review to retry.';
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
        session.picker.hidden = true;
        session.details.textContent = '';
        session.lines.replaceChildren();
        session.status.textContent = 'Starting Stockfish…';
        return;
      }
      if (message.type === 'move') {
        session.moves[message.index] = message;
        const option = node('option', `${message.label} · ${message.grade}`);
        option.value = message.index;
        session.picker.append(option);
        if (message.index === 0) showMove(session, 0, false);
        session.picker.hidden = false;
        session.status.textContent = `Analyzed ${session.moves.length} of ${session.total} moves.`;
        return;
      }
      session.port = undefined;
      port.disconnect();
      if (message.type === 'done') {
        session.finished = true;
        const ratings = message.ratings.filter(({ estimate }) => estimate);
        if (ratings.length) session.ratings.textContent = ratings.map(({ name, estimate }) =>
          `${name} ${estimate[0]} (${estimate[1]}–${estimate[2]})`).join(' · ') + ' · Lichess scale';
      } else if (message.type === 'setup') {
        session.status.textContent = 'Connect your Chess.com username once to import finished games.';
        session.setup.hidden = false;
        session.retry = setTimeout(() => connectReview(session), 15000);
      } else if (message.type === 'waiting') {
        session.status.textContent = 'Waiting for Chess.com to publish this game in your archive.';
        session.retry = setTimeout(() => connectReview(session), 120000);
      } else if (message.type === 'unknown') {
        session.status.textContent = 'Open the finished game from your Chess.com history to review it on the board.';
      } else {
        session.status.textContent = `Review unavailable. ${message.text} Click Game Ledger Review to retry.`;
      }
    });
    port.postMessage({ link: session.link, page: location.href });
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
