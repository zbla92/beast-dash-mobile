declare namespace SHARED_CHAT {
  type ToolCat = 'cmd' | 'read' | 'edit' | 'search' | 'agent' | 'web' | 'other';

  interface ToolCall {
    name?: string | null;
    what?: string | null;
    desc?: string | null;
    cmd?: string | null;
    file?: string | null;
    pattern?: string | null;
    query?: string | null;
    url?: string | null;
    sub?: string | null;
    count?: number | null;
    lines?: number | null;
    bg?: boolean;
    created?: boolean;
    image?: boolean;
  }

  interface ToolLook<T extends ToolCall = ToolCall> {
    icon: string;
    label: string;
    sub: string;
    meta: string;
    cat: ToolCat;
    tag: string | null;
    title: string;
    diff: T | null;
  }

  interface Link {
    kind: 'pull' | 'issue' | 'commit' | 'repo' | 'web';
    label: string;
    host: string;
    icon: 'github' | 'gitlab' | 'site' | 'globe';
    full: string;
    repo: string | null;
    number: number | null;
  }

  interface PullCard {
    label: string;
    where: string;
    title: string;
    by: string | null;
  }

  interface PlanRunChat {
    state?: string | null;
    mode?: string | null;
    unseen?: boolean | null;
  }

  interface PlanRunJob {
    session: string;
    prompts: string[];
    state: string;
  }

  interface PlanRun {
    on: boolean;
    stuck: boolean;
    stopping: boolean;
    line: string;
    text: string;
  }

  interface Size {
    width: number;
    height: number;
  }

  interface PictureGrid extends Size {
    columns: number;
    gap: number;
    wideFirst: boolean;
    shown: number;
    more: number;
  }

  interface Auth {
    needsLogin: boolean;
    retry: string[];
    login: { state: string } | null;
  }

  interface AuthChat {
    mode?: string | null;
    account?: string | null;
    apiProvider?: string | null;
  }

  interface PaceWindow {
    pct?: number | null;
    resetsAt?: number | null;
    reset?: boolean;
  }

  interface Pace {
    tick: number;
    atReset?: number;
    emptyAt?: number;
    early?: number;
  }

  interface SignInCard {
    kind: 'expired' | 'open' | 'retry';
    account: string;
    waiting: string[];
  }

  interface Reask {
    id: 'shorter' | 'simpler';
    label: string;
  }

  interface LongChat {
    title: string;
    text: string;
  }

  type SignalId = 'you' | 'failed' | 'limit' | 'question' | 'done' | 'working' | 'quiet' | 'background' | 'rest';

  interface Signal {
    id: SignalId;
    word: string;
    long: string;
    detail: string;
    tone: 'perm' | 'err' | 'limit' | 'need' | 'done' | 'work' | 'wait' | 'bg' | 'idle';
    shape: 'bang' | 'tri' | 'bars' | 'ask' | 'check' | 'dots' | 'dash' | 'ring' | 'none';
    fill: boolean;
    tag: boolean;
    bold: boolean;
    counts: boolean;
    going: boolean;
    since: number | null;
    dim: boolean;
  }

  interface SignalChat {
    status?: {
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
    } | null;
    ask?: { what?: string | null; at?: number | null; async?: boolean; questions?: { question: string }[] | null } | null;
    lastMessage?: string | null;
    lastPrompt?: string | null;
    lastTool?: string | null;
    limitText?: string | null;
    doneAt?: number | null;
    interrupted?: boolean;
    settled?: { at: number } | null;
  }

  interface Load {
    pct: number;
    top: string | null;
    n: number;
    chip: boolean;
    hot: boolean;
  }

  interface CpuBy {
    used: number;
    chats: { name: string; title: string; pct: number; top: string | null; n: number }[];
    other: { pct: number; top: string | null };
  }

  interface Glance {
    now: string | null;
    nowAt: number | null;
    steps: string[];
    turnAt: number | null;
    agents: string[];
    commands: { what: string; at: number | null }[];
    servers: { what: string; port: number | null }[];
    cpu?: { pct: number; procs: { name: string; n: number; pct: number; what: string | null }[] } | null;
  }

  interface GlanceRow {
    label: string;
    text: string;
    kind: 'big' | 'plain' | 'steps' | 'warn';
  }

  interface Rollup {
    you: number;
    fresh: number;
    machine: number;
    open: number;
  }
}

declare const SHARED_CHAT: {
  SIGNALS: SHARED_CHAT.SignalId[];
  SEEN_DWELL_MS: number;
  HOLD_MS: number;
  GLANCE_OPEN_MS: number;
  GLANCE_WARM_MS: number;
  GLANCE_CLOSE_MS: number;
  GLANCE_POLL_MS: number;
  signalOf(claude: SHARED_CHAT.SignalChat | null | undefined): SHARED_CHAT.Signal;
  glanceOf(
    claude: SHARED_CHAT.SignalChat | null | undefined,
    load: SHARED_CHAT.Load | null | undefined,
    glance: SHARED_CHAT.Glance | null | undefined,
    now: number,
  ): { sig: SHARED_CHAT.Signal; rows: SHARED_CHAT.GlanceRow[] };
  rollupOf(claudes: (SHARED_CHAT.SignalChat | null | undefined)[]): SHARED_CHAT.Rollup;
  spanText(ms: number): string;
  signalTitle(sig: SHARED_CHAT.Signal, now: number, load?: SHARED_CHAT.Load | null): string;
  loadText(load: SHARED_CHAT.Load | null | undefined, narrow?: boolean): string;
  cpuLine(cpuBy: SHARED_CHAT.CpuBy | null | undefined): string;
  holdSignal(prev: { sig: SHARED_CHAT.Signal; at: number } | null | undefined, next: SHARED_CHAT.Signal, now: number): SHARED_CHAT.Signal;
  workOf(
    live: { up?: boolean; stale?: boolean; state?: string | null; since?: number | null; turn?: { startedAt: number } | null } | null | undefined,
    claude?: { state?: string | null; since?: number | null; mode?: string | null; hooked?: boolean } | null,
    page?: { pending?: string | null; since?: number | null } | null,
  ): { working: boolean; since: number | null };
  toolLook<T extends SHARED_CHAT.ToolCall>(t: T): SHARED_CHAT.ToolLook<T>;
  modelName(id: unknown): string | null;
  applyOps<T extends object>(state: T, ops: unknown): T;
  visibleText(text: string): string;
  commandOf(tool: string, input: Record<string, unknown>): string;
  showsWhole(tool: string, input: Record<string, unknown> | null | undefined): boolean;
  changeText(change: unknown): string;
  networkText(input: Record<string, unknown>): string;
  wantOf(tool: string, input: Record<string, unknown> | null | undefined): string;
  eventText(text: string): string;
  lastAnswer(turns: { id: string; role: string }[]): string | null;
  undelivered<T extends { msgId: string; at: number }>(live: { dropped?: T[] } | null | undefined, sending: string[]): T[];
  opensAt(turns: { id: string; role: string; answered?: boolean; dur?: number | null; replaced?: boolean }[], seen: string | null | undefined): string | null;
  fitShow(height: number): number;
  showOf(src: string): { id: string; heights: number[] } | null;
  showHeight(heights: number[], width: number): number;
  MAKE_PLAN: string;
  planContinue(topic: string): string;
  planUpdate(topic: string): string;
  planClearing<T extends SHARED_CHAT.PlanRunJob>(jobs: T[] | null | undefined, name: string): T | null;
  planRunsIn(plan: { sessions: string[]; complete: boolean; finished: boolean; total: number; done: number }, name: string, claude: SHARED_CHAT.PlanRunChat | null | undefined): boolean;
  planRun(at: {
    plan: { total: number; done: number; now: { id: string } | null } | null | undefined;
    name: string;
    claude: SHARED_CHAT.PlanRunChat | null | undefined;
    auto: { tries: number; stopping?: boolean } | null | undefined;
    jobs: SHARED_CHAT.PlanRunJob[] | null | undefined;
    busy: boolean;
  }): SHARED_CHAT.PlanRun;
  PACE_LEN: { session: number; week: number };
  pace(window: SHARED_CHAT.PaceWindow | null | undefined, length: number, asOf: number | null | undefined, now: number): SHARED_CHAT.Pace | null;
  trimLink(raw: string): string;
  iconHost(host: string): string | null;
  linkOf(url: string, text?: string): SHARED_CHAT.Link | null;
  misnamed(url: string, text: string): boolean;
  pullCard(pull: { repo: string; number: number; title: string; author: string | null; state: string } | null | undefined): SHARED_CHAT.PullCard | null;
  fileOf(href: string, text?: string): { path: string; line: number | null; label: string };
  fileAddress(path: string, line?: number | null): string;
  isVideo(path: string): boolean;
  pictureText(text: string, resolve: (path: string) => string | null, shown?: Set<string>): { text: string; shown: Set<string> };
  pictureTile(size: SHARED_CHAT.Size | null | undefined, available: number): SHARED_CHAT.Size & { picture: SHARED_CHAT.Size | null };
  pictureGrid(count: number, available: number): SHARED_CHAT.PictureGrid;
  loginLive(login: { state: string } | null | undefined): boolean;
  signInUrl(url: string | null | undefined, codex: boolean): string;
  codeProblem(code: string, url: string | null | undefined): string;
  signInCard(auth: Record<string, SHARED_CHAT.Auth> | null | undefined, name: string, chat: SHARED_CHAT.AuthChat | null | undefined): SHARED_CHAT.SignInCard | null;
  REASKS: SHARED_CHAT.Reask[];
  reask(id: SHARED_CHAT.Reask['id'], reply: string, last: boolean): string;
  longChat(claude: { long?: { compacts: number } | null } | null | undefined): SHARED_CHAT.LongChat | null;
  CONTINUE_FRESH: string;
};

export = SHARED_CHAT;
