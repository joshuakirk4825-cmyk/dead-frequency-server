'use strict';
/* Dead Frequency relay server
   - Zero dependencies: plain Node.js (18+). Start with:  node server.js
   - Speaks WebSocket on the same port as a small HTTP health page.
   - Games are rooms named by their 4-letter code; the menu sits in room "LOBBY".
   - Each player sends "presence" (their position, flags, and for the host the world snapshot).
     The server forwards only what changed, about 15 times a second, to everyone in the same room.
   - Public games are listed for anyone who asks; private games can only be joined by code.
   Environment variables:
     PORT              port to listen on (hosting services usually set this)
     ALLOWED_ORIGINS   optional comma-separated list of page origins allowed to connect,
                       e.g. "https://www.crazygames.com,https://games.crazygames.com"
                       Leave empty to allow any origin.
     MAX_PLAYERS       players per game (default 10) */
const http=require('http'),crypto=require('crypto');
const PORT=+process.env.PORT||8080,MAXP=+process.env.MAX_PLAYERS||10,MAX_MSG=16*1024,MAX_PRESENCE=8*1024,TICK=66;
const ORIGINS=(process.env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean);
const originOk=o=>!ORIGINS.length||ORIGINS.some(a=>o===a||(a.startsWith('*.')&&o&&o.endsWith(a.slice(1))));
const clients=new Map(),rooms=new Map();let nextId=1;
const roomOf=n=>{let r=rooms.get(n);if(!r){r={name:n,members:new Set(),dirty:new Set(),gone:new Set()};rooms.set(n,r);}return r;};
const cleanRoom=n=>{n=String(n||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,8);return n||'LOBBY';};

/* --- minimal WebSocket (RFC 6455) --- */
function frame(str){const p=Buffer.from(str),n=p.length;let h;if(n<126){h=Buffer.from([0x81,n]);}else if(n<65536){h=Buffer.alloc(4);h[0]=0x81;h[1]=126;h.writeUInt16BE(n,2);}else{h=Buffer.alloc(10);h[0]=0x81;h[1]=127;h.writeBigUInt64BE(BigInt(n),2);}return Buffer.concat([h,p]);}
function ctrl(op,payload=Buffer.alloc(0)){return Buffer.concat([Buffer.from([0x80|op,payload.length]),payload]);}
function send(c,obj){if(c.sock.writable&&!c.closed){if(c.sock.writableLength>2*1024*1024){drop(c);return;}c.sock.write(frame(JSON.stringify(obj)));}}
function parse(c){while(true){const b=c.buf;if(b.length<2)return;const fin=b[0]&0x80,op=b[0]&0x0f,masked=b[1]&0x80;let len=b[1]&0x7f,off=2;
  if(len===126){if(b.length<4)return;len=b.readUInt16BE(2);off=4;}else if(len===127){if(b.length<10)return;const big=b.readBigUInt64BE(2);if(big>BigInt(MAX_MSG))return drop(c);len=Number(big);off=10;}
  if(len>MAX_MSG||!masked)return drop(c);if(b.length<off+4+len)return;const mask=b.slice(off,off+4),data=Buffer.alloc(len);for(let i=0;i<len;i++)data[i]=b[off+4+i]^mask[i&3];c.buf=b.slice(off+4+len);
  if(op===8){try{c.sock.write(ctrl(8));}catch(e){}return drop(c);}
  if(op===9){c.sock.write(ctrl(10,data.slice(0,125)));continue;}if(op===10){c.alive=true;continue;}
  if(op===0||!fin){c.frag=(c.frag||'')+data.toString();if(c.frag.length>MAX_MSG)return drop(c);if(!fin)continue;const all=c.frag;c.frag='';onMsg(c,all);continue;}
  if(op===1)onMsg(c,data.toString());}}

/* --- protocol --- */
function onMsg(c,txt){c.alive=true;const now=Date.now();if(now-c.win>1000){c.win=now;c.count=0;}if(++c.count>60)return;let m;try{m=JSON.parse(txt);}catch(e){return;}if(!m||typeof m!=='object')return;
 if(m.t==='presence'&&m.p&&typeof m.p==='object'){const next=Object.assign({},c.presence);for(const k in m.p){if(m.p[k]===null)delete next[k];else next[k]=m.p[k];}if(JSON.stringify(next).length>MAX_PRESENCE)return;c.presence=next;roomOf(c.room).dirty.add(c.id);}
 else if(m.t==='join'){const n=cleanRoom(m.room),r=roomOf(n);if(n!=='LOBBY'&&r.members.size>=MAXP&&!r.members.has(c.id))return send(c,{t:'joined',room:c.room,full:true,req:m.req});
  moveTo(c,n);send(c,{t:'joined',room:n,req:m.req});}
 else if(m.t==='list'){send(c,{t:'list',games:publicGames(),req:m.req});}
 else if(m.t==='ping'){send(c,{t:'pong',req:m.req});}}
function moveTo(c,n){if(c.room===n)return;const old=rooms.get(c.room);if(old){old.members.delete(c.id);old.dirty.delete(c.id);old.gone.add(c.id);if(!old.members.size&&old.name!=='LOBBY')rooms.delete(old.name);}
 c.room=n;const r=roomOf(n);r.members.add(c.id);r.dirty.add(c.id);send(c,{t:'snap',you:c.id,room:n,peers:[...r.members].map(id=>({peer:id,presence:clients.get(id).presence}))});}
function publicGames(){const out=[];for(const r of rooms.values()){if(r.name==='LOBBY')continue;let host=null;for(const id of r.members){const p=clients.get(id).presence,g=p&&p.g;if(g&&g.h){host={p,g};break;}}
  if(!host||!host.g.pub)continue;out.push({code:r.name,host:String(host.p.n||'Host').slice(0,20),n:r.members.size,started:!!host.g.s,dif:host.g.dif||'normal',max:MAXP});if(out.length>=100)break;}
 return out.sort((a,b)=>(a.started-b.started)||(b.n-a.n));}
function drop(c){if(c.closed)return;c.closed=true;try{c.sock.destroy();}catch(e){}clients.delete(c.id);const r=rooms.get(c.room);if(r){r.members.delete(c.id);r.dirty.delete(c.id);r.gone.add(c.id);if(!r.members.size&&r.name!=='LOBBY')rooms.delete(r.name);}}
setInterval(()=>{for(const r of rooms.values()){if(!r.dirty.size&&!r.gone.size)continue;const ch=[...r.dirty].map(id=>clients.get(id)).filter(Boolean).map(c=>({peer:c.id,presence:c.presence})),gone=[...r.gone];r.dirty.clear();r.gone.clear();
  const msg={t:'delta',peers:ch,gone};for(const id of r.members){const c=clients.get(id);if(c)send(c,msg);}}},TICK);
setInterval(()=>{for(const c of clients.values()){if(!c.alive){drop(c);continue;}c.alive=false;try{c.sock.write(ctrl(9));}catch(e){drop(c);}}},25000);

/* --- HTTP + upgrade --- */
const srv=http.createServer((req,res)=>{let players=0;for(const r of rooms.values())if(r.name!=='LOBBY')players+=r.members.size;
 res.writeHead(200,{'content-type':'text/plain','access-control-allow-origin':'*'});res.end(`Dead Frequency relay is running.\nOnline: ${clients.size} · in games: ${players} · games: ${Math.max(0,rooms.size-(rooms.has('LOBBY')?1:0))}\n`);});
srv.on('upgrade',(req,sock)=>{const key=req.headers['sec-websocket-key'];if(!key||(req.headers.upgrade||'').toLowerCase()!=='websocket'||!originOk(req.headers.origin)){sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');return;}
 const acc=crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
 sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+acc+'\r\n\r\n');sock.setNoDelay(true);
 const c={id:'p'+(nextId++).toString(36)+crypto.randomBytes(3).toString('hex'),sock,buf:Buffer.alloc(0),presence:{},room:null,alive:true,win:0,count:0,closed:false};clients.set(c.id,c);
 sock.on('data',d=>{c.buf=c.buf.length?Buffer.concat([c.buf,d]):d;if(c.buf.length>4*MAX_MSG)return drop(c);try{parse(c);}catch(e){drop(c);}});sock.on('close',()=>drop(c));sock.on('error',()=>drop(c));
 send(c,{t:'hello',you:c.id,max:MAXP});moveTo(c,'LOBBY');});
srv.listen(PORT,()=>console.log(`Dead Frequency relay listening on ${PORT}`+(ORIGINS.length?` · origins: ${ORIGINS.join(', ')}`:'')));
