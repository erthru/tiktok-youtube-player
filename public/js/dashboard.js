(() => {
  const pathMatch = window.location.pathname.match(/^\/@([^/]+)/);
  if (!pathMatch) {
    window.location.href = '/';
    return;
  }

  const username = decodeURIComponent(pathMatch[1]).toLowerCase();
  const storageKey = `tyt_state_${username}`;

  // Save to recent list
  try {
    const recent = JSON.parse(localStorage.getItem('tyt_recent_users') || '[]');
    const next = [username, ...recent.filter((x) => x !== username)].slice(0, 5);
    localStorage.setItem('tyt_recent_users', JSON.stringify(next));
  } catch {}

  document.title = `@${username} — TikTok YouTube Player`;

  // DOM refs
  const userPill = document.getElementById('user-pill');
  const statusBadge = document.getElementById('status-badge');
  const statusText = document.getElementById('status-text');
  const btnConnect = document.getElementById('btn-connect');
  const btnDisconnect = document.getElementById('btn-disconnect');
  const errorBanner = document.getElementById('error-banner');
  const errorBannerText = document.getElementById('error-banner-text');
  const btnDismissError = document.getElementById('btn-dismiss-error');

  const overlayUrlInput = document.getElementById('overlay-url');
  const btnCopyOverlay = document.getElementById('btn-copy-overlay');
  const btnOpenOverlay = document.getElementById('btn-open-overlay');
  const overlayStatusPill = document.getElementById('overlay-status-pill');

  const toggleEnabled = document.getElementById('toggle-enabled');
  const toggleDashVideo = document.getElementById('toggle-dash-video');
  const dashVideoWrap = document.getElementById('dash-video-wrap');
  const audioUnlockBanner = document.getElementById('audio-unlock-banner');

  const playerStateSub = document.getElementById('player-state-sub');
  const npBox = document.getElementById('np-box');
  const npEmpty = document.getElementById('np-empty');
  const npThumb = document.getElementById('np-thumb');
  const npTitle = document.getElementById('np-title');
  const npMeta = document.getElementById('np-meta');

  const seekSlider = document.getElementById('seek-slider');
  const seekCur = document.getElementById('seek-cur');
  const seekDur = document.getElementById('seek-dur');

  const btnRestart = document.getElementById('btn-restart');
  const btnPlay = document.getElementById('btn-play');
  const btnPause = document.getElementById('btn-pause');
  const btnSkip = document.getElementById('btn-skip');
  const btnMute = document.getElementById('btn-mute');
  const volumeSlider = document.getElementById('volume-slider');
  const volumeVal = document.getElementById('volume-val');

  const manualAddForm = document.getElementById('manual-add-form');
  const manualQuery = document.getElementById('manual-query');

  const queueCount = document.getElementById('queue-count');
  const queueList = document.getElementById('queue-list');
  const btnClearQueue = document.getElementById('btn-clear-queue');

  const testCmdForm = document.getElementById('test-cmd-form');
  const testUser = document.getElementById('test-user');
  const testRole = document.getElementById('test-role');
  const testText = document.getElementById('test-text');
  const logList = document.getElementById('log-list');

  // Settings inputs
  const cmdPlay = document.getElementById('cmd-play');
  const cmdPause = document.getElementById('cmd-pause');
  const cmdSkip = document.getElementById('cmd-skip');
  const cmdCancel = document.getElementById('cmd-cancel');
  const limitTotal = document.getElementById('limit-total');
  const limitUser = document.getElementById('limit-user');
  const limitDuration = document.getElementById('limit-duration');
  const ovPosition = document.getElementById('ov-position');
  const ovTheme = document.getElementById('ov-theme');
  const ovMaxQueue = document.getElementById('ov-max-queue');
  const ovShowQueue = document.getElementById('ov-show-queue');
  const ovShowRequester = document.getElementById('ov-show-requester');
  const btnResetSettings = document.getElementById('btn-reset-settings');

  // Init static UI
  userPill.textContent = `@${username}`;
  const overlayUrl = `${window.location.origin}/@${encodeURIComponent(username)}/overlay`;
  overlayUrlInput.value = overlayUrl;
  btnOpenOverlay.href = overlayUrl;

  let currentState = null;
  let isApplyingSettingsToDom = false;
  let isDraggingSeeker = false;
  let isAdjustingVolume = false;
  let volumeSyncTimer = null;
  let lastNonZeroVolume = 50;

  // Local YouTube Player state (audio plays directly in Dashboard browser!)
  let ytPlayer = null;
  let ytReady = false;
  let currentVideoId = null;
  let autoplayCheckTimer = null;

  // Load YouTube IFrame API
  const ytScript = document.createElement('script');
  ytScript.src = 'https://www.youtube.com/iframe_api';
  document.head.appendChild(ytScript);

  window.onYouTubeIframeAPIReady = function () {
    ytPlayer = new YT.Player('dash-yt-player', {
      width: '100%',
      height: '100%',
      videoId: '',
      playerVars: {
        autoplay: 1,
        controls: 1,
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        enablejsapi: 1,
        origin: window.location.origin,
      },
      events: {
        onReady: () => {
          ytReady = true;
          applyLocalVolume(Number(volumeSlider.value));
          if (currentState) {
            syncLocalYouTubePlayer(currentState);
          }
        },
        onStateChange: (event) => {
          if (event.data === YT.PlayerState.PLAYING) {
            audioUnlockBanner.classList.remove('show');
            clearTimeout(autoplayCheckTimer);
            applyLocalVolume(Number(volumeSlider.value));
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

  function applyLocalVolume(vol) {
    const v = Math.max(0, Math.min(100, Math.round(Number(vol) || 0)));
    volumeVal.textContent = `${v}%`;
    btnMute.textContent = v === 0 ? 'Muted' : 'Vol';
    if (v > 0) lastNonZeroVolume = v;

    if (!ytReady || !ytPlayer) return;
    try {
      if (v === 0) {
        ytPlayer.mute();
        ytPlayer.setVolume(0);
      } else {
        ytPlayer.unMute();
        ytPlayer.setVolume(v);
      }
    } catch {}
  }

  function scheduleAutoplayCheck() {
    clearTimeout(autoplayCheckTimer);
    autoplayCheckTimer = setTimeout(() => {
      if (!ytReady || !ytPlayer || !currentState?.isPlaying || !currentVideoId) return;
      try {
        const ps = ytPlayer.getPlayerState();
        if (ps === -1 || ps === 5 || ps === 2) {
          audioUnlockBanner.classList.add('show');
        }
      } catch {}
    }, 1400);
  }

  audioUnlockBanner.addEventListener('click', () => {
    audioUnlockBanner.classList.remove('show');
    if (ytReady && ytPlayer && currentVideoId) {
      applyLocalVolume(Number(volumeSlider.value));
      try {
        ytPlayer.playVideo();
      } catch {}
    }
  });

  toggleDashVideo.addEventListener('change', () => {
    if (toggleDashVideo.checked) {
      dashVideoWrap.classList.remove('dash-video-hidden');
      dashVideoWrap.classList.add('dash-video-visible');
    } else {
      dashVideoWrap.classList.remove('dash-video-visible');
      dashVideoWrap.classList.add('dash-video-hidden');
    }
  });

  function syncLocalYouTubePlayer(state) {
    if (!ytReady || !ytPlayer) return;

    if (!state.nowPlaying) {
      if (currentVideoId) {
        currentVideoId = null;
        audioUnlockBanner.classList.remove('show');
        clearTimeout(autoplayCheckTimer);
        updateSeekerUI(0, 0, false);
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
      updateSeekerUI(startAt, state.nowPlaying.durationSeconds || 0, true);
      applyLocalVolume(Number(volumeSlider.value));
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
        const ps = ytPlayer.getPlayerState();
        if (state.isPlaying && ps !== YT.PlayerState.PLAYING && ps !== YT.PlayerState.BUFFERING) {
          ytPlayer.playVideo();
          scheduleAutoplayCheck();
        } else if (!state.isPlaying && ps === YT.PlayerState.PLAYING) {
          ytPlayer.pauseVideo();
        }
      } catch {}
    }
  }

  // Broadcast live progress from Dashboard YT Player -> Server -> OBS Overlay
  setInterval(() => {
    if (!ytReady || !ytPlayer || !currentVideoId || !currentState?.nowPlaying) return;
    try {
      const ps = ytPlayer.getPlayerState();
      const cur = ytPlayer.getCurrentTime() || 0;
      const dur = ytPlayer.getDuration() || currentState.nowPlaying.durationSeconds || 0;
      updateSeekerUI(cur, dur, true);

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

  function formatDurationSec(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function updateSeekerUI(cur, dur, hasSong) {
    if (!hasSong) {
      seekSlider.disabled = true;
      seekSlider.max = 100;
      seekSlider.value = 0;
      seekCur.textContent = '0:00';
      seekDur.textContent = '0:00';
      return;
    }
    const safeDur = Math.max(1, Math.floor(Number(dur) || 0));
    const safeCur = Math.min(safeDur, Math.max(0, Math.floor(Number(cur) || 0)));
    seekSlider.disabled = false;
    seekSlider.max = safeDur;
    if (!isDraggingSeeker) {
      seekSlider.value = safeCur;
      seekCur.textContent = formatDurationSec(safeCur);
    }
    seekDur.textContent = formatDurationSec(safeDur);
  }

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveLocalState(state) {
    if (!state) return;
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          settings: state.settings,
          queue: state.queue,
          nowPlaying: state.nowPlaying,
        })
      );
    } catch {}
  }

  function showError(msg) {
    if (!msg) {
      errorBanner.classList.remove('show');
      return;
    }
    errorBannerText.textContent = msg;
    errorBanner.classList.add('show');
  }

  btnDismissError.addEventListener('click', () => showError(''));

  btnCopyOverlay.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(overlayUrl);
      const prev = btnCopyOverlay.textContent;
      btnCopyOverlay.textContent = 'Tersalin!';
      setTimeout(() => (btnCopyOverlay.textContent = prev), 1500);
    } catch {
      overlayUrlInput.select();
      document.execCommand('copy');
    }
  });

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatTime(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function renderState(state) {
    currentState = state;
    saveLocalState(state);

    // Connection status
    statusBadge.className = 'status-badge';
    if (state.status === 'connected') {
      statusBadge.classList.add('connected');
      statusText.textContent = 'LIVE Connected';
      btnConnect.style.display = 'none';
      btnDisconnect.style.display = 'inline-flex';
      showError('');
    } else if (state.status === 'connecting') {
      statusBadge.classList.add('connecting');
      statusText.textContent = 'Mengecek Live...';
      btnConnect.disabled = true;
      btnConnect.textContent = 'Connecting...';
      btnConnect.style.display = 'inline-flex';
      btnDisconnect.style.display = 'none';
    } else if (state.status === 'error') {
      statusBadge.classList.add('error');
      statusText.textContent = 'Tidak Live / Error';
      btnConnect.disabled = false;
      btnConnect.textContent = 'Check Live & Connect';
      btnConnect.style.display = 'inline-flex';
      btnDisconnect.style.display = 'none';
      showError(state.statusMessage);
    } else {
      statusText.textContent = 'Offline';
      btnConnect.disabled = false;
      btnConnect.textContent = 'Check Live & Connect';
      btnConnect.style.display = 'inline-flex';
      btnDisconnect.style.display = 'none';
    }

    // Overlay connection status
    if ((state.overlayCount || 0) > 0) {
      overlayStatusPill.className = 'overlay-status-pill online';
      overlayStatusPill.textContent = `Overlay Visual OBS Terhubung (${state.overlayCount})`;
    } else {
      overlayStatusPill.className = 'overlay-status-pill offline';
      overlayStatusPill.textContent = 'Overlay visual belum terbuka di OBS (audio tetap diputar di browser ini)';
    }

    // Now playing
    if (state.nowPlaying) {
      npBox.style.display = 'flex';
      npEmpty.style.display = 'none';
      npThumb.src = state.nowPlaying.thumbnail;
      npTitle.textContent = state.nowPlaying.title;
      npMeta.textContent = `${state.nowPlaying.author} • ${state.nowPlaying.durationText || '-'} • Request @${state.nowPlaying.requester}`;
      playerStateSub.textContent = state.isPlaying
        ? 'Sedang diputar di browser ini (tangkap audio di OBS via Application Audio Capture)'
        : 'Dijeda (Paused)';
      if (!ytReady) {
        updateSeekerUI(state.playbackTime || 0, state.playbackDuration || state.nowPlaying.durationSeconds || 0, true);
      }
    } else {
      npBox.style.display = 'none';
      npEmpty.style.display = 'block';
      playerStateSub.textContent = 'Menunggu lagu...';
      updateSeekerUI(0, 0, false);
    }

    // Queue
    queueCount.textContent = state.queue.length;
    if (state.queue.length === 0) {
      queueList.innerHTML = '<div class="empty-state">Antrean masih kosong.</div>';
    } else {
      queueList.innerHTML = state.queue
        .map(
          (item, i) => `
          <div class="queue-item">
            <div class="queue-num">${i + 1}</div>
            <img class="queue-thumb" src="${escapeHtml(item.thumbnail)}" alt="" />
            <div class="queue-info">
              <div class="queue-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</div>
              <div class="queue-meta">@${escapeHtml(item.requester)} &bull; ${escapeHtml(item.durationText || '-')}</div>
            </div>
            <button class="btn btn-danger btn-sm" data-remove-id="${escapeHtml(item.id)}">Hapus</button>
          </div>`
        )
        .join('');
    }

    // Logs
    renderLogs(state.logs || []);

    // Settings to DOM
    applySettingsToDom(state.settings);

    // Sync local YouTube player
    syncLocalYouTubePlayer(state);
  }

  function renderLogs(logs) {
    if (!logs || logs.length === 0) {
      logList.innerHTML = '<div class="empty-state">Belum ada aktivitas.</div>';
      return;
    }
    logList.innerHTML = logs
      .map(
        (entry) => `
        <div class="log-item ${escapeHtml(entry.type || 'info')}">
          <span>${escapeHtml(entry.message)}</span>
          <span class="log-time">${formatTime(entry.ts)}</span>
        </div>`
      )
      .join('');
  }

  function applySettingsToDom(s) {
    if (!s) return;
    isApplyingSettingsToDom = true;

    toggleEnabled.checked = Boolean(s.enabled);

    // Never fight the user while they are dragging/adjusting volume!
    if (!isAdjustingVolume && document.activeElement !== volumeSlider) {
      const vol = s.player?.volume ?? 50;
      volumeSlider.value = vol;
      applyLocalVolume(vol);
    }

    if (document.activeElement !== cmdPlay) cmdPlay.value = s.commands?.play || '!play';
    if (document.activeElement !== cmdPause) cmdPause.value = s.commands?.pause || '!pause';
    if (document.activeElement !== cmdSkip) cmdSkip.value = s.commands?.skip || '!skip';
    if (document.activeElement !== cmdCancel) cmdCancel.value = s.commands?.cancel || '!cancel';

    document.querySelectorAll('[data-perm-cmd]').forEach((group) => {
      const cmd = group.getAttribute('data-perm-cmd');
      const permObj = s.permissions?.[cmd] || {};
      group.querySelectorAll('input[data-role]').forEach((cb) => {
        const role = cb.getAttribute('data-role');
        cb.checked = Boolean(permObj[role]);
      });
    });

    if (document.activeElement !== limitTotal) limitTotal.value = s.limits?.maxQueueTotal ?? 20;
    if (document.activeElement !== limitUser) limitUser.value = s.limits?.maxQueuePerUser ?? 3;
    if (document.activeElement !== limitDuration) {
      limitDuration.value = Math.max(1, Math.round((s.limits?.maxDurationSeconds ?? 600) / 60));
    }

    ovPosition.value = s.overlay?.position || 'top-left';
    ovTheme.value = s.overlay?.theme || 'dark';
    if (document.activeElement !== ovMaxQueue) ovMaxQueue.value = s.overlay?.maxQueueVisible ?? 3;
    ovShowQueue.checked = Boolean(s.overlay?.showQueue);
    ovShowRequester.checked = Boolean(s.overlay?.showRequester);

    isApplyingSettingsToDom = false;
  }

  function collectSettingsFromDom() {
    const permissions = { play: {}, pause: {}, skip: {}, cancel: {} };
    document.querySelectorAll('[data-perm-cmd]').forEach((group) => {
      const cmd = group.getAttribute('data-perm-cmd');
      group.querySelectorAll('input[data-role]').forEach((cb) => {
        permissions[cmd][cb.getAttribute('data-role')] = cb.checked;
      });
    });

    return {
      enabled: toggleEnabled.checked,
      commands: {
        play: (cmdPlay.value || '!play').trim(),
        pause: (cmdPause.value || '!pause').trim(),
        skip: (cmdSkip.value || '!skip').trim(),
        cancel: (cmdCancel.value || '!cancel').trim(),
      },
      permissions,
      limits: {
        maxQueueTotal: parseInt(limitTotal.value, 10) || 20,
        maxQueuePerUser: parseInt(limitUser.value, 10) || 3,
        maxDurationSeconds: (parseInt(limitDuration.value, 10) || 10) * 60,
      },
      player: {
        volume: parseInt(volumeSlider.value, 10) || 0,
      },
      overlay: {
        position: ovPosition.value,
        theme: ovTheme.value,
        maxQueueVisible: parseInt(ovMaxQueue.value, 10) || 0,
        showQueue: ovShowQueue.checked,
        showRequester: ovShowRequester.checked,
      },
    };
  }

  // Socket.IO connection
  const socket = io();

  socket.on('connect', () => {
    socket.emit('join-room', { username, clientType: 'dashboard' }, (res) => {
      if (!res?.ok) {
        showError(res?.error || 'Gagal masuk room.');
        return;
      }
      renderState(res.state);

      // Hydrate from localStorage so settings & queue survive server restarts
      const saved = loadLocalState();
      if (saved) {
        socket.emit('hydrate-state', saved);
      }
    });
  });

  socket.on('room-state', (state) => {
    renderState(state);
  });

  socket.on('room-log', (entry) => {
    if (!currentState) return;
    currentState.logs = [entry, ...(currentState.logs || [])].slice(0, 60);
    renderLogs(currentState.logs);
  });

  // Handle commands triggered by TikTok chat (!pause, !play) or another dashboard tab
  socket.on('player-command', ({ action, value } = {}) => {
    if (!ytReady || !ytPlayer) return;
    try {
      if (action === 'play') {
        ytPlayer.playVideo();
        scheduleAutoplayCheck();
      } else if (action === 'pause') {
        ytPlayer.pauseVideo();
      } else if (action === 'seek') {
        const sec = Math.max(0, Number(value) || 0);
        ytPlayer.seekTo(sec, true);
      }
    } catch {}
  });

  // Connect / Disconnect TikTok
  btnConnect.addEventListener('click', () => {
    showError('');
    btnConnect.disabled = true;
    btnConnect.textContent = 'Mengecek Live...';
    socket.emit('tiktok-connect', {}, (res) => {
      if (res && !res.ok && res.error) {
        showError(res.error);
      }
    });
  });

  btnDisconnect.addEventListener('click', () => {
    socket.emit('tiktok-disconnect');
  });

  // Instant local Player controls + sync to server/overlay
  btnRestart.addEventListener('click', () => {
    if (ytReady && ytPlayer && currentVideoId) {
      try { ytPlayer.seekTo(0, true); } catch {}
    }
    socket.emit('player-control', { action: 'seek', value: 0 });
  });

  btnPlay.addEventListener('click', () => {
    if (ytReady && ytPlayer && currentVideoId) {
      applyLocalVolume(Number(volumeSlider.value));
      try { ytPlayer.playVideo(); } catch {}
    }
    socket.emit('player-control', { action: 'play' });
  });

  btnPause.addEventListener('click', () => {
    if (ytReady && ytPlayer) {
      try { ytPlayer.pauseVideo(); } catch {}
    }
    socket.emit('player-control', { action: 'pause' });
  });

  btnSkip.addEventListener('click', () => {
    socket.emit('player-control', { action: 'skip' });
  });

  // Responsive Seeker
  seekSlider.addEventListener('pointerdown', () => {
    isDraggingSeeker = true;
  });
  seekSlider.addEventListener('input', () => {
    isDraggingSeeker = true;
    seekCur.textContent = formatDurationSec(seekSlider.value);
  });
  seekSlider.addEventListener('change', () => {
    isDraggingSeeker = false;
    const sec = Number(seekSlider.value) || 0;
    if (ytReady && ytPlayer && currentVideoId) {
      try { ytPlayer.seekTo(sec, true); } catch {}
    }
    socket.emit('player-control', { action: 'seek', value: sec });
  });

  // Responsive Volume (instant local YT control, debounced server save)
  function syncVolumeToServer(v) {
    clearTimeout(volumeSyncTimer);
    volumeSyncTimer = setTimeout(() => {
      isAdjustingVolume = false;
      socket.emit('player-control', { action: 'volume', value: v });
    }, 200);
  }

  volumeSlider.addEventListener('pointerdown', () => {
    isAdjustingVolume = true;
  });
  volumeSlider.addEventListener('input', () => {
    isAdjustingVolume = true;
    const v = Number(volumeSlider.value);
    applyLocalVolume(v);
    syncVolumeToServer(v);
  });
  volumeSlider.addEventListener('change', () => {
    const v = Number(volumeSlider.value);
    applyLocalVolume(v);
    syncVolumeToServer(v);
  });

  btnMute.addEventListener('click', () => {
    isAdjustingVolume = true;
    const cur = Number(volumeSlider.value);
    const next = cur > 0 ? 0 : (lastNonZeroVolume || 50);
    volumeSlider.value = next;
    applyLocalVolume(next);
    syncVolumeToServer(next);
  });

  // Queue controls
  queueList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-id]');
    if (!btn) return;
    socket.emit('queue-remove', { id: btn.getAttribute('data-remove-id') });
  });

  btnClearQueue.addEventListener('click', () => {
    socket.emit('queue-clear');
  });

  // Manual add song
  manualAddForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = manualQuery.value.trim();
    if (!q) return;
    manualQuery.value = '';
    socket.emit('manual-add', { query: q });
  });

  // Test command simulator
  testCmdForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = testText.value.trim();
    if (!text) return;
    socket.emit('test-command', {
      username: testUser.value.trim() || 'penonton1',
      role: testRole.value,
      text,
    });
  });

  // Auto-save settings on change
  let settingsDebounce = null;
  function emitSettingsChange() {
    if (isApplyingSettingsToDom) return;
    clearTimeout(settingsDebounce);
    settingsDebounce = setTimeout(() => {
      socket.emit('update-settings', collectSettingsFromDom());
    }, 150);
  }

  [
    toggleEnabled,
    cmdPlay,
    cmdPause,
    cmdSkip,
    cmdCancel,
    limitTotal,
    limitUser,
    limitDuration,
    ovPosition,
    ovTheme,
    ovMaxQueue,
    ovShowQueue,
    ovShowRequester,
  ].forEach((el) => {
    el.addEventListener('change', emitSettingsChange);
    if (el.tagName === 'INPUT' && (el.type === 'text' || el.type === 'number')) {
      el.addEventListener('input', emitSettingsChange);
    }
  });

  document.querySelectorAll('[data-perm-cmd] input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener('change', emitSettingsChange);
  });

  btnResetSettings.addEventListener('click', () => {
    const defaults = {
      enabled: true,
      commands: { play: '!play', pause: '!pause', skip: '!skip', cancel: '!cancel' },
      permissions: {
        play: { everyone: true, follower: true, gifter: true, subscriber: true, moderator: true, host: true },
        pause: { everyone: false, follower: false, gifter: false, subscriber: false, moderator: true, host: true },
        skip: { everyone: false, follower: false, gifter: false, subscriber: false, moderator: true, host: true },
        cancel: { everyone: false, follower: false, gifter: false, subscriber: false, moderator: true, host: true, selfOnly: true },
      },
      limits: { maxQueueTotal: 20, maxQueuePerUser: 3, maxDurationSeconds: 600 },
      player: { volume: 50 },
      overlay: {
        position: 'top-left',
        theme: 'dark',
        showQueue: true,
        showRequester: true,
        maxQueueVisible: 3,
      },
    };
    socket.emit('update-settings', defaults);
  });
})();
