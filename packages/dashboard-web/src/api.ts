const TOKEN_KEY = 'binpulse_dashboard_jwt';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function apiFetch<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/login')) {
      window.dispatchEvent(new CustomEvent('binpulse:unauthorized'));
    }
    const err: any = new Error(data.message || data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.error;
    err.payload = data;
    throw err;
  }
  return data as T;
}

export function buildWsUrl(token: string, siteId?: string | null): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({ token });
  if (siteId) params.set('siteId', siteId);
  return `${proto}//${window.location.host}/ws?${params.toString()}`;
}

export function getCollectorPwaUrl(): string | null {
  const { protocol, hostname } = window.location;
  if (hostname.endsWith('.trycloudflare.com')) return null;
  return `${protocol}//${hostname}:4522`;
}
