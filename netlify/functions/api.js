// AsmatTok server — Netlify function + Upstash Redis (permanent), memory fallback.
global.__db = global.__db || { posts: [], likes: {}, comments: {}, videos: {} };
const mem = global.__db;
const U = process.env.UPSTASH_REDIS_REST_URL, T = process.env.UPSTASH_REDIS_REST_TOKEN;
async function redis(cmd) {
  const r = await fetch(U, { method: 'POST',
    headers: { Authorization: 'Bearer ' + T, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd) });
  const j = await r.json(); return j.result;
}
async function load() {
  if (!U || !T) return mem;
  try {
    const raw = await redis(['GET', 'asmat_db']);
    if (raw) { const d = JSON.parse(raw); d.videos = mem.videos; return d; }
  } catch (e) {}
  return mem;
}
async function save(db) {
  mem.posts = db.posts; mem.likes = db.likes; mem.comments = db.comments;
  if (!U || !T) return;
  try { await redis(['SET', 'asmat_db',
    JSON.stringify({ posts: db.posts, likes: db.likes, comments: db.comments })]); } catch (e) {}
}
const J = (code, obj) => ({ statusCode: code,
  headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*',
             'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' },
  body: JSON.stringify(obj) });
exports.handler = async (event) => {
  const path = event.path.replace('/.netlify/functions/api', '') || '/';
  const q = event.queryStringParameters || {};
  if (event.httpMethod === 'OPTIONS') return J(200, { ok: true });
  if (path === '/api/health') return J(200, { ok: true, app: 'AsmatTok', db: !!(U && T) });
  const db = await load();
  if (path === '/api/posts' && event.httpMethod === 'GET') return J(200, db.posts.slice().reverse());
  if (path === '/api/upload' && event.httpMethod === 'POST') {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    mem.videos[id] = event.isBase64Encoded ? event.body : Buffer.from(event.body || '').toString('base64');
    const post = { id, caption: q.caption || '', videoUrl: '/videos/' + id + '.mp4', time: Date.now() };
    db.posts.push(post); await save(db);
    return J(200, post);
  }
  if (path === '/api/like' && event.httpMethod === 'POST') {
    const b = JSON.parse(event.body || '{}');
    db.likes[b.video] = Math.max(0, (db.likes[b.video] || 0) + (b.liked ? 1 : -1));
    await save(db);
    return J(200, { ok: true, count: db.likes[b.video] });
  }
  if (path === '/api/comment' && event.httpMethod === 'POST') {
    const b = JSON.parse(event.body || '{}');
    (db.comments[b.video] = db.comments[b.video] || [])
      .push({ user: b.user || 'asmat', text: b.text || '', time: Date.now() });
    await save(db);
    return J(200, { ok: true, comments: db.comments[b.video] });
  }
  if (path === '/api/comments' && event.httpMethod === 'GET')
    return J(200, db.comments[q.video] || []);
  if (path.startsWith('/videos/')) {
    const id = path.split('/').pop().replace('.mp4', '');
    if (!mem.videos[id]) return { statusCode: 404, body: 'not found' };
    return { statusCode: 200, isBase64Encoded: true,
      headers: { 'Content-Type': 'video/mp4', 'Access-Control-Allow-Origin': '*' },
      body: mem.videos[id] };
  }
  return J(404, { error: 'not found' });
};
