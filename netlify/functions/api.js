// AsmatTok server — Netlify function + Upstash Redis (permanent), memory fallback.
global.__db = global.__db || { posts: [], likes: {}, comments: {}, videos: {}, users: {}, messages: [] };
const crypto = require('crypto');
const hash = x => crypto.createHash('sha256').update(String(x)).digest('hex');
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
  mem.posts=db.posts; mem.likes=db.likes; mem.comments=db.comments; mem.users=db.users||{}; mem.messages=db.messages||[];
  if (!U || !T) return;
  try { await redis(['SET', 'asmat_db',
    JSON.stringify({ posts: db.posts, likes: db.likes, comments: db.comments, users: db.users||{}, messages: db.messages||[] })]); } catch (e) {}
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

  // ---- AsmatChat ----
  if (path.startsWith('/api/chat/')) {
    db.users = db.users || {}; db.messages = db.messages || [];
    const body = event.httpMethod === 'POST' ? JSON.parse(event.body || '{}') : {};
    if (path === '/api/chat/register' && event.httpMethod === 'POST') {
      const u = String(body.username||'').toLowerCase().trim();
      if (!/^[a-z0-9_.]{3,20}$/.test(u)) return J(400, { error: 'Username 3-20 letters/numbers rakho' });
      if (!body.password || String(body.password).length < 4) return J(400, { error: 'Password kam az kam 4 harf' });
      if (db.users[u]) return J(400, { error: 'Ye username pehle se hai, login karo' });
      db.users[u] = { name: body.name || u, pass: hash(body.password), time: Date.now(), seen: Date.now() };
      await save(db);
      return J(200, { ok: true, username: u, name: db.users[u].name });
    }
    if (path === '/api/chat/login' && event.httpMethod === 'POST') {
      const u = String(body.username||'').toLowerCase().trim();
      if (!db.users[u] || db.users[u].pass !== hash(body.password||''))
        return J(401, { error: 'Username ya password ghalat hai' });
      db.users[u].seen = Date.now(); await save(db);
      return J(200, { ok: true, username: u, name: db.users[u].name });
    }
    if (path === '/api/chat/users' && event.httpMethod === 'GET') {
      const me = q.me || '';
      return J(200, Object.keys(db.users).filter(u => u !== me)
        .map(u => ({ username: u, name: db.users[u].name, seen: db.users[u].seen })));
    }
    if (path === '/api/chat/send' && event.httpMethod === 'POST') {
      const from = String(body.from||'').toLowerCase(), to = String(body.to||'').toLowerCase();
      if (!db.users[from] || !db.users[to] || !body.text) return J(400, { error: 'Message nahi gaya' });
      const m = { id: Date.now().toString(36)+Math.random().toString(36).slice(2,6),
                  from, to, text: String(body.text).slice(0,2000), time: Date.now() };
      db.messages.push(m); if (db.messages.length > 5000) db.messages = db.messages.slice(-5000);
      db.users[from].seen = Date.now(); await save(db);
      return J(200, m);
    }
    if (path === '/api/chat/messages' && event.httpMethod === 'GET') {
      const me = q.me || '', other = q.other || '';
      return J(200, db.messages.filter(m =>
        (m.from===me && m.to===other) || (m.from===other && m.to===me)).slice(-200));
    }
    if (path === '/api/chat/inbox' && event.httpMethod === 'GET') {
      const me = q.me || ''; const last = {};
      for (const m of db.messages) {
        const other = m.from===me ? m.to : (m.to===me ? m.from : null);
        if (other) last[other] = m;
      }
      return J(200, Object.keys(last).map(u => ({ username: u,
        name: (db.users[u]||{}).name || u, last: last[u].text, time: last[u].time,
        mine: last[u].from===me })).sort((a,b)=>b.time-a.time));
    }
  }
  if (path.startsWith('/videos/')) {
    const id = path.split('/').pop().replace('.mp4', '');
    if (!mem.videos[id]) return { statusCode: 404, body: 'not found' };
    return { statusCode: 200, isBase64Encoded: true,
      headers: { 'Content-Type': 'video/mp4', 'Access-Control-Allow-Origin': '*' },
      body: mem.videos[id] };
  }
  return J(404, { error: 'not found' });
};
