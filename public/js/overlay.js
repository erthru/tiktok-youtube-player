(() => {
  const pathMatch = window.location.pathname.match(/^\/@([^/]+)\/overlay/);
  if (!pathMatch) return;

  const username = decodeURIComponent(pathMatch[1]).toLowerCase();

  const anchor = document.getElementById('overlay-anchor');
  const playerCard = document.getElementById('player-card');
  const coverImg = document.getElementById('cover-img');
  const eqBars = document.getElementById('eq-bars');
  const trackLabel = document.getElementById('track-label');
  const trackTitle = document.getElementById('track-title');
  const trackSub = document.getElementById('track-sub');
  const ovProgressFill = document.getElementById('ov-progress-fill');
  const ovTimeCur = document.getElementById('ov-time-cur');
  const ovTimeDur = document.getElementById('ov-time-dur');
  const queueSection = document.getElementById('queue-section');
  const queueHeader = document.getElementById('queue-header');
  const queueItems = document.getElementById('queue-items');

  let latestState = null;

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function updateProgressUI(cur, dur) {
    const safeDur = Math.max(0, Number(dur) || 0);
    const safeCur = Math.min(safeDur || cur, Math.max(0, Number(cur) || 0));
    const pct = safeDur > 0 ? Math.min(100, (safeCur / safeDur) * 100) : 0;
    ovProgressFill.style.width = `${pct}%`;
    ovTimeCur.textContent = formatTime(safeCur);
    ovTimeDur.textContent = formatTime(safeDur);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderOverlay(state) {
    latestState = state;
    const ov = state.settings?.overlay || {};
    const pos = ov.position || 'top-left';
    const theme = ov.theme || 'dark';
    anchor.className = `overlay-anchor pos-${pos} theme-${theme}`;

    if (!state.nowPlaying) {
      playerCard.classList.add('hidden');
      updateProgressUI(0, 0);
      return;
    }

    playerCard.classList.remove('hidden');
    coverImg.src = state.nowPlaying.thumbnail;
    trackTitle.textContent = state.nowPlaying.title;

    const parts = [];
    if (ov.showRequester !== false) {
      parts.push(`Request @${state.nowPlaying.requester}`);
    }
    if (state.nowPlaying.durationText) {
      parts.push(state.nowPlaying.durationText);
    }
    trackSub.textContent = parts.join(' • ') || state.nowPlaying.author;

    if (state.isPlaying) {
      trackLabel.textContent = 'NOW PLAYING';
      eqBars.classList.remove('paused');
    } else {
      trackLabel.textContent = 'PAUSED';
      eqBars.classList.add('paused');
    }

    updateProgressUI(
      state.playbackTime || 0,
      state.playbackDuration || state.nowPlaying.durationSeconds || 0
    );

    const maxVisible = Number(ov.maxQueueVisible ?? 3);
    if (ov.showQueue !== false && maxVisible > 0 && state.queue.length > 0) {
      queueSection.style.display = 'block';
      queueHeader.textContent = `NEXT UP (${state.queue.length})`;
      queueItems.innerHTML = state.queue
        .slice(0, maxVisible)
        .map(
          (item, i) => `
          <div class="q-row">
            <span class="q-title">${i + 1}. ${escapeHtml(item.title)}</span>
            ${ov.showRequester !== false ? `<span class="q-req">@${escapeHtml(item.requester)}</span>` : ''}
          </div>`
        )
        .join('');
    } else {
      queueSection.style.display = 'none';
    }
  }

  const socket = io();

  socket.on('connect', () => {
    socket.emit('join-room', { username, clientType: 'overlay' }, (res) => {
      if (res?.ok && res.state) {
        renderOverlay(res.state);
      }
    });
  });

  socket.on('room-state', (state) => {
    renderOverlay(state);
  });

  socket.on('player-progress', (payload) => {
    if (!latestState?.nowPlaying) return;
    if (payload.videoId && payload.videoId !== latestState.nowPlaying.videoId) return;
    updateProgressUI(payload.currentTime, payload.duration);
  });
})();
