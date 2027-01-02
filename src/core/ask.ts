import type {
  AnswerResult,
  AnswerScope,
  Answers,
  Decision,
  Grant,
  Link,
  PendingAsk,
  PendingRequest,
  Ports,
  ProblemCard,
  Question,
  SecretAsk,
  SecretCard,
} from './contract';
import type { Write } from './outbox';
import SHARED_CHAT from './shared-chat.cjs';

export interface Pick {
  picked: string[];
  other: string;
}

export interface AskDraft {
  picks: Pick[];
  note: string;
}

export interface AsksOptions {
  ports: { now: Ports['now'] };
  write: Write;
  link(session: string, refusing?: boolean): Link;
  onUnpaired?(): void;
}

export interface Asks {
  set(session: string, asks: PendingAsk[]): void;
  enabled(session: string, rid: string): boolean;
  answer(session: string, rid: string, decision: Decision, answers?: Answers, message?: string, scope?: AnswerScope, use?: string): Promise<AnswerResult>;
  draft(session: string, rid: string): AskDraft;
  setDraft(session: string, rid: string, draft: AskDraft): void;
  subscribe(fn: (session: string) => void): () => void;
}

interface Card {
  ask: PendingAsk;
  sig: string;
  shownAt: number;
  phase: 'open' | 'answering' | 'answered';
  draft: AskDraft;
}

export const ASK_GAP_MS = 400;
export const ANSWER_MAX = 2000;

const ALREADY = 'Already answered';
const DENIED: Record<'permission' | 'question' | 'plan', string> = {
  permission: 'The user denied this.',
  question: 'The user dismissed the question without answering.',
  plan: 'The user wants to keep planning.',
};
const GONE = 'no such request';

const textIn = (input: Record<string, unknown>, key: string) => {
  const value = input[key];
  return typeof value === 'string' ? value : '';
};

export const { commandOf } = SHARED_CHAT;
export const shownText = (text: string) => SHARED_CHAT.visibleText(text.replace(/\r\n/g, '\n'));

const waitsFor = (what: string, refusal: string, arrived: boolean) =>
  arrived
    ? `The full ${what} cannot be shown here, so it cannot be allowed. Press ${refusal} and ask for it in another way.`
    : `The full ${what} is still loading, so it cannot be allowed yet. If it does not appear, open the chat again, or press ${refusal} and ask for it again.`;

const grantLines = (grant: Grant[]) =>
  grant.flatMap(update =>
    update.type === 'addRules' ? update.rules.map(rule => (rule.ruleContent ? `${rule.toolName}(${rule.ruleContent})` : `every ${rule.toolName} call`))
    : update.type === 'addDirectories' ? update.directories.map(folder => `files in ${folder}`)
    : ['file edits and simple file commands (mkdir, touch, mv, cp, rm) in the folders of this chat']);

export const piecesOf = (text: string): string[] =>
  (text.match(/[^]{1,2000}(?:\n|$)|[^]{2000}/gu) ?? []).map(piece => piece.replace(/\n$/, ''));

export function askOf(request: PendingRequest, agent = 'Claude'): PendingAsk {
  const { rid, at } = request;
  const input = request.input ?? {};
  const tool = request.tool || 'a tool';
  const questions = (request.questions ?? []).map(question => ({ ...question, options: question.options ?? [] }));
  if (request.kind === 'question' && questions.length) {
    return { kind: 'question', rid, at, what: request.what ?? '', questions, ...(request.async ? { async: true } : {}) };
  }
  if (request.kind === 'question' && tool === 'ExitPlanMode') {
    const file = textIn(input, 'planFilePath');
    return {
      kind: 'plan',
      rid,
      at,
      what: request.what ?? '',
      plan: shownText(textIn(input, 'plan').trim()),
      instead: file ? `The plan is in ${shownText(file)}` : `${agent} did not write a plan. It starts without one if you approve.`,
      waits: SHARED_CHAT.showsWhole(tool, request.input) ? null : waitsFor('plan', 'Keep planning', !!request.input),
    };
  }
  const whole = SHARED_CHAT.showsWhole(tool, request.input);
  const says = tool === 'Bash' ? shownText(textIn(input, 'description')) : '';
  return {
    kind: 'permission',
    rid,
    at,
    what: whole ? commandOf(tool, input) : shownText(request.what ?? ''),
    tool,
    title: `${agent} wants to ${shownText(SHARED_CHAT.wantOf(tool, request.input))}`,
    input,
    says: says ? `${agent} says: ${says}` : null,
    reason: request.reason ? shownText(request.reason) : null,
    waits: whole ? null : waitsFor(tool === 'Edit' || tool === 'Write' ? 'change' : 'command', 'Deny', !!request.input),
    ...(request.grant ? { grant: grantLines(request.grant).map(SHARED_CHAT.visibleText) } : {}),
  };
}

const SECRET_ASKS: Record<string, SecretAsk['asks']> = { secret: 'value', sudo: 'password', mac: 'yes' };

const secretTitle = (card: SecretCard) =>
  ({
    secret: `Claude needs ${card.name || 'a secret'}`,
    sudo: 'Claude needs your sudo password',
    mac: 'Claude wants to delete files on your Mac',
  })[card.kind] ?? 'Claude asks for something this app does not know yet';

function whereOf(card: SecretCard): string | null {
  if (card.kind !== 'secret') return card.cwd ? `Runs in ${card.cwd}` : null;
  if (!card.file) return null;
  return `Saved to ${card.file}${card.keep ? ', and kept so you are not asked again' : ''}`;
}

export function asksOf(
  session: string,
  pending: PendingRequest[],
  secrets: SecretCard[] = [],
  problems: ProblemCard[] = [],
  agent?: string,
): PendingAsk[] {
  return [
    ...pending.map(request => askOf(request, agent)),
    ...secrets
      .filter(card => card.session === session)
      .map((card): PendingAsk => ({
        kind: 'secret',
        asks: SECRET_ASKS[card.kind] ?? null,
        note: card.note || null,
        paths: (card.paths ?? []).map(SHARED_CHAT.visibleText),
        command: card.command ? commandOf('Bash', { command: card.command }) : null,
        where: whereOf(card),
        all: card.kind === 'secret' && card.keep && card.others ? !!card.all : null,
        others: card.others ?? [],
        rid: `s:${card.id}`,
        at: card.at,
        what: secretTitle(card),
      })),
    ...problems
      .filter(card => card.session === session && !card.seen)
      .map((card): PendingAsk => ({ kind: 'problem', rid: `p:${card.id}`, at: card.at, what: card.text, count: card.count ?? 1 })),
  ].sort((a, b) => a.at - b.at);
}

const emptyPick: Pick = { picked: [], other: '' };

export const answersInstantly = (questions: Question[]) => questions.length === 1 && !questions[0]?.multiSelect;

export function togglePick(question: Question, pick: Pick = emptyPick, label: string): Pick {
  if (pick.picked.includes(label)) return { ...pick, picked: pick.picked.filter(other => other !== label) };
  return { ...pick, picked: question.multiSelect ? [...pick.picked, label] : [label] };
}

export function answersOf(questions: Question[], picks: Pick[]): Answers {
  return Object.fromEntries(
    questions.map((question, i) => {
      const { picked, other } = picks[i] ?? emptyPick;
      const inOrder = question.options.map(option => option.label).filter(label => picked.includes(label));
      return [question.question, [...inOrder, other.trim()].filter(Boolean).join(', ')];
    }),
  );
}

export const answersReady = (questions: Question[], answers: Answers) =>
  questions.every(question => (answers[question.question] ?? '').trim() !== '');

function problemWith(ask: PendingAsk, decision: Decision, answers: Answers | undefined, message: string): string | null {
  if (ask.kind === 'problem') return 'Open it in the browser';
  if (ask.kind === 'secret') {
    if (decision === 'deny' || ask.asks === 'yes') return null;
    return ask.asks ? (message ? null : 'Type a value first') : 'Open it in the browser';
  }
  if (message.length > ANSWER_MAX) return `The message is too long (${ANSWER_MAX} characters max)`;
  if (ask.kind !== 'question' && decision === 'allow' && ask.waits) return ask.waits;
  if (ask.kind !== 'question' || decision === 'deny') return null;
  if (!answersReady(ask.questions, answers ?? {})) return 'Answer every question first';
  if (Object.values(answers ?? {}).some(answer => answer.length > ANSWER_MAX)) return `An answer is too long (${ANSWER_MAX} characters max)`;
  return null;
}

const waitsIn = (ask: PendingAsk) => 'waits' in ask && !!ask.waits;
const loadedOf = (before: PendingAsk, now: PendingAsk) => before.kind === now.kind && before.at === now.at && (waitsIn(before) || waitsIn(now));

export function createAsks({ ports, write, link, onUnpaired }: AsksOptions): Asks {
  const cards = new Map<string, Map<string, Card>>();
  const listeners = new Set<(session: string) => void>();

  const cardOf = (session: string, rid: string) => cards.get(session)?.get(rid);
  const changed = (session: string) => {
    for (const fn of [...listeners]) fn(session);
  };

  return {
    set(session, asks) {
      const before = cards.get(session);
      const order = [...(before?.keys() ?? [])];
      const after = new Map<string, Card>();
      for (const [i, ask] of asks.entries()) {
        const known = before?.get(ask.rid);
        const sig = JSON.stringify(ask);
        const kept = known && (known.sig === sig || loadedOf(known.ask, ask)) ? known : null;
        const card: Card = kept ?? { ask, sig, shownAt: ports.now(), phase: 'open', draft: { picks: [], note: '' } };
        if (card.sig !== sig || order[i] !== ask.rid) Object.assign(card, { ask, sig, shownAt: ports.now() });
        after.set(ask.rid, card);
      }
      cards.set(session, after);
    },

    enabled(session, rid) {
      const card = cardOf(session, rid);
      return !!card && card.phase === 'open' && link(session) === 'live';
    },

    async answer(session, rid, decision, answers, message, scope, use) {
      const card = cardOf(session, rid);
      if (!card) return { ok: false, reason: 'gone', error: 'This request is not open any more' };
      if (card.phase !== 'open') return { ok: false, reason: 'already-answered', error: ALREADY };
      const { ask } = card;
      const now = link(session, decision === 'deny' && (ask.kind === 'permission' || ask.kind === 'plan'));
      if (now === 'unpaired') return { ok: false, reason: 'unpaired', error: 'This phone is not paired any more' };
      if (now !== 'live') return { ok: false, reason: 'not-live', error: 'Still connecting, try again in a moment' };
      const shownFor = ports.now() - card.shownAt;
      if (shownFor >= 0 && shownFor < ASK_GAP_MS) return { ok: false, reason: 'refused', error: 'The request has just changed, read it first' };
      const note = (ask.kind === 'secret' ? message : message?.trim()) ?? '';
      const problem = use ? null : problemWith(ask, decision, answers, note);
      if (problem) return { ok: false, reason: 'refused', error: problem };

      card.phase = 'answering';
      changed(session);
      const outcome = ask.kind === 'secret' ? await write(`secret/${rid.slice(2)}/${decision === 'allow' ? 'answer' : 'decline'}`, decision === 'allow' && ask.asks !== 'yes' ? { ...(use ? { use } : { value: note }), ...(scope === 'all' ? { all: true } : {}) } : {}) : await write('hl-answer', {
        session,
        rid,
        decision,
        ...(decision === 'allow' && ask.kind === 'question' ? { answers } : {}),
        ...(decision === 'deny' ? { message: note || DENIED[ask.kind as keyof typeof DENIED] } : {}),
        ...(decision === 'allow' && scope ? { scope } : {}),
      });
      const already = outcome.kind === 'refused' && (ask.kind === 'secret' ? outcome.status === 404 || outcome.status === 409 : outcome.status === 409 && outcome.error === GONE);
      card.phase = outcome.kind === 'ok' || already ? 'answered' : 'open';
      changed(session);
      if (outcome.kind === 'ok') return { ok: true };
      if (outcome.kind === 'unpaired') onUnpaired?.();
      return { ok: false, reason: already ? 'already-answered' : outcome.kind, error: already ? ALREADY : outcome.error };
    },

    draft: (session, rid) => cardOf(session, rid)?.draft ?? { picks: [], note: '' },

    setDraft(session, rid, draft) {
      const card = cardOf(session, rid);
      if (!card) return;
      card.draft = draft;
      changed(session);
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
