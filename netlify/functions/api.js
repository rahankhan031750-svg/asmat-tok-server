// AsmatTok server — Netlify function version (in-memory).
global.__db = global.__db || { posts: [], likes: {}, comments: {}, videos: {} };
const db = global.__db;
const J = (code, obj) => ({ statusCode: code,
  headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*',
             'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' },
  body: JSON.stringify(obj) });
exports.handler = async (event) => {
  const path = event.path.replace('/.netlify/functions/api', '') || '/';
  const q = event.queryStringParameters || {};
  if (event.httpMethod === 'OPTIONS') return J(200, { ok: true });
  if (path === '/api/health') return J(200, { ok: true, app: 'AsmatTok' });
  if (path === '/api/posts' && event.httpMethod === 'GET') return J(200, db.posts.slice().reverse());
  if (path === '/api/upload' && event.httpMethod === 'POST') {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    db.videos[id] = event.isBase64Encoded ? event.body : Buffer.from(event.body || '').toString('base64');
    const post = { id, caption: q.caption || '', videoUrl: '/videos/' + id + '.mp4', time: Date.now() };
    db.posts.push(post);
    return J(200, post);
  }
  if (path === '/api/like' && event.httpMethod === 'POST') {
    const b = JSON.parse(event.body || '{}');
    db.likes[b.video] = Math.max(0, (db.likes[b.video] || 0) + (b.liked ? 1 : -1));
    return J(200, { ok: true, count: db.likes[b.video] });
  }
  if (path === '/api/comment' && event.httpMethod === 'POST') {
    const b = JSON.parse(event.body || '{}');
    (db.comments[b.video] = db.comments[b.video] || [])
      .push({ user: b.user || 'asmat', text: b.text || '', time: Date.now() });
    return J(200, { ok: true, comments: db.comments[b.video] });
  }
  if (path === '/api/comments' && event.httpMethod === 'GET')
    return J(200, db.comments[q.video] || []);
  if (path.startsWith('/videos/')) {
    const id = path.split('/').pop().replace('.mp4', '');
    if (!db.videos[id]) return { statusCode: 404, body: 'not found' };
    return { statusCode: 200, isBase64Encoded: true,
      headers: { 'Content-Type': 'video/mp4', 'Access-Control-Allow-Origin': '*' },
      body: db.videos[id] };
  }
  return J(404, { error: 'not found' });
};
