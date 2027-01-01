import { expect, test } from 'bun:test';
import type { ChatState, Row, Step, Turn } from '../../src/core/contract';
import { rowsOf } from '../../src/core/rows';
import { rng, seeds, type Rng } from './kit';

const T0 = 1_800_000_000_000;
let chats = 0;

const state = (change: Partial<ChatState>): ChatState => ({
  name: `claude-rows-${chats}`, link: 'live', connected: true, loaded: true, savedAt: null, caughtUp: true, slow: false, remembered: false, error: null, sessionId: 's-1', cwd: null, turns: [], older: 'none', live: null,
  working: false, since: null, background: null, tasks: [], toolRunning: false, asks: [], queued: [], outbox: [], ...change,
});
const twice = (rows: Row[]) => rows.map((row) => row.key).filter((key, i, all) => all.indexOf(key) !== i);
const text = (value: string): Step => ({ k: 'text', text: value });
const tool = (id: string, name = 'Bash'): Step => ({ k: 'tool', id, name, what: 'ls', done: true });
const answer = (id: string, ts: number, ...steps: Step[]): Turn => ({ id, role: 'assistant', ts, steps });

const PIECES = ['plain words', '# head', '- a\n- b', '```\ncode\n```', '![a](/x/a.png)', '![a](/x/b.png)', '> quote', '| a |\n|---|\n| 1 |', '---', '', '\n\n'];
const anySteps = (r: Rng, prefix: string): Step[] =>
  Array.from({ length: r.int(8) }, (_, i) => r.chance(0.4) ? tool(`${prefix}-${i}`, r.pick(['Bash', 'Read', 'TodoWrite', 'AskUserQuestion', 'Other'])) : r.chance(0.1) ? ({ k: r.pick(['thinking', 'later']), text: 'x' } as unknown as Step) : r.chance(0.1) ? { k: 'text', text: 'broken', failed: true } : text(Array.from({ length: 1 + r.int(4) }, () => r.pick(PIECES)).join('\n\n')));

test('no key appears twice in any chat', () => {
  const found: string[] = [];
  for (const seed of seeds(400)) {
    chats++;
    const r = rng(seed);
    const turns = Array.from({ length: r.int(8) }, (_, i): Turn => {
      const ts = T0 + i * 10_000;
      return r.chance(0.5) ? answer(`${seed}-t${i}`, ts, ...anySteps(r, `${seed}-${i}`)) : { id: `${seed}-t${i}`, role: r.pick(['user', 'event', 'shell'] as const), ts, text: 'x' };
    });
    const live = r.chance(0.5) ? { id: `live-${T0 + 90_000}`, startedAt: T0 + 90_000, steps: anySteps(r, `${seed}-l`) } : null;
    const dup = twice(rowsOf(state({ turns, live })));
    if (dup.length) found.push(`seed ${seed}: ${dup.join(' ')}`);
  }
  expect({ count: found.length, first: found.slice(0, 3) }).toEqual({ count: 0, first: [] });
});

test('the same picture twice in one answer gives two different keys', () => {
  chats++;
  expect(twice(rowsOf(state({ turns: [answer('two-pictures', T0, text('![a](/x/a.png)\n\nand again\n\n![a](/x/a.png)'))] })))).toEqual([]);
});

test('keys do not change while an answer grows, or when it becomes a finished turn', () => {
  for (const seed of seeds(200)) {
    chats++;
    const r = rng(seed);
    const words = Array.from({ length: 5 }, () => r.pick(PIECES.slice(0, 4))).join('\n\n');
    const live = { id: `live-${T0}`, startedAt: T0 };
    let known: string[] = [];
    for (let at = 1; at < words.length; at += 1 + r.int(12)) {
      const keys = rowsOf(state({ live: { ...live, steps: [tool(`${seed}-a`), text(words.slice(0, at))] } })).map((row) => row.key).filter((key) => key !== 'end');
      expect(keys.slice(0, Math.max(0, known.length - 1)), `seed ${seed}`).toEqual(known.slice(0, -1));
      known = keys;
    }
    const full = rowsOf(state({ live: { ...live, steps: [tool(`${seed}-a`), text(words)] } })).map((row) => row.key);
    const done = rowsOf(state({ turns: [answer(`${seed}-done`, T0 + 500, tool(`${seed}-a`), text(words))] })).map((row) => row.key);
    expect(done, `seed ${seed}`).toEqual(full);
  }
});
