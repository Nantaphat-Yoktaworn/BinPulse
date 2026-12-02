const TOKEN_KEY = 'binpulse_collector_jwt';
const QUEUE_KEY = 'binpulse_collector_offline_queue';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(t: string | null): void {
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function pwaFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(path, { ...options, headers });
  } catch (networkErr: any) {
    const err: any = new Error(networkErr?.message || 'Network unavailable');
    err.isNetworkError = true;
    throw err;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/login')) {
      window.dispatchEvent(new CustomEvent('binpulse:pwa-unauthorized'));
    }
    const err: any = new Error(data.message || data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.error;
    err.isNetworkError = false;
    throw err;
  }
  return data as T;
}

export function buildCollectorWsUrl(token: string, siteId?: string | null): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({ token });
  if (siteId) params.set('siteId', siteId);
  return `${proto}//${window.location.host}/ws?${params.toString()}`;
}

export interface QueuedStopAction {
  path: string;
  body?: Record<string, any>;
  queuedAt: string;
}

export function enqueueOfflineAction(action: QueuedStopAction): void {
  const list = getOfflineQueue();
  // Avoid duplicate consecutive actions on the exact same endpoint
  if (list.some((item) => item.path === action.path)) return;
  list.push(action);
  localStorage.setItem(QUEUE_KEY, JSON.stringify(list));
}

export function getOfflineQueue(): QueuedStopAction[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
  } catch {
    return [];
  }
}

export async function flushOfflineQueue(): Promise<number> {
  const list = getOfflineQueue();
  if (list.length === 0) return 0;
  const remaining: QueuedStopAction[] = [];
  let flushed = 0;
  for (const item of list) {
    try {
      await pwaFetch(item.path, {
        method: 'POST',
        body: item.body ? JSON.stringify(item.body) : undefined,
      });
      flushed++;
    } catch (err: any) {
      // Keep item only on transient network or gateway errors; drop permanent 4xx errors
      const status = err?.status;
      if (err?.isNetworkError || status === 408 || status === 429 || (status >= 500 && status <= 599)) {
        remaining.push(item);
      }
    }
  }
  localStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
  return flushed;
}
