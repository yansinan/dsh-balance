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

/** Local filesystem access, only to read the shared Qwen console cookie. */
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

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

/** StepFun Step Plan usage and account pages (international platform). */
const STEPFUN_USAGE_URL = 'https://api.stepfun.ai/step_plan/v1/usage'
const STEPFUN_TOP_UP_URL = 'https://platform.stepfun.ai/account-overview'

/** Mainland Qianwen personal Token Plan console quota (cookie-authenticated). */
const QWEN_CONSOLE_URL = 'https://cs-data.qianwenai.com/data/api.json'
const QWEN_SEC_TOKEN_URL = 'https://platform-home.qianwenai.com/tool/user/info.json'
const QWEN_CONSOLE_API = 'zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/usage'
const QWEN_TOP_UP_URL = 'https://platform.qianwenai.com/home/analytics/token-plan/individual'
const QWEN_BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** Backup Qwen account (Mintgreen) on the Bailian console: used once key 0 is empty. */
const QWEN_BACKUP_CONSOLE_URL = 'https://bailian-cs.console.aliyun.com/data/api.json'
const QWEN_BACKUP_ORIGIN = 'https://bailian.console.aliyun.com'
const QWEN_BACKUP_COMMODITY = 'sfm_tokenplansolo_public_cn'

/** MiniMax console page that manages the plan (upgrade, renewal, top-up). */
const MINIMAX_PLAN_URL = 'https://platform.minimaxi.com/console/plan'
const MINIMAX_PLAN_URL_GLOBAL = 'https://platform.minimax.io/console/plan'

/** Credential references that may hold the DeepSeek API key. */
const DEEPSEEK_KEY_REFS = ['DEEPSEEK_API_KEY']

/** Credential references that may hold the MiniMax key. */
const MINIMAX_KEY_REFS = ['MINIMAX_API_KEY', 'MINIMAX_CN_API_KEY', 'MINIMAX_SUBSCRIPTION_KEY']

/** Credential references that may hold the StepFun Step Plan key. */
const STEPFUN_KEY_REFS = ['STEPFUN_API_KEY', 'STEP_API_KEY']

/** Gemini has no balance endpoint; this is where usage actually lives. */
const GEMINI_TOP_UP_URL = 'https://aistudio.google.com/apikey'

/** Qwen quota uses a console session cookie, not the inference API key. */
const QWEN_COOKIE_REFS = ['BAILIAN_CONSOLE_COOKIE', 'QWEN_CONSOLE_COOKIE', 'ALIBABA_TOKEN_PLAN_COOKIE']

/**
 * Shared cookie file, also mounted into the gateway bridge container. Reading it
 * here keeps one copy on the host: refreshing the file updates both the plugin's
 * local read and the bridge that serves other machines.
 */
const QWEN_COOKIE_FILE = process.env.DSH_BALANCE_QWEN_COOKIE_FILE
  ?? '~/.dsh/qwen-console-cookie'

/** Same idea for the fallback account, one file next to the primary cookie. */
const QWEN_BACKUP_COOKIE_FILE = process.env.DSH_BALANCE_QWEN_COOKIE_FILE_ALT
  ?? '~/.dsh/qwen-console-cookie-mintgreen'

/** Official Bailian CLI, used only as a backup when the cookie paths fail. */
const QWEN_BL_BIN = process.env.DSH_BALANCE_BL_BIN ?? 'bl'

/** `bl usage token-plan` is slower than a direct request, so it gets its own budget. */
const QWEN_BL_TIMEOUT_MS = 25_000

/** Run the official CLI and normalize its JSON, or explain why it could not be used. */
function qwenCliQuota() {
  return new Promise(resolve => {
    execFile(
      QWEN_BL_BIN,
      ['usage', 'token-plan', '--output', 'json'],
      { timeout: QWEN_BL_TIMEOUT_MS, maxBuffer: 1 << 20 },
      (error, stdout) => {
        if (error !== null) {
          resolve({ reason: `cli:${describeFailure(error)}` })
          return
        }
        let payload
        try {
          payload = JSON.parse(stdout)
        } catch {
          resolve({ reason: 'cli:invalid-json' })
          return
        }
        if (payload?.hasQuotaData === false) {
          resolve({ reason: 'cli:no-quota-data' })
          return
        }
        const windows = []
        for (const [key, label] of [['per1Month', 'month'], ['per1Week', 'week'], ['per5Hour', '5h']]) {
          const raw = Number(payload?.[`${key}Percentage`])
          if (!Number.isFinite(raw)) continue
          const usedPercent = raw > 1 ? raw : raw * 100
          const resetMs = Number(payload?.[`${key}ResetTime`])
          windows.push({
            label,
            remainingPercent: Math.max(0, Math.min(100, 100 - usedPercent)),
            resetAt: Number.isFinite(resetMs) && resetMs > 0 ? new Date(resetMs).toISOString() : undefined,
          })
        }
        if (windows.length === 0) {
          resolve({ reason: 'cli:no-usage-windows' })
          return
        }
        const remainingPercent = Math.min(...windows.map(window => window.remainingPercent))
        const nextReset = windows.map(window => window.resetAt).filter(value => value !== undefined).sort()[0]
        resolve({
          status: 'ok',
          kind: 'token-plan',
          topUpUrl: QWEN_TOP_UP_URL,
          planName: 'Qwen Token Plan',
          windows,
          remainingPercent,
          resetAt: nextReset,
          source: 'cli',
        })
      },
    )
  })
}

/** Read a console cookie from the shared file, if present. */
function readCookieFile(spec) {
  const path = spec.startsWith('~')
    ? join(homedir(), spec.slice(2))
    : spec
  try {
    const value = readFileSync(path, 'utf8').trim()
    return value === '' ? undefined : value
  } catch {
    return undefined
  }
}

/** Read the Qwen console cookie from the shared file, if present. */
function readQwenCookieFile() {
  return readCookieFile(QWEN_COOKIE_FILE)
}

/** Read the fallback (Mintgreen) console cookie from its shared file. */
function readQwenBackupCookieFile() {
  return readCookieFile(QWEN_BACKUP_COOKIE_FILE)
}
const QWEN_SEC_TOKEN_REFS = ['BAILIAN_CONSOLE_SECTOKEN', 'BAILIAN_CONSOLE_SEC_TOKEN', 'QWEN_CONSOLE_SEC_TOKEN', 'QWEN_CLOUD_SEC_TOKEN']

/** How long a fetched snapshot stays fresh. */
const CACHE_MS = 60_000

/** Shorter freshness after a provider read failed, so a retry is not served stale. */
const FAILED_CACHE_MS = 10_000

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

/** LiteLLM gateway that can answer both providers when a local key is absent. */
const GATEWAY_BASE = (process.env.DSH_BALANCE_GATEWAY
  ?? 'http://serverhome.tail2e6efb.ts.net/litellm/hermes').replace(/\/+$/, '')

/** Provider route on that gateway (nginx strips the prefix before LiteLLM sees it). */
const GATEWAY_MINIMAX_PATH = '/quota/minimax'
const GATEWAY_DEEPSEEK_PATH = '/balance/deepseek'
const GATEWAY_STEPFUN_PATH = '/quota/stepfun'
const GATEWAY_QWEN_PATH = '/quota/qwen'
const GATEWAY_GEMINI_SPEND_PATH = '/spend/gemini'

/** Read one JSON document from the gateway. */
async function fetchGatewayJson(path) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(`${GATEWAY_BASE}${path}`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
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

/** POST a form document through the gateway (Qwen's console API uses form encoding). */
async function fetchGatewayForm(path, form) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(`${GATEWAY_BASE}${path}`, {
      method: 'POST',
      signal: controller.signal,
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    })
    const text = await response.text()
    let body
    try { body = JSON.parse(text) } catch { body = undefined }
    return { status: response.status, body }
  } finally {
    clearTimeout(timer)
  }
}

/** Build the QwenCloud console form shared by direct and gateway calls. */
function qwenConsoleForm(secToken = '') {
  const params = JSON.stringify({
    Api: QWEN_CONSOLE_API,
    V: '1.0',
    Data: {
      commodityCode: 'sfm_tokenplansolo_public_intl',
      cornerstoneParam: {
        console: 'ONE_CONSOLE',
        consoleSite: 'QIANWENAI',
        domain: 'platform.qianwenai.com',
        productCode: 'p_efm',
        protocol: 'V2',
        switchUserType: 3,
      },
    },
  })
  return new URLSearchParams({
    product: 'sfm_bailian',
    action: 'BroadScopeAspnGateway',
    sec_token: secToken,
    region: 'cn-beijing',
    params,
  })
}

/** Resolve the domestic console sec_token from the logged-in user-info endpoint. */
async function fetchQwenSecToken(cookie) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(QWEN_SEC_TOKEN_URL, {
      signal: controller.signal,
      headers: { accept: 'application/json', cookie, 'user-agent': QWEN_BROWSER_UA },
    })
    if (response.status !== 200) return undefined
    const body = await response.json()
    return typeof body?.data?.secToken === 'string' ? body.data.secToken : undefined
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

/** Call the domestic Qianwen console quota endpoint with a browser session cookie. */
async function fetchQwenConsole(cookie, secToken) {
  const token = secToken ?? await fetchQwenSecToken(cookie)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const url = `${QWEN_CONSOLE_URL}?product=sfm_bailian&action=BroadScopeAspnGateway&api=${encodeURIComponent(QWEN_CONSOLE_API)}`
    const response = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
        cookie,
        origin: 'https://platform.qianwenai.com',
        referer: 'https://platform.qianwenai.com/',
        'user-agent': QWEN_BROWSER_UA,
      },
      body: qwenConsoleForm(token).toString(),
    })
    const text = await response.text()
    let body
    try { body = JSON.parse(text) } catch { body = undefined }
    return { status: response.status, body }
  } finally {
    clearTimeout(timer)
  }
}

/** Query the fallback (Mintgreen) account on the Bailian console by cookie. */
async function fetchQwenBackupConsole(cookie) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const url = `${QWEN_BACKUP_CONSOLE_URL}?product=sfm_bailian&action=BroadScopeAspnGateway&api=${encodeURIComponent(QWEN_CONSOLE_API)}`
    const params = JSON.stringify({
      Api: QWEN_CONSOLE_API,
      V: '1.0',
      Data: {
        commodityCode: QWEN_BACKUP_COMMODITY,
        cornerstoneParam: {
          console: 'ONE_CONSOLE',
          consoleSite: 'BAILIAN_ALIYUN',
          domain: 'bailian.console.aliyun.com',
          productCode: 'p_efm',
          protocol: 'V2',
          switchUserType: 3,
        },
      },
    })
    const response = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
        cookie,
        origin: QWEN_BACKUP_ORIGIN,
        referer: `${QWEN_BACKUP_ORIGIN}/`,
        'user-agent': QWEN_BROWSER_UA,
      },
      body: new URLSearchParams({
        product: 'sfm_bailian',
        action: 'BroadScopeAspnGateway',
        sec_token: '',
        region: 'cn-beijing',
        params,
      }).toString(),
    })
    const text = await response.text()
    let body
    try { body = JSON.parse(text) } catch { body = undefined }
    return { status: response.status, body }
  } finally {
    clearTimeout(timer)
  }
}

/** Mark which Qwen account a parsed reading came from. */
function markQwenAccount(parsed, account) {
  if (account !== 'mintgreen') return parsed
  return { ...parsed, planName: 'Qwen Token Plan (Mintgreen)', account: 'mintgreen' }
}

/** Unwrap and normalize QwenCloud's personal Token Plan usage windows. */
function parseQwenUsage(body) {
  const envelope = body?.data?.DataV2?.data
  if (envelope?.code !== 'SUCCESS' || envelope?.success !== true) return undefined
  const usage = envelope.data
  if (usage === null || typeof usage !== 'object') return undefined
  const windows = []
  for (const [prefix, label] of [['5Hour', '5h'], ['1Week', 'week'], ['1Month', 'month']]) {
    const raw = Number(usage[`per${prefix}Percentage`])
    if (!Number.isFinite(raw)) continue
    const usedPercent = raw > 1 ? raw : raw * 100
    const resetMs = Number(usage[`per${prefix}ResetTime`])
    windows.push({
      label,
      remainingPercent: Math.max(0, Math.min(100, 100 - usedPercent)),
      resetAt: Number.isFinite(resetMs) && resetMs > 0 ? new Date(resetMs).toISOString() : undefined,
    })
  }
  if (windows.length === 0) return undefined
  const remainingPercent = Math.min(...windows.map(window => window.remainingPercent))
  const nextReset = windows.map(window => window.resetAt).filter(value => value !== undefined).sort()[0]
  return {
    status: 'ok',
    kind: 'token-plan',
    topUpUrl: QWEN_TOP_UP_URL,
    planName: 'Qwen Token Plan',
    windows,
    remainingPercent,
    resetAt: nextReset,
  }
}

/**
 * Gemini quota. Google exposes no balance endpoint for AI Studio keys, so the
 * budget is tracked from the spend this gateway already records: the mounted
 * /spend/gemini aggregate returns the month in CNY against GEMINI_BUDGET_CNY.
 * When that route is missing the provider reports why instead of guessing.
 */
async function geminiQuota() {
  try {
    const { status, body } = await fetchGatewayJson(GATEWAY_GEMINI_SPEND_PATH)
    if (status === 200 && typeof body?.remaining === 'number') {
      return {
        status: 'ok',
        kind: 'budget',
        topUpUrl: GEMINI_TOP_UP_URL,
        currency: body.currency ?? 'CNY',
        budget: body.budget,
        spent: body.monthSpend,
        spentToday: body.todaySpend,
        remaining: body.remaining,
        percentUsed: body.percentUsed,
        calls: body.calls,
        rate: body.rate,
        source: 'gateway',
      }
    }
    return { status: 'unavailable', reason: `gateway:http-${status}`, topUpUrl: GEMINI_TOP_UP_URL }
  } catch (error) {
    return {
      status: 'unavailable',
      reason: `gateway:${describeFailure(error)}`,
      topUpUrl: GEMINI_TOP_UP_URL,
    }
  }
}

/**
 * Qwen quota. The gateway is the primary source: it runs the single bridge
 * container that owns the one cookie copy, so every host reads the same value
 * and nothing has to be re-maintained on the LiteLLM side. The local cookie is
 * only a fast fallback for this host, and the CLI is the last resort.
 */
async function qwenQuota(ctx) {
  const reasons = []
  const secToken = await firstKey(ctx, QWEN_SEC_TOKEN_REFS)
  const fileCookie = readQwenCookieFile()
  const stored = await firstKey(ctx, QWEN_COOKIE_REFS)
  const cookie = fileCookie !== undefined ? { value: fileCookie, ref: 'file' } : stored

  try {
    const { status, body } = await fetchGatewayForm(GATEWAY_QWEN_PATH, qwenConsoleForm(secToken?.value))
    const parsed = status === 200 ? parseQwenUsage(body) : undefined
    if (parsed !== undefined) return { ...markQwenAccount(parsed, body?.qwen_account), source: 'gateway' }
    reasons.push(`gateway:http-${status}`)
    if (status === 404) reasons.push('gateway:route-missing')
  } catch (error) {
    reasons.push(`gateway:${describeFailure(error)}`)
  }

  const backupCookie = readQwenBackupCookieFile()
  if (cookie === undefined) {
    reasons.push('local:missing-console-cookie')
  } else {
    try {
      const { status, body } = await fetchQwenConsole(cookie.value, secToken?.value)
      const parsed = status === 200 ? parseQwenUsage(body) : undefined
      if (parsed !== undefined && parsed.remainingPercent > 0) return { ...parsed, source: 'local' }
      if (parsed !== undefined) {
        reasons.push('local:key0-exhausted')
        if (backupCookie === undefined) return { ...parsed, source: 'local' }
        try {
          const alt = await fetchQwenBackupConsole(backupCookie)
          const altParsed = alt.status === 200 ? parseQwenUsage(alt.body) : undefined
          if (altParsed !== undefined) {
            return { ...markQwenAccount(altParsed, 'mintgreen'), source: 'local' }
          }
          reasons.push(`local:mintgreen-http-${alt.status}`)
        } catch (error) {
          reasons.push(`local:mintgreen-${describeFailure(error)}`)
        }
        return { ...parsed, source: 'local' }
      }
      reasons.push(`local:http-${status}`)
    } catch (error) {
      reasons.push(`local:${describeFailure(error)}`)
    }
  }

  // key0 could not be read: still try the fallback account before the CLI.
  if (backupCookie !== undefined) {
    try {
      const alt = await fetchQwenBackupConsole(backupCookie)
      const altParsed = alt.status === 200 ? parseQwenUsage(alt.body) : undefined
      if (altParsed !== undefined) {
        return { ...markQwenAccount(altParsed, 'mintgreen'), source: 'local' }
      }
      reasons.push(`local:mintgreen-http-${alt.status}`)
    } catch (error) {
      reasons.push(`local:mintgreen-${describeFailure(error)}`)
    }
  }

  const cli = await qwenCliQuota()
  if (cli.status === 'ok') return cli
  reasons.push(cli.reason ?? 'cli:unavailable')

  if (cookie === undefined) return { status: 'unconfigured', reason: reasons.join(' ') }
  return { status: 'failed', reason: reasons.join(' ') }
}

/** DeepSeek balance payload in the shape the Client renders, from either source. */
function parseDeepseek(body) {
  const infos = Array.isArray(body?.balance_infos) ? body.balance_infos : []
  if (infos.length === 0) return undefined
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
}

/** MiniMax Token Plan payload in the shape the Client renders, from either source. */
function parseMinimaxTokenPlan(body, planUrl) {
  const models = Array.isArray(body?.model_remains) ? body.model_remains : []
  if (models.length === 0) return undefined
  return {
    status: 'ok',
    kind: 'token-plan',
    topUpUrl: planUrl,
    models: models.map(entry => ({
      model: String(entry.model_name ?? ''),
      session: windowOf(entry, 'current_interval_'),
      weekly: windowOf(entry, 'current_weekly_'),
    })),
  }
}

/** MiniMax pay-as-you-go balance payload in the shape the Client renders. */
function parseMinimaxBalance(body, planUrl) {
  const envelope = body?.base_resp
  if (envelope !== undefined && Number(envelope?.status_code ?? 0) !== 0) return undefined
  const data = body?.data ?? body
  const available = data?.available_amount ?? body?.available_amount
  if (typeof available !== 'number') return undefined
  return {
    status: 'ok', kind: 'balance',
    topUpUrl: planUrl,
    available, currency: String(data?.currency ?? 'USD'),
  }
}

/** Mask a credential failure so the Client never echoes key material. */
function describeFailure(error) {
  const message = String(error?.message ?? error ?? 'failed')
  return message.replace(/Bearer\s+\S+/gi, 'Bearer ***')
}

/** StepFun subscription quota payload in the shape the Client renders. */
function parseStepfun(body) {
  const buckets = Array.isArray(body?.quota?.credit_buckets) ? body.quota.credit_buckets : []
  const bucket = buckets.find(entry => entry?.type === 'subscription') ?? buckets[0]
  if (bucket === undefined) return undefined
  const total = Number(bucket.total)
  const remaining = Number(bucket.remaining)
  const usedPercent = Number(bucket.used_percent)
  const remainingPercent = Number.isFinite(usedPercent)
    ? Math.max(0, Math.min(100, 100 - usedPercent))
    : Number.isFinite(total) && total > 0 && Number.isFinite(remaining)
      ? Math.max(0, Math.min(100, (remaining / total) * 100))
      : undefined
  if (remainingPercent === undefined) return undefined
  const resetMs = Number(bucket.resets_at_ms)
  const expiresMs = Number(bucket.expires_at_ms ?? body?.plan?.subscription?.expires_at_ms)
  return {
    status: 'ok',
    kind: 'subscription',
    topUpUrl: STEPFUN_TOP_UP_URL,
    planName: String(body?.plan?.name ?? ''),
    totalCredits: String(bucket.total ?? ''),
    remainingCredits: String(bucket.remaining ?? ''),
    remainingPercent,
    resetAt: Number.isFinite(resetMs) && resetMs > 0 ? new Date(resetMs).toISOString() : undefined,
    expiresAt: Number.isFinite(expiresMs) && expiresMs > 0 ? new Date(expiresMs).toISOString() : undefined,
  }
}

/** Read the DeepSeek balance: the local credential first, the gateway second. */
async function deepseekBalance(ctx) {
  const reasons = []
  // The gateway is the primary source so all four providers read the same way.
  try {
    const { status, body } = await fetchGatewayJson(GATEWAY_DEEPSEEK_PATH)
    const parsed = status === 200 ? parseDeepseek(body) : undefined
    if (parsed !== undefined) return { ...parsed, source: 'gateway' }
    reasons.push(`gateway:http-${status}`)
  } catch (error) {
    reasons.push(`gateway:${describeFailure(error)}`)
  }

  const key = await firstKey(ctx, DEEPSEEK_KEY_REFS)
  if (key === undefined) {
    reasons.push('local:missing-credential')
    return { status: 'unconfigured', reason: reasons.join(' ') }
  }
  try {
    const { status, body } = await fetchJson(DEEPSEEK_BALANCE_URL, key.value)
    const parsed = status === 200 ? parseDeepseek(body) : undefined
    if (parsed !== undefined) return { ...parsed, source: 'local' }
    reasons.push(`local:http-${status}`)
  } catch (error) {
    reasons.push(`local:${describeFailure(error)}`)
  }
  return { status: 'failed', reason: reasons.join(' ') }
}

/** Read the StepFun subscription: the local credential first, the gateway second. */
async function stepfunQuota(ctx) {
  const reasons = []
  const key = await firstKey(ctx, STEPFUN_KEY_REFS)
  if (key === undefined) {
    reasons.push('local:missing-credential')
  } else {
    try {
      const { status, body } = await fetchJson(STEPFUN_USAGE_URL, key.value)
      const parsed = status === 200 ? parseStepfun(body) : undefined
      if (parsed !== undefined) return { ...parsed, source: 'local' }
      reasons.push(`local:http-${status}`)
    } catch (error) {
      reasons.push(`local:${describeFailure(error)}`)
    }
  }
  try {
    const { status, body } = await fetchGatewayJson(GATEWAY_STEPFUN_PATH)
    const parsed = status === 200 ? parseStepfun(body) : undefined
    if (parsed !== undefined) return { ...parsed, source: 'gateway' }
    reasons.push(`gateway:http-${status}`)
  } catch (error) {
    reasons.push(`gateway:${describeFailure(error)}`)
  }
  return { status: 'failed', reason: reasons.join(' ') }
}

/** MiniMax quota through the provider hosts with a local key. */
async function minimaxViaProviders(keyValue) {
  let lastReason = 'no-data'
  for (const host of orderedHosts()) {
    let result
    try {
      result = await fetchJson(`${host}${MINIMAX_QUOTA_PATH}`, keyValue)
    } catch (error) {
      lastReason = describeFailure(error)
      continue
    }
    if (result.status === 404) {
      lastReason = 'host-not-found'
      continue
    }
    const envelope = result.body?.base_resp
    const code = Number(envelope?.status_code ?? 0)
    const message = String(envelope?.status_msg ?? '').toLowerCase()
    if (code === 2049 || message.includes('invalid api key')) {
      // The key belongs to the other platform; the next host may know it.
      lastReason = 'wrong-platform'
      continue
    }
    if (code !== 0) return { reason: String(envelope?.status_msg ?? `status-${code}`) }
    const parsed = parseMinimaxTokenPlan(result.body, planUrlForHost(host))
    if (parsed !== undefined) {
      preferredHost = host
      return { result: { ...parsed, host } }
    }
    lastReason = 'no-data'
  }
  // A pay-as-you-go key has no Token Plan window; it has a balance instead.
  for (const host of orderedHosts()) {
    let result
    try {
      result = await fetchJson(`${host}${MINIMAX_BALANCE_PATH}`, keyValue)
    } catch {
      continue
    }
    if (result.status !== 200) continue
    const parsed = parseMinimaxBalance(result.body, planUrlForHost(host))
    if (parsed !== undefined) {
      preferredHost = host
      return { result: { ...parsed, host } }
    }
  }
  return { reason: lastReason }
}

/** Read the MiniMax quota: the local credential first, the gateway second. */
async function minimaxQuota(ctx) {
  const reasons = []
  const key = await firstKey(ctx, MINIMAX_KEY_REFS)
  if (key === undefined) {
    reasons.push('local:missing-credential')
  } else {
    const local = await minimaxViaProviders(key.value)
    if (local.result !== undefined) return { ...local.result, source: 'local' }
    reasons.push(`local:${local.reason}`)
  }
  // The gateway's key belongs to one platform; its plan page is the Chinese one here.
  try {
    const { status, body } = await fetchGatewayJson(GATEWAY_MINIMAX_PATH)
    const parsed = status === 200 ? parseMinimaxTokenPlan(body, MINIMAX_PLAN_URL) : undefined
    if (parsed !== undefined) return { ...parsed, source: 'gateway' }
    reasons.push(`gateway:http-${status}`)
  } catch (error) {
    reasons.push(`gateway:${describeFailure(error)}`)
  }
  return { status: 'failed', reason: reasons.join(' ') }
}

/** Host half of the bundle. */
export const inject = ['webServer', 'connection', 'credentials']

/** Register the authenticated snapshot route and keep a per-provider cache. */
export function apply(ctx) {
  const providerCache = new Map()

  /** Reuse a provider's own result for its TTL; a failed read retries sooner. */
  const readProvider = async (id, read, force) => {
    const now = Date.now()
    const hit = providerCache.get(id)
    if (!force && hit !== undefined && now - hit.at < hit.ttl) return hit.value
    const value = await read()
    providerCache.set(id, { at: Date.now(), ttl: value.status === 'failed' ? FAILED_CACHE_MS : CACHE_MS, value })
    return value
  }

  const snapshot = async (force) => {
    const [deepseek, minimax, stepfun, qwen, gemini] = await Promise.all([
      readProvider('deepseek', () => deepseekBalance(ctx), force),
      readProvider('minimax', () => minimaxQuota(ctx), force),
      readProvider('stepfun', () => stepfunQuota(ctx), force),
      readProvider('qwen', () => qwenQuota(ctx), force),
      readProvider('gemini', () => geminiQuota(ctx), force),
    ])
    return { deepseek, minimax, stepfun, qwen, gemini, fetchedAt: new Date().toISOString() }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/api/balance',
    handler: async (req, res, peer) => {
      // DSH 0.3 authorizes the route before the handler runs and passes the
      // admitted peer; 0.2 passes no peer and still needs the explicit check,
      // where a raw request (not the 0.3 facts object) is the argument.
      if (peer === undefined) {
        const admission = ctx.connection.admit(req)
        if ('rejection' in admission) {
          res.writeHead(admission.rejection)
          res.end(admission.rejection === 401 ? 'unauthorized' : 'forbidden')
          return
        }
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
