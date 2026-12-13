// 친구끼리 직접 연결 (PeerJS, WebRTC)
// 방장 노트북이 게임 진행을 맡고, 나머지는 방장에게 연결한다.
const PREFIX = 'nightyard-v1-';
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += LETTERS[Math.floor(Math.random() * LETTERS.length)];
  return s;
}

function peerOptions() {
  const q = new URLSearchParams(location.search);
  const o = { debug: 1 };
  if (q.get('peerhost')) {
    o.host = q.get('peerhost');
    o.port = Number(q.get('peerport') || 9000);
    o.path = q.get('peerpath') || '/';
    o.secure = q.get('peersecure') === '1';
  }
  return o;
}

export class Net {
  constructor() {
    this.peer = null;
    this.isHost = false;
    this.conns = new Map(); // 방장: peerId -> conn
    this.hostConn = null;
    this.onMessage = () => {};
    this.onJoin = () => {};
    this.onLeave = () => {};
    this.onDisconnect = () => {};
  }

  host(code, tries = 0) {
    return new Promise((resolve, reject) => {
      const peer = new window.Peer(PREFIX + code, peerOptions());
      const timer = setTimeout(() => reject(new Error('서버 연결 시간 초과')), 12000);
      peer.on('open', () => {
        clearTimeout(timer);
        this.peer = peer;
        this.isHost = true;
        this.code = code;
        resolve(code);
      });
      peer.on('error', (e) => {
        clearTimeout(timer);
        if (e.type === 'unavailable-id' && tries < 4) {
          peer.destroy();
          this.host(randomCode(), tries + 1).then(resolve, reject);
        } else if (!this.peer) reject(e);
        else console.warn('peer error', e);
      });
      peer.on('connection', (conn) => {
        conn.on('open', () => {
          this.conns.set(conn.peer, conn);
          this.onJoin(conn.peer);
        });
        conn.on('data', (d) => this.onMessage(conn.peer, d));
        const bye = () => {
          if (this.conns.delete(conn.peer)) this.onLeave(conn.peer);
        };
        conn.on('close', bye);
        conn.on('error', bye);
      });
      peer.on('disconnected', () => { try { peer.reconnect(); } catch (_) {} });
    });
  }

  join(code) {
    return new Promise((resolve, reject) => {
      const peer = new window.Peer(peerOptions());
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; reject(new Error('방을 찾지 못했어 (코드 확인 또는 학교 와이파이 차단 가능성)')); } }, 15000);
      peer.on('open', () => {
        const conn = peer.connect(PREFIX + code.toUpperCase(), { reliable: true, serialization: 'json' });
        conn.on('open', () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          this.peer = peer;
          this.hostConn = conn;
          this.code = code.toUpperCase();
          resolve();
        });
        conn.on('data', (d) => this.onMessage('host', d));
        conn.on('close', () => this.onDisconnect());
        conn.on('error', () => this.onDisconnect());
      });
      peer.on('error', (e) => {
        if (!done) {
          done = true; clearTimeout(timer);
          reject(new Error(e.type === 'peer-unavailable' ? '그런 방이 없어. 코드를 다시 확인해줘' : '연결 실패: ' + e.type));
        }
      });
    });
  }

  // 손님 -> 방장
  send(msg) {
    if (this.hostConn && this.hostConn.open) this.hostConn.send(msg);
  }

  // 방장 -> 모두 (except 제외)
  broadcast(msg, except) {
    for (const [id, c] of this.conns) if (id !== except && c.open) c.send(msg);
  }

  sendTo(id, msg) {
    const c = this.conns.get(id);
    if (c && c.open) c.send(msg);
  }

  kick(id) {
    const c = this.conns.get(id);
    if (c) { setTimeout(() => c.close(), 300); }
  }

  close() {
    if (this.peer) this.peer.destroy();
    this.peer = null;
  }
}
