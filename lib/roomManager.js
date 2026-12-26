const crypto = require('crypto');
const { resolveYouTubeTrack, formatDuration } = require('./youtube');

let tiktokModulePromise = null;
function loadTikTokConnector() {
  if (!tiktokModulePromise) {
    tiktokModulePromise = import('tiktok-live-connector');
  }
  return tiktokModulePromise;
}

const ROOM_CLEANUP_DELAY_MS = 90 * 1000; // Clean up idle rooms after 90s with 0 clients
const MAX_LOGS = 60;

function normalizeUsername(raw) {
  if (!raw) return '';
  return String(raw).trim().replace(/^@+/, '').toLowerCase();
}

function isValidUsername(username) {
  return /^[a-z0-9._]{1,32}$/.test(username);
}

function createDefaultSettings() {
  return {
    enabled: true,
    commands: {
      play: '!play',
      pause: '!pause',
      skip: '!skip',
      cancel: '!cancel',
    },
    permissions: {
      play: {
        everyone: true,
        follower: true,
        gifter: true,
        subscriber: true,
        moderator: true,
        host: true,
      },
      pause: {
        everyone: false,
        follower: false,
        gifter: false,
        subscriber: false,
        moderator: true,
        host: true,
      },
      skip: {
        everyone: false,
        follower: false,
        gifter: false,
        subscriber: false,
        moderator: true,
        host: true,
      },
      cancel: {
        everyone: false,
        follower: false,
        gifter: false,
        subscriber: false,
        moderator: true,
        host: true,
        selfOnly: true, // Penonton biasa hanya bisa cancel lagu miliknya sendiri
      },
    },
    limits: {
      maxQueueTotal: 20,
      maxQueuePerUser: 3,
      maxDurationSeconds: 600, // 10 menit
    },
    player: {
      volume: 50,
    },
    overlay: {
      position: 'top-left',
      theme: 'dark',
      showVideo: false,
      showQueue: true,
      showRequester: true,
      maxQueueVisible: 3,
    },
  };
}

function mergeSettings(base, incoming) {
  if (!incoming || typeof incoming !== 'object') return base;
  return {
    enabled: typeof incoming.enabled === 'boolean' ? incoming.enabled : base.enabled,
    commands: {
      ...base.commands,
      ...(incoming.commands || {}),
    },
    permissions: {
      play: { ...base.permissions.play, ...(incoming.permissions?.play || {}) },
      pause: { ...base.permissions.pause, ...(incoming.permissions?.pause || {}) },
      skip: { ...base.permissions.skip, ...(incoming.permissions?.skip || {}) },
      cancel: { ...base.permissions.cancel, ...(incoming.permissions?.cancel || {}) },
    },
    limits: {
      maxQueueTotal: clampInt(incoming.limits?.maxQueueTotal, 1, 100, base.limits.maxQueueTotal),
      maxQueuePerUser: clampInt(incoming.limits?.maxQueuePerUser, 1, 20, base.limits.maxQueuePerUser),
      maxDurationSeconds: clampInt(incoming.limits?.maxDurationSeconds, 30, 3600, base.limits.maxDurationSeconds),
    },
    player: {
      volume: clampInt(incoming.player?.volume, 0, 100, base.player.volume),
    },
    overlay: {
      ...base.overlay,
      ...(incoming.overlay || {}),
      maxQueueVisible: clampInt(incoming.overlay?.maxQueueVisible, 0, 10, base.overlay.maxQueueVisible),
    },
  };
}

function clampInt(val, min, max, fallback) {
  const n = parseInt(val, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function formatTikTokError(username, err) {
  const raw = String(err?.message || err || 'Unknown error');
  const lower = raw.toLowerCase();

  if (
    lower.includes('live has ended') ||
    lower.includes("isn't online") ||
    lower.includes('not live') ||
    lower.includes('user is offline') ||
    lower.includes('room_id') ||
    lower.includes('roomid') ||
    lower.includes('offline')
  ) {
    return `@${username} sedang tidak live! Mulai TikTok Live dulu lalu klik Connect lagi.`;
  }

  if (lower.includes('not found') || lower.includes('404') || lower.includes('invalid uniqueid')) {
    return `Username @${username} tidak ditemukan di TikTok.`;
  }

  if (lower.includes('rate limit') || lower.includes('429') || lower.includes('too many')) {
    return `Terkena rate-limit TikTok / sign server. Tunggu beberapa saat lalu coba lagi.`;
  }

  if (lower.includes('timeout') || lower.includes('network') || lower.includes('enotfound')) {
    return `Koneksi ke TikTok gagal (timeout/jaringan). Coba klik Connect lagi.`;
  }

  return `Gagal connect ke @${username}: ${raw}`;
}

function extractUserContext(room, data) {
  const user = data?.user || data || {};
  const uniqueId = String(user.uniqueId || user.displayId || data?.uniqueId || 'unknown').toLowerCase();
  const nickname = String(user.nickname || data?.nickname || uniqueId);

  const badges = Array.isArray(user.badgeList) ? user.badgeList : [];
  const followStatus = Number(user.followInfo?.followStatus ?? data?.followRole ?? 0);

  const isHost = uniqueId === room.username;
  const isModerator = Boolean(
    user.userAttr?.isAdmin ||
      data?.isModerator ||
      badges.some((b) => b?.sceneType === 1 || String(b?.type || '').toLowerCase().includes('moderator'))
  );
  const isSubscriber = Boolean(
    user.isSubscriber ||
      data?.isSubscriber ||
      badges.some((b) => b?.sceneType === 4 || b?.sceneType === 7)
  );
  const gifterLevel = Number(
    user.payGrade?.level ||
      data?.gifterLevel ||
      badges.find((b) => b?.sceneType === 8)?.level ||
      0
  );
  const isGifter = gifterLevel > 0 || room.gifters.has(uniqueId);
  const isFollower = followStatus >= 1;

  return {
    uniqueId,
    nickname,
    isHost,
    isModerator,
    isSubscriber,
    isGifter,
    isFollower,
  };
}

function hasPermission(permConfig, userCtx) {
  if (!permConfig) return false;
  if (permConfig.everyone) return true;
  if (userCtx.isHost && permConfig.host) return true;
  if (userCtx.isModerator && permConfig.moderator) return true;
  if (userCtx.isSubscriber && permConfig.subscriber) return true;
  if (userCtx.isGifter && permConfig.gifter) return true;
  if (userCtx.isFollower && permConfig.follower) return true;
  return false;
}

class RoomManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map();
  }

  getOrCreateRoom(rawUsername) {
    const username = normalizeUsername(rawUsername);
    if (!isValidUsername(username)) {
      throw new Error('Username TikTok tidak valid.');
    }

    let room = this.rooms.get(username);
    if (!room) {
      room = {
        username,
        status: 'offline', // offline | connecting | connected | error
        statusMessage: 'Belum terhubung ke TikTok Live',
        roomInfo: null,
        tiktok: null,
        gifters: new Set(),
        settings: createDefaultSettings(),
        nowPlaying: null,
        isPlaying: false,
        playbackTime: 0,
        playbackDuration: 0,
        overlayCount: 0,
        queue: [],
        logs: [],
        hydrated: false,
        cleanupTimer: null,
      };
      this.rooms.set(username, room);
    }

    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
      room.cleanupTimer = null;
    }

    return room;
  }

  getPublicState(room) {
    return {
      username: room.username,
      status: room.status,
      statusMessage: room.statusMessage,
      roomInfo: room.roomInfo,
      settings: room.settings,
      nowPlaying: room.nowPlaying,
      isPlaying: room.isPlaying,
      playbackTime: room.playbackTime,
      playbackDuration: room.playbackDuration,
      overlayCount: room.overlayCount,
      queue: room.queue,
      logs: room.logs,
    };
  }

  broadcastState(room) {
    this.io.to(room.username).emit('room-state', this.getPublicState(room));
  }

  addLog(room, type, message, meta = {}) {
    const entry = {
      id: crypto.randomBytes(4).toString('hex'),
      type, // info | success | warn | error | chat
      message,
      meta,
      ts: Date.now(),
    };
    room.logs.unshift(entry);
    if (room.logs.length > MAX_LOGS) {
      room.logs.length = MAX_LOGS;
    }
    this.io.to(room.username).emit('room-log', entry);
  }

  emitToast() {
    // Overlay toast dinonaktifkan sesuai preferensi (cukup log di dashboard)
  }

  scheduleCleanupIfEmpty(username) {
    const room = this.rooms.get(username);
    if (!room) return;

    const socketsInRoom = this.io.sockets.adapter.rooms.get(username);
    if (socketsInRoom && socketsInRoom.size > 0) return;

    if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
    room.cleanupTimer = setTimeout(() => {
      const currentSockets = this.io.sockets.adapter.rooms.get(username);
      if (currentSockets && currentSockets.size > 0) return;
      this.disconnectTikTok(room, false);
      this.rooms.delete(username);
    }, ROOM_CLEANUP_DELAY_MS);
  }

  hydrateRoom(room, payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.settings) {
      room.settings = mergeSettings(room.settings, payload.settings);
    }
    // Only hydrate queue/nowPlaying if server room is fresh & empty
    if (!room.hydrated && !room.nowPlaying && room.queue.length === 0) {
      if (Array.isArray(payload.queue)) {
        room.queue = payload.queue.slice(0, room.settings.limits.maxQueueTotal);
      }
      if (payload.nowPlaying && payload.nowPlaying.videoId) {
        room.nowPlaying = payload.nowPlaying;
        room.isPlaying = false; // Stay paused until user hits play or new song triggers
      }
      room.hydrated = true;
    }
    this.broadcastState(room);
  }

  updateSettings(room, incoming) {
    room.settings = mergeSettings(room.settings, incoming);
    this.broadcastState(room);
  }

  async connectTikTok(room) {
    if (room.status === 'connecting') {
      return { ok: false, error: 'Sedang mencoba menghubungkan ke TikTok Live...' };
    }

    // Clean up any existing connection first
    this.disconnectTikTok(room, false);

    room.status = 'connecting';
    room.statusMessage = `Mengecek status live @${room.username}...`;
    this.broadcastState(room);

    const { TikTokLiveConnection, WebcastEvent, ControlEvent } = await loadTikTokConnector();

    const connection = new TikTokLiveConnection(room.username, {
      processInitialData: false,
      enableExtendedGiftInfo: false,
      requestPollingIntervalMs: 2000,
    });

    room.tiktok = connection;

    connection.on(WebcastEvent.CHAT, (data) => {
      const text = String(data?.comment || '').trim();
      if (!text) return;
      const userCtx = extractUserContext(room, data);
      this.handleChatMessage(room, userCtx, text);
    });

    connection.on(WebcastEvent.GIFT, (data) => {
      const uid = String(data?.user?.uniqueId || data?.user?.displayId || data?.uniqueId || '').toLowerCase();
      if (uid) {
        room.gifters.add(uid);
      }
    });

    connection.on(WebcastEvent.STREAM_END, () => {
      this.addLog(room, 'warn', `Live @${room.username} telah berakhir.`);
      this.disconnectTikTok(room, true, `Live @${room.username} telah berakhir.`);
    });

    connection.on(ControlEvent.DISCONNECTED, () => {
      if (room.tiktok === connection && room.status === 'connected') {
        room.status = 'offline';
        room.statusMessage = 'Terputus dari TikTok Live.';
        room.tiktok = null;
        this.addLog(room, 'warn', `Koneksi ke @${room.username} terputus.`);
        this.broadcastState(room);
      }
    });

    connection.on(ControlEvent.ERROR, (err) => {
      const msg = String(err?.exception?.message || err?.message || err || '');
      if (!msg.toLowerCase().includes("isn't online")) {
        console.error(`[TikTok Error @${room.username}]`, msg);
      }
    });

    try {
      const state = await connection.connect();
      if (room.tiktok !== connection) {
        // User disconnected while connecting
        try { connection.disconnect(); } catch {}
        return { ok: false, error: 'Koneksi dibatalkan.' };
      }

      room.status = 'connected';
      room.statusMessage = `Terhubung ke Live @${room.username}`;
      room.roomInfo = {
        roomId: state?.roomId || null,
        title: state?.roomInfo?.title || null,
        viewerCount: state?.roomInfo?.user_count ?? null,
      };
      this.addLog(room, 'success', `Berhasil terhubung ke TikTok Live @${room.username}!`);
      this.broadcastState(room);
      return { ok: true, state: room.roomInfo };
    } catch (err) {
      if (room.tiktok === connection) {
        room.tiktok = null;
      }
      try { connection.disconnect(); } catch {}

      const friendlyMessage = formatTikTokError(room.username, err);
      room.status = 'error';
      room.statusMessage = friendlyMessage;
      room.roomInfo = null;
      this.addLog(room, 'error', friendlyMessage);
      this.broadcastState(room);
      return { ok: false, error: friendlyMessage };
    }
  }

  disconnectTikTok(room, broadcast = true, customMessage = 'Terputus dari TikTok Live') {
    if (room.tiktok) {
      const conn = room.tiktok;
      room.tiktok = null;
      try {
        conn.disconnect();
      } catch {}
    }
    room.status = 'offline';
    room.statusMessage = customMessage;
    room.roomInfo = null;
    if (broadcast) {
      this.addLog(room, 'info', customMessage);
      this.broadcastState(room);
    }
  }

  async handleChatMessage(room, userCtx, text) {
    if (!room.settings.enabled) return;

    const trimmed = text.trim();
    const parts = trimmed.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const args = parts.slice(1).join(' ').trim();

    const playCmd = (room.settings.commands.play || '!play').toLowerCase();
    const pauseCmd = (room.settings.commands.pause || '!pause').toLowerCase();
    const skipCmd = (room.settings.commands.skip || '!skip').toLowerCase();
    const cancelCmd = (room.settings.commands.cancel || '!cancel').toLowerCase();

    if (cmd === playCmd) {
      if (!args) {
        // !play tanpa judul = resume player (rules sama seperti !pause / !skip)
        this.handleResumeCommand(room, userCtx);
      } else {
        await this.handlePlayCommand(room, userCtx, args);
      }
    } else if (cmd === pauseCmd) {
      this.handlePauseCommand(room, userCtx);
    } else if (cmd === skipCmd) {
      this.handleSkipCommand(room, userCtx);
    } else if (cmd === cancelCmd) {
      this.handleCancelCommand(room, userCtx);
    }
  }

  handleResumeCommand(room, userCtx) {
    if (!hasPermission(room.settings.permissions.pause, userCtx)) {
      this.addLog(room, 'warn', `@${userCtx.uniqueId} mencoba ${room.settings.commands.play} (resume) tapi tidak punya izin.`);
      return;
    }
    if (!room.nowPlaying && room.queue.length > 0) {
      this.advanceQueue(room);
      this.addLog(room, 'info', `@${userCtx.uniqueId} memulai pemutar lagu.`);
      this.emitToast(room, 'play', `Dilanjutkan oleh @${userCtx.uniqueId}`);
      return;
    }
    if (!room.nowPlaying) {
      this.addLog(room, 'info', `@${userCtx.uniqueId} mengetik ${room.settings.commands.play}, tapi belum ada lagu.`);
      return;
    }
    room.isPlaying = true;
    this.addLog(room, 'info', `@${userCtx.uniqueId} melanjutkan lagu "${room.nowPlaying.title}".`);
    this.emitToast(room, 'play', `Dilanjutkan oleh @${userCtx.uniqueId}`);
    this.broadcastState(room);
    this.io.to(room.username).emit('player-command', { action: 'play' });
  }

  handlePauseCommand(room, userCtx) {
    if (!hasPermission(room.settings.permissions.pause, userCtx)) {
      this.addLog(room, 'warn', `@${userCtx.uniqueId} mencoba ${room.settings.commands.pause} tapi tidak punya izin.`);
      return;
    }
    if (!room.nowPlaying) {
      this.addLog(room, 'info', `@${userCtx.uniqueId} mengetik ${room.settings.commands.pause}, tapi tidak ada lagu yang diputar.`);
      return;
    }
    room.isPlaying = false;
    this.addLog(room, 'info', `@${userCtx.uniqueId} menjeda lagu "${room.nowPlaying.title}".`);
    this.emitToast(room, 'pause', `Dijeda oleh @${userCtx.uniqueId}`);
    this.broadcastState(room);
    this.io.to(room.username).emit('player-command', { action: 'pause' });
  }

  async handlePlayCommand(room, userCtx, query) {
    if (!hasPermission(room.settings.permissions.play, userCtx)) {
      this.addLog(room, 'warn', `@${userCtx.uniqueId} tidak punya izin untuk ${room.settings.commands.play}.`);
      return;
    }

    if (!query) {
      this.addLog(room, 'warn', `@${userCtx.uniqueId} mengetik ${room.settings.commands.play} tanpa judul/link.`);
      return;
    }

    const { maxQueueTotal, maxQueuePerUser, maxDurationSeconds } = room.settings.limits;

    if (room.queue.length >= maxQueueTotal) {
      this.addLog(room, 'warn', `Antrean penuh (${maxQueueTotal}). Request @${userCtx.uniqueId} ditolak.`);
      this.emitToast(room, 'warn', `Antrean penuh! Request @${userCtx.uniqueId} ditolak.`);
      return;
    }

    // Host & Moderator bypass per-user queue limit
    if (!userCtx.isHost && !userCtx.isModerator) {
      const userCount = room.queue.filter((item) => item.requester === userCtx.uniqueId).length;
      if (userCount >= maxQueuePerUser) {
        this.addLog(
          room,
          'warn',
          `@${userCtx.uniqueId} sudah mencapai batas antrean per user (${maxQueuePerUser}).`
        );
        return;
      }
    }

    try {
      const track = await resolveYouTubeTrack(query);

      if (track.durationSeconds > 0 && track.durationSeconds > maxDurationSeconds && !userCtx.isHost) {
        this.addLog(
          room,
          'warn',
          `"${track.title}" (${track.durationText}) melebihi batas durasi maksimal (${formatDuration(maxDurationSeconds)}).`
        );
        this.emitToast(room, 'warn', `Lagu terlalu panjang (maks ${formatDuration(maxDurationSeconds)})`);
        return;
      }

      const songItem = {
        id: crypto.randomBytes(5).toString('hex'),
        ...track,
        requester: userCtx.uniqueId,
        requesterNickname: userCtx.nickname || userCtx.uniqueId,
        requestedAt: Date.now(),
      };

      if (!room.nowPlaying) {
        room.nowPlaying = songItem;
        room.isPlaying = true;
        room.playbackTime = 0;
        room.playbackDuration = songItem.durationSeconds || 0;
        this.addLog(room, 'success', `Memutar "${songItem.title}" (request @${songItem.requester})`);
        this.emitToast(room, 'play', `Memutar: ${songItem.title} — @${songItem.requester}`);
      } else {
        room.queue.push(songItem);
        this.addLog(
          room,
          'info',
          `Ditambahkan ke antrean #${room.queue.length}: "${songItem.title}" (@${songItem.requester})`
        );
        this.emitToast(room, 'queue', `+Antrean #${room.queue.length}: ${songItem.title} — @${songItem.requester}`);
      }

      this.broadcastState(room);
    } catch (err) {
      this.addLog(room, 'error', `Gagal !play "${query}" (@${userCtx.uniqueId}): ${err.message}`);
    }
  }

  handleSkipCommand(room, userCtx) {
    if (!hasPermission(room.settings.permissions.skip, userCtx)) {
      this.addLog(room, 'warn', `@${userCtx.uniqueId} mencoba ${room.settings.commands.skip} tapi tidak punya izin.`);
      return;
    }

    if (!room.nowPlaying) {
      this.addLog(room, 'info', `@${userCtx.uniqueId} mengetik ${room.settings.commands.skip}, tapi tidak ada lagu yang diputar.`);
      return;
    }

    const skippedTitle = room.nowPlaying.title;
    this.advanceQueue(room);
    this.addLog(room, 'info', `@${userCtx.uniqueId} skip lagu "${skippedTitle}".`);
    this.emitToast(room, 'skip', `Di-skip oleh @${userCtx.uniqueId}`);
  }

  handleCancelCommand(room, userCtx) {
    const perm = room.settings.permissions.cancel;
    const canCancelAny = hasPermission(perm, userCtx);
    const canCancelSelf = Boolean(perm?.selfOnly);

    if (!canCancelAny && !canCancelSelf) {
      this.addLog(room, 'warn', `@${userCtx.uniqueId} tidak punya izin untuk ${room.settings.commands.cancel}.`);
      return;
    }

    // Find the last song in queue by this user (or last song overall if mod/host has none of their own)
    let idx = -1;
    for (let i = room.queue.length - 1; i >= 0; i--) {
      if (room.queue[i].requester === userCtx.uniqueId) {
        idx = i;
        break;
      }
    }

    if (idx === -1 && canCancelAny && room.queue.length > 0) {
      idx = room.queue.length - 1;
    }

    if (idx !== -1) {
      const [removed] = room.queue.splice(idx, 1);
      this.addLog(room, 'info', `@${userCtx.uniqueId} membatalkan "${removed.title}" dari antrean.`);
      this.emitToast(room, 'cancel', `Dibatalkan: ${removed.title}`);
      this.broadcastState(room);
      return;
    }

    // If not in queue, check if currently playing song belongs to this user
    if (room.nowPlaying && room.nowPlaying.requester === userCtx.uniqueId) {
      const title = room.nowPlaying.title;
      this.advanceQueue(room);
      this.addLog(room, 'info', `@${userCtx.uniqueId} membatalkan lagunya yang sedang diputar ("${title}").`);
      this.emitToast(room, 'cancel', `Dibatalkan oleh @${userCtx.uniqueId}`);
      return;
    }

    this.addLog(room, 'info', `@${userCtx.uniqueId} mengetik ${room.settings.commands.cancel}, tapi tidak ada lagu yang bisa dibatalkan.`);
  }

  advanceQueue(room) {
    if (room.queue.length > 0) {
      room.nowPlaying = room.queue.shift();
      room.isPlaying = true;
      room.playbackTime = 0;
      room.playbackDuration = room.nowPlaying.durationSeconds || 0;
    } else {
      room.nowPlaying = null;
      room.isPlaying = false;
      room.playbackTime = 0;
      room.playbackDuration = 0;
    }
    this.broadcastState(room);
  }

  handlePlayerControl(room, action, value) {
    switch (action) {
      case 'play':
        if (room.nowPlaying) {
          room.isPlaying = true;
          this.broadcastState(room);
          this.io.to(room.username).emit('player-command', { action: 'play' });
        } else if (room.queue.length > 0) {
          this.advanceQueue(room);
        }
        break;
      case 'pause':
        room.isPlaying = false;
        this.broadcastState(room);
        this.io.to(room.username).emit('player-command', { action: 'pause' });
        break;
      case 'skip':
        if (room.nowPlaying) {
          this.addLog(room, 'info', `Streamer skip "${room.nowPlaying.title}".`);
          this.advanceQueue(room);
        }
        break;
      case 'seek': {
        const targetSec = Math.max(0, Number(value) || 0);
        room.playbackTime = targetSec;
        this.io.to(room.username).emit('player-command', {
          action: 'seek',
          value: targetSec,
        });
        this.io.to(room.username).emit('player-progress', {
          currentTime: targetSec,
          duration: room.playbackDuration || room.nowPlaying?.durationSeconds || 0,
          isPlaying: room.isPlaying,
          videoId: room.nowPlaying?.videoId || null,
        });
        break;
      }
      case 'volume':
        room.settings.player.volume = clampInt(value, 0, 100, 50);
        this.broadcastState(room);
        this.io.to(room.username).emit('player-command', {
          action: 'volume',
          value: room.settings.player.volume,
        });
        break;
      default:
        break;
    }
  }

  updatePlaybackProgress(room, { currentTime, duration, isPlaying, videoId } = {}) {
    if (!room.nowPlaying) return;
    if (videoId && room.nowPlaying.videoId !== videoId) return;
    const ct = Math.max(0, Number(currentTime) || 0);
    const dur = Math.max(0, Number(duration) || room.nowPlaying.durationSeconds || 0);
    room.playbackTime = ct;
    if (dur > 0) room.playbackDuration = dur;
    this.io.to(room.username).emit('player-progress', {
      currentTime: ct,
      duration: room.playbackDuration,
      isPlaying: typeof isPlaying === 'boolean' ? isPlaying : room.isPlaying,
      videoId: room.nowPlaying.videoId,
    });
  }

  refreshOverlayCount(username) {
    const room = this.rooms.get(username);
    if (!room) return;
    const socketsInRoom = this.io.sockets.adapter.rooms.get(username);
    let count = 0;
    if (socketsInRoom) {
      for (const sid of socketsInRoom) {
        const s = this.io.sockets.sockets.get(sid);
        if (s?.data?.clientType === 'overlay') count++;
      }
    }
    if (room.overlayCount !== count) {
      room.overlayCount = count;
      this.broadcastState(room);
    }
  }

  removeFromQueue(room, songId) {
    const idx = room.queue.findIndex((item) => item.id === songId);
    if (idx !== -1) {
      const [removed] = room.queue.splice(idx, 1);
      this.addLog(room, 'info', `Streamer menghapus "${removed.title}" dari antrean.`);
      this.broadcastState(room);
    }
  }

  clearQueue(room) {
    room.queue = [];
    this.addLog(room, 'info', 'Antrean lagu dibersihkan.');
    this.broadcastState(room);
  }

  handleSongEnded(room, endedVideoId) {
    if (!room.nowPlaying) return;
    if (endedVideoId && room.nowPlaying.videoId !== endedVideoId) return;
    this.advanceQueue(room);
  }
}

module.exports = {
  RoomManager,
  normalizeUsername,
  isValidUsername,
  createDefaultSettings,
};
