/**
 * Provider balance and quota readout for the Web UI — thin Host half.
 *
 * All provider fetching, credential handling, parsing, caching and fallback
 * live in the ai-balance-service behind:
 *
 *   https://litellm.tail2e6efb.ts.net/quota
 *
 * This Host half only keeps the DSH same-origin route authenticated and proxies
 * the normalized snapshot to the Client half. No API key or console cookie is
 * read here, and no provider-specific response parsing is done here.
 */

const QUOTA_URL = process.env.DSH_BALANCE_QUOTA_URL ?? 'https://litellm.tail2e6efb.ts.net/quota'
const TIMEOUT_MS = Number(process.env.DSH_BALANCE_TIMEOUT_MS ?? 40000)

/** Host half of the bundle. */
export const inject = ['webServer', 'connection']

/** Register the authenticated snapshot route as a thin proxy to the service. */
export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/api/balance',
    handler: async (req, res, peer) => {
      // DSH 0.3 authorizes the route before the handler runs and passes the
      // admitted peer; 0.2 passes no peer and still needs the explicit check.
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
      const target = `${QUOTA_URL}${url.searchParams.get('refresh') === '1' ? '?refresh=1' : ''}`
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
      try {
        const response = await fetch(target, {
          headers: { accept: 'application/json' },
          signal: controller.signal,
        })
        const text = await response.text()
        res.writeHead(response.status, {
          'content-type': response.headers.get('content-type') ?? 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'content-length': Buffer.byteLength(text),
        })
        res.end(req.method === 'HEAD' ? undefined : text)
      } catch {
        const body = JSON.stringify({ error: 'balance service unavailable' })
        res.writeHead(502, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'content-length': Buffer.byteLength(body),
        })
        res.end(req.method === 'HEAD' ? undefined : body)
      } finally {
        clearTimeout(timer)
      }
    },
  }), 'dsh-balance: /api/balance route')
}
