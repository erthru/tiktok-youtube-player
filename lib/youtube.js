const ytSearch = require('yt-search');

const CACHE_MAX = 100;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const cache = new Map();

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  // Refresh LRU order
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

function setCached(key, value) {
  if (cache.size >= CACHE_MAX) {
    const oldestKey = cache.keys().next().value;
    cache.delete(oldestKey);
  }
  cache.set(key, { value, ts: Date.now() });
}

function extractYouTubeId(input) {
  if (!input) return null;
  const trimmed = input.trim();

  // Direct 11-char video ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  // Standard YouTube URLs (watch, youtu.be, shorts, embed, music.youtube.com)
  const patterns = [
    /(?:youtube\.com\/watch\?.*v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/|youtube\.com\/live\/)([a-zA-Z0-9_-]{11})/,
  ];

  for (const regex of patterns) {
    const match = trimmed.match(regex);
    if (match && match[1]) return match[1];
  }

  return null;
}

function formatDuration(seconds) {
  const sec = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

async function resolveYouTubeTrack(query) {
  const cleaned = String(query || '').trim();
  if (!cleaned) {
    throw new Error('Judul lagu atau link YouTube tidak boleh kosong.');
  }

  const cacheKey = cleaned.toLowerCase();
  const cached = getCached(cacheKey);
  if (cached) return { ...cached };

  const videoId = extractYouTubeId(cleaned);

  if (videoId) {
    try {
      const info = await ytSearch({ videoId });
      if (!info || !info.videoId) {
        throw new Error('Video YouTube tidak ditemukan.');
      }
      const track = {
        videoId: info.videoId,
        title: info.title || 'Unknown Title',
        author: info.author?.name || 'YouTube',
        durationSeconds: Number(info.seconds) || 0,
        durationText: info.timestamp || formatDuration(info.seconds),
        thumbnail: info.thumbnail || `https://i.ytimg.com/vi/${info.videoId}/hqdefault.jpg`,
        url: info.url || `https://www.youtube.com/watch?v=${info.videoId}`,
      };
      setCached(cacheKey, track);
      return { ...track };
    } catch (err) {
      throw new Error('Gagal mengambil info video YouTube. Pastikan link valid dan tidak private.');
    }
  }

  const result = await ytSearch(cleaned);
  const video = result?.videos?.[0];
  if (!video || !video.videoId) {
    throw new Error(`Lagu "${cleaned}" tidak ditemukan di YouTube.`);
  }

  const track = {
    videoId: video.videoId,
    title: video.title || 'Unknown Title',
    author: video.author?.name || 'YouTube',
    durationSeconds: Number(video.seconds) || 0,
    durationText: video.timestamp || formatDuration(video.seconds),
    thumbnail: video.thumbnail || `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`,
    url: video.url || `https://www.youtube.com/watch?v=${video.videoId}`,
  };

  setCached(cacheKey, track);
  return { ...track };
}

module.exports = {
  extractYouTubeId,
  formatDuration,
  resolveYouTubeTrack,
};
