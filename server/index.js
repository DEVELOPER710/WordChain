import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { judge, starter, preFilter, endsSentence, isProfane } from './referee.js';

const origin = process.env.CLIENT_ORIGIN?.split(',').map((s) => s.trim().replace(/\/$/, '')) || '*';
const app = express();
app.use(cors({ origin }));
const http = createServer(app);
const io = new Server(http, { cors: { origin }, maxHttpBufferSize: 2000 });
const rooms = new Map();
app.get('/health', (_, res) => res.json({ status: 'ok', activeRooms: rooms.size, uptime: process.uptime() }));

const alive = (r) => r.players.filter((p) => p.alive);
const words = (r) => r.sentence.map((s) => s.word);
const send = (r) => {
  const { timer, seq, ...state } = r;
  io.to(r.code).emit('room_state', {
    ...state, currentSentence: r.sentence,
    turnRemaining: r.turnEndsAt ? r.turnEndsAt - Date.now() : 0,
  });
};

function newRoom(isPublic) {
  let code;
  do code = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.random() * 32 | 0]).join('');
  while (rooms.has(code));
  const r = { code, isPublic, status: 'lobby', hostId: null, players: [], sentence: [], completedSentences: [],
    currentTurnPlayerId: null, turnEndsAt: null, turnDuration: 10, lastEvent: null, winner: null, longest: 0, seq: 0, timer: null };
  rooms.set(code, r);
  return r;
}

function startTurn(r) {
  clearTimeout(r.timer);
  r.seq++;
  if (alive(r).length <= 1) return finish(r);
  const from = r.players.findIndex((p) => p.id === r.currentTurnPlayerId);
  for (let i = 1; i <= r.players.length; i++) {
    const p = r.players[(from + i) % r.players.length];
    if (p.alive) { r.currentTurnPlayerId = p.id; break; }
  }
  const out = r.players.length - alive(r).length;
  r.turnDuration = Math.max(5, 10 - Math.floor(out * 0.5));
  r.turnEndsAt = Date.now() + r.turnDuration * 1000;
  r.timer = setTimeout(() => {
    const p = r.players.find((x) => x.id === r.currentTurnPlayerId);
    eliminate(r, p, '', 'Time ran out. The sentence moved on.');
    startTurn(r);
  }, r.turnDuration * 1000);
  send(r);
}

function eliminate(r, p, word, reason, wasSentenceEnd = false) {
  p.alive = false;
  r.lastEvent = { playerId: p.id, nickname: p.nickname, word, reason, wasSentenceEnd };
  io.to(r.code).emit('player_eliminated', r.lastEvent);
}

function finish(r) {
  r.status = 'over';
  r.turnEndsAt = r.currentTurnPlayerId = null;
  r.winner = alive(r)[0] || null;
  io.to(r.code).emit('game_over', { winner: r.winner, completedSentences: r.completedSentences, finalSentence: words(r).join(' ') });
  send(r);
}

function add(r, p, word) {
  r.sentence.push({ word, playerId: p.id, nickname: p.nickname });
  p.turns++;
  r.longest = Math.max(r.longest, r.sentence.length);
  const ids = new Set(r.sentence.map((s) => s.playerId));
  r.players.forEach((x) => { if (ids.has(x.id)) x.best = Math.max(x.best, r.sentence.length); });
}

async function submit(r, p, raw) {
  const word = String(raw ?? '').trim().slice(0, 40);
  clearTimeout(r.timer); // pause during the check
  r.turnEndsAt = null;
  const seq = ++r.seq;
  send(r);
  const bad = preFilter(word, words(r));
  const v = bad ? { valid: false, reason: bad } : await judge(words(r), word);
  if (r.seq !== seq) return; // player left while we were checking
  if (!v.valid) { eliminate(r, p, word, String(v.reason).slice(0, 120)); return startTurn(r); }
  add(r, p, word);
  io.to(r.code).emit('word_accepted', { playerId: p.id, word, currentSentence: r.sentence });
  if (!endsSentence(word) && !v.ends) { r.lastEvent = null; return startTurn(r); }
  const next = await starter();
  if (r.seq !== seq) return;
  const sentence = words(r).join(' ');
  r.completedSentences.push(sentence);
  eliminate(r, p, word, 'You ended the sentence. That is fatal here.', true);
  io.to(r.code).emit('sentence_completed', { sentence, eliminatedPlayerNickname: p.nickname, nextStarterWord: next });
  r.sentence = [{ word: next, playerId: null, nickname: 'Referee' }];
  startTurn(r);
}

function leave(socket) {
  const r = rooms.get(socket.data.room);
  if (!r) return;
  socket.leave(r.code);
  socket.data.room = null;
  const p = r.players.find((x) => x.id === socket.id);
  if (!p) return;
  p.gone = true;
  const wasTurn = r.currentTurnPlayerId === p.id;
  if (r.status === 'playing') p.alive = false;
  else r.players = r.players.filter((x) => x !== p);
  const here = r.players.filter((x) => !x.gone);
  if (!here.length) { clearTimeout(r.timer); r.seq++; rooms.delete(r.code); return; }
  if (r.hostId === socket.id) r.hostId = here[0].id;
  if (r.status === 'playing' && (wasTurn || alive(r).length <= 1)) startTurn(r);
  else send(r);
}

io.on('connection', (socket) => {
  const fail = (message) => socket.emit('error_message', { message });
  const enter = (r, nickname) => {
    const name = String(nickname ?? '').trim();
    if (name.length < 3 || name.length > 15 || isProfane(name)) return fail('Pick a clean nickname of 3 to 15 characters.');
    if (!r) return fail('No room with that code.');
    if (r.players.length >= 20) return fail('That room is full.');
    if (socket.data.room) leave(socket);
    r.players.push({ id: socket.id, nickname: name, alive: r.status === 'lobby', turns: 0, best: 0 });
    r.hostId ||= socket.id;
    socket.data.room = r.code;
    socket.join(r.code);
    send(r);
  };
  const on = (event, fn) => socket.on(event, (data) => fn(data || {}));
  const mine = () => rooms.get(socket.data.room);
  const me = () => mine()?.players.find((p) => p.id === socket.id);
  const fresh = (isPublic, nickname) => {
    const r = newRoom(isPublic);
    enter(r, nickname);
    if (!r.players.length) rooms.delete(r.code);
  };

  on('create_room', (d) => fresh(!!d.isPublic, d.nickname));
  on('join_room', (d) => enter(rooms.get(String(d.roomCode).toUpperCase()), d.nickname));
  on('quick_match', (d) => {
    const r = [...rooms.values()].find((x) => x.isPublic && x.status === 'lobby' && x.players.length < 20);
    r ? enter(r, d.nickname) : fresh(true, d.nickname);
  });
  on('start_game', async () => {
    const r = mine();
    if (!r || r.hostId !== socket.id || r.status !== 'lobby') return;
    if (r.players.length < 2) return fail('You need at least 2 players.');
    r.status = 'starting';
    const first = await starter();
    if (rooms.get(r.code) !== r) return;
    r.players.sort(() => Math.random() - 0.5).forEach((p) => Object.assign(p, { alive: true, turns: 0, best: 0 }));
    Object.assign(r, { status: 'playing', completedSentences: [], lastEvent: null, winner: null, longest: 1,
      currentTurnPlayerId: null, sentence: [{ word: first, playerId: null, nickname: 'Referee' }] });
    startTurn(r);
  });
  on('submit_word', (d) => {
    const r = mine();
    if (r?.status === 'playing' && r.currentTurnPlayerId === socket.id && r.turnEndsAt) submit(r, me(), d.word).catch(console.error);
  });
  on('send_reaction', (d) => {
    const p = me(), text = String(d.emoji ?? '').trim().slice(0, 80);
    if (!p || !text || isProfane(text) || Date.now() - (socket.data.last || 0) < 700) return;
    socket.data.last = Date.now();
    io.to(socket.data.room).emit('reaction', { nickname: p.nickname, text });
  });
  on('restart_game', () => {
    const r = mine();
    if (!r || r.hostId !== socket.id || r.status !== 'over') return;
    r.players = r.players.filter((p) => !p.gone);
    r.players.forEach((p) => (p.alive = true));
    Object.assign(r, { status: 'lobby', sentence: [], lastEvent: null, winner: null });
    send(r);
  });
  socket.on('disconnect', () => leave(socket));
});

http.listen(process.env.PORT || 3001, () => console.log('Server ready'));
