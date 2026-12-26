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
  const ovShowVideo = document.getElementById('ov-show-video');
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
  let lastNonZeroVolume = 50;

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
      overlayStatusPill.textContent = `Overlay OBS Terhubung (${state.overlayCount}) — Audio siap diputar`;
    } else {
      overlayStatusPill.className = 'overlay-status-pill offline';
      overlayStatusPill.textContent = 'Overlay belum terbuka — klik "Buka Preview" atau pasang di OBS agar audio berbunyi';
    }

    // Now playing
    if (state.nowPlaying) {
      npBox.style.display = 'flex';
      npEmpty.style.display = 'none';
      npThumb.src = state.nowPlaying.thumbnail;
      npTitle.textContent = state.nowPlaying.title;
      npMeta.textContent = `${state.nowPlaying.author} • ${state.nowPlaying.durationText || '-'} • Request @${state.nowPlaying.requester}`;
      playerStateSub.textContent = state.isPlaying ? 'Sedang diputar di Overlay OBS' : 'Dijeda (Paused)';
      updateSeekerUI(state.playbackTime || 0, state.playbackDuration || state.nowPlaying.durationSeconds || 0, true);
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
    volumeSlider.value = s.player?.volume ?? 50;
    volumeVal.textContent = `${volumeSlider.value}%`;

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
    ovShowVideo.checked = Boolean(s.overlay?.showVideo);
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
        volume: parseInt(volumeSlider.value, 10) || 50,
      },
      overlay: {
        position: ovPosition.value,
        theme: ovTheme.value,
        maxQueueVisible: parseInt(ovMaxQueue.value, 10) || 0,
        showVideo: ovShowVideo.checked,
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

  socket.on('player-progress', (payload) => {
    if (!currentState?.nowPlaying) return;
    if (payload.videoId && payload.videoId !== currentState.nowPlaying.videoId) return;
    updateSeekerUI(payload.currentTime, payload.duration, true);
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

  // Player controls
  btnRestart.addEventListener('click', () => socket.emit('player-control', { action: 'seek', value: 0 }));
  btnPlay.addEventListener('click', () => socket.emit('player-control', { action: 'play' }));
  btnPause.addEventListener('click', () => socket.emit('player-control', { action: 'pause' }));
  btnSkip.addEventListener('click', () => socket.emit('player-control', { action: 'skip' }));

  seekSlider.addEventListener('pointerdown', () => {
    isDraggingSeeker = true;
  });
  seekSlider.addEventListener('input', () => {
    isDraggingSeeker = true;
    seekCur.textContent = formatDurationSec(seekSlider.value);
  });
  seekSlider.addEventListener('change', () => {
    isDraggingSeeker = false;
    socket.emit('player-control', { action: 'seek', value: Number(seekSlider.value) });
  });

  volumeSlider.addEventListener('input', () => {
    const v = Number(volumeSlider.value);
    if (v > 0) lastNonZeroVolume = v;
    volumeVal.textContent = `${v}%`;
    btnMute.textContent = v === 0 ? 'Muted' : 'Vol';
    socket.emit('player-control', { action: 'volume', value: v });
  });

  btnMute.addEventListener('click', () => {
    const cur = Number(volumeSlider.value);
    const next = cur > 0 ? 0 : (lastNonZeroVolume || 50);
    volumeSlider.value = next;
    volumeVal.textContent = `${next}%`;
    btnMute.textContent = next === 0 ? 'Muted' : 'Vol';
    socket.emit('player-control', { action: 'volume', value: next });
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
    ovShowVideo,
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
        showVideo: false,
        showQueue: true,
        showRequester: true,
        maxQueueVisible: 3,
      },
    };
    socket.emit('update-settings', defaults);
  });
})();
