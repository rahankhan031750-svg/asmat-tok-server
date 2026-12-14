// AsmatTok server — Vercel serverless version (in-memory).
global.__db = global.__db || { posts: [], likes: {}, comments: {}, videos: {} };
const db = global.__db;
function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.end(JSON.stringify(obj));
}
function readRaw(req) {
  return new Promise(resolve => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}
module.exports = async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') return send(res, 200, { ok: true });
  if (url.pathname === '/api/health') return send(res, 200, { ok: true, app: 'AsmatTok' });
  if (url.pathname === '/api/posts' && req.method === 'GET')
    return send(res, 200, db.posts.slice().reverse());
  if (url.pathname === '/api/upload' && req.method === 'POST') {
    const buf = await readRaw(req);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    db.videos[id] = buf.toString('base64');
    const post = { id, caption: url.searchParams.get('caption') || '',
                   videoUrl: '/videos/' + id + '.mp4', time: Date.now() };
    db.posts.push(post);
    return send(res, 200, post);
  }
  if (url.pathname === '/api/like' && req.method === 'POST') {
    const b = JSON.parse((await readRaw(req)).toString() || '{}');
    db.likes[b.video] = Math.max(0, (db.likes[b.video] || 0) + (b.liked ? 1 : -1));
    return send(res, 200, { ok: true, count: db.likes[b.video] });
  }
  if (url.pathname === '/api/comment' && req.method === 'POST') {
    const b = JSON.parse((await readRaw(req)).toString() || '{}');
    (db.comments[b.video] = db.comments[b.video] || [])
      .push({ user: b.user || 'asmat', text: b.text || '', time: Date.now() });
    return send(res, 200, { ok: true, comments: db.comments[b.video] });
  }
  if (url.pathname === '/api/comments' && req.method === 'GET')
    return send(res, 200, db.comments[url.searchParams.get('video')] || []);
  if (url.pathname.startsWith('/videos/')) {
    const id = url.pathname.split('/').pop().replace('.mp4', '');
    if (!db.videos[id]) { res.statusCode = 404; return res.end('not found'); }
    const buf = Buffer.from(db.videos[id], 'base64');
    res.statusCode = 200;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', buf.length);
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end(buf);
  }
  send(res, 404, { error: 'not found' });
};
