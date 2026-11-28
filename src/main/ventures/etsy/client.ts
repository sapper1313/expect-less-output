export class EtsyError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly permanent: boolean,
  ) {
    super(message)
    this.name = 'EtsyError'
  }
}

export interface EtsyClientOpts {
  /** Etsy wants "keystring:shared_secret" in the x-api-key header. Never logged. */
  apiKey: string | (() => string)
  token: () => Promise<string>
  /** Called once when Etsy answers 401, to get a fresh token. The call is then tried one more time. */
  onUnauthorized?: () => Promise<void>
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  baseUrl?: string
}

const BACKOFF_MS = [2_000, 10_000, 30_000]
const MIN_GAP_MS = 200 // at most 5 calls a second

/** Talks to Etsy Open API v3. Spaces calls out, retries 429 and 5xx, and never puts a secret in an error. */
export class EtsyClient {
  private last = 0
  constructor(private o: EtsyClientOpts) {}

  private sleep = (ms: number) => (this.o.sleep ?? ((m) => new Promise<void>((r) => setTimeout(r, m))))(ms)

  async get<T>(path: string, query: Record<string, string | number> = {}): Promise<T> {
    return this.request<T>('GET', path, query)
  }

  /**
   * A write (POST or PATCH). Only a 429 is retried, never a 5xx, so a slow answer cannot create the same listing
   * twice. The body is form fields or an upload.
   */
  async send<T>(method: 'POST' | 'PATCH', path: string, body: URLSearchParams | FormData): Promise<T> {
    return this.request<T>(method, path, {}, body)
  }

  /** Hides anything secret that an error text might echo back. */
  private scrub(text: string, token: string): string {
    const key = typeof this.o.apiKey === 'function' ? this.o.apiKey() : this.o.apiKey
    let out = text
    for (const secret of [token, key, ...key.split(':')]) if (secret) out = out.split(secret).join('…')
    return out
  }

  private async request<T>(
    method: string,
    path: string,
    query: Record<string, string | number> = {},
    body?: URLSearchParams | FormData,
  ): Promise<T> {
    const qs = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString()
    const url = `${this.o.baseUrl ?? 'https://api.etsy.com'}${path}${qs ? '?' + qs : ''}`
    let refreshed = false
    for (let attempt = 0; ; attempt++) {
      const gap = this.last + MIN_GAP_MS - Date.now()
      if (gap > 0) await this.sleep(gap)
      this.last = Date.now()
      const sentToken = await this.o.token()
      const res = await (this.o.fetch ?? fetch)(url, {
        method,
        body,
        headers: { 'x-api-key': typeof this.o.apiKey === 'function' ? this.o.apiKey() : this.o.apiKey, Authorization: `Bearer ${sentToken}`, Accept: 'application/json' },
      })
      if (res.ok) return (await res.json()) as T
      if (res.status === 401 && this.o.onUnauthorized && !refreshed) {
        refreshed = true
        await this.o.onUnauthorized()
        attempt--
        continue
      }
      const transient = res.status === 429 || (method === 'GET' && res.status >= 500)
      if (!transient || attempt >= 3) {
        // Etsy's own explanation helps a lot on a 400. Only its "error" field is used, cut short.
        const why = await res.json().then((j: { error?: unknown }) => (typeof j?.error === 'string' ? ` ${this.scrub(j.error.slice(0, 200), sentToken)}` : ''), () => '')
        throw new EtsyError(`Etsy answered ${res.status} for ${path}.${why}`, res.status, !transient)
      }
      const retryAfter = Number(res.headers.get('retry-after'))
      await this.sleep(retryAfter > 0 ? retryAfter * 1000 : BACKOFF_MS[attempt])
    }
  }
}
