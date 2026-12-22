/** Same-origin calls; the server in front of the app forwards only the incident routes. */
export async function call<T>(path: string, opts: { body?: unknown; session?: string; key?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.session) headers['x-session'] = opts.session;
  if (opts.key) headers['x-operator-key'] = opts.key;
  let res: Response;
  try {
    res = await fetch(path, { method: opts.body === undefined ? 'GET' : 'POST', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  } catch {
    throw new ApiError('No connection. Check your signal and try again.', 0);
  }
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !json) throw new ApiError(json?.error ?? 'The server did not answer. Try again.', res.status);
  return json;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function blobUrl(path: string, headers: Record<string, string>): Promise<string> {
  const res = await fetch(path, { headers });
  if (!res.ok) throw new ApiError('The photo could not be loaded.', res.status);
  return URL.createObjectURL(await res.blob());
}

export const uid = (): string =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** localStorage that never throws (private windows, full disks). */
export const store = {
  get<T>(key: string): T | null {
    try {
      return JSON.parse(localStorage.getItem(`lir:${key}`) ?? 'null') as T | null;
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown): void {
    try {
      localStorage.setItem(`lir:${key}`, JSON.stringify(value));
    } catch {
      /* the app still works, it just forgets on reload */
    }
  },
  del(key: string): void {
    try {
      localStorage.removeItem(`lir:${key}`);
    } catch {
      /* nothing to do */
    }
  },
};
