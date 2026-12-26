(() => {
  const pathMatch = window.location.pathname.match(/^\/@([^/]+)\/overlay/);
  if (!pathMatch) return;

  const username = decodeURIComponent(pathMatch[1]).toLowerCase();

  const anchor = document.getElementById('overlay-anchor');
  const unlockBtn = document.getElementById('unlock-btn');
  const playerCard = document.getElementById('player-card');
  const videoSlot = document.getElementById('video-slot');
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

  let ytPlayer = null;
  let ytReady = false;
  let currentVideoId = null;
  let latestState = null;
  let autoplayCheckTimer = null;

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

  // Load YouTube IFrame API
  const tag = document.createElement('script');
  tag.src = 'https://www.youtube.com/iframe_api';
  document.head.appendChild(tag);

  window.onYouTubeIframeAPIReady = function () {
    ytPlayer = new YT.Player('yt-player', {
      width: '100%',
      height: '100%',
      videoId: '',
      playerVars: {
        autoplay: 1,
        controls: 0,
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        enablejsapi: 1,
        origin: window.location.origin,
      },
      events: {
        onReady: () => {
          ytReady = true;
          if (latestState) {
            syncPlayerWithState(latestState);
          }
        },
        onStateChange: (event) => {
          if (event.data === YT.PlayerState.PLAYING) {
            unlockBtn.classList.remove('show');
            clearTimeout(autoplayCheckTimer);
            const vol = latestState?.settings?.player?.volume ?? 50;
            try {
              ytPlayer.unMute();
              ytPlayer.setVolume(vol);
            } catch {}
          }
          if (event.data === YT.PlayerState.ENDED && currentVideoId) {
            socket.emit('song-ended', { videoId: currentVideoId });
          }
        },
        onError: () => {
          if (currentVideoId) {
            const brokenId = currentVideoId;
            setTimeout(() => {
              socket.emit('song-ended', { videoId: brokenId });
            }, 800);
          }
        },
      },
    });
  };

  unlockBtn.addEventListener('click', () => {
    unlockBtn.classList.remove('show');
    if (ytReady && ytPlayer && currentVideoId) {
      const vol = latestState?.settings?.player?.volume ?? 50;
      try {
        ytPlayer.unMute();
        ytPlayer.setVolume(vol);
        ytPlayer.playVideo();
      } catch {}
    }
  });

  function scheduleAutoplayCheck() {
    clearTimeout(autoplayCheckTimer);
    autoplayCheckTimer = setTimeout(() => {
      if (!ytReady || !ytPlayer || !latestState?.isPlaying || !currentVideoId) return;
      try {
        const ps = ytPlayer.getPlayerState();
        // If browser blocked autoplay, YT state stays UNSTARTED (-1) or CUED (5)
        if (ps === -1 || ps === 5 || ps === 2) {
          unlockBtn.classList.add('show');
        }
      } catch {}
    }, 1500);
  }

  // Periodically sync progress bar & send progress to dashboard
  setInterval(() => {
    if (!ytReady || !ytPlayer || !currentVideoId || !latestState?.nowPlaying) return;
    try {
      const ps = ytPlayer.getPlayerState();
      const cur = ytPlayer.getCurrentTime() || 0;
      const dur = ytPlayer.getDuration() || latestState.nowPlaying.durationSeconds || 0;
      updateProgressUI(cur, dur);

      if (ps === YT.PlayerState.PLAYING || ps === YT.PlayerState.PAUSED) {
        socket.emit('player-progress', {
          currentTime: cur,
          duration: dur,
          isPlaying: ps === YT.PlayerState.PLAYING,
          videoId: currentVideoId,
        });
      }
    } catch {}
  }, 500);

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function applyAppearance(overlayCfg) {
    const pos = overlayCfg?.position || 'top-left';
    const theme = overlayCfg?.theme || 'dark';
    anchor.className = `overlay-anchor pos-${pos} theme-${theme}`;

    if (overlayCfg?.showVideo) {
      videoSlot.classList.remove('video-hidden');
      videoSlot.classList.add('video-visible');
    } else {
      videoSlot.classList.remove('video-visible');
      videoSlot.classList.add('video-hidden');
    }
  }

  function syncPlayerWithState(state) {
    if (!ytReady || !ytPlayer) return;

    const volume = state.settings?.player?.volume ?? 50;
    try {
      ytPlayer.setVolume(volume);
    } catch {}

    if (!state.nowPlaying) {
      if (currentVideoId) {
        currentVideoId = null;
        unlockBtn.classList.remove('show');
        clearTimeout(autoplayCheckTimer);
        updateProgressUI(0, 0);
        try {
          ytPlayer.stopVideo();
        } catch {}
      }
      return;
    }

    const nextId = state.nowPlaying.videoId;
    if (nextId !== currentVideoId) {
      currentVideoId = nextId;
      const startAt = Number(state.playbackTime) || 0;
      updateProgressUI(startAt, state.nowPlaying.durationSeconds || 0);
      try {
        if (state.isPlaying) {
          ytPlayer.loadVideoById({ videoId: nextId, startSeconds: startAt });
          ytPlayer.playVideo();
          scheduleAutoplayCheck();
        } else {
          ytPlayer.cueVideoById({ videoId: nextId, startSeconds: startAt });
        }
      } catch {}
    } else {
      try {
        const playerState = ytPlayer.getPlayerState();
        if (state.isPlaying && playerState !== YT.PlayerState.PLAYING && playerState !== YT.PlayerState.BUFFERING) {
          ytPlayer.playVideo();
          scheduleAutoplayCheck();
        } else if (!state.isPlaying && playerState === YT.PlayerState.PLAYING) {
          ytPlayer.pauseVideo();
        }
      } catch {}
    }
  }

  function renderOverlay(state) {
    latestState = state;
    const ov = state.settings?.overlay || {};
    applyAppearance(ov);

    if (!state.nowPlaying) {
      playerCard.classList.add('hidden');
      syncPlayerWithState(state);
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

    syncPlayerWithState(state);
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

  socket.on('player-command', ({ action, value } = {}) => {
    if (!ytReady || !ytPlayer) return;
    try {
      if (action === 'play') {
        ytPlayer.playVideo();
        scheduleAutoplayCheck();
      } else if (action === 'pause') {
        ytPlayer.pauseVideo();
      } else if (action === 'volume') {
        ytPlayer.setVolume(Number(value));
      } else if (action === 'seek') {
        const sec = Math.max(0, Number(value) || 0);
        ytPlayer.seekTo(sec, true);
        const dur = ytPlayer.getDuration() || latestState?.nowPlaying?.durationSeconds || 0;
        updateProgressUI(sec, dur);
      }
    } catch {}
  });
})();
