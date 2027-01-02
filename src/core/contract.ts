export const API = 1;
export const MIN_SERVER_API = 1;

export const SERVER_LIMITS = {
  message: 100_000,
  answerText: 2_000,
  userTurnText: 4_000,
  textStep: 12_000,
  liveText: 200 * 1024,
  upload: 100_000_000,
  turnsPerPage: 200,
} as const;

export interface HttpRequest {
  method: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  body?: string | ArrayBuffer;
  signal?: AbortSignal;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  text(): Promise<string>;
  stream(): AsyncIterable<Uint8Array>;
}

export interface KeyValue {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export interface Server {
  url: string;
  token: string;
  deviceId: string;
  name: string;
}

export interface SecretStore {
  read(): Promise<Server | null>;
  write(server: Server | null): Promise<void>;
}

export type Phase = 'active' | 'background';

export interface AppPhase {
  current(): Phase;
  onChange(fn: (phase: Phase) => void): () => void;
}

export interface Ports {
  http(req: HttpRequest): Promise<HttpResponse>;
  now(): number;
  after(ms: number, fn: () => void): () => void;
  newId(): string;
  kv: KeyValue;
  secrets: SecretStore;
  phase: AppPhase;
}

export type PairErrorCode =
  | 'bad-address'
  | 'not-secure'
  | 'unreachable'
  | 'bad-code'
  | 'too-many-tries'
  | 'too-many-devices'
  | 'app-too-old'
  | 'server-too-old'
  | 'refused';

export interface PairError {
  error: PairErrorCode;
  message: string;
  status?: number;
}

export type Pair = (ports: Ports, url: string, code: string, label: string) => Promise<Server | PairError>;

export type Link = 'connecting' | 'live' | 'stale' | 'offline' | 'unpaired' | 'app-too-old' | 'server-too-old';

export interface Connection {
  link(): Link;
  sessions(): Session[];
  state(): DashState | null;
  savedAt(): number | null;
  slow(): boolean;
  stats(): Stats | null;
  history(): StatsHistory | null;
  subscribe(fn: () => void): () => void;
  subscribeStats(fn: () => void): () => void;
  onPlan(fn: (event: PlanEvent) => void): () => void;
  start(url?: string): void;
  stop(): void;
  retry(): void;
}

export type SendMode = 'now' | 'queue';
export type Decision = 'allow' | 'deny';
export type Answers = Record<string, string>;

export type AnswerResult =
  | { ok: true }
  | { ok: false; reason: 'already-answered' | 'gone' | 'not-live' | 'unpaired' | 'unconfirmed' | 'refused'; error: string };

export interface Chat {
  state(): ChatState;
  subscribe(fn: () => void): () => void;
  open(): void;
  close(): void;
  older(): Promise<void>;
  send(text: string, mode: SendMode): Promise<OutboxItem>;
  stop(): Promise<void>;
  answer(rid: string, decision: Decision, answers?: Answers, message?: string, scope?: AnswerScope, use?: string): Promise<AnswerResult>;
  dequeue(id: string): Promise<void>;
  sendQueued(id: string): Promise<void>;
}

export type OlderState = 'none' | 'more' | 'loading' | 'failed';

export interface ChatState {
  name: string;
  link: Link;
  connected: boolean;
  loaded: boolean;
  savedAt: number | null;
  caughtUp: boolean;
  slow: boolean;
  error: string | null;
  sessionId: string | null;
  cwd: string | null;
  turns: Turn[];
  older: OlderState;
  live: LiveAnswer | null;
  working: boolean;
  remembered: boolean;
  since: number | null;
  background: BackgroundWork | null;
  tasks: WorkTask[];
  toolRunning: boolean;
  asks: PendingAsk[];
  queued: QueuedMessage[];
  outbox: OutboxItem[];
}

export interface BackgroundWork {
  agents: number;
  commands: number;
  since: number | null;
  items: string[];
}

export type TaskKind = 'agent' | 'shell' | 'monitor' | 'task';

export type TaskStop = { state: 'stopping' } | { state: 'failed'; error: string };

export interface WorkTask {
  id: string;
  kind: TaskKind;
  description: string;
  progress: string | null;
  startedAt: number | null;
  stoppable: boolean;
  stop: TaskStop | null;
}

export interface LiveAnswer {
  id: string;
  startedAt: number;
  steps: Step[];
}

export interface QueuedMessage {
  id: string;
  text: string;
  at: number;
  from: 'inbox' | 'schedule';
}

export type OutboxStateName = 'sending' | 'sent' | 'failed' | 'unconfirmed' | 'dropped';

export interface OutboxItem {
  id: string;
  session: string;
  text: string;
  mode: SendMode;
  state: OutboxStateName;
  at: number;
  error: string | null;
}

interface AskBase {
  rid: string;
  at: number;
  what: string;
}

export interface PermissionAsk extends AskBase {
  kind: 'permission';
  tool: string;
  title: string;
  input: Record<string, unknown>;
  says: string | null;
  reason: string | null;
  waits: string | null;
  grant?: string[];
}

export interface QuestionAsk extends AskBase {
  kind: 'question';
  questions: Question[];
  async?: boolean;
}

export interface PlanAsk extends AskBase {
  kind: 'plan';
  plan: string;
  instead: string;
  waits: string | null;
}

export type AnswerScope = 'session' | 'all';

export interface SecretSource {
  project: string;
  name: string;
}

export interface SecretAsk extends AskBase {
  kind: 'secret';
  asks: 'value' | 'password' | 'yes' | null;
  note: string | null;
  paths: string[];
  command: string | null;
  where: string | null;
  all: boolean | null;
  others: SecretSource[];
}

export interface ProblemAsk extends AskBase {
  kind: 'problem';
  count: number;
}

export type PendingAsk = PermissionAsk | QuestionAsk | PlanAsk | SecretAsk | ProblemAsk;

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  link?: string;
  raw?: string;
  icon?: 'github' | 'gitlab' | 'globe' | 'site' | 'file' | 'photo' | 'play';
  host?: string;
  pull?: string;
  typing?: boolean;
}

export interface ListItem {
  depth: number;
  marker: string;
  checked: boolean | null;
  runs: Run[];
}

export interface ParaBlock {
  kind: 'para';
  runs: Run[];
  depth?: number;
}

export interface HeadingBlock {
  kind: 'heading';
  level: number;
  runs: Run[];
}

export interface ListBlock {
  kind: 'list';
  items: ListItem[];
}

export interface QuoteBlock {
  kind: 'quote';
  blocks: Block[];
  depth?: number;
}

export interface CodeBlock {
  kind: 'code';
  lang: string | null;
  text: string;
  depth?: number;
}

export type Align = 'left' | 'center' | 'right' | null;

export interface TableBlock {
  kind: 'table';
  align: Align[];
  head: Run[][];
  rows: Run[][][];
}

export interface ImageBlock {
  kind: 'image';
  src: string;
  alt: string;
  link?: string;
  rest?: ImageBlock[];
}

export interface ShowBlock {
  kind: 'show';
  id: string;
  heights: number[];
  title: string;
}

export interface DividerBlock {
  kind: 'divider';
}

export type Block =
  | ParaBlock
  | HeadingBlock
  | ListBlock
  | QuoteBlock
  | CodeBlock
  | TableBlock
  | ImageBlock
  | ShowBlock
  | DividerBlock;

export interface UserRow {
  turnId: string;
  text: string;
  ts: number | null;
  queued: boolean;
}

export interface FoldRow {
  turnId: string;
  id: string;
  label: string;
  open: boolean;
}

export interface ToolsRow {
  turnId: string;
  steps: ToolStep[];
  live: boolean;
}

export interface EventRow {
  turnId: string;
  text: string;
  out: string;
  ts: number | null;
  tone: 'plain' | 'shell' | 'error';
}

export interface AskRow {
  ask: PendingAsk;
  enabled: boolean;
  refusable: boolean;
}

export type OutboxRow = { from: 'outbox'; item: OutboxItem } | { from: 'queued'; item: QueuedMessage };

export interface EndRow {
  working: boolean;
  since: number | null;
  background: BackgroundWork | null;
  tasks: WorkTask[];
  toolRunning: boolean;
}

export interface RowData {
  user: UserRow;
  para: ParaBlock;
  heading: HeadingBlock;
  list: ListBlock;
  quote: QuoteBlock;
  code: CodeBlock;
  table: TableBlock;
  image: ImageBlock;
  show: ShowBlock;
  fold: FoldRow;
  tools: ToolsRow;
  event: EventRow;
  divider: DividerBlock;
  ask: AskRow;
  outbox: OutboxRow;
  end: EndRow;
}

export type RowKind = keyof RowData;
export type RowOf<K extends RowKind> = { key: string; kind: K; hash: string; data: RowData[K]; under?: string };
export type Row = { [K in RowKind]: RowOf<K> }[RowKind];

export interface StoreBuild {
  build: number;
  fingerprint: string;
}

export interface AppVersions {
  build: number;
  stores: { ios: StoreBuild; android: StoreBuild };
}

export interface VersionInfo {
  v: string;
  deviceCache?: boolean | string | number | null;
  api?: number;
  apiMin?: number;
}

export interface PairMode {
  mode: string;
  paired: boolean;
}

export interface PairReply {
  ok: true;
  id: string;
  token: string;
}

export interface DashState {
  seq?: number;
  host: Host;
  settings: Settings;
  projects: Project[];
  runtime: Runtime;
  claude: ClaudeOverview;
  secrets?: SecretCard[];
  problems?: ProblemCard[];
  stats?: Record<string, unknown> | null;
}

export interface SecretCard {
  id: string;
  kind: string;
  session: string;
  name?: string | null;
  file?: string | null;
  note?: string | null;
  command?: string | null;
  cwd?: string | null;
  paths?: string[] | null;
  keep?: boolean;
  all?: boolean;
  others?: SecretSource[];
  at: number;
  expiresAt?: number | null;
}

export interface ProblemCard {
  id: string;
  kind: string;
  session: string;
  text: string;
  cwd?: string | null;
  at: number;
  seen?: boolean;
  count?: number;
}

export type PatchOp = [path: (string | number)[]] | [path: (string | number)[], value: unknown];

export interface StatePatch {
  from: number;
  to: number;
  ops: PatchOp[];
}

export interface Host {
  version: string;
  hostname: string;
  home: string;
  devRoot: string;
  devRootReal?: string;
  startedAt: number;
  accounts: string[];
}

export interface Settings {
  serverName?: string;
  accountLabels?: Record<string, string>;
  accounts?: Login[];
  folderAccounts?: FolderAccount[];
  orgColors?: Record<string, string>;
  orgAccounts?: Record<string, unknown>;
  prefs?: Record<string, unknown>;
}

export interface Login {
  id: string;
  dir?: string;
  provider?: string;
}

export interface FolderAccount {
  path?: string;
  account: string;
  accounts?: string[];
}

export interface Project {
  id: string;
  name: string;
  path: string;
  org?: string | null;
  group?: string | null;
  stack?: string | null;
  primary?: string | null;
  framework?: string | null;
  tech?: string | null;
  icon?: string | null;
  orgIcon?: string | null;
  worktreePaths?: string[];
  hidden?: boolean;
  pinned?: boolean;
  git?: Git | null;
}

export interface Git {
  branch?: string | null;
  ahead?: number;
  behind?: number;
  dirty?: number;
  untracked?: number;
  staged?: number;
}

export interface Runtime {
  ts: number;
  sessions: Session[];
  sides?: Record<string, { name: string; at: number }>;
}

export interface Session {
  name: string;
  project?: string | null;
  rename?: string | null;
  label?: string | null;
  current?: string | null;
  managed?: boolean;
  running?: boolean;
  attached?: boolean;
  cwd?: string | null;
  created?: number;
  activity?: number;
  startedAt?: number | null;
  exitCode?: number | null;
  ports?: Port[];
  cpu?: number;
  mem?: number;
  load?: ChatLoad | null;
  claude?: ClaudeInfo | null;
}

export interface ChatLoad {
  pct: number;
  top: string | null;
  n: number;
  chip: boolean;
  hot: boolean;
}

export interface Port {
  port: number;
  ephemeral?: boolean;
}

export type ClaudeState =
  | 'working'
  | 'background'
  | 'permission'
  | 'needs-you'
  | 'error'
  | 'limit'
  | 'idle'
  | 'ended'
  | 'unknown';

export interface ChatStatus {
  key?: string;
  since?: number | null;
  agents?: number;
  commands?: number;
  servers?: number;
  queued?: number;
  needs?: boolean;
  needsKind?: 'sudo' | 'secret' | 'delete' | 'login' | null;
  quietSince?: number | null;
  asks?: string | null;
  open?: 'question' | 'failed' | null;
  stale?: boolean;
  heardAt?: number | null;
}

export interface Glance {
  now: string | null;
  nowAt: number | null;
  steps: string[];
  turnAt: number | null;
  agents: string[];
  commands: { what: string; at: number | null }[];
  servers: { what: string; port: number | null }[];
  cpu?: { pct: number; procs: { name: string; n: number; pct: number; what: string | null }[] } | null;
}

export interface ClaudeInfo {
  state: ClaudeState;
  status?: ChatStatus | null;
  since?: number | null;
  needsYou?: boolean;
  unseen?: boolean | null;
  doneAt?: number | null;
  seenAt?: number | null;
  lastEventAt?: number | null;
  interrupted?: boolean;
  settled?: { at: number; until?: number | null } | null;
  title?: string | null;
  label?: string | null;
  firstPrompt?: string | null;
  lastPrompt?: string | null;
  lastMessage?: string | null;
  lastTool?: string | null;
  limitText?: string | null;
  model?: string | null;
  effort?: string | null;
  version?: string | null;
  account?: string | null;
  apiProvider?: string | null;
  mode?: string | null;
  sessionId?: string | null;
  cwd?: string | null;
  branch?: string | null;
  worktree?: { path: string; name?: string | null } | null;
  projects?: string[];
  specialist?: string | null;
  side?: string | null;
  ask?: PendingRequest | null;
  live?: RunnerStatus | null;
  inbox?: number;
  ctx?: Ctx | null;
  usage?: SessionUsage | null;
  waitingOn?: WaitingOn | null;
  bgTasks?: BackgroundTask[];
  long?: { compacts: number };
}

export interface RunnerStatus {
  state?: string | null;
  stale?: boolean;
  error?: string | null;
  version?: string | null;
  rate?: Rate | null;
}

export interface Rate {
  status?: string | null;
  fiveHour?: number | null;
  sevenDay?: number | null;
  resetsAt?: number | null;
}

export interface Ctx {
  used: number;
  window?: number | null;
  modelWindow?: number | null;
  compactAt?: number | null;
}

export interface SessionUsage {
  cost?: number | null;
  in?: number;
  out?: number;
  cr?: number;
  cw?: number;
  requests?: number;
  model?: string | null;
}

export interface WaitingOn {
  agents?: { id: string; description: string; kind?: string | null; startedAt?: number | null }[];
  shells?: { id: string; description?: string | null }[];
  queued?: number;
  busy?: boolean;
}

export interface BackgroundTask {
  id: string;
  status?: string | null;
  type?: string | null;
  description?: string | null;
}

export interface PendingRequest {
  rid: string;
  kind: string;
  tool?: string | null;
  what?: string | null;
  reason?: string | null;
  input?: Record<string, unknown> | null;
  questions?: Question[] | null;
  grant?: Grant[] | null;
  async?: boolean;
  at: number;
}

export type Grant =
  | { type: 'addRules'; rules: { toolName: string; ruleContent?: string }[] }
  | { type: 'addDirectories'; directories: string[] }
  | { type: 'setMode' };

export interface Question {
  question: string;
  header?: string | null;
  options: QuestionOption[];
  multiSelect?: boolean;
}

export interface QuestionOption {
  label: string;
  description?: string | null;
}

export interface ClaudeOverview {
  limits?: Record<string, Limits>;
  usage?: Usage;
  schedule?: ScheduleJob[];
  planAuto?: Record<string, PlanAuto>;
  auth?: Record<string, Auth>;
}

export interface PlanAuto {
  topic: string;
  tries: number;
  stopping?: boolean;
}

export type Usage = { days: string[] } & Record<string, unknown>;

export interface AccountUsage {
  series: number[];
  hours: number[];
}

export interface Auth {
  provider: string;
  loggedIn: boolean | null;
  needsLogin: boolean;
  retry: string[];
  login: SignInRun | null;
}

export interface SignInRun {
  id: string;
  state: string;
  url: string | null;
  deviceCode: string | null;
  endsAt: number;
  message: string;
}

export interface SignInStarted {
  ok: boolean;
  login: SignInRun;
}

export interface Limits {
  plan?: string | null;
  session?: LimitWindow | null;
  weekly?: LimitWindow | null;
  scoped?: LimitWindow[];
  fetchedAt?: number | null;
  error?: string | null;
  stale?: boolean;
}

export interface LimitWindow {
  name?: string | null;
  pct?: number | null;
  resetsAt?: number | null;
  reset?: boolean;
  observedAt?: number;
  severity?: string | null;
  active?: boolean;
}

export interface ScheduleJob {
  id: string;
  session: string;
  at: number;
  prompts: string[];
  idx: number;
  createdAt: number;
  state: string;
  sentAt?: number | null;
  whenFree?: boolean;
  error?: string | null;
  msgId?: string;
}

export interface TranscriptPage {
  same?: boolean;
  empty?: boolean;
  noHooks?: boolean;
  total?: number;
  turns?: Turn[];
  more?: boolean;
  past?: boolean;
  pending?: string | null;
  since?: number | null;
  sig?: string;
  ver?: string | null;
  sessionId?: string | null;
  file?: string | null;
  cwd?: string | null;
  size?: number;
  mtime?: number;
  touched?: unknown[];
}

export interface PastPage {
  turns: Turn[];
  more: boolean;
  file?: string | null;
  cover?: boolean;
  cut?: boolean;
}

export type Role = 'user' | 'assistant' | 'event' | 'shell';

export interface Turn {
  id: string;
  role: Role;
  ts?: number | null;
  h?: string;
  text?: string;
  queued?: boolean;
  steps?: Step[];
  model?: string | null;
  dur?: number | null;
  stopped?: number | null;
  status?: string | null;
  out?: string;
  newConversation?: boolean;
  answered?: boolean;
  took?: number;
  replaced?: boolean;
}

export type Step = TextStep | ToolStep;

export interface TextStep {
  k: 'text';
  text: string;
  failed?: boolean;
  end?: true;
  fold?: true;
}

export interface ToolStep {
  k: 'tool';
  id: string;
  name: string;
  what: string;
  done?: boolean;
  error?: boolean;
  stale?: boolean;
  bg?: boolean;
  desc?: string | null;
  cmd?: string | null;
  file?: string | null;
  add?: number | null;
  del?: number | null;
  lines?: number | null;
  created?: boolean;
  image?: boolean;
  pattern?: string | null;
  path?: string | null;
  count?: number | null;
  sub?: string | null;
  query?: string | null;
  url?: string | null;
  qs?: string[];
  answers?: string[];
  todos?: { c: string; s: string }[];
}

export interface ToolDetail {
  id: string;
  name: string;
  done?: boolean;
  error?: boolean;
  cmd?: string | null;
  desc?: string | null;
  out?: string | null;
  file?: string | null;
  hunks?: Hunk[];
  more?: boolean;
  sub?: string | null;
  prompt?: string | null;
  qa?: { q: string; a: string; opts?: string[] }[];
  input?: string | null;
  image?: boolean;
}

export interface Hunk {
  o: number;
  n: number;
  lines: string[];
}

export interface LiveTool {
  id: string;
  name: string;
  what: string;
  done?: boolean;
  error?: boolean;
  at?: number | null;
}

export interface LiveTurn {
  startedAt: number;
  text: string;
  tools: LiveTool[];
}

export interface InboxMessage {
  id: string;
  text: string;
  at: number;
}

export interface Dropped {
  id: string;
  msgId: string;
  text: string;
  at: number;
  why: string;
}

export interface LiveTask {
  id: string;
  kind?: string | null;
  description?: string | null;
  startedAt?: number | null;
  progress?: string | null;
  owed?: boolean;
}

export type RunnerState = 'starting' | 'working' | 'idle' | 'exited' | (string & {});

export interface LastResult {
  at: number;
  end?: string | null;
  interrupted?: boolean;
  isError?: boolean;
  subtype?: string | null;
  reason?: string | null;
}

export interface SnapshotEvent {
  ev: 'snapshot';
  v?: number;
  sessionId?: string | null;
  state: RunnerState;
  lastResult?: LastResult | null;
  since?: number | null;
  turn?: LiveTurn | null;
  pending?: PendingRequest[];
  inbox?: InboxMessage[];
  dropped?: Dropped[];
  rate?: Rate | null;
  ctx?: Ctx | null;
  model?: string | null;
  effort?: string | null;
  error?: string | null;
  stale?: boolean;
  tasks?: LiveTask[];
  stopTask?: boolean;
}

export interface TasksEvent {
  ev: 'tasks';
  tasks: LiveTask[];
}

export interface DeltaEvent {
  ev: 'delta';
  text: string;
}

export interface BlockEvent {
  ev: 'block';
}

export interface ToolEvent extends LiveTool {
  ev: 'tool';
}

export interface ToolDoneEvent {
  ev: 'tool-done';
  id: string;
  error?: boolean;
}

export interface StateEvent {
  ev: 'state';
  state: RunnerState;
  since?: number | null;
}

export interface ResultEvent {
  ev: 'result';
  subtype?: string | null;
  reason?: string | null;
  ms?: number | null;
  tools?: number;
  text?: string | null;
  truncated?: boolean;
  isError?: boolean;
  end?: string | null;
  interrupted?: boolean;
}

export interface GoneEvent {
  ev: 'gone';
  forgotten?: boolean;
}

export interface InboxEvent {
  ev: 'inbox';
  inbox: InboxMessage[];
  dropped?: Dropped[];
}

export interface PendingEvent {
  ev: 'pending';
  req: PendingRequest;
}

export interface ResolvedEvent {
  ev: 'resolved';
  rid: string;
}

export type LiveEvent =
  | SnapshotEvent
  | TasksEvent
  | DeltaEvent
  | BlockEvent
  | ToolEvent
  | ToolDoneEvent
  | StateEvent
  | ResultEvent
  | GoneEvent
  | InboxEvent
  | PendingEvent
  | ResolvedEvent;

export interface WriteReply {
  ok: boolean;
  id?: string;
  job?: ScheduleJob;
  error?: string;
}

export type ChatTarget = { kind: 'project'; id: string } | { kind: 'org'; org: string; group?: string } | { kind: 'root' };

export interface NewChatRequest {
  target?: ChatTarget;
  cwd?: string;
  account?: string;
  text?: string;
  empty?: boolean;
  model?: string;
  effort?: string;
}

export interface NewChatReply {
  ok: boolean;
  name: string;
  sessionId: string;
  cwd: string;
  account: string;
  sent?: boolean;
  empty?: boolean;
  error?: string;
}

export interface FileLocation {
  id: string;
  rel: string;
  name: string;
  size: number;
  mtime: number;
}

export interface TreeEntry {
  name: string;
  type: 'dir' | 'file';
  path: string;
  size?: number;
  mtime: number;
}

export interface Tree {
  path: string;
  entries: TreeEntry[];
}

export interface FileContent {
  path: string;
  size: number;
  mtime: number;
  binary: boolean;
  truncated: boolean;
  text: string | null;
}

export interface VoiceStatus {
  ok: boolean;
  installed?: boolean;
  loaded?: boolean;
  starting?: boolean;
  failed?: boolean;
  error?: string;
}

export interface PushKey {
  key: string;
  subs: number;
}

export interface PushPayload {
  url: string;
  session?: string;
}

export interface Stats {
  ts: number;
  hostname: string;
  cpu: { pct: number; cores: number[]; count: number; model?: string | null; temp: number | null };
  mem: { total: number; available: number; used: number; cached: number; swapTotal: number; swapUsed: number };
  gpu: GpuStats | null;
  battery: BatteryStats | null;
  disks: DiskStats[] | null;
  temps: { nvme: number | null; nic: number | null } | null;
  load: number[];
  uptime: number;
  net: { rxRate: number; txRate: number; ifaces?: Record<string, { rx: number; tx: number }> };
  hogs?: Record<string, unknown>[];
  cpuBy?: CpuBy;
}

export interface CpuBy {
  used: number;
  chats: { name: string; title: string; pct: number; top: string | null; n: number }[];
  other: { pct: number; top: string | null };
}

export interface GpuStats {
  name: string;
  util: number;
  memUsed: number;
  memTotal: number;
  temp: number | null;
  power: number | null;
}

export interface BatteryStats {
  name: string;
  pct: number;
  status: string;
  ac: boolean | null;
  watts: number | null;
  minsLeft: number | null;
  health: number | null;
  cycles: number | null;
}

export interface DiskStats {
  mount: string;
  size: number;
  used: number;
  avail: number;
  fs: string;
}

export interface StatsHistory {
  t: number[];
  cpu: number[];
  mem: number[];
  gpu: number[];
  net: [rx: number, tx: number][];
  cores: number[][];
}

export interface PlanEvent {
  id: string;
  mtime?: number | null;
  removed?: boolean;
}

export type PlanTaskStatus = 'todo' | 'doing' | 'done' | 'blocked' | 'failed' | 'skipped';

export interface PlanGate {
  ok: boolean;
  text: string;
}

export interface PlanTaskBrief {
  id: string;
  title: string;
  status: PlanTaskStatus;
  model: string | null;
  gate: PlanGate | null;
}

export interface PlanTask extends PlanTaskBrief {
  body: string;
  by: string[];
  started: string | null;
  finished: string | null;
}

export interface PlanQuestion {
  id: string;
  q: string;
  detail?: string;
  blocks: string[];
  asked: string | null;
}

export interface PlanSummary {
  id: string;
  repoDir: string;
  projectId: string | null;
  sessions: string[];
  offered: string[];
  mtime: number;
  topic: string | null;
  title: string | null;
  repo: string | null;
  status: string | null;
  created: string | null;
  updated: string | null;
  archived: string | null;
  outcome: string | null;
  supersededBy: string | null;
  keepUntil: string | null;
  done: number;
  total: number;
  pct: number;
  complete: boolean;
  finished: boolean;
  finishedAt: string | null;
  phase: { n: number; of: number; name: string; done: number; total: number } | null;
  now: (PlanTaskBrief & { since: string | null }) | null;
  next: PlanTaskBrief | null;
  nextNote: string;
  waiting: PlanQuestion[];
  lastGate: (PlanGate & { task: string | null; at: string }) | null;
  loose: { reason: string; since: string | null } | null;
}

export interface PlanPhase {
  n: number;
  name: string;
  intro: string;
  done: number;
  total: number;
  tasks: PlanTask[];
}

export interface PlanDetail extends PlanSummary {
  preamble: string;
  phases: PlanPhase[];
  sections: { heading: string; text: string }[];
}

export interface CodexModel {
  id: string;
  name: string;
  isDefault: boolean;
  efforts: string[];
}

export interface Pull {
  repo: string;
  number: number;
  title: string;
  author: string | null;
  state: 'open' | 'draft' | 'merged' | 'closed';
}

export interface SideReply {
  ok: boolean;
  name: string;
  existed?: boolean;
  error?: string;
}
