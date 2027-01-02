import type {
  AppVersions,
  CodexModel,
  FileContent,
  FileLocation,
  Glance,
  HttpRequest,
  HttpResponse,
  NewChatReply,
  NewChatRequest,
  PairReply,
  PastPage,
  PlanDetail,
  PlanSummary,
  Ports,
  Pull,
  Server,
  SideReply,
  SignInStarted,
  ToolDetail,
  TranscriptPage,
  Tree,
  VersionInfo,
  WriteReply,
} from './contract';

export type ApiFailure = 'unpaired' | 'lost' | 'refused';

export type Reply<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; failure: ApiFailure; status: number | null; error: string };

export interface Api {
  version(): Promise<Reply<VersionInfo>>;
  appVersions(): Promise<Reply<AppVersions>>;
  pair(code: string, label: string): Promise<Reply<PairReply>>;
  pairRemove(id: string): Promise<Reply<WriteReply>>;
  events(signal: AbortSignal): Promise<HttpResponse>;
  live(session: string, signal: AbortSignal): Promise<HttpResponse>;
  transcript(session: string, options?: { n?: number; ver?: string | null }): Promise<Reply<TranscriptPage>>;
  past(session: string, from: { sid: string; before: string; ts?: number | null; n?: number }): Promise<Reply<PastPage>>;
  tool(id: string, from: { session: string } | { file: string }): Promise<Reply<ToolDetail>>;
  chatNew(request: NewChatRequest): Promise<Reply<NewChatReply>>;
  sideOpen(session: string): Promise<Reply<SideReply>>;
  codexModels(account: string): Promise<Reply<{ models: CodexModel[] }>>;
  signInStart(account: string): Promise<Reply<SignInStarted>>;
  signInCode(account: string, id: string, code: string): Promise<Reply<WriteReply>>;
  signInCancel(account: string): Promise<Reply<WriteReply>>;
  sendFailed(session: string, dismiss?: boolean): Promise<Reply<WriteReply>>;
  longDismiss(session: string): Promise<Reply<WriteReply>>;
  plans(): Promise<Reply<{ plans: PlanSummary[] }>>;
  plan(id: string): Promise<Reply<PlanDetail>>;
  planAnswer(id: string, q: string, text: string): Promise<Reply<WriteReply>>;
  planAuto(session: string, topic: string, on: boolean): Promise<Reply<{ ok: boolean; told?: boolean }>>;
  planArchive(id: string): Promise<Reply<{ ok: boolean; id: string }>>;
  planRestore(id: string): Promise<Reply<{ ok: boolean; id: string }>>;
  watching(id: string, session: string | null, active: boolean): Promise<Reply<WriteReply>>;
  claudeSeen(session: string): Promise<Reply<{ ok: boolean; seenAt?: number }>>;
  claudeHandled(session: string): Promise<Reply<{ ok: boolean; handledAt?: number }>>;
  claudeUnread(session: string): Promise<Reply<WriteReply>>;
  glance(session: string): Promise<Reply<Glance>>;
  locate(path: string): Promise<Reply<FileLocation>>;
  read(id: string, path: string): Promise<Reply<FileContent>>;
  tree(id: string, path: string): Promise<Reply<Tree>>;
  fileUrl(id: string, path: string): string;
  imageUrl(path: string): string;
  showUrl(id: string): string;
  iconUrl(icon: string): string;
  siteIconUrl(host: string): string;
  pull(repo: string, number: number): Promise<Reply<Pull>>;
  clientLog(entry: { ua: string; msg: string; where: string }): Promise<Reply<WriteReply>>;
  headers(): Record<string, string>;
}

type Query = Record<string, string | number | boolean | null | undefined>;

const ANSWER_MS = 15_000;
const NEW_CHAT_MS = 40_000;
const READ_MS = 60_000;
const MAYBE_TAKEN = ['runner did not answer', 'runner went away'];

export function createApi(ports: Pick<Ports, 'http' | 'after'>, server: Pick<Server, 'url' | 'token'>): Api {
  const root = server.url.replace(/\/+$/, '');
  const headers = (): Record<string, string> => (server.token ? { authorization: `Bearer ${server.token}` } : {});
  const address = (path: string, query: Query = {}) => {
    const pairs = Object.entries(query).flatMap(([key, value]) => (value == null ? [] : [`${key}=${encodeURIComponent(value)}`]));
    return `${root}/api/${path}${pairs.length ? `?${pairs.join('&')}` : ''}`;
  };

  const call = async <T>(request: HttpRequest, ms = ANSWER_MS): Promise<Reply<T>> => {
    const abort = new AbortController();
    let cancel = () => {};
    const lost = (error: string): Reply<T> => ({ ok: false, failure: 'lost', status: null, error });
    const late = new Promise<Reply<T>>(resolve => {
      cancel = ports.after(ms, () => {
        resolve(lost('The server did not answer in time'));
        abort.abort();
      });
    });
    const exchange = async () => {
      const response = await ports.http({ ...request, headers: { ...headers(), ...request.headers }, signal: abort.signal });
      return replyOf<T>(response.status, await response.text());
    };
    try {
      return await Promise.race([exchange(), late]);
    } catch {
      return lost('No connection to the server');
    } finally {
      cancel();
    }
  };

  const get = <T>(path: string, query?: Query, ms?: number) => call<T>({ method: 'GET', url: address(path, query) }, ms);
  const post = <T>(path: string, body: unknown, ms?: number) =>
    call<T>({ method: 'POST', url: address(path), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, ms);
  const stream = (path: string, signal: AbortSignal) =>
    ports.http({ method: 'GET', url: address(path), headers: { ...headers(), accept: 'text/event-stream' }, signal });

  return {
    version: () => get('version'),
    pair: (code, label) => post('pair', { code, label, kind: 'tool' }),
    pairRemove: id => post('pair/remove', { id }),
    events: signal => stream('events', signal),
    live: (session, signal) => stream(`hl-live/${encodeURIComponent(session)}`, signal),
    transcript: (session, { n, ver } = {}) => get(`transcript/${encodeURIComponent(session)}`, { n, v: ver }),
    past: (session, { sid, before, ts, n }) => get(`transcript-past/${encodeURIComponent(session)}`, { sid, before, ts, n }),
    tool: (id, from) => get('transcript-tool', { ...from, id }),
    chatNew: request => post('chat-new', request, NEW_CHAT_MS),
    sideOpen: session => post('side-open', { session }, NEW_CHAT_MS),
    codexModels: account => post('codex-models', { account }, NEW_CHAT_MS),
    signInStart: account => post('auth/start', { account }),
    signInCode: (account, id, code) => post('auth/code', { account, id, code }),
    signInCancel: account => post('auth/cancel', { account }),
    sendFailed: (session, dismiss) => post('auth/retry', { session, dismiss }, NEW_CHAT_MS),
    longDismiss: session => post('claude-long-dismiss', { session }),
    plans: () => get('plans'),
    appVersions: () => get('app-update'),
    plan: id => get(`plan/${id.split('/').map(encodeURIComponent).join('/')}`),
    planAnswer: (id, q, text) => post('plan-answer', { id, q, text }),
    planAuto: (session, topic, on) => post('plan-auto', { session, topic, on }),
    planArchive: id => post('plan-archive', { id }),
    planRestore: id => post('plan-restore', { id }),
    watching: (id, session, active) => post('watching', { id, session, active }),
    claudeSeen: session => post('claude-seen', { session }),
    claudeHandled: session => post('claude-handled', { session }),
    claudeUnread: session => post('claude-unread', { session }),
    glance: session => get(`glance/${encodeURIComponent(session)}`),
    locate: path => get('locate-file', { p: path }),
    read: (id, path) => get(`read/${encodeURIComponent(id)}`, { path }, READ_MS),
    tree: (id, path) => get(`tree/${encodeURIComponent(id)}`, { path }),
    fileUrl: (id, path) => address(`download/${encodeURIComponent(id)}`, { path, inline: 1 }),
    imageUrl: path => address('locate-file', { p: path, image: 1 }),
    showUrl: id => address(`show/${encodeURIComponent(id)}`),
    iconUrl: icon => `${root}${icon}`,
    siteIconUrl: host => address('site-icon', { host }),
    pull: (repo, number) => get('pull', { repo, number }),
    clientLog: entry => post('clientlog', entry),
    headers,
  };
}

function replyOf<T>(status: number, text: string): Reply<T> {
  const data = parse(text);
  const error = typeof data?.error === 'string' ? data.error : `The server answered ${status}`;
  if (status === 401 && data?.pair === true) return { ok: false, failure: 'unpaired', status, error };
  if (status === 502 || status === 504 || MAYBE_TAKEN.includes(error)) return { ok: false, failure: 'lost', status, error };
  // The server sends the full detail of a tool call that failed with status 404.
  if (status === 404 && data && typeof data.id === 'string') return { ok: true, status, data: data as T };
  if (status < 200 || status > 299) return { ok: false, failure: 'refused', status, error };
  if (!data) return { ok: false, failure: 'lost', status, error: 'The answer was not complete' };
  if (data.ok === false) return { ok: false, failure: 'refused', status, error };
  return { ok: true, status, data: data as T };
}

function parse(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
