/**
 * Provider balance and quota for the Web UI.
 *
 * The Host half owns the credentials: it reads the DeepSeek API key and the
 * MiniMax key from the credential store, queries the providers, and serves the
 * result to the Client half through one authenticated route on the Web server.
 * The Client half never sees a key.
 *
 * DeepSeek: `GET https://api.deepseek.com/user/balance` with the API key.
 * MiniMax: `GET {host}/v1/token_plan/remains` with the subscription key
 * (MiniMax's own Token Plan FAQ endpoint), falling back to
 * `GET {host}/account/query_balance` for pay-as-you-go keys. A key belongs to
 * exactly one MiniMax platform, so the hosts are tried in order and the one
 * that answers "invalid api key" hands over to the next.
 */

/** DeepSeek's account balance endpoint for API-key users. */
const DEEPSEEK_BALANCE_URL = 'https://api.deepseek.com/user/balance'

/** MiniMax Token Plan quota endpoint (subscription keys). */
const MINIMAX_QUOTA_PATH = '/v1/token_plan/remains'

/** MiniMax pay-as-you-go balance endpoint. */
const MINIMAX_BALANCE_PATH = '/account/query_balance'

/** MiniMax platforms, in the order the reference implementation tries them. */
const MINIMAX_HOSTS = [
  'https://www.minimax.io',
  'https://api.minimax.io',
  'https://www.minimaxi.com',
  'https://api.minimaxi.com',
]

/** Host that last answered for the configured key, tried first afterwards. */
let preferredHost

/** DeepSeek's Platform top-up page. */
const DEEPSEEK_TOP_UP_URL = 'https://platform.deepseek.com/top_up'

/** MiniMax console page that manages the plan (upgrade, renewal, top-up). */
const MINIMAX_PLAN_URL = 'https://platform.minimaxi.com/console/plan'
const MINIMAX_PLAN_URL_GLOBAL = 'https://platform.minimax.io/console/plan'

/** Credential references that may hold the DeepSeek API key. */
const DEEPSEEK_KEY_REFS = ['DEEPSEEK_API_KEY']

/** Credential references that may hold the MiniMax key. */
const MINIMAX_KEY_REFS = ['MINIMAX_API_KEY', 'MINIMAX_CN_API_KEY', 'MINIMAX_SUBSCRIPTION_KEY']

/** How long a fetched snapshot stays fresh. */
const CACHE_MS = 60_000

/** Per-request deadline for one provider call. */
const REQUEST_TIMEOUT_MS = 15_000

/** The console plan page matching the MiniMax platform the key belongs to. */
function planUrlForHost(host) {
  return host.includes('minimaxi.com') ? MINIMAX_PLAN_URL : MINIMAX_PLAN_URL_GLOBAL
}

/** MiniMax hosts in probe order, with the last known-good host first. */
function orderedHosts() {
  if (preferredHost === undefined) return MINIMAX_HOSTS
  return [preferredHost, ...MINIMAX_HOSTS.filter(host => host !== preferredHost)]
}

/** Read the first configured credential among {@link refs}. */
async function firstKey(ctx, refs) {
  for (const ref of refs) {
    const resolved = await ctx.credentials.resolve(ref)
    const value = resolved?.value?.trim()
    if (value !== undefined && value !== '') return { ref, value }
  }
  return undefined
}

/** GET one JSON document with a bearer credential. */
async function fetchJson(url, key) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { accept: 'application/json', authorization: `Bearer ${key}` },
    })
    const text = await response.text()
    let body
    try {
      body = JSON.parse(text)
    } catch {
      body = undefined
    }
    return { status: response.status, body }
  } finally {
    clearTimeout(timer)
  }
}

/** One MiniMax usage window: the counts the server reported, plus its reset. */
function windowOf(entry, prefix) {
  const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)
  const total = number(entry[`${prefix}total_count`])
  const used = number(entry[`${prefix}usage_count`])
  const remainingPercent = number(entry[`${prefix}remaining_percent`])
  const status = number(entry[`${prefix}status`])
  const resetField = prefix === 'current_interval_' ? 'end_time' : 'weekly_end_time'
  const reset = number(entry[resetField])
  return {
    total,
    used,
    remainingPercent,
    status,
    resetAt: reset !== undefined ? new Date(reset).toISOString() : undefined,
  }
}

/** Read the DeepSeek balance for the configured API key. */
async function deepseekBalance(ctx) {
  const key = await firstKey(ctx, DEEPSEEK_KEY_REFS)
  if (key === undefined) return { status: 'unconfigured', reason: 'missing-credential' }
  try {
    const { status, body } = await fetchJson(DEEPSEEK_BALANCE_URL, key.value)
    if (status !== 200 || body === undefined) return { status: 'failed', reason: `http-${status}` }
    const infos = Array.isArray(body.balance_infos) ? body.balance_infos : []
    if (infos.length === 0) return { status: 'failed', reason: 'no-balance' }
    return {
      status: 'ok',
      available: body.is_available !== false,
      topUpUrl: DEEPSEEK_TOP_UP_URL,
      wallets: infos.map(info => ({
        currency: String(info.currency ?? ''),
        total: String(info.total_balance ?? '0'),
        granted: String(info.granted_balance ?? '0'),
        toppedUp: String(info.topped_up_balance ?? '0'),
      })),
    }
  } catch (error) {
    return { status: 'failed', reason: String(error?.message ?? error) }
  }
}

/** Read the MiniMax Token Plan windows, or the pay-as-you-go balance. */
async function minimaxQuota(ctx) {
  const key = await firstKey(ctx, MINIMAX_KEY_REFS)
  if (key === undefined) return { status: 'unconfigured', reason: 'missing-credential' }
  let lastReason = 'no-data'
  for (const host of orderedHosts()) {
    let result
    try {
      result = await fetchJson(`${host}${MINIMAX_QUOTA_PATH}`, key.value)
    } catch (error) {
      lastReason = String(error?.message ?? error)
      continue
    }
    if (result.status === 404) {
      lastReason = 'host-not-found'
      continue
    }
    const body = result.body
    const envelope = body?.base_resp
    const code = Number(envelope?.status_code ?? 0)
    const message = String(envelope?.status_msg ?? '').toLowerCase()
    if (code === 2049 || message.includes('invalid api key')) {
      // The key belongs to the other platform; the next host may know it.
      lastReason = 'wrong-platform'
      continue
    }
    if (code !== 0) return { status: 'failed', reason: String(envelope?.status_msg ?? `status-${code}`) }
    const models = Array.isArray(body?.model_remains) ? body.model_remains : []
    if (models.length === 0) return { status: 'failed', reason: 'no-data' }
    preferredHost = host
    return {
      status: 'ok',
      host,
      kind: 'token-plan',
      topUpUrl: planUrlForHost(host),
      models: models.map(entry => ({
        model: String(entry.model_name ?? ''),
        session: windowOf(entry, 'current_interval_'),
        weekly: windowOf(entry, 'current_weekly_'),
      })),
    }
  }
  // A pay-as-you-go key has no Token Plan window; it has a balance instead.
  for (const host of orderedHosts()) {
    let result
    try {
      result = await fetchJson(`${host}${MINIMAX_BALANCE_PATH}`, key.value)
    } catch {
      continue
    }
    if (result.status !== 200 || result.body === undefined) continue
    const body = result.body
    const envelope = body?.base_resp
    if (envelope !== undefined && Number(envelope?.status_code ?? 0) !== 0) continue
    const data = body?.data ?? body
    const available = data?.available_amount ?? body?.available_amount
    if (typeof available !== 'number') continue
    preferredHost = host
    return {
      status: 'ok', host, kind: 'balance',
      topUpUrl: planUrlForHost(host),
      available, currency: String(data?.currency ?? 'USD'),
    }
  }
  return { status: 'failed', reason: lastReason }
}

/** Host half of the bundle. */
export const inject = ['webServer', 'connection', 'credentials']

/** Register the authenticated snapshot route and keep a short-lived cache. */
export function apply(ctx) {
  let cached = { at: 0, value: undefined }

  const snapshot = async (force) => {
    const now = Date.now()
    if (!force && cached.value !== undefined && now - cached.at < CACHE_MS) return cached.value
    const [deepseek, minimax] = await Promise.all([deepseekBalance(ctx), minimaxQuota(ctx)])
    const value = { deepseek, minimax, fetchedAt: new Date().toISOString() }
    cached = { at: now, value }
    return value
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/api/balance',
    handler: async (req, res) => {
      // The browser session cookie and the trusted-host fence are the same
      // admission the Web UI's own API traffic passes.
      const admission = ctx.connection.admit(req)
      if ('rejection' in admission) {
        res.writeHead(admission.rejection)
        res.end(admission.rejection === 401 ? 'unauthorized' : 'forbidden')
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405)
        res.end('method not allowed')
        return
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const value = await snapshot(url.searchParams.get('refresh') === '1')
      const body = JSON.stringify(value)
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      })
      res.end(req.method === 'HEAD' ? undefined : body)
    },
  }), 'dsh-balance: /api/balance route')
}
