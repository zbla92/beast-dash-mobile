import { describe, expect, test } from 'bun:test';
import { SERVER_LIMITS, type LiveEvent, type SnapshotEvent, type Step, type ToolStep, type Turn } from '../src/core/contract';
import { NOT_LIVE, arrange, covers, dropLive, heldOf, isAnswerOf, liveEventOf, reduceLive, wasCut, type EndedTurn, type Live } from '../src/core/live';

const START = 1_000_000;

const run = (events: LiveEvent[], from: Live = NOT_LIVE) => events.reduce((live, event) => reduceLive(live, event, START + 50), from);
const snapshot = (more: Partial<SnapshotEvent> = {}): SnapshotEvent => ({ ev: 'snapshot', sessionId: 's1', state: 'idle', since: START - 9_000, turn: null, pending: [], inbox: [], ...more });
const working: LiveEvent = { ev: 'state', state: 'working', since: START };

describe('messages Claude never took in', () => {
  const message = { id: 'm-1', text: 'Look', at: START };
  const dropped = [{ ...message, msgId: 'far', why: 'stopped' }];

  test('every inbox event and snapshot replaces the list, and none of them is taken', () => {
    const live = run([snapshot({ inbox: [message] }), { ev: 'inbox', inbox: [], dropped }]);
    expect(live).toMatchObject({ dropped, inbox: [], taken: [] });
    expect(run([{ ev: 'inbox', inbox: [] }], live).dropped).toEqual([]);
    expect(run([snapshot()], live).dropped).toEqual([]);
    expect(run([snapshot({ dropped })]).dropped).toEqual(dropped);
  });

  test('one that already counted as taken is taken back', () => {
    const live = run([snapshot({ inbox: [message] }), { ev: 'inbox', inbox: [] }]);
    expect(live.taken).toEqual([message]);
    expect(run([{ ev: 'inbox', inbox: [], dropped }], live).taken).toEqual([]);
  });
});
const delta = (text: string): LiveEvent => ({ ev: 'delta', text });
const tool = (id: string): LiveEvent => ({ ev: 'tool', id, name: 'Read', what: id });
const say = (text: string): Step => ({ k: 'text', text });
const used = (id: string): ToolStep => ({ k: 'tool', id, name: 'Read', what: id, done: true });
const answer = (steps: Step[], more: Partial<Turn> = {}): Turn => ({ id: 'a1', role: 'assistant', ts: START + 100, steps, ...more });
const ended = (steps: Step[]): EndedTurn => ({ id: 'live-1', sessionId: 's1', startedAt: START, text: '', steps, joined: false, endedAt: START + 5_000 });

describe('events', () => {
  test('text and tools keep the order in which they came', () => {
    const live = run([snapshot(), working, delta('Loo'), delta('king.'), tool('t1'), { ev: 'tool-done', id: 't1' }, delta('Done.'), { ev: 'block' }, delta('Bye.')]);
    expect(live.turn).toMatchObject({ id: `live-${START}`, startedAt: START });
    expect(live.turn!.steps).toEqual([say('Looking.'), { k: 'tool', id: 't1', name: 'Read', what: 't1', done: true, error: false }, say('Done.\n\nBye.')]);
  });

  test('an earlier state is never changed in place', () => {
    const events = [snapshot(), working, delta('a'), tool('t1'), delta('b'), { ev: 'tool-done', id: 't1' } as LiveEvent, delta('c')];
    let live = NOT_LIVE;
    for (const event of events) {
      const before = live;
      const copy = JSON.stringify(before);
      live = reduceLive(live, event, START);
      expect(JSON.stringify(before)).toBe(copy);
    }
  });

  test('unknown events and fields are ignored', () => {
    expect(liveEventOf('rate', '{"rate":{}}')).toBeNull();
    expect(liveEventOf('later', 'not json')).toBeNull();
    const live = run([snapshot(), working, delta('a')]);
    expect(reduceLive(live, { ev: 'later' } as unknown as LiveEvent, START)).toBe(live);
    expect(reduceLive(live, { ev: 'delta' } as unknown as LiveEvent, START)).toBe(live);
    expect(reduceLive(live, { ev: 'delta', text: 'b', extra: 1 } as LiveEvent, START).turn!.text).toBe('ab');
  });

  test('a result ends the turn once', () => {
    const live = run([snapshot(), working, delta('a'), tool('t1'), { ev: 'result', ms: 4_000 }, { ev: 'state', state: 'idle', since: START + 4_001 }]);
    expect(live.turn).toBeNull();
    expect(live.ended).toHaveLength(1);
    expect(live.ended[0]).toMatchObject({ id: `live-${START}`, startedAt: START, endedAt: START + 4_000 });
    expect(live.ended[0]!.steps[1]).toMatchObject({ id: 't1', stale: true });
  });

  test('requests are added, replaced and resolved', () => {
    const req = { rid: 'r1', kind: 'permission', at: START };
    const live = run([snapshot(), { ev: 'pending', req }, { ev: 'pending', req: { ...req, what: 'ls' } }]);
    expect(live.pending).toEqual([{ ...req, what: 'ls' }]);
    expect(run([{ ev: 'resolved', rid: 'r1' }], live).pending).toEqual([]);
  });

  test('a message that leaves the inbox is kept until the transcript has it, a command is not', () => {
    const inbox = [{ id: 'm1', text: 'Next', at: START }, { id: 'm2', text: '/compact', at: START }];
    expect(run([snapshot({ inbox }), { ev: 'inbox', inbox: [] }]).taken.map(message => message.id)).toEqual(['m1']);
  });
});

describe('snapshots', () => {
  const half = run([snapshot(), working, delta('Looking.'), tool('t1'), delta('Do')]);
  const after = (more: Partial<SnapshotEvent>) => run([snapshot({ state: 'working', since: START, ...more })], dropLive(half));

  test('a dropped stream is not up and keeps the text', () => {
    expect(dropLive(half)).toMatchObject({ up: false, turn: half.turn });
    expect(run([{ ev: 'gone' }], half)).toEqual(dropLive(half));
  });

  test('the same turn goes on with its id, its order and no double text', () => {
    const live = after({ turn: { startedAt: START + 20, text: 'Looking.Done now.', tools: [{ id: 't1', name: 'Read', what: 't1', done: true }] } });
    expect(live.turn!.id).toBe(half.turn!.id);
    expect(live.turn!.steps).toMatchObject([say('Looking.'), { id: 't1', done: true }, say('Done now.')]);
    expect(live.ended).toEqual([]);
  });

  test('a turn that ended meanwhile is ended', () => {
    const live = after({ state: 'idle', since: START + 900 });
    expect(live.turn).toBeNull();
    expect(live.ended).toMatchObject([{ id: half.turn!.id, endedAt: START + 900 }]);
  });

  test('another turn ends the one before it', () => {
    const live = after({ since: START + 60_000, turn: { startedAt: START + 60_000, text: 'Other', tools: [] } });
    expect(live.ended.map(turn => turn.id)).toEqual([half.turn!.id]);
    expect(live.turn).toMatchObject({ id: `live-${START + 60_000}`, text: 'Other' });
  });

  test('another conversation ends the turn, also when the runner still reports it', () => {
    const live = after({ sessionId: 's2', turn: { startedAt: START, text: 'Looking.Do', tools: [{ id: 't1', name: 'Read', what: 't1' }] } });
    expect(live).toMatchObject({ sessionId: 's2', turn: null });
    expect(live.ended).toMatchObject([{ id: half.turn!.id, sessionId: 's1' }]);
  });
});

describe('background tasks', () => {
  const task = { id: 'b1', kind: 'shell', description: 'Run the tests', startedAt: START };

  test('come with the snapshot and are replaced as a whole', () => {
    const live = run([snapshot({ tasks: [task], stopTask: true })]);
    expect(live).toMatchObject({ tasks: [task], stopTask: true });
    expect(run([{ ev: 'tasks', tasks: [{ ...task, progress: 'half' }] }], live).tasks).toEqual([{ ...task, progress: 'half' }]);
    expect(run([{ ev: 'tasks', tasks: [] }], live).tasks).toEqual([]);
    expect(liveEventOf('tasks', '{"tasks":[]}')).toEqual({ ev: 'tasks', tasks: [] });
  });

  test('are dropped with the chat and by a server that does not send them', () => {
    const live = run([snapshot({ tasks: [task], stopTask: true })]);
    expect(run([{ ev: 'gone' }], live)).toMatchObject({ tasks: [], stopTask: false });
    expect(run([snapshot()], live)).toMatchObject({ tasks: [], stopTask: false });
  });
});

describe('the finished answer', () => {
  test('belongs to a turn by the clock of the server', () => {
    const [first, second] = heldOf({ ended: [ended([say('a')])], turn: { ...ended([]), startedAt: START + 6_000 } });
    expect(isAnswerOf(first!, answer([], { ts: START + 5_500 }))).toBe(true);
    expect(isAnswerOf(first!, answer([], { ts: START + 6_000 }))).toBe(false);
    expect(isAnswerOf(second!, answer([], { ts: START + 6_000 }))).toBe(true);
    expect(isAnswerOf(first!, answer([], { ts: START - 1 }))).toBe(false);
    expect(isAnswerOf(first!, answer([], { role: 'user' }))).toBe(false);
  });

  test('is covered only when every tool and the last words are in the transcript', () => {
    const turn = ended([say('Looking.'), used('t1'), say('One.\n\nTwo.')]);
    expect(covers([], turn)).toBe(false);
    expect(covers([answer([say('Looking.')])], turn)).toBe(false);
    expect(covers([answer([say('Looking.'), say('One.'), say('Two.')])], turn)).toBe(false);
    expect(covers([answer([say('Looking.'), used('t1')]), answer([say('One.'), say('Two.')])], turn)).toBe(true);
  });

  test('is covered by a text the server has cut, but not by another long text', () => {
    const long = 'word '.repeat(4_000);
    const cut = `${long.slice(0, SERVER_LIMITS.textStep)}…`;
    expect(covers([answer([say(cut)])], ended([say(long)]))).toBe(true);
    expect(covers([answer([say(cut)])], ended([say(long), used('t1'), say('The end.')]))).toBe(false);
    expect(covers([answer([say(cut), used('t1')])], ended([say(long), used('t1'), say('The end.')]))).toBe(false);
  });

  test('is cut when the transcript says it was stopped', () => {
    const [held] = heldOf({ ended: [ended([say('a')])], turn: null });
    expect(wasCut([{ id: 'e1', role: 'event', status: 'interrupted', ts: START + 10 }], held!)).toBe(true);
    expect(wasCut([answer([], { stopped: 900 })], held!)).toBe(true);
    expect(wasCut([answer([], { stopped: 900, ts: START - 10 })], held!)).toBe(false);
  });

  test('takes its order from the transcript', () => {
    expect(arrange([say('A.'), used('t1'), say('B.')], 'A.B. More', [used('t1')])).toEqual([say('A.'), used('t1'), say('B. More')]);
    expect(arrange([say('A.')], 'A.', [used('t1')])).toEqual([say('A.'), used('t1')]);
    expect(arrange([say('A.'), used('t1')], 'A.B.', [used('t1')])).toEqual([say('A.'), used('t1'), say('B.')]);
  });
});
