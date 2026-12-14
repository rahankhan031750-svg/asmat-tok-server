// AsmatTok server — zero dependencies, Node.js only.
// Posts, likes, comments aur video uploads online save karta hai.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DB = path.join(__dirname, 'db.json');
const VIDEOS = path.join(__dirname, 'videos');
fs.mkdirSync(VIDEOS, { recursive: true });

let db = { posts: [], likes: {}, comments: {} };
try { db = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch (e) {}
function save() { fs.writeFileSync(DB, JSON.stringify(db)); }

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
  });
  res.end(body);
}
function readBody(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', c => data += c);
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') return send(res, 200, { ok: true });

  if (url.pathname === '/api/health') return send(res, 200, { ok: true, app: 'AsmatTok' });
  if (url.pathname === '/api/posts' && req.method === 'GET')
    return send(res, 200, db.posts.slice().reverse());

  if (url.pathname === '/api/upload' && req.method === 'POST') {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const file = id + '.mp4';
    const out = fs.createWriteStream(path.join(VIDEOS, file));
    req.pipe(out);
    out.on('finish', () => {
      const post = { id, caption: url.searchParams.get('caption') || '',
                     videoUrl: '/videos/' + file, time: Date.now() };
      db.posts.push(post); save();
      send(res, 200, post);
    });
    out.on('error', () => send(res, 500, { error: 'upload failed' }));
    return;
  }

  if (url.pathname === '/api/like' && req.method === 'POST') {
    const b = await readBody(req);
    db.likes[b.video] = Math.max(0, (db.likes[b.video] || 0) + (b.liked ? 1 : -1));
    save();
    return send(res, 200, { ok: true, count: db.likes[b.video] });
  }
  if (url.pathname === '/api/comment' && req.method === 'POST') {
    const b = await readBody(req);
    (db.comments[b.video] = db.comments[b.video] || [])
      .push({ user: b.user || 'asmat', text: b.text || '', time: Date.now() });
    save();
    return send(res, 200, { ok: true, comments: db.comments[b.video] });
  }
  if (url.pathname === '/api/comments' && req.method === 'GET')
    return send(res, 200, db.comments[url.searchParams.get('video')] || []);

  if (url.pathname.startsWith('/videos/')) {
    const file = path.join(VIDEOS, path.basename(url.pathname));
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
    const size = fs.statSync(file).size;
    const range = req.headers.range;
    if (range) {
      const [s, e] = range.replace('bytes=', '').split('-');
      const start = parseInt(s, 10) || 0;
      const end = e ? parseInt(e, 10) : size - 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': 'video/mp4',
        'Access-Control-Allow-Origin': '*'
      });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Length': size, 'Content-Type': 'video/mp4',
                         'Access-Control-Allow-Origin': '*' });
    return fs.createReadStream(file).pipe(res);
  }

  send(res, 404, { error: 'not found' });
});
server.listen(PORT, () => console.log('AsmatTok server running on port ' + PORT));
