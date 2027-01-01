import type {
  Dropped,
  InboxMessage,
  Link,
  OutboxItem,
  Ports,
  QueuedMessage,
  ScheduleJob,
  SendMode,
  Server,
  TaskStop,
  Turn,
  WriteReply,
} from './contract';

export type WriteOutcome = { at?: number } & (
  | { kind: 'ok'; reply: WriteReply }
  | { kind: 'refused'; status: number; error: string; dropped: boolean }
  | { kind: 'unpaired'; error: string }
  | { kind: 'unconfirmed'; error: string }
);

export type Write = (path: string, body: Record<string, unknown>) => Promise<WriteOutcome>;

export type WriteResult =
  | { ok: true }
  | { ok: false; reason: 'gone' | 'busy' | 'offline' | 'unpaired' | 'unconfirmed' | 'refused'; error: string };

export interface Evidence {
  turns?: Turn[];
  inbox?: InboxMessage[];
  dropped?: Dropped[];
  jobs?: ScheduleJob[];
  ahead?: number;
}

export interface OutboxOptions {
  ports: Pick<Ports, 'now' | 'newId' | 'kv' | 'after'>;
  write: Write;
  link(): Link;
  onUnpaired?(): void;
}

export interface Outbox {
  items(session: string): OutboxItem[];
  draft(session: string): string;
  setDraft(session: string, text: string): void;
  send(session: string, text: string, mode: SendMode): Promise<OutboxItem>;
  sendAgain(session: string, id: string): Promise<WriteResult>;
  resend(session: string, msgId: string, text: string): Promise<WriteResult>;
  msgIds(session: string): string[];
  discard(session: string, id: string): void;
  sendQueued(session: string, jobId: string): Promise<WriteResult>;
  editQueued(session: string, jobId: string): Promise<WriteResult>;
  removeQueued(session: string, jobId: string): Promise<WriteResult>;
  stop(session: string): Promise<WriteResult>;
  stopTask(session: string, id: string): Promise<WriteResult>;
  taskStops(session: string): ReadonlyMap<string, TaskStop>;
  observe(session: string, evidence: Evidence): void;
  subscribe(fn: (session: string) => void): () => void;
}

interface Entry extends OutboxItem {
  msgId?: string;
  receipt: string | null;
  before: string[];
  listed: boolean;
  aliveAt: number;
  ahead: number | null;
}

interface Receipt {
  id: string;
  text: string;
  at: number;
  madeAt: number;
  job: string | null;
  inbox: string | null;
  turn: string | null;
  spent: boolean;
  slack: number;
}

interface Pull {
  job: string;
  text: string;
  madeAt: number;
  phase: 'asking' | 'unsure' | 'missing' | 'removed';
}

interface Box {
  draft: string;
  entries: Entry[];
  receipts: Receipt[];
  pulls: Pull[];
}

interface Room extends Box {
  evidence: Required<Omit<Evidence, 'ahead' | 'jobs'>> & Pick<Evidence, 'jobs'>;
  chain: Promise<unknown>;
  jobWrites: Set<string>;
  removed: Set<string>;
  stopping: Promise<WriteResult> | null;
  taskStops: ReadonlyMap<string, TaskStop>;
}

export const WRITE_TIMEOUT_MS = 20000;
export const DOUBLE_TAP_MS = 1000;
export const TASK_STOP_SENT_MS = 10000;
export const TASK_STOP_FAILED_MS = 5000;
const CLOCK_SLACK_MS = 60000;
const MEASURED_SLACK_MS = 5000;
const SENT_KEPT_MS = 300000;
const RECEIPT_KEPT_MS = 86400000;
const NO_JOB = '';
const TRANSCRIPT_TEXT_MAX = 4000;

const NOT_CONFIRMED = 'Not confirmed';
const NO_CONNECTION = 'No connection to the server';
const NOT_PAIRED = 'This phone is not paired any more';
const MAYBE_TAKEN = ['runner did not answer', 'runner went away'];
const SHUT: Partial<Record<Link, string>> = {
  offline: NO_CONNECTION,
  unpaired: NOT_PAIRED,
  'app-too-old': 'Update the app',
  'server-too-old': 'Update the server',
};

function objectOf(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function outcomeOf(status: number, reply: Record<string, unknown> | null): WriteOutcome {
  if (status === 401 && reply?.pair === true) return { kind: 'unpaired', error: NOT_PAIRED };
  const error = typeof reply?.error === 'string' ? reply.error : '';
  if (status === 502 || status === 504 || MAYBE_TAKEN.includes(error)) return { kind: 'unconfirmed', error: NOT_CONFIRMED };
  if (reply?.ok === false || (status >= 400 && status < 500 && status !== 408)) {
    return { kind: 'refused', status, error: error || `The server refused it (${status})`, dropped: reply?.refused === true };
  }
  if (status >= 200 && status < 300 && reply) return { kind: 'ok', reply: { ...reply, ok: true } };
  return { kind: 'unconfirmed', error: NOT_CONFIRMED };
}

export function createWrite(ports: Pick<Ports, 'http' | 'after'>, server: Pick<Server, 'url' | 'token'>): Write {
  const root = server.url.replace(/\/+$/, '');
  return (path, body) =>
    new Promise(resolve => {
      const abort = new AbortController();
      const cancel = ports.after(WRITE_TIMEOUT_MS, () => {
        resolve({ kind: 'unconfirmed', error: NOT_CONFIRMED });
        abort.abort();
      });
      const post = async (): Promise<WriteOutcome> => {
        const response = await ports.http({
          method: 'POST',
          url: `${root}/api/${path}`,
          headers: { authorization: `Bearer ${server.token}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: abort.signal,
        });
        const reply = objectOf(await response.text().catch(() => ''));
        const at = reply ? Date.parse(response.headers.date ?? '') : NaN;
        return { ...outcomeOf(response.status, reply), ...(at && { at }) };
      };
      post()
        .catch((): WriteOutcome => ({ kind: 'unconfirmed', error: NOT_CONFIRMED }))
        .then(outcome => {
          cancel();
          resolve(outcome);
        });
    });
}

const keyOf = (text: string) => {
  const whole = text.trim();
  const cut = whole.length > TRANSCRIPT_TEXT_MAX ? `${whole.slice(0, TRANSCRIPT_TEXT_MAX)}…` : whole;
  return cut.replace(/\s+/g, ' ');
};
const linesOf = (text: string) => `\n${text}\n`;

const isOpen = (job: ScheduleJob) => job.state === 'waiting' || job.state === 'running';
const compactsFirst = (job: ScheduleJob) => job.prompts[0] === '/compact' && job.prompts.length > 1;
const textOf = (job: ScheduleJob) => job.prompts.slice(Math.max(job.idx, compactsFirst(job) ? 1 : 0)).join('\n\n');
const wholeOf = (job: ScheduleJob) => job.prompts.slice(compactsFirst(job) ? 1 : 0).join('\n\n');
const sendIdOf = (job: ScheduleJob) => `${job.msgId ?? job.id}${job.idx ? `.${job.idx}` : ''}`;
const inboxKey = (message: InboxMessage) => `${message.id}@${message.at}`;
const msgIdOf = (entry: Entry) => entry.msgId ?? entry.id;

export function queuedMessages(jobs: ScheduleJob[], session: string): QueuedMessage[] {
  return jobs
    .filter(job => job.session === session && job.whenFree === true && job.state === 'waiting')
    .map(job => ({ id: job.id, text: textOf(job), at: job.createdAt, from: 'schedule' }));
}

const storeKey = (session: string) => `outbox.${session}`;
const publicOf = ({ id, session, text, mode, state, at, error }: Entry): OutboxItem => ({ id, session, text, mode, state, at, error });

const savedList = <T extends object>(value: unknown, text: (keyof T)[], numbers: (keyof T)[]): T[] =>
  Array.isArray(value)
    ? value.filter(
        (one: T | null) =>
          !!one && text.every(key => typeof one[key] === 'string') && numbers.every(key => typeof one[key] === 'number'),
      )
    : [];

export function createOutbox({ ports, write, link, onUnpaired }: OutboxOptions): Outbox {
  const rooms = new Map<string, Room>();
  const listeners = new Set<(session: string) => void>();
  let ahead: number | null = null;

  const load = (session: string): Box => {
    const saved = objectOf(ports.kv.get(storeKey(session)) ?? '');
    return {
      draft: typeof saved?.draft === 'string' ? saved.draft : '',
      entries: savedList<Entry>(saved?.entries, ['id', 'session', 'text', 'mode', 'state'], ['at', 'aliveAt'])
        .filter(entry => Array.isArray(entry.before))
        .map(entry => ({ ...entry, ahead: entry.ahead ?? ahead }))
        .map(entry => (entry.state === 'sending' ? { ...entry, state: 'unconfirmed', error: NOT_CONFIRMED } : entry)),
      receipts: savedList<Receipt>(saved?.receipts, ['id', 'text'], ['at', 'madeAt']).map(receipt => ({
        ...receipt,
        slack: receipt.slack ?? CLOCK_SLACK_MS,
      })),
      pulls: savedList<Pull>(saved?.pulls, ['job', 'text', 'phase'], ['madeAt']).map(pull =>
        pull.phase === 'asking' ? { ...pull, phase: 'unsure' } : pull,
      ),
    };
  };

  const roomOf = (session: string): Room => {
    const known = rooms.get(session);
    if (known) return known;
    const room: Room = {
      ...load(session),
      evidence: { turns: [], inbox: [], dropped: [] },
      chain: Promise.resolve(),
      jobWrites: new Set(),
      removed: new Set(),
      stopping: null,
      taskStops: new Map(),
    };
    rooms.set(session, room);
    return room;
  };

  const save = (session: string) => {
    const room = roomOf(session);
    const young = (one: { madeAt: number }) => ports.now() - one.madeAt < RECEIPT_KEPT_MS;
    room.receipts = room.receipts.filter(receipt => young(receipt) || room.entries.some(entry => entry.receipt === receipt.id));
    room.pulls = room.pulls.filter(young);
    const { draft, receipts, pulls } = room;
    const entries = room.entries.filter(entry => entry.state !== 'failed');
    if (!draft && !entries.length && !receipts.length && !pulls.length) ports.kv.remove(storeKey(session));
    else ports.kv.set(storeKey(session), JSON.stringify({ draft, entries, receipts, pulls }));
  };

  const changed = (session: string) => {
    save(session);
    for (const fn of [...listeners]) fn(session);
  };

  const setAhead = (next: number) => {
    ahead = next;
    for (const room of rooms.values()) for (const entry of room.entries) entry.ahead ??= next;
  };

  const markTask = (session: string, id: string, stop: TaskStop | null) => {
    const room = roomOf(session);
    const next = new Map(room.taskStops);
    if (stop) next.set(id, stop);
    else next.delete(id);
    room.taskStops = next;
    changed(session);
  };

  const expireTask = (session: string, id: string, stop: TaskStop, ms: number) =>
    ports.after(ms, () => {
      if (roomOf(session).taskStops.get(id) === stop) markTask(session, id, null);
    });

  const sentAt = (entry: Entry) => entry.at + (entry.ahead ?? 0);
  const slackOf = (entry: Entry) => (entry.ahead === null ? CLOCK_SLACK_MS : MEASURED_SLACK_MS);

  const drop = (room: Room, entry: Entry) => {
    room.entries = room.entries.filter(other => other !== entry);
  };

  const forget = (room: Room, job: string) => {
    room.removed.add(job);
    const gone = room.receipts.filter(receipt => receipt.job === job).map(receipt => receipt.id);
    room.entries = room.entries.filter(entry => !entry.receipt || !gone.includes(entry.receipt));
    room.receipts = room.receipts.filter(receipt => receipt.job !== job);
  };

  const outOfDraft = (room: Room, text: string) => {
    room.draft = linesOf(room.draft).replace(linesOf(text), () => '\n').slice(1, -1);
  };

  const backToDraft = (room: Room, text: string) => {
    room.draft = room.draft.trim() ? `${text}\n${room.draft}` : text;
  };

  const fail = (room: Room, entry: Entry, error: string) => {
    Object.assign(entry, { state: 'failed', error });
    backToDraft(room, entry.text);
  };

  const jobOf = (room: Room, id: string | null | undefined) => (id ? room.evidence.jobs?.find(job => job.id === id) : undefined);
  const receiptOf = (room: Room, entry: Entry) => room.receipts.find(receipt => receipt.id === entry.receipt);
  const isWaiting = (room: Room, receipt: Receipt) => {
    const job = jobOf(room, receipt.job);
    return !!job && isOpen(job);
  };
  const messageOf = (room: Room, receipt: Receipt) =>
    room.evidence.inbox.find(message => receipt.inbox === inboxKey(message) || receipt.inbox === message.id);

  const receive = (room: Room, text: string, at: number, stage: Partial<Receipt>): Receipt => {
    const receipt: Receipt = {
      id: ports.newId(), text, at, madeAt: ports.now(), job: null, inbox: null, turn: null, spent: false, slack: MEASURED_SLACK_MS, ...stage,
    };
    room.receipts.push(receipt);
    return receipt;
  };

  const firstOf = (receipts: Receipt[], ...wishes: ((receipt: Receipt) => boolean)[]) => {
    for (const wish of wishes) {
      const found = receipts.find(wish);
      if (found) return found;
    }
    return receipts[0];
  };

  const track = (room: Room, extra?: string) => {
    const { turns, inbox, jobs = [] } = room.evidence;
    const sent = new Set([...room.entries.map(entry => keyOf(entry.text)), ...(extra === undefined ? [] : [keyOf(extra)])]);
    const known = new Set([...sent, ...room.receipts.map(receipt => receipt.text)]);

    for (const job of jobs) {
      const text = keyOf(wholeOf(job));
      const removed = room.removed.has(job.id);
      if (!known.has(text) || job.state === 'failed' || (removed && isOpen(job)) || room.receipts.some(receipt => receipt.job === job.id)) continue;
      const same = isOpen(job)
        ? undefined
        : room.receipts.find(
            receipt => receipt.text === text && receipt.job === null && job.createdAt <= receipt.at + receipt.slack,
          );
      if (same) Object.assign(same, { job: job.id, at: Math.min(same.at, job.createdAt) });
      else if (sent.has(text)) receive(room, text, job.createdAt, { job: job.id, spent: removed });
    }

    const arrive = (message: InboxMessage) => {
      const text = keyOf(message.text);
      const key = inboxKey(message);
      if (!known.has(text) || room.receipts.some(receipt => receipt.inbox === key)) return;
      const same =
        room.receipts.find(receipt => receipt.text === text && receipt.inbox === message.id) ??
        firstOf(
          room.receipts.filter(
            receipt =>
              receipt.text === text &&
              receipt.inbox === null &&
              (receipt.turn ? message.at <= receipt.at + receipt.slack : message.at >= receipt.at - receipt.slack),
          ),
          receipt => !isWaiting(room, receipt),
        );
      if (same) Object.assign(same, { inbox: key, at: message.at, slack: MEASURED_SLACK_MS });
      else if (sent.has(text)) receive(room, text, message.at, { inbox: key });
    };

    const land = (turn: Turn, ts: number) => {
      const text = keyOf(turn.text ?? '');
      if (turn.role !== 'user' || !known.has(text) || room.receipts.some(receipt => receipt.turn === turn.id)) return;
      const same = firstOf(
        room.receipts.filter(receipt => receipt.text === text && !receipt.turn && ts >= receipt.at - receipt.slack),
        receipt => !!receipt.inbox && !messageOf(room, receipt),
        receipt => !!receipt.inbox,
        receipt => !isWaiting(room, receipt),
      );
      if (same) same.turn = turn.id;
      else if (sent.has(text)) receive(room, text, ts, { turn: turn.id });
    };

    const steps = [
      ...inbox.map(message => ({ at: message.at, read: () => arrive(message) })),
      ...turns.flatMap(turn => {
        const { ts } = turn;
        return typeof ts === 'number' ? [{ at: ts, read: () => land(turn, ts) }] : [];
      }),
    ];
    for (const step of steps.sort((a, b) => a.at - b.at)) step.read();
  };

  const freeReceipt = (room: Room, entry: Entry) =>
    room.receipts
      .filter(
        receipt =>
          !receipt.spent &&
          receipt.text === keyOf(entry.text) &&
          receipt.at >= sentAt(entry) - slackOf(entry) &&
          !entry.before.includes(receipt.id),
      )
      .sort((a, b) => a.at - b.at)[0];

  const take = (entry: Entry, receipt: Receipt) => {
    receipt.spent = true;
    entry.receipt = receipt.id;
  };

  const acknowledge = (room: Room, entry: Entry, slot: 'job' | 'inbox', id: string | null) => {
    const text = keyOf(entry.text);
    const named = id
      ? room.receipts.find(receipt => receipt.text === text && (receipt[slot] === id || (slot === 'inbox' && receipt.inbox?.startsWith(`${id}@`))))
      : undefined;
    let receipt = named;
    if (named && named.id === entry.receipt) return;
    if (named?.spent || (named && entry.before.includes(named.id))) {
      receipt = receive(room, text, sentAt(entry), { [slot]: named[slot], turn: named.turn, slack: slackOf(entry) });
      Object.assign(named, { [slot]: null, turn: null });
    }
    receipt ??= room.receipts.find(
      other =>
        !other.spent && other.text === text && other[slot] === null && other.at >= sentAt(entry) - slackOf(entry) && !entry.before.includes(other.id),
    );
    receipt ??= receive(room, text, sentAt(entry), { slack: slackOf(entry) });
    receipt[slot] ??= id;
    if (slot === 'inbox') receipt.job ??= NO_JOB;
    take(entry, receipt);
  };

  const followSent = (room: Room, entry: Entry) => {
    const receipt = receiptOf(room, entry);
    if (!receipt || receipt.turn) return drop(room, entry);
    const job = jobOf(room, receipt.job);
    if (job && isOpen(job)) {
      Object.assign(entry, { listed: true, aliveAt: ports.now() });
      return;
    }
    if (job?.state === 'failed' && !receipt.inbox) {
      if (MAYBE_TAKEN.includes(job.error ?? '')) Object.assign(entry, { state: 'unconfirmed', error: NOT_CONFIRMED });
      else {
        room.receipts = room.receipts.filter(other => other !== receipt);
        fail(room, entry, job.error || 'The queued message was not sent');
      }
      return;
    }
    if (messageOf(room, receipt)) {
      entry.aliveAt = ports.now();
      return;
    }
    if (receipt.job && !receipt.inbox && !room.evidence.jobs) return;
    if (entry.listed && !job && !receipt.inbox) return drop(room, entry);
    const merged = room.evidence.turns.find(
      turn =>
        turn.role === 'user' &&
        (turn.ts ?? 0) >= receipt.at - receipt.slack &&
        linesOf(turn.text ?? '').includes(linesOf(entry.text)) &&
        !room.receipts.some(other => other.text === receipt.text && other.turn === turn.id),
    );
    if (merged) receipt.turn = merged.id;
    if (merged || ports.now() - entry.aliveAt > SENT_KEPT_MS) drop(room, entry);
  };

  const confirm = (room: Room, entry: Entry) => {
    let receipt = receiptOf(room, entry);
    if (!receipt) {
      if (room.entries.some(other => other.state === 'sending' && keyOf(other.text) === keyOf(entry.text))) return;
      receipt = freeReceipt(room, entry);
      if (!receipt) return;
      take(entry, receipt);
    } else if (!receipt.turn && !receipt.inbox) {
      const job = jobOf(room, receipt.job);
      if (!job || isOpen(job) || job.state === 'failed') return;
    }
    if (receipt.turn) drop(room, entry);
    else Object.assign(entry, { state: 'sent', error: null, aliveAt: ports.now() });
  };

  const settlePulls = (room: Room) => {
    for (const pull of [...room.pulls]) {
      const job = jobOf(room, pull.job);
      if (pull.phase === 'unsure' && !job) {
        pull.phase = 'missing';
        const receipt = room.receipts.find(other => other.job === pull.job);
        if (receipt) receipt.spent = true;
        room.entries = room.entries.filter(entry => !receipt || entry.receipt !== receipt.id);
        backToDraft(room, pull.text);
      } else if (pull.phase === 'missing' && job) {
        pull.phase = 'unsure';
        outOfDraft(room, pull.text);
      }
      if (!job || job.state === 'waiting') continue;
      if (pull.phase === 'removed' && job.state !== 'failed') outOfDraft(room, pull.text);
      if (pull.phase !== 'asking') room.pulls = room.pulls.filter(other => other !== pull);
    }
  };

  const giveUp = (room: Room, fresh: boolean) => {
    for (const lost of room.evidence.dropped) {
      const isLost = (receipt?: Receipt) => receipt?.inbox === lost.id || receipt?.inbox === inboxKey(lost);
      room.entries = room.entries.filter(
        entry => msgIdOf(entry) !== lost.msgId || !(entry.state === 'sent' ? isLost(receiptOf(room, entry)) : fresh && entry.state === 'unconfirmed'),
      );
      room.receipts = room.receipts.filter(receipt => !isLost(receipt));
    }
  };

  const reconcile = (room: Room, fresh = false) => {
    giveUp(room, fresh);
    track(room);
    for (const entry of room.entries.filter(other => other.state === 'sent')) followSent(room, entry);
    for (const entry of room.entries.filter(other => other.state === 'unconfirmed').reverse()) confirm(room, entry);
  };

  const shown = (room: Room, entry: Entry) => {
    const receipt = receiptOf(room, entry) ?? (entry.state === 'sending' ? freeReceipt(room, entry) : undefined);
    if (!receipt || entry.state === 'failed') return true;
    if (isWaiting(room, receipt) || (entry.listed && !receipt.inbox && !room.evidence.jobs)) return false;
    return entry.state === 'unconfirmed' || !messageOf(room, receipt);
  };

  const signOut = () => onUnpaired?.();

  const closed = (): (WriteResult & { ok: false }) | null => {
    const now = link();
    const error = SHUT[now];
    return error ? { ok: false, reason: now === 'unpaired' ? 'unpaired' : 'offline', error } : null;
  };

  const deliver = (session: string, entry: Entry): Promise<void> => {
    const room = roomOf(session);
    const msgId = msgIdOf(entry);
    const run = async () => {
      const outcome = await (entry.mode === 'queue'
        ? write('schedule', { session, prompts: [entry.text], whenFree: true, msgId })
        : write('send', { session, text: entry.text, msgId }));
      if (outcome.at) setAhead(outcome.at - ports.now());
      const kept = room.entries.includes(entry);
      if (kept && outcome.kind === 'ok') {
        Object.assign(entry, { state: 'sent', error: null, aliveAt: ports.now() });
        if (entry.mode === 'queue') acknowledge(room, entry, 'job', outcome.reply.job?.id ?? null);
        else acknowledge(room, entry, 'inbox', outcome.reply.id ?? null);
      } else if (kept && outcome.kind === 'unconfirmed') Object.assign(entry, { state: 'unconfirmed', error: outcome.error });
      else if (outcome.kind === 'refused' || outcome.kind === 'unpaired') {
        if (room.evidence.dropped.some(lost => lost.msgId === msgId)) {
          Object.assign(entry, { state: 'failed', error: outcome.error });
          drop(room, entry);
        } else fail(room, entry, outcome.error);
      }
      reconcile(room);
      changed(session);
      if (outcome.kind === 'unpaired') signOut();
    };
    const done = room.chain.then(run);
    room.chain = done;
    return done;
  };

  const entryOf = (room: Room, session: string, text: string, mode: SendMode): Entry => {
    track(room, text);
    return {
      id: ports.newId(),
      session,
      text,
      mode,
      state: 'sending',
      at: ports.now(),
      error: null,
      receipt: null,
      before: room.receipts.filter(receipt => receipt.text === keyOf(text)).map(receipt => receipt.id),
      listed: false,
      aliveAt: ports.now(),
      ahead,
    };
  };

  const waitingJob = (room: Room, session: string, jobId: string) =>
    room.evidence.jobs?.find(job => job.id === jobId && job.session === session && job.state === 'waiting' && !room.removed.has(jobId));

  const onJob = async (session: string, jobId: string, act: (room: Room, job: ScheduleJob) => Promise<WriteResult>): Promise<WriteResult> => {
    const room = roomOf(session);
    const shut = closed();
    if (shut) return shut;
    const job = waitingJob(room, session, jobId);
    if (!job) {
      const isKnown = (link() === 'live' && room.evidence.jobs) || room.evidence.inbox.some(message => message.id === jobId);
      if (!isKnown) return { ok: false, reason: 'offline', error: NO_CONNECTION };
      return { ok: false, reason: 'gone', error: 'It is not in the queue any more' };
    }
    const sent = room.entries.some(entry => entry.mode === 'now' && entry.state === 'sent' && receiptOf(room, entry)?.job === jobId);
    if (sent || room.jobWrites.has(jobId)) return { ok: false, reason: 'busy', error: 'Already on its way' };
    room.jobWrites.add(jobId);
    const receipt = room.receipts.find(other => other.job === jobId && !other.spent);
    const own = room.entries.find(
      entry =>
        entry.mode === 'queue' &&
        !entry.receipt &&
        (entry.state === 'sending' || entry.state === 'unconfirmed') &&
        keyOf(entry.text) === receipt?.text &&
        !entry.before.includes(receipt.id),
    );
    if (receipt && own) take(own, receipt);
    try {
      return await act(room, job);
    } finally {
      room.jobWrites.delete(jobId);
    }
  };

  const resultOf = (outcome: WriteOutcome): WriteResult => {
    if (outcome.kind === 'ok') return { ok: true };
    if (outcome.kind === 'unpaired') signOut();
    return { ok: false, reason: outcome.kind, error: outcome.error };
  };

  return {
    items(session) {
      const room = roomOf(session);
      return room.entries.filter(entry => shown(room, entry)).map(publicOf);
    },

    draft: session => roomOf(session).draft,

    setDraft(session, text) {
      const room = roomOf(session);
      if (room.draft === text) return;
      room.draft = text;
      changed(session);
    },

    async send(session, typed, mode) {
      const room = roomOf(session);
      const text = typed.trim();
      const fromDraft = room.draft.trim() === text;
      const tapped = room.entries.findLast(
        entry => entry.text === text && entry.state !== 'failed' && ports.now() >= entry.at && ports.now() - entry.at < DOUBLE_TAP_MS,
      );
      if (tapped) return publicOf(tapped);
      const entry = entryOf(room, session, text, mode);
      const error = text ? closed()?.error : 'Nothing to send';
      if (error) {
        if (text && !fromDraft) {
          backToDraft(room, text);
          changed(session);
        }
        return { ...publicOf(entry), state: 'failed', error };
      }
      room.entries = [...room.entries.filter(other => other.state !== 'failed'), entry];
      if (fromDraft) room.draft = '';
      changed(session);
      await deliver(session, entry);
      return publicOf(entry);
    },

    async resend(session, msgId, text) {
      const room = roomOf(session);
      const shut = closed();
      if (shut) return shut;
      if (room.entries.some(other => msgIdOf(other) === msgId)) return { ok: false, reason: 'gone', error: 'Already sent' };
      const entry = { ...entryOf(room, session, text, 'now'), id: msgId };
      room.entries = [...room.entries, entry];
      changed(session);
      await deliver(session, entry);
      const after = publicOf(entry);
      if (after.state === 'sent') return { ok: true };
      if (after.state === 'unconfirmed') return { ok: false, reason: 'unconfirmed', error: after.error ?? NOT_CONFIRMED };
      return { ok: false, reason: 'refused', error: after.error ?? NOT_CONFIRMED };
    },

    msgIds: session => roomOf(session).entries.map(msgIdOf),

    async sendAgain(session, id) {
      const room = roomOf(session);
      const shut = closed();
      if (shut) return shut;
      const entry = room.entries.find(other => other.id === id);
      if (entry?.state !== 'unconfirmed') return { ok: false, reason: 'gone', error: 'Already sent' };
      Object.assign(entry, { state: 'sending', error: null, receipt: null });
      changed(session);
      await deliver(session, entry);
      const after = publicOf(entry);
      if (after.state === 'sent') return { ok: true };
      return { ok: false, reason: after.state === 'failed' ? 'refused' : 'unconfirmed', error: after.error ?? NOT_CONFIRMED };
    },

    discard(session, id) {
      const room = roomOf(session);
      const entry = room.entries.find(other => other.id === id);
      if (!entry || (entry.state !== 'unconfirmed' && entry.state !== 'failed')) return;
      drop(room, entry);
      changed(session);
    },

    sendQueued: (session, jobId) =>
      onJob(session, jobId, async (room, job) => {
        const entry = entryOf(room, session, textOf(job), 'now');
        const receipt =
          room.receipts.find(other => other.job === jobId) ?? receive(room, keyOf(entry.text), job.createdAt, { job: jobId });
        Object.assign(entry, { receipt: receipt.id, msgId: sendIdOf(job) });
        room.entries = [...room.entries, entry];
        changed(session);
        const outcome = await write('schedule-now', { id: jobId });
        if (outcome.kind === 'unpaired' || (outcome.kind === 'refused' && !outcome.dropped)) drop(room, entry);
        else {
          room.entries = room.entries.filter(other => other === entry || other.receipt !== receipt.id);
          room.pulls = room.pulls.filter(pull => pull.job !== jobId);
          receipt.spent = true;
          if (outcome.kind === 'ok') {
            receipt.inbox ??= outcome.reply.id ?? null;
            Object.assign(entry, { state: 'sent', aliveAt: ports.now() });
          } else if (outcome.kind === 'unconfirmed') Object.assign(entry, { state: 'unconfirmed', error: outcome.error });
          else {
            room.receipts = room.receipts.filter(other => other !== receipt);
            fail(room, entry, outcome.error);
          }
        }
        reconcile(room);
        changed(session);
        return resultOf(outcome);
      }),

    editQueued: (session, jobId) =>
      onJob(session, jobId, async (room, job) => {
        const pull: Pull = { job: jobId, text: textOf(job), madeAt: ports.now(), phase: 'asking' };
        const earlier = room.pulls.filter(other => other.job === jobId);
        room.pulls = [...room.pulls.filter(other => other.job !== jobId), pull];
        changed(session);
        const outcome = await write('schedule-remove', { id: jobId });
        if (outcome.kind === 'ok') {
          pull.phase = 'removed';
          forget(room, jobId);
          backToDraft(room, pull.text);
        } else if (outcome.kind === 'unconfirmed') pull.phase = 'unsure';
        else room.pulls = [...room.pulls.filter(other => other !== pull), ...earlier];
        settlePulls(room);
        changed(session);
        return resultOf(outcome);
      }),

    removeQueued: (session, jobId) =>
      onJob(session, jobId, async room => {
        const outcome = await write('schedule-remove', { id: jobId });
        if (outcome.kind === 'ok') {
          forget(room, jobId);
          room.pulls = room.pulls.filter(pull => pull.job !== jobId);
          changed(session);
        }
        return resultOf(outcome);
      }),

    stop(session) {
      const room = roomOf(session);
      if (room.stopping) return room.stopping;
      const shut = closed();
      if (shut) return Promise.resolve(shut);
      room.stopping = write('key', { session, key: 'esc' }).then(outcome => {
        room.stopping = null;
        return resultOf(outcome);
      });
      return room.stopping;
    },

    async stopTask(session, id) {
      if (roomOf(session).taskStops.get(id)?.state === 'stopping') return { ok: true };
      const stopping: TaskStop = { state: 'stopping' };
      markTask(session, id, stopping);
      const result = closed() ?? resultOf(await write('hl-task-stop', { session, id }));
      if (result.ok) expireTask(session, id, stopping, TASK_STOP_SENT_MS);
      else {
        const failed: TaskStop = { state: 'failed', error: result.error };
        markTask(session, id, failed);
        expireTask(session, id, failed, TASK_STOP_FAILED_MS);
      }
      return result;
    },

    taskStops: session => roomOf(session).taskStops,

    observe(session, { ahead: measured, ...evidence }) {
      const room = roomOf(session);
      if (measured !== undefined) setAhead(measured);
      const fresh = !!evidence.dropped && evidence.dropped !== room.evidence.dropped;
      room.evidence = { ...room.evidence, ...evidence };
      if (!room.entries.length && !room.receipts.length && !room.pulls.length) return;
      const picture = () =>
        JSON.stringify([room.draft, room.entries, room.receipts, room.pulls], (key, value: unknown) => (key === 'aliveAt' ? undefined : value));
      const before = picture();
      if (evidence.jobs) settlePulls(room);
      reconcile(room, fresh);
      if (picture() !== before) changed(session);
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
