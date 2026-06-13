// ============================================================
//  NDYTV — Serveur d'audiences live (Twitch + YouTube + start.gg)
//  Node.js + Express. Aucune clé en dur : tout via variables d'env.
//  Déploie-le sur Render / Railway / Cowork, colle tes clés, c'est tout.
// ============================================================
//
//  Variables d'environnement à définir sur l'hébergeur :
//    TWITCH_CLIENT_ID       (obligatoire)
//    TWITCH_CLIENT_SECRET   (obligatoire)
//    STARTGG_TOKEN          (obligatoire — auto-découverte des chaînes)
//    YOUTUBE_API_KEY        (optionnel — pour les lives YouTube)
//    PORT                   (fourni par l'hébergeur, sinon 3000)
//
//  Endpoint exposé :
//    GET /api/audience/:eventId      (eventId = id start.gg de l'event)
//      -> { now, peak, hours, sources[], updatedAt }
// ============================================================

const express = require('express');
const app = express();

const {
  TWITCH_CLIENT_ID,
  TWITCH_CLIENT_SECRET,
  STARTGG_TOKEN,
  YOUTUBE_API_KEY,
  PORT = 3000,
} = process.env;

// CORS : autorise ton site à lire ce serveur
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  next();
});

// ---- petit cache mémoire (clé -> {data, exp}) ----
const cache = new Map();
const getCache = (k) => { const v = cache.get(k); return v && v.exp > Date.now() ? v.data : null; };
const setCache = (k, data, ttlMs) => cache.set(k, { data, exp: Date.now() + ttlMs });

// ---- suivi du pic + heures vues (en mémoire ; remets une vraie DB en prod) ----
const stats = new Map(); // eventId -> { peak, hours, last }

// ============================================================
//  TWITCH — App Access Token (client_credentials), auto-renouvelé
// ============================================================
let twitchToken = null;
let twitchTokenExp = 0;
async function getTwitchToken() {
  if (twitchToken && twitchTokenExp > Date.now() + 60000) return twitchToken;
  const r = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: TWITCH_CLIENT_ID,
      client_secret: TWITCH_CLIENT_SECRET,
      grant_type: 'client_credentials',
    }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error('Twitch token: ' + JSON.stringify(j));
  twitchToken = j.access_token;
  twitchTokenExp = Date.now() + (j.expires_in || 3600) * 1000;
  return twitchToken;
}

// spectateurs live d'une chaîne Twitch (0 si pas en live)
async function twitchViewers(channel) {
  try {
    const token = await getTwitchToken();
    const r = await fetch('https://api.twitch.tv/helix/streams?user_login=' + encodeURIComponent(channel), {
      headers: { 'Client-Id': TWITCH_CLIENT_ID, 'Authorization': 'Bearer ' + token },
    });
    const j = await r.json();
    const s = j.data && j.data[0];
    return s ? (s.viewer_count || 0) : 0;
  } catch (e) { console.warn('twitch', channel, e.message); return 0; }
}

// ============================================================
//  YOUTUBE — spectateurs live d'une chaîne (optionnel)
// ============================================================
async function youtubeViewers(channelId) {
  if (!YOUTUBE_API_KEY) return 0;
  try {
    // 1) trouver le live en cours (search coûte cher -> cache 5 min)
    let videoId = getCache('yt-vid-' + channelId);
    if (!videoId) {
      const s = await fetch(`https://www.googleapis.com/youtube/v3/search?part=id&channelId=${channelId}&eventType=live&type=video&key=${YOUTUBE_API_KEY}`);
      const sj = await s.json();
      videoId = sj.items && sj.items[0] && sj.items[0].id && sj.items[0].id.videoId;
      if (videoId) setCache('yt-vid-' + channelId, videoId, 5 * 60000);
    }
    if (!videoId) return 0;
    // 2) spectateurs concurrents (cheap -> rafraîchi souvent)
    const v = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails&id=${videoId}&key=${YOUTUBE_API_KEY}`);
    const vj = await v.json();
    const d = vj.items && vj.items[0] && vj.items[0].liveStreamingDetails;
    return d && d.concurrentViewers ? parseInt(d.concurrentViewers, 10) : 0;
  } catch (e) { console.warn('youtube', channelId, e.message); return 0; }
}

// ============================================================
//  START.GG — auto-découverte des chaînes qui streament l'event
// ============================================================
async function startggStreams(eventId) {
  const cached = getCache('sgg-streams-' + eventId);
  if (cached) return cached;
  try {
    const q = `query($id:ID!){ event(id:$id){ tournament{ streams{ streamSource streamName } } } }`;
    const r = await fetch('https://api.start.gg/gql/alpha', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + STARTGG_TOKEN },
      body: JSON.stringify({ query: q, variables: { id: eventId } }),
    });
    const j = await r.json();
    const raw = (j.data && j.data.event && j.data.event.tournament && j.data.event.tournament.streams) || [];
    const streams = raw.map((s) => ({ platform: (s.streamSource || '').toUpperCase(), channel: s.streamName }))
      .filter((s) => s.channel);
    setCache('sgg-streams-' + eventId, streams, 10 * 60000); // 10 min
    return streams;
  } catch (e) { console.warn('startgg streams', e.message); return []; }
}

// ============================================================
//  ENDPOINT : /api/audience/:eventId
// ============================================================
app.get('/api/audience/:eventId', async (req, res) => {
  const eventId = String(req.params.eventId).replace(/^sgg-/, '');
  const cached = getCache('aud-' + eventId);
  if (cached) return res.json(cached);

  const streams = await startggStreams(eventId);
  const sources = [];
  for (const s of streams) {
    let viewers = 0;
    if (s.platform === 'TWITCH') viewers = await twitchViewers(s.channel);
    else if (s.platform === 'YOUTUBE') viewers = await youtubeViewers(s.channel);
    sources.push({ platform: s.platform.toLowerCase(), channel: s.channel, viewers });
  }
  const now = sources.reduce((a, s) => a + s.viewers, 0);

  // pic + heures vues (cumul simple : viewers * (intervalle / 3600))
  const st = stats.get(eventId) || { peak: 0, hours: 0, last: Date.now() };
  st.peak = Math.max(st.peak, now);
  const dt = (Date.now() - st.last) / 1000;
  st.hours += (now * dt) / 3600;
  st.last = Date.now();
  stats.set(eventId, st);

  const out = {
    now,
    peak: st.peak,
    hours: Math.round(st.hours),
    sources,
    updatedAt: new Date().toISOString(),
  };
  setCache('aud-' + eventId, out, 30000); // 30 s
  res.json(out);
});

app.get('/', (_req, res) => res.send('NDYTV audience server OK'));
app.listen(PORT, () => console.log('NDYTV audience server on :' + PORT));
