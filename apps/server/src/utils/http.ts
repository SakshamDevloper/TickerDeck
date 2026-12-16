export class HttpError extends Error {
  readonly status: number;
  readonly body: string;
  readonly url: string;

  constructor(message: string, status: number, body: string, url: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.body = body.slice(0, 500);
    this.url = url;
  }
}

export interface HttpRequestOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
}

function isRetryable(status: number): boolean {
  return status === 429 || status === 408 || status >= 500;
}

export async function fetchWithRetry(
  url: string,
  options: HttpRequestOptions = {}
): Promise<Response> {
  const { timeoutMs = 15000, retries = 2, retryDelayMs = 400, ...init } = options;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(timeoutMs)
      });
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        if (attempt < retries && isRetryable(response.status)) {
          const retryAfter = Number(response.headers.get("retry-after"));
          const delay = Number.isFinite(retryAfter)
            ? Math.min(retryAfter * 1000, 5000)
            : retryDelayMs * 2 ** attempt;
          await sleep(delay);
          continue;
        }
        throw new HttpError(
          `HTTP ${response.status} for ${redactUrl(url)}`,
          response.status,
          body,
          redactUrl(url)
        );
      }
      return response;
    } catch (error) {
      lastError = error;
      if (error instanceof HttpError) throw error;
      if (attempt < retries) {
        await sleep(retryDelayMs * 2 ** attempt);
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Request failed: ${redactUrl(url)}`);
}

export async function fetchJson<T>(url: string, options: HttpRequestOptions = {}): Promise<T> {
  const response = await fetchWithRetry(url, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.headers ?? {})
    }
  });
  return (await response.json()) as T;
}

export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    for (const key of ["token", "access_token", "client_id", "clientId", "api_key"]) {
      if (parsed.searchParams.has(key)) parsed.searchParams.set(key, "REDACTED");
    }
    return parsed.toString();
  } catch {
    return url.split("?")[0] ?? url;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
