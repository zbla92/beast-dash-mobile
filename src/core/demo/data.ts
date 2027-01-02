import type { ChatLoad, ClaudeInfo, LiveTask, PendingRequest, Project,Question, ToolStep, Turn } from '../contract';

export const HOME = '/home/demo';
export const DEV_ROOT = `${HOME}/dev`;
export const MODEL = 'claude-sonnet-5-5';

const MINUTE = 60_000;
const LONG_PAIRS = 60;

export type Call = Pick<ToolStep, 'name' | 'what' | 'file' | 'cmd' | 'desc' | 'lines' | 'add' | 'del' | 'pattern' | 'count' | 'qs'> & {
  out?: string;
  hunk?: string[];
};

export type Beat = string | Call;

export interface SeedAsk {
  call: Call;
  request: Pick<PendingRequest, 'kind' | 'tool' | 'what' | 'input' | 'questions'>;
  allowed: Beat[];
  denied: Beat[];
}

export interface SeedRun {
  before: Beat[];
  then: Beat[];
  ask?: SeedAsk;
  tasks?: LiveTask[];
}

export interface SeedChat {
  name: string;
  project: string;
  label: string;
  minutesAgo: number;
  unseen?: boolean;
  history: Beat[][];
  asks: string[];
  run?: SeedRun;
  quiet?: boolean;
  load?: ChatLoad;
  claude?: Partial<ClaudeInfo>;
}

export function demoProjects(): Project[] {
  return ['recipe-box', 'weather-cli', 'todo-api', 'photo-sorter', 'blog-theme'].map(name => ({
    id: name,
    name,
    path: `${DEV_ROOT}/${name}`,
    stack: 'node',
    worktreePaths: [],
    hidden: false,
    pinned: false,
    git: { branch: 'main', ahead: 0, behind: 0, dirty: 0, untracked: 0, staged: 0 },
  }));
}

const read = (project: string, file: string, lines: number): Call => ({
  name: 'Read',
  what: `Read ${file.split('/').at(-1)}`,
  file: `${DEV_ROOT}/${project}/${file}`,
  lines,
});

const edit = (project: string, file: string, hunk: string[]): Call => ({
  name: 'Edit',
  what: `Edit ${file.split('/').at(-1)}`,
  file: `${DEV_ROOT}/${project}/${file}`,
  add: hunk.filter(line => line.startsWith('+')).length,
  del: hunk.filter(line => line.startsWith('-')).length,
  hunk,
});

const bash = (desc: string, cmd: string, out: string): Call => ({ name: 'Bash', what: desc, desc, cmd, out });

function longHistory(): { asks: string[]; history: Beat[][] } {
  const topics = [
    ['ingredient search', 'src/search.ts'],
    ['serving size math', 'src/scale.ts'],
    ['shopping list', 'src/shopping.ts'],
    ['recipe import', 'src/import.ts'],
    ['cooking timer', 'src/timer.ts'],
    ['favorites page', 'src/favorites.tsx'],
  ] as const;
  const requests = [
    (topic: string) => `The ${topic} needs a test. Can you add one?`,
    (topic: string) => `Please tidy up the ${topic} code.`,
    (topic: string) => `There is a bug in the ${topic}: an empty input crashes it.`,
    (topic: string) => `Explain how the ${topic} works.`,
  ];
  const answers = [
    (file: string) => `I added a test next to \`${file}\`. It covers the normal case and an empty list, and both pass.`,
    (file: string) => `I split the long function in \`${file}\` into three small ones. The behaviour is the same and the tests still pass.`,
    (file: string) => `The crash came from reading the first item of an empty list. \`${file}\` now returns early.`,
    (file: string) => `\`${file}\` does it in three steps:\n\n1. It cleans the input.\n2. It looks up the matching recipes.\n3. It sorts them by how often you cook them.`,
  ];
  const pairs = Array.from({ length: LONG_PAIRS }, (_, i) => {
    const [topic, file] = topics[i % topics.length]!;
    const kind = i % requests.length;
    const beats: Beat[] = [read('recipe-box', file, 40 + ((i * 17) % 160)), answers[kind]!(file)];
    if (kind !== 3) beats.push(bash('Run the tests', 'npm test', `Tests  ${20 + i} passed (${20 + i})`));
    return { ask: requests[kind]!(topic), beats };
  });
  return { asks: pairs.map(pair => pair.ask), history: pairs.map(pair => pair.beats) };
}

const SUMMARY = [
  '## Serving sizes now scale',
  'You can change the number of people and every amount follows. Two things are worth knowing:',
  '- Amounts are rounded to kitchen fractions, so you see **1 ½ cups** and not 1.4999.\n- "A pinch" and "to taste" stay as they are.',
  '| Servings | Flour | Eggs |\n| --- | ---: | ---: |\n| 2 | 1 cup | 1 |\n| 4 | 2 cups | 2 |\n| 6 | 3 cups | 3 |',
  '```ts\nexport function scale(amount: number, from: number, to: number) {\n  return Math.round((amount * to * 4) / from) / 4;\n}\n```',
  '> Eggs round up, because half an egg is not much use.',
].join('\n\n');

const QUESTIONS: Question[] = [
  {
    question: 'How should the photos be grouped into folders?',
    header: 'Grouping',
    options: [
      { label: 'By month', description: 'One folder for every month, like 2026-03' },
      { label: 'By year', description: 'Fewer and larger folders' },
      { label: 'By camera', description: 'One folder for every device' },
    ],
    multiSelect: false,
  },
  {
    question: 'Which files should be skipped?',
    header: 'Skip',
    options: [
      { label: 'Screenshots', description: 'Files that start with "Screenshot"' },
      { label: 'Duplicates', description: 'Files with the same content' },
      { label: 'Videos', description: 'mp4 and mov files' },
    ],
    multiSelect: true,
  },
];

const MIGRATE = 'npm run db:migrate && npm test';

export function seedChats(): SeedChat[] {
  const long = longHistory();
  return [
    {
      name: 'claude-recipe-box',
      project: 'recipe-box',
      label: 'Scale recipes by servings',
      minutesAgo: 6,
      unseen: true,
      asks: [...long.asks, 'Now let me change the number of servings and scale the amounts.'],
      history: [
        ...long.history,
        [
          read('recipe-box', 'src/scale.ts', 58),
          edit('recipe-box', 'src/scale.ts', [
            ' export function scale(amount: number, from: number, to: number) {',
            '-  return amount * (to / from);',
            '+  return Math.round((amount * to * 4) / from) / 4;',
            ' }',
          ]),
          bash('Run the tests', 'npm test', 'Tests  84 passed (84)'),
          SUMMARY,
        ],
      ],
    },
    {
      name: 'claude-weather-cli',
      project: 'weather-cli',
      label: 'Add a weekly forecast',
      minutesAgo: 1,
      load: { pct: 14, top: 'vitest', n: 4, chip: true, hot: false },
      history: [['The `today` command works. It reads the city from your settings and prints one line.']],
      asks: ['Make a command that shows today\'s weather.', 'Great. Now add a `week` command with a small table.'],
      run: {
        before: [],
        tasks: [{ id: 'weather-watch', kind: 'shell', description: 'Run the tests in watch mode' }],
        then: [
          'I will start by looking at how the `today` command is built, so `week` behaves the same way.',
          read('weather-cli', 'src/commands/today.ts', 46),
          { name: 'Grep', what: 'Grep fetchForecast', pattern: 'fetchForecast', count: 3 },
          'The forecast call already returns seven days, so no new request is needed. I will add the command and format the result as a table.',
          edit('weather-cli', 'src/commands/week.ts', [
            "+import { fetchForecast } from '../api';",
            '+',
            '+export async function week(city: string) {',
            '+  const days = await fetchForecast(city, 7);',
            '+  console.table(days.map(day => ({ day: day.name, low: day.min, high: day.max, sky: day.sky })));',
            '+}',
          ]),
          edit('weather-cli', 'src/index.ts', [" program.command('today').action(today);", "+program.command('week').action(week);"]),
          bash('Run the tests', 'npm test', 'Tests  12 passed (12)'),
          'The `week` command is ready. Run it like this:\n\n```bash\nweather week --city "Lisbon"\n```\n\nIt prints one row for each day with:\n\n- the **lowest** and **highest** temperature\n- what the sky looks like\n\nIf you want, I can add a `--json` flag next, so other scripts can read the output.',
        ],
      },
    },
    {
      name: 'claude-todo-api',
      project: 'todo-api',
      label: 'Add due dates to tasks',
      minutesAgo: 3,
      history: [],
      asks: ['Tasks need a due date. Add it to the database and the API.'],
      run: {
        before: [
          read('todo-api', 'src/tasks/model.ts', 37),
          edit('todo-api', 'migrations/004-due-date.sql', ['+ALTER TABLE tasks ADD COLUMN due_on date;', '+CREATE INDEX tasks_due_on ON tasks (due_on);']),
          'The model and the migration are ready. Next I would like to run the migration on your local database and then the tests.',
        ],
        then: [],
        ask: {
          call: bash('Run the migration and the tests', MIGRATE, 'Applied 004-due-date\nTests  31 passed (31)'),
          request: {
            kind: 'permission',
            tool: 'Bash',
            what: 'Run the migration and the tests',
            input: { command: MIGRATE, description: 'Run the migration and the tests' },
          },
          allowed: ['The migration ran and all 31 tests pass. A task now accepts an optional `due_on` date, and the list can be sorted by it.'],
          denied: ['Understood, I did not run it. The migration file is in `migrations/`, so you can run it yourself when you are ready.'],
        },
      },
    },
    {
      name: 'claude-photo-sorter',
      project: 'photo-sorter',
      label: 'Sort photos into folders',
      minutesAgo: 12,
      history: [],
      asks: ['Write a script that sorts my photo folder.'],
      run: {
        before: ['Before I write it, I need two decisions from you.'],
        then: [],
        ask: {
          call: { name: 'AskUserQuestion', what: 'AskUserQuestion', qs: QUESTIONS.map(question => question.question) },
          request: { kind: 'question', tool: 'AskUserQuestion', what: 'AskUserQuestion', input: { questions: QUESTIONS }, questions: QUESTIONS },
          allowed: [
            'Thanks, that is all I need.',
            edit('photo-sorter', 'sort.py', ['+for photo in source.iterdir():', '+    if skip(photo):', '+        continue', '+    move(photo, folder_for(photo))']),
            'The script is in `sort.py`. Run it with `--dry-run` first: it only prints what it would move.',
          ],
          denied: ['No problem. I will wait until you tell me how you want the photos sorted.'],
        },
      },
    },
    {
      name: 'claude-blog-theme',
      project: 'blog-theme',
      label: 'Dark mode colors',
      minutesAgo: 190,
      asks: ['The links are hard to read in dark mode.'],
      history: [
        [
          { name: 'Grep', what: 'Grep --link', pattern: '--link', count: 5 },
          edit('blog-theme', 'styles/colors.css', ['-  --link: #2b4acb;', '+  --link: #8fb0ff;']),
          'I made the link color lighter in dark mode. The contrast is now 7.4 to 1, which is easy to read.',
        ],
      ],
    },
    {
      name: 'claude-recipe-import',
      project: 'recipe-box',
      label: 'Import old recipes',
      minutesAgo: 22,
      asks: ['Import the recipes from the old export.'],
      history: [['I started the import and read the first file.']],
      claude: { state: 'error', unseen: true, needsYou: true, lastMessage: 'API error: overloaded. The turn stopped after 3 tries.' },
    },
    {
      name: 'claude-weather-docs',
      project: 'weather-cli',
      label: 'Write the install page',
      minutesAgo: 35,
      asks: ['Write a page that explains how to install it.'],
      history: [['I wrote the first half of the page.']],
      claude: { state: 'limit', limitText: 'Usage limit reached. Resets at 15:00.' },
    },
    {
      name: 'claude-todo-search',
      project: 'todo-api',
      label: 'Rebuild the search index',
      minutesAgo: 9,
      asks: ['Rebuild the search index.'],
      history: [['The new index is built and the search reads from it. The old one still takes 2 GB.']],
      claude: { state: 'needs-you', unseen: true, needsYou: true, lastMessage: 'The new index is built.', status: { key: 'done', since: null, agents: 0, commands: 0, asks: 'Should I also delete the old index?' } },
    },
    {
      name: 'claude-photo-export',
      project: 'photo-sorter',
      label: 'Export the albums',
      minutesAgo: 14,
      history: [],
      asks: ['Export every album to its own folder.'],
      quiet: true,
      run: { before: [read('photo-sorter', 'sort.py', 24)], then: [] },
    },
    {
      name: 'claude-blog-build',
      project: 'blog-theme',
      label: 'Watch the theme build',
      minutesAgo: 40,
      asks: ['Rebuild the theme whenever a style changes.'],
      history: [['The watcher is running. It rebuilds the theme after each change.']],
      claude: { lastMessage: 'The watcher is running.', status: { key: 'command', since: null, agents: 0, commands: 1 } },
    },
  ];
}

export const REPLIES: Beat[][] = [
  [
    'This is the demo, so the answer is prepared in advance. On your own server Claude would now work on your code.',
    read('recipe-box', 'README.md', 32),
    'A typical answer looks like this:\n\n1. Claude reads the files it needs.\n2. It makes the change.\n3. It runs your tests and tells you the result.',
    bash('Run the tests', 'npm test', 'Tests  84 passed (84)'),
    'All tests pass.',
  ],
  [
    'Here is a small example of the kind of code Claude writes:',
    edit('recipe-box', 'src/timer.ts', ['-const left = end - Date.now();', '+const left = Math.max(0, end - Date.now());']),
    '```ts\nconst left = Math.max(0, end - Date.now());\n```\n\nThe timer can no longer show a negative number.',
  ],
];

export function foldedSteps(steps: NonNullable<Turn['steps']>): NonNullable<Turn['steps']> {
  const last = steps.findLastIndex(step => step.k === 'text');
  return steps.map((step, i) => (step.k === 'text' && i < last ? { ...step, fold: true } : step));
}

export function historyOf(seed: SeedChat, now: number, toTurns: (beats: Beat[], id: string) => Turn['steps']): Turn[] {
  const start = now - seed.minutesAgo * MINUTE;
  return seed.asks.flatMap((text, i) => {
    const beats = seed.history[i];
    const ts = start - (seed.asks.length - 1 - i) * 4 * MINUTE - (beats ? MINUTE : 0);
    const user: Turn = { id: `${seed.name}-${i}-user`, role: 'user', ts, text };
    if (!beats) return [user];
    const id = `${seed.name}-${i}-answer`;
    const steps = foldedSteps(toTurns(beats, id)!);
    const time = steps.some(step => step.k === 'tool') ? { took: 40_000 } : { dur: 40_000 };
    return [user, { id, role: 'assistant', ts: ts + 5_000, steps, model: MODEL, answered: true, ...time }];
  });
}
