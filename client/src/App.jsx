import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { NAME } from './config.js';

const socket = io(import.meta.env.VITE_SERVER_URL || 'http://localhost:3001');
const invite = new URLSearchParams(location.search).get('room') || '';
const copy = (t) => navigator.clipboard?.writeText(t).catch(() => {});

export default function App() {
  const [online, setOnline] = useState(socket.connected);
  const [room, setRoom] = useState(null);
  const [error, setError] = useState('');
  const [chat, setChat] = useState([]);
  useEffect(() => {
    const handlers = {
      connect: () => setOnline(true),
      disconnect: () => { setOnline(false); setRoom(null); setChat([]); },
      room_state: (r) => { setRoom({ ...r, endsAt: Date.now() + r.turnRemaining }); setError(''); },
      error_message: (e) => setError(e.message),
      reaction: (m) => setChat((c) => [...c.slice(-29), m]),
    };
    Object.entries(handlers).forEach(([e, f]) => socket.on(e, f));
    if (socket.connected) setOnline(true);
    return () => Object.entries(handlers).forEach(([e, f]) => socket.off(e, f));
  }, []);

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-4 p-4">
      <h1 className="text-3xl font-bold">{NAME}</h1>
      {!online && <p role="status" className="card animate-pulse text-amber-400">Waking up game server... (takes ~30s if it was sleeping, sometimes up to a minute)</p>}
      {error && <p role="alert" className="text-rose-400">{error}</p>}
      {!room ? <Home online={online} /> : <Room room={room} chat={chat} />}
      <footer className="mt-auto pt-6 text-center text-xs text-slate-500">{NAME}. Created by DEVELOPER710</footer>
    </main>
  );
}

function Home({ online }) {
  const [nickname, setNick] = useState('');
  const [code, setCode] = useState(invite.toUpperCase());
  const off = !online || nickname.trim().length < 3;
  return (
    <section className="card flex flex-col gap-3">
      <p className="text-slate-400">Build a sentence one word at a time. Don’t be the one who ends it.</p>
      <input className="field" aria-label="Nickname" placeholder="Nickname (3 to 15 letters)" maxLength={15} value={nickname} onChange={(e) => setNick(e.target.value)} />
      <div className="flex gap-2">
        <input className="field uppercase" aria-label="Room code" placeholder="Room code" maxLength={4} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
        <button className="btn whitespace-nowrap" disabled={off || code.length !== 4} onClick={() => socket.emit('join_room', { nickname, roomCode: code })}>Join room</button>
      </div>
      <button className="btn" disabled={off} onClick={() => socket.emit('create_room', { nickname, isPublic: false })}>Create private room</button>
      <button className="btn" disabled={off} onClick={() => socket.emit('quick_match', { nickname })}>Quick match</button>
    </section>
  );
}

function Room({ room, chat }) {
  const { code: roomCode, status, players, currentSentence, lastEvent } = room;
  const host = room.hostId === socket.id;
  const current = players.find((p) => p.id === room.currentTurnPlayerId);
  const waiting = status === 'lobby' || status === 'starting';
  const link = `${location.origin}${location.pathname}?room=${roomCode}`;
  return (
    <>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {players.map((p) => (
          <span key={p.id} className={`whitespace-nowrap rounded-full px-3 py-1 text-sm ${p.id === current?.id ? 'bg-[#10b981] font-bold text-[#090d16]' : p.alive || waiting ? 'bg-[#111827]' : 'text-rose-400 line-through'}`}>
            {p.nickname}{p.id === socket.id && ' (you)'}{p.id === room.hostId && ' 👑'}
          </span>
        ))}
      </div>
      {waiting && (
        <section className="card flex flex-col gap-3 text-center">
          <p className="text-4xl font-bold tracking-widest">{roomCode}</p>
          <button className="underline" onClick={() => copy(link)}>Copy invite link</button>
          <p>{players.length} of 20 players</p>
          {host ? <button className="btn" disabled={players.length < 2 || status === 'starting'} onClick={() => socket.emit('start_game', { roomCode })}>Start game</button> : <p className="text-slate-400">Waiting for the host to start.</p>}
        </section>
      )}
      {status === 'playing' && <Stage room={room} current={current} />}
      {status === 'over' && <Results room={room} host={host} />}
      {lastEvent && status !== 'lobby' && (
        <p role="status" className="pop rounded-lg bg-rose-500/15 p-3 text-rose-300">{lastEvent.nickname} is out{lastEvent.word && ` for “${lastEvent.word}”`}. {lastEvent.reason}</p>
      )}
      {status === 'playing' && room.completedSentences.map((s, i) => <p key={i} className="text-amber-400">{s}</p>)}
      <section className="card">
        <div className="max-h-32 overflow-y-auto text-sm" aria-live="polite">{chat.map((m, i) => <p key={i}><b>{m.nickname}</b> {m.text}</p>)}</div>
        <div className="my-2 flex gap-2 text-2xl">
          {['😂', '🔥', '💀', '👏', '😱'].map((emoji) => <button key={emoji} onClick={() => socket.emit('send_reaction', { roomCode, emoji })}>{emoji}</button>)}
        </div>
        {(waiting || status === 'over' || !players.find((p) => p.id === socket.id)?.alive) && (
          <input className="field" aria-label="Chat" placeholder="Say something, then press Enter" maxLength={80} enterKeyHint="send"
            onKeyDown={(e) => { if (e.key === 'Enter') { socket.emit('send_reaction', { roomCode, emoji: e.target.value }); e.target.value = ''; } }} />
        )}
      </section>
    </>
  );
}

function Stage({ room, current }) {
  const [word, setWord] = useState('');
  const [now, setNow] = useState(Date.now());
  const mine = current?.id === socket.id;
  const checking = !room.turnEndsAt;
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 100); return () => clearInterval(t); }, []);
  useEffect(() => setWord(''), [room.currentTurnPlayerId]);
  const left = checking ? 0 : Math.max(0, (room.endsAt - now) / 1000);
  const color = left <= 3 ? 'bg-[#f43f5e] animate-pulse' : left <= room.turnDuration / 2 ? 'bg-[#f59e0b]' : 'bg-[#10b981]';
  return (
    <>
      <p className="card min-h-40 text-3xl leading-relaxed" style={{ fontFamily: 'Literata, serif' }}>
        {room.currentSentence.map((s, i) => <span key={`${i}${s.word}`} title={s.nickname} className="pop mr-2">{s.word}</span>)}
      </p>
      <div className="h-3 rounded bg-slate-800"><div className={`h-3 rounded transition-all duration-100 ${color}`} style={{ width: `${(left / room.turnDuration) * 100}%` }} /></div>
      <p className="text-sm text-slate-400">{checking ? 'Referee is checking...' : `${left.toFixed(1)}s left`}</p>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (word.trim()) socket.emit('submit_word', { roomCode: room.code, word }); }}>
        <input key={String(mine)} autoFocus={mine} className="field" aria-label="Your word" enterKeyHint="send" autoComplete="off" disabled={!mine || checking}
          value={word} onChange={(e) => setWord(e.target.value)} placeholder={mine ? 'Your word' : `Waiting for ${current?.nickname}...`} />
        <button className="btn" disabled={!mine || checking}>Send</button>
      </form>
    </>
  );
}

function Results({ room, host }) {
  const final = room.currentSentence.map((s) => s.word).join(' ');
  const all = [...room.completedSentences, final];
  const best = [...all].sort((a, b) => b.split(' ').length - a.split(' ').length)[0];
  const w = room.winner;
  const card = `✍️ ${NAME}: match complete!\n👑 Winner: @${w?.nickname} (${room.players.length} players)\n📜 Longest chain: ${room.longest} words\n💬 Best line: "${best}"\n🎮 Created by DEVELOPER710`;
  return (
    <section className="card flex flex-col gap-3">
      <h2 className="text-2xl font-bold">👑 {w?.nickname} is the Last Survivor</h2>
      {w && <p>{w.turns} turns survived. Longest sentence contributed to: {w.best} words.</p>}
      <h3 className="font-bold text-amber-400">Hall of Fame</h3>
      {room.completedSentences.map((s, i) => <p key={i} className="text-amber-300">{s}</p>)}
      <p className="text-slate-300">Still unfinished: {final}</p>
      <button className="btn" onClick={() => copy(card)}>Copy result</button>
      {host && <button className="btn" onClick={() => socket.emit('restart_game', { roomCode: room.code })}>Play again</button>}
      <p className="text-center text-xs text-slate-500">Created by DEVELOPER710</p>
    </section>
  );
}
