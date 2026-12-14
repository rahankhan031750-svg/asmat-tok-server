// AsmatTok server — Netlify function + Upstash Redis (permanent), memory fallback.
global.__db = global.__db || { posts: [], likes: {}, comments: {}, videos: {}, users: {}, messages: [] };
const crypto = require('crypto');
const hash = x => crypto.createHash('sha256').update(String(x)).digest('hex');
const SECRET = process.env.CHAT_SECRET || 'asmat-chat-secret-change-me';
const makeToken = u => u + '.' + crypto.createHmac('sha256', SECRET).update(u).digest('hex').slice(0,32);
const checkToken = (u,t) => !!u && t === makeToken(u);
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
    JSON.stringify({ posts: db.posts, likes: db.likes, comments: db.comments, users: db.users||{}, messages: db.messages||[], typing: db.typing||{}, signals: db.signals||[] })]); } catch (e) {}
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
      return J(200, { ok: true, username: u, name: db.users[u].name, token: makeToken(u) });
    }
    if (path === '/api/chat/login' && event.httpMethod === 'POST') {
      const u = String(body.username||'').toLowerCase().trim();
      if (!db.users[u] || db.users[u].pass !== hash(body.password||''))
        return J(401, { error: 'Username ya password ghalat hai' });
      db.users[u].seen = Date.now(); await save(db);
      return J(200, { ok: true, username: u, name: db.users[u].name, token: makeToken(u) });
    }

    if (path === '/api/chat/phone' && event.httpMethod === 'POST') {
      try {
        const parts = String(body.idToken||'').split('.');
        if (parts.length!==3) return J(401,{error:'Code verify nahi hua'});
        const head = JSON.parse(Buffer.from(parts[0],'base64url').toString());
        const pay = JSON.parse(Buffer.from(parts[1],'base64url').toString());
        if (pay.aud!=='asmat-chat' || pay.iss!=='https://securetoken.google.com/asmat-chat'
            || pay.exp*1000<Date.now() || !pay.phone_number)
          return J(401,{error:'Code verify nahi hua'});
        const certs = await (await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com')).json();
        const cert = certs[head.kid]; if(!cert) return J(401,{error:'Code verify nahi hua'});
        const ok = crypto.createVerify('RSA-SHA256').update(parts[0]+'.'+parts[1])
          .verify(cert, Buffer.from(parts[2],'base64url'));
        if(!ok) return J(401,{error:'Code verify nahi hua'});
        const u = pay.phone_number.replace(/\D/g,'');
        if(!db.users[u]) db.users[u]={name:String(body.name||'User').slice(0,40),pass:hash(Math.random()+''),seen:Date.now()};
        else if(body.name) db.users[u].name=String(body.name).slice(0,40);
        await save(db);
        return J(200,{ok:true,username:u,name:db.users[u].name,token:makeToken(u)});
      } catch(e){ return J(401,{error:'Code verify nahi hua'}); }
    }
    if (path === '/api/chat/users' && event.httpMethod === 'GET') {
      const me = q.me || '';
      return J(200, Object.keys(db.users).filter(u => u !== me)
        .map(u => ({ username: u, name: db.users[u].name, seen: db.users[u].seen })));
    }
    if (path === '/api/chat/send' && event.httpMethod === 'POST') {
      const from = String(body.from||'').toLowerCase(), to = String(body.to||'').toLowerCase();
      if (!checkToken(from, body.token)) return J(401,{error:'Login dobara karo'});
      if (!db.users[from] || (to!=='all' && !db.users[to]) || (!body.text && !body.media && !body.e2ee)) return J(400, { error: 'Message nahi gaya' });
      if (body.media && String(body.media).length > 900000) return J(400, { error: 'File bohat bari hai, choti photo/voice bhejo' });
      const m = { id: Date.now().toString(36)+Math.random().toString(36).slice(2,6),
                  from, to, text: String(body.text||'').slice(0,2000), time: Date.now(),
                  replyTo: body.replyTo || null, media: body.media || null,
                  mediaType: body.mediaType || null, edited: false, deleted: false, status: 'delivered',
                  e2ee: body.e2ee || null, expiresAt: body.ttl ? Date.now()+Number(body.ttl)*1000 : null };
      db.messages.push(m); if (db.messages.length > 5000) db.messages = db.messages.slice(-5000);
      db.users[from].seen = Date.now(); await save(db);
      return J(200, m);
    }
    if (path === '/api/chat/messages' && event.httpMethod === 'GET') {
      const me = q.me || '', other = q.other || '';
      let changed=false;
      for (const m of db.messages) if (m.expiresAt && Date.now()>m.expiresAt && !m.deleted){
        m.text='⏳ Waqt khatam, message mit gaya'; m.media=null; m.e2ee=null; m.deleted=true; changed=true;}
      for (const m of db.messages) if (m.to===me && m.from===other && m.status!=='read'){m.status='read';changed=true;}
      if (changed) await save(db);
      if (other==='all') return J(200, db.messages.filter(m=>m.to==='all').slice(-200));
      return J(200, db.messages.filter(m =>
        (m.from===me && m.to===other) || (m.from===other && m.to===me)).slice(-200));
    }
    if (path === '/api/chat/inbox' && event.httpMethod === 'GET') {
      const me = q.me || ''; const last = {};
      for (const m of db.messages) {
        const other = m.to==='all' ? 'all' : (m.from===me ? m.to : (m.to===me ? m.from : null));
        if (other) last[other] = m;
      }
      return J(200, Object.keys(last).map(u => ({ username: u,
        name: u==='all' ? 'Group Chat (Sab)' : ((db.users[u]||{}).name || u), last: last[u].text, time: last[u].time,
        mine: last[u].from===me })).sort((a,b)=>b.time-a.time));
    }


    if (path === '/api/chat/pubkey' && event.httpMethod === 'POST') {
      if (!checkToken(body.me,body.token)) return J(401,{error:'Login dobara karo'});
      if (db.users[body.me]) db.users[body.me].pubkey = body.pubkey;
      await save(db); return J(200,{ok:true});
    }
    if (path === '/api/chat/pubkey' && event.httpMethod === 'GET') {
      return J(200,{ pubkey: (db.users[q.user]||{}).pubkey || null });
    }
    if (path === '/api/chat/edit' && event.httpMethod === 'POST') {
      const m = db.messages.find(x=>x.id===body.id);
      if (!checkToken(body.me,body.token)) return J(401,{error:'Login dobara karo'});
      if (!m || m.from!==body.me || m.deleted) return J(400,{error:'Edit nahi hua'});
      m.text = String(body.text||'').slice(0,2000); m.edited = true; await save(db);
      return J(200,m);
    }
    if (path === '/api/chat/delete' && event.httpMethod === 'POST') {
      const m = db.messages.find(x=>x.id===body.id);
      if (!checkToken(body.me,body.token)) return J(401,{error:'Login dobara karo'});
      if (!m || m.from!==body.me) return J(400,{error:'Delete nahi hua'});
      m.text='🚫 Ye message delete kar diya gaya'; m.media=null; m.deleted=true; await save(db);
      return J(200,m);
    }
    if (path === '/api/chat/typing' && event.httpMethod === 'POST') {
      db.typing = db.typing || {};
      db.typing[body.me] = { to: body.to, time: Date.now() };
      if (db.users[body.me]) db.users[body.me].seen = Date.now();
      await save(db); return J(200,{ok:true});
    }
    if (path === '/api/chat/presence' && event.httpMethod === 'GET') {
      db.typing = db.typing || {};
      if (db.users[q.me]) { db.users[q.me].seen = Date.now(); }
      const typing = Object.keys(db.typing).filter(u=>u!==q.me &&
        (db.typing[u].to===q.me || db.typing[u].to==='all') && Date.now()-db.typing[u].time<4000);
      await save(db);
      return J(200,{ typing,
        online: Object.keys(db.users).filter(u=>Date.now()-(db.users[u].seen||0)<30000) });
    }
    if (path === '/api/chat/signal' && event.httpMethod === 'POST') {
      db.signals = db.signals || [];
      db.signals.push({ id: Date.now().toString(36)+Math.random().toString(36).slice(2,6),
        from: body.from, to: body.to, kind: body.kind, data: body.data, time: Date.now() });
      db.signals = db.signals.filter(x=>Date.now()-x.time<120000).slice(-100);
      await save(db); return J(200,{ok:true});
    }
    if (path === '/api/chat/signals' && event.httpMethod === 'GET') {
      db.signals = db.signals || [];
      const mine = db.signals.filter(x=>x.to===q.me && x.time>Number(q.since||0));
      return J(200,mine);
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
