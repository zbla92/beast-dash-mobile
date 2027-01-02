#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';

const START = Date.now();
const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures');
const PUBLIC = path.join(import.meta.dirname, '..', '..', 'beast-dashboard', 'public');
const UNIT = { s: 1e3, m: 60e3, h: 3600e3, d: 86400e3 };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.woff2': 'font/woff2' };
const LONG = 'claude-atlas-shop', HUGE = 'claude-tide-table', LIVE = 'claude-atlas-shop-wt-search', CLEARED = 'claude-chat-260106-1120', ASKING = 'claude-atlas-api';
const TOKEN = 'fixture-token-'.padEnd(43, '0'), CODE = 'BEAST234';
const REFUSED_CODES = { EXPD2345: [400, 'Wrong or expired code'], FULL2345: [409, 'Already 30 devices, remove one first'] };
const WRONG_CODES_MAX = 30, UPLOAD_MAX = 500e6, WARM_MS = 500;
const LONG_TURNS = 2000, CLEAR_AT = 1200, HUGE_SIZE = 200 * 1024;
const DELTA_MS = 40, DELTA_CHARS = 9, STATS_MS = 3e3;

const clone = v => JSON.parse(JSON.stringify(v));
const hash = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const sidOf = file => path.basename(file, '.jsonl');
const fileOf = sid => `/home/demo/.claude/projects/demo/${sid}.jsonl`;

function load(name) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'), (_, v) => {
    const m = typeof v === 'string' && v.match(/^@([+-]\d+)([smhd])$/);
    return m ? START + m[1] * UNIT[m[2]] : v;
  });
}

function longTurns() {
  const asks = ['Move the address form to its own step.', 'The total is wrong when a coupon is used. Find out why.', 'Add tests for the delivery dates.', 'Rename the old payment service and keep the public names.', 'Why does the cart reload twice?\n\nIt happens only after a login.', 'Go on.'];
  const words = 'the checkout keeps every step in one place so a customer can go back without losing the address and the order is written only once when the payment is confirmed'.split(' ');
  const files = ['Cart.tsx', 'Checkout.tsx', 'address.ts', 'payment.ts', 'totals.test.ts'];
  const phrase = (i, n) => Array.from({ length: n }, (_, k) => words[(i * 7 + k * (1 + i % 3)) % words.length]).join(' ');
  const sentence = (i, n) => { const s = phrase(i, n); return s[0].toUpperCase() + s.slice(1) + '.'; };
  return Array.from({ length: LONG_TURNS }, (_, i) => {
    const id = `long-turn-${String(i).padStart(4, '0')}`, ts = START - (LONG_TURNS - i) * 3 * UNIT.m, step = Math.floor(i / 2);
    if (i % 2 === 0) return { role: 'user', id, ts, text: `${step + 1}. ${asks[step % asks.length]}` };
    const file = files[step % files.length];
    const steps = [
      { k: 'tool', id: `tool-long-${i}-read`, name: 'Read', what: `Read ${file}`, done: true, file: `/home/demo/dev/atlas/atlas-shop/src/${file}`, lines: 40 + step % 300 },
      { k: 'text', text: sentence(i, 8 + step % 40) },
    ];
    if (step % 3 === 0) steps.push({ k: 'tool', id: `tool-long-${i}-edit`, name: 'Edit', what: `Edit ${file}`, done: true, file: `/home/demo/dev/atlas/atlas-shop/src/${file}`, add: 1 + step % 30, del: step % 12 });
    if (step % 4 === 1) steps.push({ k: 'tool', id: `tool-long-${i}-test`, name: 'Bash', what: 'Run the tests', done: true, desc: 'Run the tests', cmd: `npm test -- ${file}` });
    if (step % 5 === 2) steps.push({ k: 'text', text: ['What changed:', '', ...Array.from({ length: 2 + step % 6 }, (_, k) => `- ${sentence(i + k, 5 + k * 2)}`)].join('\n') });
    if (step % 7 === 3) steps.push({ k: 'text', text: ['```ts', ...Array.from({ length: 3 + step % 14 }, (_, k) => `const step${k} = total(${k}, items[${(i + k) % 9}]);`), '```'].join('\n') });
    return { role: 'assistant', id, ts: ts + 20e3, steps, model: 'claude-opus-5-5', dur: 20e3 + step % 90 * 1e3 };
  });
}

function hugeTurns() {
  const rows = [];
  for (let i = 0, size = 0; size < HUGE_SIZE; i++) {
    const row = i % 12 === 0 ? `\n## Station ${i / 12 + 1}\n\n` : `- ${String(i % 24).padStart(2, '0')}:${String(i * 7 % 60).padStart(2, '0')} the water is at **${(i * 37 % 500) / 100} m**, measured at \`gauge-${i % 90}\`\n`;
    rows.push(row); size += row.length;
  }
  return [
    { role: 'user', id: 'huge-turn-1', ts: START - 2 * UNIT.d - 5 * UNIT.m, text: 'Print the whole table, every station.' },
    { role: 'assistant', id: 'huge-turn-2', ts: START - 2 * UNIT.d, model: 'claude-opus-5-5', dur: 5 * UNIT.m, steps: [{ k: 'text', text: rows.join('').slice(0, HUGE_SIZE) }] },
  ];
}

const seed = load('state.json'), chats = load('chats.json'), tools = load('tools.json'), answer = load('answer.json');
const sidFor = name => 'session-' + name.replace(/^claude-/, '');
const long = longTurns();
const files = Object.fromEntries(Object.entries({ ...chats, [HUGE]: hugeTurns() }).map(([name, turns]) => [name, [{ file: fileOf(sidFor(name)), turns }]]));
files[LONG] = [{ file: fileOf(sidFor(LONG)), turns: long.slice(CLEAR_AT) }, { file: fileOf(sidFor(LONG) + '-before'), turns: long.slice(0, CLEAR_AT) }];
files[CLEARED].push({ file: fileOf(sidFor(CLEARED) + '-before'), turns: [
  { role: 'user', id: 'cleared-turn-1', ts: START - 5 * UNIT.h, text: 'Which of the projects has no tests?' },
  { role: 'assistant', id: 'cleared-turn-2', ts: START - 5 * UNIT.h + 9e3, model: 'claude-opus-5-5', dur: 9e3, steps: [{ k: 'text', text: 'Only the tide table.' }] },
] });

const { project, session, claude } = seed.defaults;
const state = {
  ...seed.state,
  projects: seed.projects.map(p => ({ ...project, ...p })),
  runtime: {
    ...seed.state.runtime,
    sessions: seed.sessions.map(sessionOf),
  },
};

function sessionOf(s) {
  if (!s.claude) return { ...session, ...s };
  const { input, ...shown } = s.claude.ask || {}, prompts = files[s.name][0].turns.filter(t => t.role === 'user').map(t => t.text.slice(0, 200));
  return { ...session, ...s, claude: { ...claude, cwd: s.cwd, sessionId: sidFor(s.name), transcriptPath: files[s.name][0].file, projects: s.project ? [s.project] : [], firstPrompt: prompts[0] || '', lastPrompt: prompts.at(-1) || '', lastEventAt: s.claude.since, ...s.claude, ask: s.claude.ask ? shown : null } };
}
const statsHistory = { cpu: [], mem: [], gpu: [], net: [], cores: [], t: [] };
let lastStats;

function sample(ts) {
  const { cpu, mem, gpu, net } = seed.stats, wave = (secs, by = 0) => Math.sin(ts / 1e3 / secs + by), tenth = x => Math.round(x * 10) / 10;
  const used = Math.round(mem.used * (1 + wave(90) / 8));
  lastStats = {
    ts, ...seed.stats, uptime: seed.stats.uptime + (ts - START) / 1e3,
    cpu: { ...cpu, pct: tenth(cpu.pct * (1 + wave(20) / 2 + wave(7) / 4)), cores: cpu.cores.map((pct, i) => Math.round(pct * (1 + wave(9, i) / 2))), temp: tenth(cpu.temp + wave(40) * 6) },
    mem: { ...mem, used, available: mem.total - used },
    gpu: { ...gpu, util: Math.round(gpu.util * (1 + wave(15, 2))) },
    net: { ...net, rxRate: net.rxRate * (1.2 + wave(11)), txRate: net.txRate * (1.2 + wave(13, 1)) },
  };
  const point = { cpu: lastStats.cpu.pct, mem: tenth(used / mem.total * 100), gpu: lastStats.gpu.util, net: [Math.round(lastStats.net.rxRate), Math.round(lastStats.net.txRate)], cores: lastStats.cpu.cores, t: ts };
  for (const [key, value] of Object.entries(point)) { statsHistory[key].push(value); if (statsHistory[key].length > 180) statsHistory[key].shift(); }
}
for (let i = 179; i >= 0; i--) sample(START - i * STATS_MS);

const sides = new Map();
const claudeOf = name => (sides.get(name) || state.runtime.sessions.find(s => s.name === name))?.claude;
const live = Object.fromEntries(Object.keys(files).map(name => [name, snapshotOf(name)]));

function snapshotOf(name) {
  const cl = claudeOf(name), busy = ['working', 'permission'].includes(cl.state), ask = seed.sessions.find(s => s.name === name)?.claude.ask;
  return {
    ev: 'snapshot', v: 4, sessionId: cl.sessionId, state: busy ? 'working' : 'idle', since: cl.since, turn: busy ? { startedAt: cl.since, text: '', tools: [] } : null,
    pending: ask ? [{ ...ask, input: ask.input || { questions: ask.questions } }] : [], inbox: [], rate: null, ctx: cl.ctx && { used: cl.ctx.used, window: cl.ctx.window }, model: cl.model, effort: cl.effort, version: cl.version,
    claude: '/home/demo/.local/bin/claude', childAt: START, caps: [], error: null, shells: [], addDirs: [], tasks: [], wake: null, lastResult: null, stopTask: true,
  };
}

function answerEvents() {
  return answer.flatMap((x, i) => {
    if (x.k === 'tool') return [{ ev: 'tool', id: x.id, name: x.name, what: x.what, at: Date.now() }, { ev: 'tool-done', id: x.id, error: false }];
    const chars = [...x.text], parts = [];
    for (let k = 0; k < chars.length; k += DELTA_CHARS) parts.push({ ev: 'delta', text: chars.slice(k, k + DELTA_CHARS).join('') });
    return i ? [{ ev: 'block' }, ...parts] : parts;
  });
}
const resultEvent = ms => ({ ev: 'result', subtype: 'success', reason: 'completed', ms, tools: answer.filter(x => x.k === 'tool').length, text: answer.at(-1).text, truncated: false, isError: false, end: 'turn', interrupted: false, wake: null });

const plans = load('plans.json');
const archivedPlans = new Map();
const planOf = id => plans.find(p => p.id === id);
const iso = at => at ? new Date(at).toISOString() : null;

function detailOf({ created, waiting, phases, ...plan }) {
  const tasks = phases.flatMap(p => p.tasks), done = tasks.filter(t => t.status === 'done').length, total = tasks.length, finished = done === total;
  const now = tasks.find(t => t.status === 'doing'), next = tasks.find(t => t.status === 'todo'), current = now || next || tasks.find(t => t.status !== 'done');
  const at = current ? phases.findIndex(p => p.tasks.includes(current)) : phases.length - 1, last = tasks.filter(t => t.finished).sort((a, b) => a.finished - b.finished).at(-1);
  const brief = t => ({ id: t.id, title: t.title, status: t.status, model: t.model, gate: t.gate || null });
  const shown = phases.map((p, i) => ({
    n: i + 1, name: p.name, intro: p.intro, done: p.tasks.filter(t => t.status === 'done').length, total: p.tasks.length,
    tasks: p.tasks.map(t => ({ ...brief(t), body: t.body, by: waiting.filter(q => q.blocks.includes(t.id)).map(q => q.id), started: iso(t.started), finished: iso(t.finished) })),
  }));
  const { n, name, done: phaseDone, total: phaseTotal } = shown[at];
  return {
    ...plan, repoDir: plan.id.split('/')[0], offered: [], status: 'active', created: iso(created), archived: null, outcome: null, supersededBy: null, keepUntil: null, updated: iso(plan.mtime),
    done, total, pct: Math.round(done / total * 100), complete: finished, finished, finishedAt: finished ? iso(last.finished) : null, phase: { n, of: phases.length, name, done: phaseDone, total: phaseTotal },
    now: now ? { ...brief(now), since: iso(now.started) } : null, next: next ? brief(next) : null, waiting: waiting.map(q => ({ ...q, asked: iso(q.asked) })),
    lastGate: last ? { ...last.gate, task: last.id, at: iso(last.finished) } : null, loose: finished ? { reason: 'finished', since: iso(last.finished) } : null,
    phases: shown, timeline: [], errors: [],
  };
}

function summaryOf(plan) {
  const { preamble, phases, sections, timeline, waiting, errors, ...shown } = detailOf(plan);
  return { ...shown, waiting: waiting.map(({ detail, ...q }) => q), errors: errors.length };
}

function planChanged(plan) {
  plan.mtime = Date.now();
  for (const w of watchers) write(w, 'plan', { id: plan.id, mtime: plan.mtime, removed: false });
}

function answerPlan(plan, qid) {
  if (!plan?.waiting.some(q => q.id === qid)) return false;
  plan.waiting = plan.waiting.filter(q => q.id !== qid);
  for (const t of plan.phases.flatMap(p => p.tasks)) if (t.status === 'blocked' && !plan.waiting.some(q => q.blocks.includes(t.id))) t.status = 'todo';
  planChanged(plan);
  return true;
}

function advancePlan(plan) {
  const tasks = plan.phases.flatMap(p => p.tasks), now = tasks.find(t => t.status === 'doing');
  if (now) Object.assign(now, { status: 'done', finished: Date.now(), gate: { ok: true, text: '96 pass' } });
  const next = tasks.find(t => t.status === 'todo');
  if (next) Object.assign(next, { status: 'doing', started: Date.now() });
  planChanged(plan);
}

const watchers = new Set(), listeners = new Set(), posts = [];
const running = new Map();
const tokens = new Map([[TOKEN, 'fixture-device']]), uploads = new Map(), leaks = [], voice = { loaded: false, starting: false };
const pushKey = crypto.createECDH('prime256v1').generateKeys('base64url'), pushSubs = new Set(), iosSubs = new Set();
const api = { api: 1, apiMin: 1 };
let base = clone(state), seq = 1, skipPatch = false, failNext = null, lostNext = null, slowMs = 0, hangNew = false, wrongCodes = 0, turnCount = 0, chatCount = 0, askCount = 0;

const write = (to, ev, data) => { if (!to.silent) to.out.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`); };
const emit = (name, o) => { if (!live[name].stale) for (const l of listeners) if (l.name === name) write(l, o.ev, o); };

function diffOps(a, b, p = [], ops = []) {
  const nested = x => x !== null && typeof x === 'object';
  if (a === b) return ops;
  if (nested(a) && nested(b) && Array.isArray(a) === Array.isArray(b) && (!Array.isArray(a) || a.length === b.length)) {
    for (const k of Object.keys(b)) diffOps(a[k], b[k], [...p, k], ops);
    if (!Array.isArray(a)) for (const k of Object.keys(a)) if (!Object.hasOwn(b, k)) ops.push([[...p, k]]);
    return ops;
  }
  ops.push([p, b]);
  return ops;
}

function pushState(whole) {
  const next = clone(state), ops = diffOps(base, next);
  if (!whole && !ops.length) return;
  base = next; seq++;
  if (!whole && skipPatch) { skipPatch = false; return; }
  for (const w of watchers) write(w, whole ? 'state' : 'patch', whole ? { ...base, seq } : { from: seq - 1, to: seq, ops });
}

function tick() {
  const cl = claudeOf('claude-northwind-app');
  state.runtime.ts = Date.now();
  if (!cl) return pushState(false);
  cl.lastEventAt = state.runtime.ts;
  if (cl.cache.min) cl.cache = { cold: true }; else cl.cache = { cold: false, min: 12 };
  pushState(false);
}

function setClaude(name, patch) { Object.assign(claudeOf(name), patch, { lastEventAt: Date.now() }); pushState(false); }

function ask(name, text) {
  files[name][0].turns.push({ role: 'user', id: `sent-turn-${++turnCount}`, ts: Date.now(), text });
  begin(name);
}

function begin(name) {
  const snap = live[name], startedAt = Date.now(), events = answerEvents();
  Object.assign(snap, { state: 'working', since: startedAt, turn: { startedAt, text: '', tools: [] } });
  setClaude(name, { state: 'working', since: startedAt, needsYou: false, ask: null, interrupted: false, settled: null });
  emit(name, { ev: 'state', state: 'working', since: startedAt });
  running.set(name, setInterval(() => {
    const o = events.shift(), turn = snap.turn;
    if (!o) return finish(name, startedAt);
    if (o.ev === 'delta') turn.text += o.text;
    if (o.ev === 'block' && turn.text) turn.text += '\n\n';
    if (o.ev === 'tool') turn.tools.push({ id: o.id, name: o.name, what: o.what, done: false, at: o.at });
    if (o.ev === 'tool-done') turn.tools.find(t => t.id === o.id).done = true;
    emit(name, o);
  }, DELTA_MS));
}

function finish(name, startedAt) {
  clearInterval(running.get(name)); running.delete(name);
  const snap = live[name], now = Date.now(), { turns } = files[name][0];
  for (const [, topic, qid] of turns.at(-1).text.matchAll(/^> Plan (\S+), (q\d+): /gm)) answerPlan(plans.find(p => p.topic === topic), qid);
  turns.push({ role: 'assistant', id: `sent-turn-${++turnCount}`, ts: startedAt, steps: answer.map(x => x.k === 'tool' ? { ...x, done: true } : x), model: snap.model, dur: now - startedAt });
  Object.assign(snap, { state: 'idle', since: now, turn: null });
  emit(name, resultEvent(now - startedAt));
  emit(name, { ev: 'state', state: 'idle', since: now });
  setClaude(name, { state: 'needs-you', since: now, needsYou: true, unseen: true, doneAt: now });
  next(name);
}

function interrupt(name) {
  const snap = live[name], cl = claudeOf(name), now = Date.now(), { turns } = files[name][0];
  if (snap.state !== 'working') return;
  clearInterval(running.get(name)); running.delete(name);
  const open = turns.at(-1), startedAt = snap.turn.startedAt, { text, tools: calls } = snap.turn;
  if (open.role === 'assistant') {
    for (const step of open.steps) if (step.k === 'tool' && !step.done) Object.assign(step, { done: true, error: true });
    open.stopped = now - open.ts;
  } else {
    const steps = [...calls.map(t => ({ ...answer.find(x => x.id === t.id), done: true, ...(t.done ? {} : { error: true }) })), ...(text ? [{ k: 'text', text }] : [])];
    if (steps.length) turns.push({ role: 'assistant', id: `sent-turn-${++turnCount}`, ts: startedAt, steps, model: snap.model, stopped: now - startedAt });
  }
  turns.push({ role: 'event', id: `sent-turn-${++turnCount}`, ts: now, text: 'Interrupted by you', status: 'interrupted' });
  for (const { rid } of snap.pending) emit(name, { ev: 'resolved', rid });
  Object.assign(snap, { state: 'idle', since: now, turn: null, pending: [] });
  emit(name, { ...resultEvent(now - startedAt), subtype: 'error_during_execution', reason: 'interrupted', text, tools: calls.length, isError: true, interrupted: true });
  emit(name, { ev: 'state', state: 'idle', since: now });
  setClaude(name, { state: 'needs-you', since: now, needsYou: true, unseen: true, doneAt: now, interrupted: true, ask: null, inbox: cl.inbox });
  next(name);
}

const shownAsk = ({ input, ...shown }) => shown;

function replaceAsk(name) {
  const snap = live[name], [old] = snap?.pending || [];
  if (!old || snap.stale) return { ok: false, error: 'this chat has no open request' };
  const at = Math.max(Date.now(), old.at + 1), id = `tool-new-${++askCount}`, what = `Run the check number ${askCount}`, input = { command: `npm run check -- --part ${askCount}`, description: what };
  const req = { rid: `req-new-${askCount}`, kind: 'permission', tool: 'Bash', what, input, at }, { steps } = files[name][0].turns.at(-1), last = steps.at(-1);
  Object.assign(last, { done: true, error: true });
  steps.push({ k: 'tool', id, name: 'Bash', what, done: false, desc: what, cmd: input.command });
  snap.turn.tools.push({ id, name: 'Bash', what, done: false, at });
  snap.pending = [req];
  emit(name, { ev: 'resolved', rid: old.rid });
  emit(name, { ev: 'tool-done', id: last.id, error: true });
  emit(name, { ev: 'tool', id, name: 'Bash', what, at });
  emit(name, { ev: 'pending', req });
  setClaude(name, { state: 'permission', since: at, needsYou: true, lastTool: what, ask: shownAsk(req) });
  return { ok: true, rid: req.rid, replaced: old.rid };
}

function gone(name, forgotten) {
  const snap = live[name];
  if (!snap) return { ok: false, error: 'not a chat session' };
  emit(name, { ev: 'gone', ...(forgotten && { forgotten }) });
  if (!forgotten) {
    snap.stale = true;
    setClaude(name, { ask: null, live: { ...claudeOf(name).live, stale: true } });
    return { ok: true };
  }
  clearInterval(running.get(name)); running.delete(name);
  for (const l of [...listeners]) if (l.name === name) l.out.end();
  delete live[name]; delete files[name];
  const parent = sides.get(name)?.claude.side, side = state.runtime.sides[name];
  sides.delete(name);
  delete state.runtime.sides[parent];
  state.runtime.sessions = state.runtime.sessions.filter(s => s.name !== name);
  pushState(false);
  if (side) gone(side.name, true);
  return { ok: true };
}

function openSide(parent) {
  const name = `claude-side-${++chatCount}`, at = Date.now(), { cwd, account, project: on } = { ...claudeOf(parent), project: state.runtime.sessions.find(s => s.name === parent).project };
  files[name] = [{ file: fileOf(sidFor(name)), turns: clone(files[parent][0].turns) }];
  sides.set(name, sessionOf({ name, project: on, cwd, claude: { since: at, account, label: 'Side chat', side: parent } }));
  live[name] = snapshotOf(name);
  setTimeout(() => { if (!sides.has(name)) return; state.runtime.sides[parent] = { name, at }; pushState(false); }, 300);
  return { ok: true, name, sessionId: sidFor(name), cwd, account };
}

function comeBack(name) {
  const snap = live[name];
  if (!snap?.stale) return { ok: false, error: 'this chat is not gone' };
  delete snap.stale;
  emit(name, snap);
  setClaude(name, { ask: snap.pending.length ? shownAsk(snap.pending[0]) : null, live: { ...claudeOf(name).live, stale: false } });
  return { ok: true };
}

function next(name) {
  if (!live[name] || live[name].stale || running.has(name) || live[name].pending.length) return;
  if (live[name].inbox.length) {
    const { text } = live[name].inbox.shift();
    emit(name, { ev: 'inbox', inbox: live[name].inbox });
    claudeOf(name).inbox = live[name].inbox.length;
    return ask(name, text);
  }
  const job = state.claude.schedule.find(j => j.session === name && j.state === 'waiting');
  if (!job) return;
  Object.assign(job, { state: 'sent', sentAt: Date.now(), idx: job.prompts.length });
  ask(name, job.prompts.join('\n\n'));
}

const isText = x => typeof x === 'string' && x.trim() !== '';
const UNREACHABLE = { ok: false, error: 'chat runner is not reachable' };
const signInUrl = id => `https://claude.com/cai/oauth/authorize?code=true&client_id=demo&state=${id}`;
const SIGNED_IN = { loggedIn: true, needsLogin: false };
state.claude.auth = Object.fromEntries(state.host.accounts.map(id => [id, { provider: state.settings.accounts.some(a => a.id === id && a.provider === 'codex') ? 'codex' : 'claude', ...SIGNED_IN, retry: [], login: null }]));

function signInStep(account, id, ms, login, change) {
  setTimeout(() => {
    const auth = state.claude.auth[account];
    if (auth.login?.id !== id) return;
    Object.assign(auth, change, { login: { ...auth.login, ...login } });
    pushState(false);
  }, ms);
}

function expire(session) {
  const auth = state.claude.auth[claudeOf(session).account];
  Object.assign(auth, { loggedIn: false, needsLogin: true, login: null, retry: [...new Set([...auth.retry, session])] });
  pushState(false);
}

const WRITES = {
  'pair/remove'(b) {
    const token = [...tokens.keys()].find(key => tokens.get(key) === b.id);
    if (!token) return [404, { error: 'unknown device' }];
    tokens.delete(token);
    return [200, { ok: true }];
  },
  send(b) {
    if (!files[b.session] || !isText(b.text)) return [400, { ok: false, error: 'not a chat session' }];
    if (live[b.session].stale) return [400, UNREACHABLE];
    const id = `m-${posts.length}`;
    live[b.session].inbox.push({ id, text: b.text, at: Date.now() });
    claudeOf(b.session).inbox = live[b.session].inbox.length;
    emit(b.session, { ev: 'inbox', inbox: live[b.session].inbox });
    next(b.session);
    return [200, { ok: true, id }];
  },
  schedule(b) {
    if (!files[b.session] || !Array.isArray(b.prompts) || !b.prompts.every(isText)) return [400, { ok: false, error: 'bad job' }];
    const job = { id: `job-sent-${posts.length}`, session: b.session, at: Date.now(), prompts: b.prompts, idx: 0, createdAt: Date.now(), state: 'waiting', sentAt: 0, whenFree: true };
    state.claude.schedule.push(job);
    pushState(true);
    setTimeout(() => next(b.session), 300);
    return [200, { ok: true, job }];
  },
  'schedule-now'(b) {
    const { schedule } = state.claude, job = schedule.find(j => j.id === b.id);
    if (!job) return [404, { error: 'gone' }];
    if (job.state !== 'waiting') return [409, { error: 'already sent' }];
    schedule.splice(schedule.indexOf(job), 1);
    pushState(true);
    return WRITES.send({ session: job.session, text: job.prompts.join('\n\n') });
  },
  'schedule-remove'(b) {
    const { schedule } = state.claude, job = schedule.find(j => j.id === b.id);
    if (job && job.state !== 'waiting') return [409, { ok: false, error: 'already sent' }];
    if (job) schedule.splice(schedule.indexOf(job), 1);
    pushState(true);
    return [200, { ok: true }];
  },
  key(b) {
    if (!files[b.session]) return [400, { error: 'not a chat session' }];
    if (b.key !== 'esc') return [400, { error: 'chat sessions only take esc (stop)' }];
    state.claude.schedule = state.claude.schedule.filter(j => j.session !== b.session || j.state !== 'waiting');
    if (live[b.session].stale) return [400, UNREACHABLE];
    interrupt(b.session);
    pushState(true);
    return [200, { ok: true }];
  },
  'hl-task-stop'(b) {
    if (!files[b.session]) return [404, { error: 'not a chat session' }];
    const snap = live[b.session];
    snap.tasks = snap.tasks.filter(t => t.id !== b.id);
    emit(b.session, { ev: 'tasks', tasks: snap.tasks });
    return [200, { ok: true }];
  },
  'chat-new'(b) {
    const at = state.projects.find(p => b.target?.kind === 'project' && p.id === b.target.id), { devRoot } = state.host;
    const cwd = at ? at.path : b.target?.kind === 'org' && state.projects.some(p => p.org === b.target.org) ? `${devRoot}/${b.target.org}` : b.target?.kind === 'root' ? devRoot : b.target ? null : b.cwd;
    if (!cwd) return [400, { ok: false, error: 'unknown target' }];
    if (!b.empty && !isText(b.text)) return [400, { ok: false, error: 'empty message' }];
    const name = `claude-chat-new-${++chatCount}`, account = b.account || 'personal';
    files[name] = [{ file: fileOf(sidFor(name)), turns: [] }];
    state.runtime.sessions = [...state.runtime.sessions, sessionOf({ name, project: at?.id || null, cwd, claude: { since: Date.now(), account, ctx: null, usage: null, ...(b.model && { model: b.model }), ...(b.effort && { effort: b.effort }) } })].sort((x, y) => x.name < y.name ? -1 : 1);
    live[name] = snapshotOf(name);
    pushState(true);
    if (!b.empty) ask(name, b.text);
    return [200, { ok: true, name, sessionId: sidFor(name), cwd, account, ...(b.empty ? { empty: true } : { sent: true }) }];
  },
  'side-open'(b) {
    const cl = !sides.has(b.session) && claudeOf(b.session), open = [...sides.values()].find(s => s.claude.side === b.session);
    if (!cl) return [404, { ok: false, error: 'unknown session' }];
    if (state.settings.accounts.some(a => a.id === cl.account && a.provider === 'codex')) return [400, { ok: false, error: 'Side chat does not work in a Codex chat' }];
    return [200, open ? { ok: true, name: open.name, existed: true } : openSide(b.session)];
  },
  stop(b) {
    if (!files[b.session]) return [200, { ok: true, note: 'not running' }];
    return [200, gone(b.session, true)];
  },
  'plan-answer'(b) {
    const plan = planOf(b.id), text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!plan) return [404, { ok: false, error: 'no such plan' }];
    if (!text || text.length > 2000) return [400, { ok: false, error: 'answer must be 1-2000 characters' }];
    if (/[\u0000-\u001f\u007f]/.test(b.text)) return [400, { ok: false, error: 'answer must be one line without control characters' }];
    return answerPlan(plan, b.q) ? [200, { ok: true, id: plan.id }] : [409, { ok: false, error: `no open question ${b.q}` }];
  },
  'plan-auto'(b) {
    const plan = plans.find(p => p.topic === b.topic && p.sessions.includes(b.session));
    if (b.on && !plan) return [404, { error: 'this chat has no such plan' }];
    if (b.on) state.claude.planAuto[b.session] = { session: b.session, id: plan.id, topic: plan.topic, at: Date.now(), firedAt: Date.now(), tries: 0 };
    else delete state.claude.planAuto[b.session];
    pushState(true);
    return [200, { ok: true, ...(!b.on && { told: true }) }];
  },
  'plan-archive'(b) {
    const plan = planOf(b.id);
    if (!plan) return [404, { ok: false, error: 'no such plan' }];
    const [repo, topic] = plan.id.split('/'), id = `${repo}/_archive/${iso(Date.now()).slice(0, 10)}-${topic}`;
    plans.splice(plans.indexOf(plan), 1);
    archivedPlans.set(id, plan);
    return [200, { ok: true, id }];
  },
  'plan-restore'(b) {
    const plan = archivedPlans.get(b.id);
    if (!plan) return [404, { ok: false, error: 'no such plan' }];
    archivedPlans.delete(b.id);
    plans.push(plan);
    return [200, { ok: true, id: plan.id }];
  },
  'push-subscribe'({ subscription: s }) {
    if (!isText(s?.endpoint) || !isText(s.keys?.p256dh) || !isText(s.keys?.auth)) return [400, { ok: false, error: 'bad subscription' }];
    pushSubs.add(s.endpoint);
    return [200, { ok: true, count: pushSubs.size }];
  },
  'push-unsubscribe'(b) { pushSubs.delete(b.endpoint); return [200, { ok: true }]; },
  'push-ios-subscribe'(b) {
    if (!/^(?:[0-9a-f]{2}){32,100}$/.test(b.token)) return [400, { ok: false, error: 'bad token' }];
    if (!isText(b.key) || Buffer.from(b.key, 'base64').length !== 32) return [400, { ok: false, error: 'bad key' }];
    if (!['sandbox', 'production'].includes(b.env)) return [400, { ok: false, error: 'bad env' }];
    iosSubs.add(b.token);
    return [200, { ok: true, count: iosSubs.size }];
  },
  'push-ios-unsubscribe'(b) { iosSubs.delete(b.token); return [200, { ok: true }]; },
  'auth/start'({ account }) {
    const auth = state.claude.auth[account], id = crypto.randomBytes(6).toString('hex'), startedAt = Date.now();
    if (!auth) return [400, { ok: false, error: 'unknown account' }];
    auth.login = { id, state: 'starting', url: null, deviceCode: null, startedAt, endsAt: startedAt + 15 * UNIT.m, message: 'Starting the login…' };
    pushState(false);
    if (auth.provider === 'codex') signInStep(account, id, 400, { state: 'waiting', url: 'https://auth.openai.com/codex/device', deviceCode: 'ABCD-12345' });
    else signInStep(account, id, 400, { state: 'waiting', url: signInUrl(id) });
    return [200, { ok: true, login: auth.login }];
  },
  'auth/code'({ account, id, code }) {
    const auth = state.claude.auth[account];
    if (!auth) return [400, { ok: false, error: 'unknown account' }];
    if (auth.login?.id !== id || auth.login.state !== 'waiting') return [409, { ok: false, error: 'Login expired, start again' }];
    signInStep(account, id, 0, { state: 'checking', message: 'Checking the code…' });
    if (code.startsWith('GOOD')) signInStep(account, id, 600, { state: 'ok', message: 'Signed in' }, SIGNED_IN);
    else signInStep(account, id, 600, { state: 'error', message: 'Login failed: That code was not accepted.' });
    return [200, { ok: true }];
  },
  'auth/cancel'({ account }) {
    if (!state.claude.auth[account]) return [400, { ok: false, error: 'unknown account' }];
    state.claude.auth[account].login = null;
    pushState(false);
    return [200, { ok: true }];
  },
  'auth/retry'({ session, dismiss }) {
    const auth = Object.values(state.claude.auth).find(a => a.retry.includes(session));
    if (!auth) return [409, { ok: false, error: 'Nothing to retry in this chat' }];
    if (!dismiss && auth.needsLogin) return [409, { ok: false, error: 'Authenticate first' }];
    auth.retry = auth.retry.filter(name => name !== session);
    pushState(false);
    if (!dismiss) return WRITES.send({ session, text: 'Go on' });
    return [200, { ok: true }];
  },
  'codex-models': () => [200, { models: [{ id: 'gpt-demo', name: 'Demo model', isDefault: true, efforts: ['low', 'high'] }] }],
  watching(b) {
    const ok = /^[A-Za-z0-9_-]{6,40}$/.test(b.id) && (b.session === null || typeof b.session === 'string');
    return ok ? [200, { ok }] : [400, { ok }];
  },
  clientlog: () => [200, { ok: true }],
  'claude-seen'(b) {
    if (!files[b.session]) return [200, { ok: true, seenAt: 0 }];
    setClaude(b.session, { seenAt: Date.now(), unseen: false });
    return [200, { ok: true, seenAt: claudeOf(b.session).seenAt }];
  },
  'claude-handled'(b) {
    if (!files[b.session]) return [404, { ok: false, error: 'unknown chat' }];
    setClaude(b.session, { unseen: false });
    return [200, { ok: true, handledAt: Date.now() }];
  },
  'claude-unread'(b) {
    if (!files[b.session]) return [404, { ok: false, error: 'unknown chat' }];
    setClaude(b.session, { unseen: true });
    return [200, { ok: true }];
  },
  'claude-long-dismiss'(b) {
    if (!files[b.session]) return [404, { ok: false, error: 'unknown chat' }];
    setClaude(b.session, { long: undefined });
    return [200, { ok: true }];
  },
  'transcribe/warm'() {
    if (!voice.loaded && !voice.starting) { voice.starting = true; setTimeout(() => Object.assign(voice, { loaded: true, starting: false }), WARM_MS); }
    return [200, { ok: true, onDemand: true, ...voice }];
  },
  'hl-answer'(b) {
    if (!files[b.session]) return [404, { error: 'not a chat session' }];
    if (live[b.session].stale) return [409, UNREACHABLE];
    const snap = live[b.session], req = snap.pending.find(x => x.rid === b.rid);
    if (!req || !['allow', 'deny'].includes(b.decision)) return [409, { ok: false, error: 'no such request' }];
    snap.pending = snap.pending.filter(x => x !== req);
    emit(b.session, { ev: 'resolved', rid: req.rid });
    const step = files[b.session][0].turns.at(-1).steps.at(-1);
    step.done = true;
    if (b.decision === 'deny') step.error = true;
    if (b.answers && step.qs) step.answers = step.qs.map(q => b.answers[q] || '');
    begin(b.session);
    return [200, { ok: true }];
  },
  answer(b) {
    const req = live[b.session]?.pending[0];
    if (!files[b.session]) return [400, { error: 'not a chat session' }];
    if (!req || live[b.session].stale || req.kind !== 'permission' || (Number.isFinite(b.since) && b.since !== req.at)) return [409, { ok: false, error: 'that question is no longer open — open the app' }];
    return WRITES['hl-answer']({ session: b.session, rid: req.rid, decision: b.choice });
  },
};
const QUIET = new Set(['watching', 'claude-seen', 'clientlog', 'transcribe/warm']);
const UPLOADS = {
  'paste-image'(data, q) {
    const ext = q.get('ext') || 'png', given = path.basename(q.get('name') || `paste.${ext}`), stem = path.basename(given, path.extname(given)), dir = '/home/demo/dev/.pasted/demo/';
    let name = given;
    for (let i = 2; uploads.has(dir + name); i++) name = `${stem}-${i}${path.extname(given)}`;
    uploads.set(dir + name, data);
    return [200, { ok: true, path: dir + name, size: data.length }];
  },
  transcribe(data, q) {
    if (!data.length) return [400, { error: 'no audio' }];
    Object.assign(voice, { loaded: true, starting: false });
    return [200, { text: 'Keep the filters when I go back.', lang: q.get('lang') || 'en', prob: 0.98, secs: 2.4, took: 0.3, hint: null }];
  },
};

function pair(b) {
  const code = String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (wrongCodes >= WRONG_CODES_MAX) return [429, { ok: false, error: 'Too many wrong codes, try again in a minute' }];
  if (code !== CODE) {
    const [status, error] = REFUSED_CODES[code] || REFUSED_CODES.EXPD2345;
    if (status === 400) wrongCodes++;
    return [status, { ok: false, error }];
  }
  const id = crypto.randomBytes(8).toString('hex');
  if (b.kind !== 'tool') return [200, { ok: true, id }];
  const token = crypto.randomBytes(32).toString('base64url');
  tokens.set(token, id);
  return [200, { ok: true, id, token }];
}

function transcript(name, q) {
  if (!files[name]) return { total: 0, turns: [], size: 0, mtime: 0, pending: null, empty: true, sig: 'empty', touched: [], cwd: null, sessionId: null, noHooks: true };
  const [{ file, turns }] = files[name], n = Math.min(200, +q.get('n') || 40), cl = claudeOf(name);
  const shown = turns.slice(-n).map(withHash), size = JSON.stringify(turns).length, ver = [size, n, cl.state].join(':');
  if (q.get('v') === ver) return { same: true };
  const open = ['working', 'permission'].includes(cl.state), last = turns.at(-1);
  const waiting = last?.steps?.findLast(x => x.k === 'tool' && !x.done);
  const page = turns.length ? { total: turns.length, turns: shown, size, mtime: START + 0.5, pending: waiting ? waiting.what : null, since: open ? cl.since : null, more: false, sig: hash(shown.map(t => t.h).join() + open) }
    : { total: 0, turns: [], size: 0, mtime: 0, pending: null, empty: true, sig: 'empty' };
  return { ...page, touched: [], cwd: cl.cwd, sessionId: cl.sessionId, file, past: files[name].length > 1, ver };
}
const withHash = t => ({ ...t, h: hash(JSON.stringify(t)) });

function older(name, q) {
  const list = files[name] || [], n = Math.min(200, Math.max(1, +q.get('n') || 40)), at = list.findIndex(f => sidOf(f.file) === q.get('sid'));
  for (let i = at; i >= 0 && i < list.length; i++) {
    const { file, turns } = list[i], before = i === at ? q.get('before') : null;
    const found = before ? turns.findIndex(t => t.id === before) : turns.length;
    const end = found < 0 ? turns.findLastIndex(t => t.ts <= +q.get('ts')) + 1 : found, start = Math.max(0, end - n);
    if (end) return { turns: turns.slice(start, end).map(withHash), more: start > 0 || i < list.length - 1, cover: found < 0, cut: false, file };
  }
  return { turns: [], more: false };
}

function tool(q) {
  const id = q.get('id') || '', from = q.get('file');
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) return [400, { error: 'bad id' }];
  const file = from ? Object.values(files).flat().find(f => f.file === from) : files[q.get('session')]?.[0];
  if (!file) return [404, { error: 'no transcript' }];
  const step = file.turns.flatMap(t => t.steps || []).find(x => x.id === id);
  if (!step) return [404, { error: 'tool call not found' }];
  if (tools[id]) {
    const { qa } = tools[id], answered = qa && { qa: qa.map((x, i) => ({ ...x, a: step.answers?.[i] || '' })) };
    return [200, { id, ...tools[id], ...answered, done: step.done, error: !!step.error }];
  }
  const head = { id, name: step.name, done: step.done, error: !!step.error };
  if (step.name === 'Bash') return [200, { ...head, cmd: step.cmd, desc: step.desc, out: 'Done.' }];
  if (step.name === 'Edit' || step.name === 'Write') return [200, { ...head, file: step.file, hunks: [{ o: 1, n: 1, lines: [...Array(step.del || 0).fill('-const before = 1;'), ...Array(step.add).fill('+const after = 2;')] }], more: false }];
  return [200, { ...head, input: JSON.stringify({ file_path: step.file, pattern: step.pattern, query: step.query, url: step.url }, null, 2), out: 'A made-up result.' }];
}

const EMPTY = {
  specialists: { ok: true, root: '', specialists: [], iconKeys: [] }, checkpoints: { items: [], busy: false },
  prompts: { prompts: [] }, paths: { items: [] }, subagents: { agents: [] }, worktrees: { items: [] }, history: { items: [] },
};

const PULLS = ['open', 'draft', 'merged', 'closed'];
function pullOf(repo, number) {
  if (!PULLS[number - 1]) return [404, { error: 'no pull request' }];
  return [200, { repo, number, title: 'Keep the cart when the page is reloaded', author: 'ann', state: PULLS[number - 1] }];
}

function get(url) {
  const [route, name] = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent), q = url.searchParams;
  if (route === 'version') return [200, { v: 'fixtures', deviceCache: false, ...api }];
  if (route === 'transcribe') return [200, { ok: true, onDemand: true, ...voice }];
  if (route === 'push' && name === 'key') return [200, { key: pushKey, subs: pushSubs.size }];
  if (route === 'paste-image') return [405, { error: 'POST only' }];
  if (route === 'locate-file') return locate(q.get('p') || '');
  if (route === 'app-update') return [200, { build: 1, stores: { ios: { build: 1, fingerprint: 'ios' }, android: { build: 1, fingerprint: 'android' } } }];
  if (route === 'pull') return pullOf(q.get('repo'), Number(q.get('number')));
  if (route === 'read') return content(q.get('path') || '');
  if (route === 'tree') return tree(q.get('path') || '');
  if (route === 'state') return [200, { ...state, stats: lastStats, statsHistory }];
  if (route === 'plans') return [200, { plans: plans.map(summaryOf).sort((a, b) => b.mtime - a.mtime), requests: [] }];
  if (route === 'plan') { const plan = planOf(decodeURIComponent(url.pathname.slice(10))); return plan ? [200, detailOf(plan)] : [404, { error: 'no such plan' }]; }
  if (route === 'transcript') return [200, transcript(name, q)];
  if (route === 'transcript-past') return [200, older(name, q)];
  if (route === 'transcript-tool') return tool(q);
  if (route === 'glance') return files[name] ? [200, { now: 'Running the tests', nowAt: Date.now(), steps: ['Read cart.ts', 'Edit cart.ts'], turnAt: START, agents: [], commands: [{ what: 'npm run watch', at: START }], servers: [{ what: 'vite', port: 5173 }] }] : [404, { error: 'unknown chat' }];
  return [200, EMPTY[route] || {}];
}

function locate(p) {
  if (!path.isAbsolute(p)) return [400, { error: 'bad path' }];
  const at = state.projects.find(x => p.startsWith(x.path + '/')), name = path.basename(p);
  const found = ['images', 'files'].map(dir => path.join(FIXTURES, dir, name)).find(file => fs.existsSync(file));
  if (at) return [200, { id: at.id, rel: path.relative(at.path, p), name, size: found ? fs.statSync(found).size : 2048, mtime: START }];
  if (uploads.has(p)) return [200, { id: 'uploads', rel: name, name, size: uploads.get(p).length, mtime: START }];
  if (!p.startsWith('/home/demo/Downloads/')) return [404, { error: 'not in a project, Downloads or uploads' }];
  if (!found) return [404, { error: 'this file no longer exists' }];
  return [200, { id: '_downloads', rel: name, name, size: fs.statSync(found).size, mtime: START }];
}

function tree(rel) {
  const files = ['images', 'files'].flatMap(dir => fs.readdirSync(path.join(FIXTURES, dir)).map(name => ({ dir, name })));
  const entries = files.map(({ dir, name }, i) => ({ name, type: 'file', path: rel ? `${rel}/${name}` : name, size: fs.statSync(path.join(FIXTURES, dir, name)).size, mtime: START - i * 3600000, status: null }));
  if (!rel) entries.unshift({ name: 'spring-campaign', type: 'dir', path: 'spring-campaign', changed: 0, skip: false, mtime: START - 1800000 });
  return [200, { path: rel, entries, git: false, sub: '' }];
}

function content(rel) {
  const file = path.join(FIXTURES, 'files', path.basename(rel));
  if (!fs.existsSync(file)) return [400, { error: 'this file no longer exists' }];
  const text = fs.readFileSync(file, 'utf8');
  return [200, { path: rel, size: Buffer.byteLength(text), mtime: START, binary: false, truncated: false, text }];
}

function openStream(req, res, set, name) {
  const zip = /\bgzip\b/.test(req.headers['accept-encoding'] || '') && zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH });
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', ...(zip && { 'content-encoding': 'gzip', vary: 'accept-encoding' }) });
  if (zip) zip.pipe(res);
  const stream = { name, res, out: zip || res, silent: hangNew };
  set.add(stream);
  res.on('close', () => { set.delete(stream); if (zip) zip.destroy(); });
  if (hangNew) res.flushHeaders(); else stream.out.write(': hi\n\n');
  return stream;
}

function events(req, res) {
  const stream = openStream(req, res, watchers);
  write(stream, 'state', { ...base, seq });
  write(stream, 'history', statsHistory);
  write(stream, 'stats', lastStats);
}

function liveStream(req, res, name) {
  if (!live[name]) return json(res, 404, { error: 'not a chat session' });
  if (name === LIVE && !running.size && live[name].state === 'working') begin(name);
  write(openStream(req, res, listeners, name), 'snapshot', live[name]);
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function sendFile(res, root, rel) {
  const file = path.join(root, path.normalize('/' + rel));
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
}

function sendUpload(res, p) {
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream', 'cache-control': 'private, max-age=3600' });
  res.end(uploads.get(p));
}

function sendImage(res, p) {
  const [status, body] = locate(p);
  if (status !== 200) return json(res, status, body);
  if (!/\.(png|jpe?g|gif|webp)$/i.test(p)) return json(res, 400, { error: 'not an image' });
  if (uploads.has(p)) return sendUpload(res, p);
  sendFile(res, path.join(FIXTURES, 'images'), path.basename(p));
}

function sendDownload(req, res, id, rel) {
  const upload = id === 'uploads' && [...uploads.keys()].find(p => path.basename(p) === rel);
  const file = ['images', 'files'].map(dir => path.join(FIXTURES, dir, path.basename(rel))).find(at => fs.existsSync(at));
  if (!upload && !file) return json(res, 404, { error: 'not found' });
  const data = upload ? uploads.get(upload) : fs.readFileSync(file);
  const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '') || [];
  const start = Number(from || 0), end = Math.min(to ? Number(to) : Infinity, data.length - 1);
  res.writeHead(from ? 206 : 200, {
    'content-type': TYPES[path.extname(rel)] || 'application/octet-stream', 'accept-ranges': 'bytes', 'content-length': end - start + 1,
    ...(from && { 'content-range': `bytes ${start}-${end}/${data.length}` }),
  });
  res.end(data.subarray(start, end + 1));
}

function sendIcon(res, id) {
  const root = path.join(FIXTURES, 'icons'), file = fs.readdirSync(root).find(name => path.parse(name).name === id);
  if (!file) return json(res, 404, { error: 'not found' });
  sendFile(res, root, file);
}

function post(req, res, route, q) {
  const chunks = [], upload = UPLOADS[route];
  let size = 0;
  req.on('data', c => { size += c.length; if (size <= UPLOAD_MAX) chunks.push(c); });
  req.on('end', () => {
    if (size > UPLOAD_MAX) return json(res, 413, { error: 'too large' });
    const data = Buffer.concat(chunks);
    let body;
    if (upload) body = { ...Object.fromEntries(q), size };
    else try { body = JSON.parse(data); } catch { return json(res, 400, { error: 'bad json' }); }
    const answerWith = (status, reply) => setTimeout(() => json(res, status, reply), slowMs);
    if (route === 'pair') return answerWith(...pair(body));
    if (!upload && !Object.hasOwn(WRITES, route)) return answerWith(200, { ok: true });
    const quiet = QUIET.has(route), run = () => upload ? upload(data, q) : WRITES[route](body);
    posts.push({ path: `/api/${route}`, body, ...(quiet && { quiet }) });
    if (!quiet && failNext) { const { status, error } = failNext; failNext = null; return answerWith(status, { ok: false, error }); }
    if (!quiet && lostNext) { const { taken } = lostNext; lostNext = null; if (taken) run(); return res.destroy(); }
    answerWith(...run());
  });
}

const drop = () => { for (const { res } of [...watchers, ...listeners]) res.destroy(); };
const SWITCHES = {
  '/_posts': q => {
    const shown = q.get('all') === '1' ? [...posts] : posts.filter(p => !p.quiet);
    if (q.get('clear') === '1') posts.length = 0;
    return { posts: shown.map(({ path: to, body }) => ({ path: to, body })) };
  },
  '/_drop': drop,
  '/_gap': () => { skipPatch = true; },
  '/_fail': q => { failNext = { status: +q.get('status') || 500, error: q.get('error') || 'failed on purpose' }; },
  '/_hang': q => { if (q.has('new')) hangNew = q.get('new') === '1'; else for (const stream of [...watchers, ...listeners]) stream.silent = true; },
  '/_slow': q => { slowMs = +q.get('ms') || 0; },
  '/_lost': q => { lostNext = { taken: q.get('taken') !== '0' }; },
  '/_ask': q => replaceAsk(q.get('session') || ASKING),
  '/_expire': q => expire(q.get('session') || ASKING),
  '/_gone': q => { const name = q.get('session') || ASKING; return q.get('back') === '1' ? comeBack(name) : gone(name, q.get('forgotten') === '1'); },
  '/_plan': q => { const plan = planOf(q.get('id') || plans[0].id); if (!plan) return { ok: false, error: 'no such plan' }; advancePlan(plan); },
  '/_leaks': () => ({ leaks: leaks.splice(0) }),
  '/_unpair': () => { tokens.clear(); drop(); },
  '/_api': q => { for (const key of ['api', 'apiMin']) { if (!q.has(key)) continue; if (q.get(key)) api[key] = +q.get(key); else delete api[key]; } },
};

function allowed({ headers, method }, pathname) {
  if (pathname === '/api/pair' || (pathname === '/api/version' && method === 'GET')) return true;
  const [, token] = (headers.authorization ? /^Bearer ([A-Za-z0-9_-]{43})$/ : /(?:^|; )bd_device=([A-Za-z0-9_-]{43})(?:;|$)/).exec(headers.authorization || headers.cookie || '') || [];
  return tokens.has(token);
}

function foreign({ headers }) {
  const { origin, host, 'sec-fetch-site': site } = headers;
  return (site && !['same-origin', 'none'].includes(site)) || (origin && (!URL.canParse(origin) || new URL(origin).host !== host));
}

function handle(req, res) {
  const url = new URL(req.url, 'http://localhost'), { pathname, searchParams: q } = url;
  if (Object.hasOwn(SWITCHES, pathname)) return json(res, 200, SWITCHES[pathname](q) || { ok: true });
  if (pathname === '/elsewhere.mp4') {
    leaks.push(Boolean(req.headers.authorization || req.headers.cookie));
    return sendDownload(req, res, '_downloads', 'spring-teaser.mp4');
  }
  if (pathname.startsWith('/icons/')) return sendFile(res, path.join(FIXTURES, 'icons'), path.basename(pathname));
  if (!pathname.startsWith('/api/')) return sendFile(res, PUBLIC, decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
  if (foreign(req)) return json(res, 403, { error: 'cross-origin request refused' });
  if (!allowed(req, pathname)) return json(res, 401, { error: 'This device is not paired', pair: true });
  if (req.method === 'POST') return post(req, res, pathname.slice(5), q);
  setTimeout(() => read(req, res, url), slowMs);
}

function read(req, res, url) {
  const { pathname, searchParams: q } = url;
  if (pathname === '/api/pair') return json(res, 200, { mode: 'on', paired: allowed(req) });
  if (pathname === '/api/events') return events(req, res);
  if (pathname.startsWith('/api/hl-live/')) return liveStream(req, res, decodeURIComponent(pathname.slice(13)));
  if (pathname.startsWith('/api/icon/')) return sendIcon(res, decodeURIComponent(pathname.slice(10)));
  if (pathname.startsWith('/api/download/')) return sendDownload(req, res, decodeURIComponent(pathname.slice(14)), q.get('path') || '');
  if (pathname === '/api/locate-file' && q.get('image') === '1') return sendImage(res, q.get('p') || '');
  json(res, ...get(url));
}

const port = +(process.argv.slice(2).find(x => !x.startsWith('--')) ?? 8799);
const server = http.createServer(handle);
server.listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}`));
setInterval(tick, 2000);
setInterval(() => { sample(Date.now()); for (const stream of watchers) write(stream, 'stats', lastStats); }, STATS_MS);
setInterval(() => { for (const stream of watchers) write(stream, 'ping', 1); }, 20000);
setInterval(() => { for (const stream of listeners) write(stream, 'ping', 1); }, 15000);
