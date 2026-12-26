// Polyfill global File for Node 18 compatibility (needed by undici)
if (typeof globalThis.File === 'undefined') {
  const { File } = require('node:buffer');
  if (File) globalThis.File = File;
}

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { RoomManager, normalizeUsername, isValidUsername } = require('./lib/roomManager');

const PORT = process.env.PORT || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  pingInterval: 25000,
  pingTimeout: 20000,
});

const roomManager = new RoomManager(io);

app.use(express.json());
app.use(
  express.static(path.join(__dirname, 'public'), {
    etag: false,
    maxAge: 0,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    },
  })
);

// Disable caching on HTML routes so OBS Browser Source always gets fresh UI
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  next();
});

// Health check for Hostless / Render / Koyeb
app.get('/health', (_req, res) => {
  const mem = process.memoryUsage();
  res.json({
    ok: true,
    rooms: roomManager.rooms.size,
    memoryMB: Math.round(mem.rss / 1024 / 1024),
    uptimeSeconds: Math.round(process.uptime()),
  });
});

// Landing page: input TikTok username
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// OBS Overlay route: /@username/overlay
app.get('/@:username/overlay', (req, res) => {
  const username = normalizeUsername(req.params.username);
  if (!isValidUsername(username)) {
    return res.redirect('/');
  }
  res.sendFile(path.join(__dirname, 'public', 'overlay.html'));
});

// Dashboard route: /@username
app.get('/@:username', (req, res) => {
  const username = normalizeUsername(req.params.username);
  if (!isValidUsername(username)) {
    return res.redirect('/');
  }
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

// Socket.IO per-username room isolation
io.on('connection', (socket) => {
  let activeUsername = null;

  socket.on('join-room', ({ username, clientType } = {}, ack) => {
    try {
      const normalized = normalizeUsername(username);
      if (!isValidUsername(normalized)) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Username TikTok tidak valid.' });
        return;
      }

      if (activeUsername && activeUsername !== normalized) {
        socket.leave(activeUsername);
        roomManager.refreshOverlayCount(activeUsername);
        roomManager.scheduleCleanupIfEmpty(activeUsername);
      }

      activeUsername = normalized;
      socket.join(normalized);
      socket.data.clientType = clientType || 'dashboard';

      const room = roomManager.getOrCreateRoom(normalized);
      roomManager.refreshOverlayCount(normalized);
      if (typeof ack === 'function') {
        ack({ ok: true, state: roomManager.getPublicState(room) });
      } else {
        socket.emit('room-state', roomManager.getPublicState(room));
      }
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
    }
  });

  socket.on('hydrate-state', (payload) => {
    if (!activeUsername) return;
    const room = roomManager.getOrCreateRoom(activeUsername);
    roomManager.hydrateRoom(room, payload);
  });

  socket.on('tiktok-connect', async (_payload, ack) => {
    if (!activeUsername) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Belum masuk room.' });
      return;
    }
    const room = roomManager.getOrCreateRoom(activeUsername);
    const result = await roomManager.connectTikTok(room);
    if (typeof ack === 'function') ack(result);
  });

  socket.on('tiktok-disconnect', (_payload, ack) => {
    if (!activeUsername) return;
    const room = roomManager.getOrCreateRoom(activeUsername);
    roomManager.disconnectTikTok(room, true, 'Koneksi TikTok diputus oleh streamer.');
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('update-settings', (incoming) => {
    if (!activeUsername) return;
    const room = roomManager.getOrCreateRoom(activeUsername);
    roomManager.updateSettings(room, incoming);
  });

  socket.on('player-control', ({ action, value } = {}) => {
    if (!activeUsername) return;
    const room = roomManager.getOrCreateRoom(activeUsername);
    roomManager.handlePlayerControl(room, action, value);
  });

  socket.on('queue-remove', ({ id } = {}) => {
    if (!activeUsername || !id) return;
    const room = roomManager.getOrCreateRoom(activeUsername);
    roomManager.removeFromQueue(room, id);
  });

  socket.on('queue-clear', () => {
    if (!activeUsername) return;
    const room = roomManager.getOrCreateRoom(activeUsername);
    roomManager.clearQueue(room);
  });

  socket.on('song-ended', ({ videoId } = {}) => {
    if (!activeUsername) return;
    const room = roomManager.getOrCreateRoom(activeUsername);
    roomManager.handleSongEnded(room, videoId);
  });

  socket.on('player-progress', (payload) => {
    if (!activeUsername) return;
    const room = roomManager.getOrCreateRoom(activeUsername);
    roomManager.updatePlaybackProgress(room, payload);
  });

  socket.on('manual-add', async ({ query } = {}, ack) => {
    if (!activeUsername) return;
    const room = roomManager.getOrCreateRoom(activeUsername);
    const hostCtx = {
      uniqueId: room.username,
      nickname: room.username,
      isHost: true,
      isModerator: true,
      isSubscriber: true,
      isGifter: true,
      isFollower: true,
    };
    await roomManager.handlePlayCommand(room, hostCtx, query);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('test-command', async ({ username, role, text } = {}, ack) => {
    if (!activeUsername || !text) return;
    const room = roomManager.getOrCreateRoom(activeUsername);
    const simUser = normalizeUsername(username || 'viewer_test') || 'viewer_test';
    const userCtx = {
      uniqueId: simUser,
      nickname: simUser,
      isHost: role === 'host',
      isModerator: role === 'moderator' || role === 'host',
      isSubscriber: role === 'subscriber',
      isGifter: role === 'gifter',
      isFollower: role === 'follower' || role === 'subscriber' || role === 'gifter',
    };
    await roomManager.handleChatMessage(room, userCtx, text);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('disconnect', () => {
    if (activeUsername) {
      roomManager.refreshOverlayCount(activeUsername);
      roomManager.scheduleCleanupIfEmpty(activeUsername);
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[TikTok YT Player] Server running on http://0.0.0.0:${PORT}`);
});
