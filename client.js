/**
 * Client half of the balance bundle: two independent readouts in the chat
 * Session header (next to the title), one for the DeepSeek balance and one for
 * the MiniMax quota windows, each coloured by its own state and, for MiniMax,
 * counting down to the next quota refresh. The data comes from the Host
 * through one authenticated route; no credential reaches the browser.
 */
window.__ModuleLoader__.load({
  id: 'dsh-balance-readout',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect
    const useCallback = React.useCallback
    const useRef = React.useRef

    /** Labels for the two supported interface languages. */
    const TEXT = {
      zh: {
        deepseek: 'DeepSeek 余额',
        minimax: 'MiniMax 额度',
        session: '5h',
        weekly: '周',
        weekShort: '周',
        unconfigured: '未配置密钥',
        failed: '查询失败',
        loading: '…',
        unauthorized: '需要登录',
        reset: '重置',
        resetsIn: '后重置',
        topUp: '打开充值页',
        refresh: '刷新',
        exhausted: '已用尽',
        low: '偏低',
      },
      en: {
        deepseek: 'DeepSeek balance',
        minimax: 'MiniMax quota',
        session: '5h',
        weekly: 'week',
        weekShort: 'W',
        unconfigured: 'no credential configured',
        failed: 'query failed',
        loading: '…',
        unauthorized: 'sign-in required',
        reset: 'resets',
        resetsIn: 'to reset',
        topUp: 'Open top-up page',
        refresh: 'Refresh',
        exhausted: 'used up',
        low: 'low',
      },
    }

    /** DeepSeek balance under this amount is shown as a warning. */
    const MONEY_WARN = 5
    /** DeepSeek balance under this amount is shown as critical. */
    const MONEY_DANGER = 1
    /** A MiniMax window at or below this percentage is shown as a warning. */
    const PERCENT_WARN = 20

    /** Severity ranks; each readout carries its own. */
    const NORMAL = 0
    const WARN = 1
    const DANGER = 2

    /** Text and tint per severity; DSH theme tokens first, fixed colours as fallback. */
    const LOOK = {
      [NORMAL]: { color: 'var(--dsw-alias-label-secondary, #6b7280)', background: 'transparent' },
      [WARN]: { color: 'var(--dsw-alias-state-warn-primary, #b45309)', background: 'rgb(217 119 6 / 12%)' },
      [DANGER]: { color: 'var(--dsw-alias-state-error-primary, #dc2626)', background: 'rgb(220 38 38 / 14%)' },
    }

    /** Header width under which the compact tier is rendered. */
    const COMPACT_WIDTH = 720
    /** Steady-state poll interval. */
    const POLL_MS = 60_000
    /** Retry interval after a failed read, so recovery does not wait a full minute. */
    const RETRY_MS = 15_000

    /** Interface language, read from the document the plugin renders into. */
    const language = () => {
      const tag = (document.documentElement.lang || '').slice(0, 2).toLowerCase()
      return TEXT[tag] === undefined ? TEXT.en : TEXT[tag]
    }

    /** Money with the currency symbol the provider reports. */
    const money = (wallet) => {
      const symbol = wallet.currency === 'CNY' ? '¥' : wallet.currency === 'USD' ? '$' : ''
      const amount = Number(wallet.total)
      const text = Number.isFinite(amount)
        ? amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : wallet.total
      return `${symbol}${text}`
    }

    /** Severity of a DeepSeek wallet from its remaining amount. */
    const moneySeverity = (wallet) => {
      const amount = Number(wallet.total)
      if (!Number.isFinite(amount)) return NORMAL
      if (amount < MONEY_DANGER) return DANGER
      if (amount < MONEY_WARN) return WARN
      return NORMAL
    }

    /** Severity of a MiniMax window from its remaining percentage. */
    const percentSeverity = (percent) => {
      if (percent === undefined) return NORMAL
      if (percent <= 0) return DANGER
      if (percent <= PERCENT_WARN) return WARN
      return NORMAL
    }

    /** Remaining percent of one window, from the server or computed. */
    const remainingPercent = (entry) => {
      if (typeof entry?.remainingPercent === 'number') return entry.remainingPercent
      if (typeof entry?.total === 'number' && entry.total > 0 && typeof entry.used === 'number') {
        return Math.max(0, 100 - (entry.used / entry.total) * 100)
      }
      return undefined
    }

    /** Compact time until a moment: `39m`, `1h20m`, `6d9h`. */
    const duration = (iso, now) => {
      if (typeof iso !== 'string') return undefined
      const target = Date.parse(iso)
      if (!Number.isFinite(target)) return undefined
      const ms = target - now
      if (ms <= 0) return undefined
      const minutes = Math.floor(ms / 60_000)
      if (minutes < 60) return `${Math.max(1, minutes)}m`
      const hours = Math.floor(minutes / 60)
      if (hours < 24) {
        const rest = minutes % 60
        return rest === 0 ? `${hours}h` : `${hours}h${rest}m`
      }
      const days = Math.floor(hours / 24)
      const rest = hours % 24
      return rest === 0 ? `${days}d` : `${days}d${rest}h`
    }

    /** Local clock of a moment: `12-08 00:34`. */
    const clock = (iso) => {
      if (typeof iso !== 'string') return undefined
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return undefined
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      const hour = String(date.getHours()).padStart(2, '0')
      const minute = String(date.getMinutes()).padStart(2, '0')
      return `${month}-${day} ${hour}:${minute}`
    }

    /** The `general` MiniMax model entry, or the first one reported. */
    const generalModel = (minimax) => {
      const models = minimax?.models ?? []
      return models.find(entry => entry.model === 'general') ?? models[0]
    }

    /** One line of the tooltip per window, including its reset moment. */
    const windowLine = (label, entry, text, now) => {
      const percent = remainingPercent(entry)
      if (percent === undefined) return undefined
      const severity = percentSeverity(percent)
      const mark = severity === DANGER ? ` (${text.exhausted})` : severity === WARN ? ` (${text.low})` : ''
      const left = duration(entry?.resetAt, now)
      const at = clock(entry?.resetAt)
      const when = left !== undefined && at !== undefined
        ? ` — ${left} ${text.resetsIn} (${at})`
        : at !== undefined ? ` — ${text.reset} ${at}` : ''
      return `${text.minimax} · ${label}: ${percent.toFixed(0)}%${when}${mark}`
    }

    /** Marker appended to a tooltip line that came from the fallback gateway. */
    const via = (provider) => provider?.source === 'gateway' ? ' (gateway)' : ''

    /** Tooltip text describing both providers in full. */
    const describe = (snapshot, text, now) => {
      if (snapshot === undefined) return `${text.deepseek} / ${text.minimax}: ${text.loading}`
      const lines = []
      const deepseek = snapshot.deepseek
      if (deepseek?.status === 'ok') {
        for (const wallet of deepseek.wallets) {
          const severity = moneySeverity(wallet)
          const mark = severity === DANGER ? ` (${text.exhausted})` : severity === WARN ? ` (${text.low})` : ''
          lines.push(`${text.deepseek} · ${wallet.currency}: ${money(wallet)}${mark}${via(deepseek)}`)
        }
      } else if (deepseek?.status === 'unconfigured') {
        lines.push(`${text.deepseek}: ${text.unconfigured}`)
      } else {
        lines.push(`${text.deepseek}: ${text.failed}${deepseek?.reason === undefined ? '' : ` — ${deepseek.reason}`}`)
      }
      const minimax = snapshot.minimax
      if (minimax?.status === 'ok' && minimax.kind === 'token-plan') {
        const model = generalModel(minimax)
        if (model !== undefined) {
          for (const [label, entry] of [[text.session, model.session], [text.weekly, model.weekly]]) {
            const line = windowLine(label, entry, text, now)
            if (line !== undefined) lines.push(`${line}${via(minimax)}`)
          }
        }
      } else if (minimax?.status === 'ok' && minimax.kind === 'balance') {
        lines.push(`${text.minimax}: ${minimax.currency === 'USD' ? '$' : ''}${minimax.available}${via(minimax)}`)
      } else if (minimax?.status === 'unconfigured') {
        lines.push(`${text.minimax}: ${text.unconfigured}`)
      } else {
        lines.push(`${text.minimax}: ${text.failed}${minimax?.reason === undefined ? '' : ` — ${minimax.reason}`}`)
      }
      return lines.join('\n')
    }

    /**
     * One chip: a provider readout with its own colour and tint, and a link to
     * that provider's top-up page when the Host reported one.
     * @param severity - warn state of this readout alone.
     * @param key - React key.
     * @param link - `{ href, title }` for the top-up page, or an empty object.
     * @param children - the chip's content.
     */
    const chip = (severity, key, link, children, compact) => {
      const style = {
        display: 'inline-flex', alignItems: 'center', gap: compact ? 3 : 5, flex: 'none',
        padding: compact ? '1px 5px' : '2px 8px', borderRadius: 999,
        background: LOOK[severity].background, color: LOOK[severity].color,
        fontWeight: severity === NORMAL ? 400 : 600, whiteSpace: 'nowrap',
        textDecoration: 'none',
      }
      if (link.href === undefined) return h('span', { key, style }, ...children)
      return h('a', {
        key,
        href: link.href,
        target: '_blank',
        rel: 'noopener noreferrer',
        title: link.title,
        'aria-label': link.title,
        style,
      }, ...children, ...(compact ? [] : [h('span', { key: 'arrow', style: { opacity: 0.55, fontSize: 11 } }, '↗')]))
    }

    /** A chip title describing the top-up target it opens. */
    const linkTitle = (label, text) => `${text.topUp}: ${label}`

    /** One window's text inside the MiniMax chip: `5h 0% ↻1h20m`. */
    const windowText = (label, entry, now) => {
      const percent = remainingPercent(entry)
      if (percent === undefined) return undefined
      const left = duration(entry?.resetAt, now)
      return h('span', { key: label, style: { display: 'inline-flex', alignItems: 'baseline', gap: 4 } },
        h('span', null, `${label} ${percent.toFixed(0)}%`),
        left === undefined ? null : h('span', {
          className: 'dsh-balance-countdown',
          style: { opacity: 0.75, fontVariantNumeric: 'tabular-nums' },
        }, `↻${left}`),
      )
    }

    /** Money at one decimal place, for the compact tier. */
    const shortMoney = (wallet) => {
      const symbol = wallet.currency === 'CNY' ? '¥' : wallet.currency === 'USD' ? '$' : ''
      const amount = Number(wallet.total)
      const text = Number.isFinite(amount)
        ? amount.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        : wallet.total
      return `${symbol}${text}`
    }

    /** One window as `0%↻21m` / `周56%↻6d9h`, for the compact tier. */
    const shortWindow = (label, entry, now) => {
      const percent = remainingPercent(entry)
      if (percent === undefined) return undefined
      const left = duration(entry?.resetAt, now)
      return `${label}${percent.toFixed(0)}%${left === undefined ? '' : `↻${left}`}`
    }

    /**
     * Build one tier's chips.
     * @param text - labels of the current interface language.
     * @param snapshot - the Host snapshot, or undefined while loading.
     * @param error - the last request failure, or undefined.
     * @param now - clock used for the countdowns.
     * @param compact - render the compact tier (no countdowns, no arrows).
     * @returns the chip elements.
     */
    const buildChips = (text, snapshot, error, now, compact) => {
      const chips = []
      if (error !== undefined) {
        chips.push(chip(DANGER, 'error', {}, [h('span', null, error === 'unauthorized' ? text.unauthorized : text.failed)], compact))
        return chips
      }
      if (snapshot === undefined) {
        chips.push(chip(NORMAL, 'loading', {}, [h('span', { style: { opacity: 0.7 } }, text.loading)], compact))
        return chips
      }
      const deepseek = snapshot.deepseek
      const minimax = snapshot.minimax

      // DeepSeek carries its own severity.
      if (deepseek?.status === 'ok' && deepseek.wallets.length > 0) {
        const wallet = deepseek.wallets[0]
        const label = compact ? shortMoney(wallet) : `DS ${money(wallet)}`
        chips.push(chip(moneySeverity(wallet), 'deepseek',
          deepseek.topUpUrl === undefined ? {} : { href: deepseek.topUpUrl, title: linkTitle(text.deepseek, text) },
          [h('span', null, label)], compact))
      } else if (deepseek?.status === 'unconfigured') {
        chips.push(chip(NORMAL, 'deepseek', {}, [h('span', { style: { opacity: 0.7 } }, compact ? '—' : 'DS —')], compact))
      } else if (deepseek?.status === 'failed') {
        // A failed read stays on screen and carries its reason in the tooltip.
        chips.push(chip(DANGER, 'deepseek', {}, [h('span', null, compact ? '—' : 'DS ✕')], compact))
      }

      // MiniMax carries the worst of its two windows.
      if (minimax?.status === 'ok' && minimax.kind === 'token-plan') {
        const model = generalModel(minimax)
        const session = model?.session
        const weekly = model?.weekly
        const severity = Math.max(percentSeverity(remainingPercent(session)), percentSeverity(remainingPercent(weekly)))
        const parts = []
        if (compact) {
          const sessionText = shortWindow('', session, now)
          const weeklyText = shortWindow(text.weekShort, weekly, now)
          if (sessionText !== undefined) parts.push(h('span', { key: 'session' }, sessionText))
          if (weeklyText !== undefined) parts.push(h('span', { key: 'weekly' }, weeklyText))
        } else {
          const sessionText = windowText(text.session, session, now)
          const weeklyText = windowText(text.weekly, weekly, now)
          if (sessionText !== undefined) parts.push(sessionText)
          if (weeklyText !== undefined) parts.push(weeklyText)
        }
        if (parts.length > 0) {
          const children = compact ? [] : [h('span', { key: 'label' }, 'MM')]
          parts.forEach((part, index) => {
            if (index > 0 && !compact) children.push(h('span', { key: `sep-${index}`, style: { opacity: 0.4 } }, '·'))
            children.push(part)
          })
          chips.push(chip(severity, 'minimax',
            minimax.topUpUrl === undefined ? {} : { href: minimax.topUpUrl, title: linkTitle(text.minimax, text) },
            children, compact))
        }
      } else if (minimax?.status === 'ok' && minimax.kind === 'balance') {
        chips.push(chip(NORMAL, 'minimax',
          minimax.topUpUrl === undefined ? {} : { href: minimax.topUpUrl, title: linkTitle(text.minimax, text) },
          [h('span', null, `MM ${minimax.currency === 'USD' ? '$' : ''}${minimax.available}`)], compact))
      } else if (minimax?.status === 'unconfigured') {
        chips.push(chip(NORMAL, 'minimax', {}, [h('span', { style: { opacity: 0.7 } }, compact ? '—' : 'MM —')], compact))
      } else if (minimax?.status === 'failed') {
        chips.push(chip(DANGER, 'minimax', {}, [h('span', null, compact ? '—' : 'MM ✕')], compact))
      }
      return chips
    }

    /** Interleave chips with separators. */
    const withSeparators = (chips) => {
      const out = []
      chips.forEach((item, index) => {
        if (index > 0) out.push(h('span', { key: `gap-${index}`, style: { opacity: 0.4 } }, '·'))
        out.push(item)
      })
      return out
    }

    /** The header readout: one chip per provider, in a wide and a compact tier. */
    function BalancePill() {
      const [snapshot, setSnapshot] = useState(undefined)
      const [error, setError] = useState(undefined)
      const [busy, setBusy] = useState(false)
      const [now, setNow] = useState(() => Date.now())
      const [compact, setCompact] = useState(() => window.innerWidth < COMPACT_WIDTH)

      // Whether the last attempt failed; the poll loop retries sooner and
      // bypasses the Host cache while it is true.
      const failedRef = useRef(false)

      const load = useCallback(async (force) => {
        setBusy(true)
        try {
          const response = await fetch(`/api/balance/snapshot${force === true ? '?refresh=1' : ''}`, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          if (response.status === 401 || response.status === 403) {
            setError('unauthorized')
            failedRef.current = true
            return false
          }
          if (!response.ok) {
            setError('failed')
            failedRef.current = true
            return false
          }
          setError(undefined)
          const value = await response.json()
          setSnapshot(value)
          setNow(Date.now())
          // A provider-level failure also deserves the faster retry.
          failedRef.current = value?.deepseek?.status === 'failed' || value?.minimax?.status === 'failed'
          return true
        } catch {
          setError('failed')
          failedRef.current = true
          return false
        } finally {
          setBusy(false)
        }
      }, [])

      useEffect(() => {
        // The header width follows the viewport, rotation included.
        const measure = () => { setCompact(window.innerWidth < COMPACT_WIDTH) }
        measure()
        window.addEventListener('resize', measure)
        return () => { window.removeEventListener('resize', measure) }
      }, [])

      useEffect(() => {
        let timer = 0
        let cancelled = false
        // One attempt per turn: a failed read retries in RETRY_MS and forces a
        // fresh provider read, a good one waits POLL_MS.
        const tick = async () => {
          await load(failedRef.current)
          if (cancelled) return
          timer = setTimeout(tick, failedRef.current ? RETRY_MS : POLL_MS)
        }
        tick()
        // Countdowns move on their own between refresh requests.
        const clockTimer = setInterval(() => { setNow(Date.now()) }, 30_000)
        return () => {
          cancelled = true
          clearTimeout(timer)
          clearInterval(clockTimer)
        }
      }, [load])

      const text = language()
      const refresh = h('button', {
        key: 'refresh',
        type: 'button',
        onClick: () => { load(true) },
        disabled: busy,
        title: text.refresh,
        'aria-label': text.refresh,
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: 20, height: 20, padding: 0, margin: 0, border: 0, borderRadius: 999,
          background: 'transparent', color: 'var(--dsw-alias-label-tertiary, #9aa1a9)',
          font: 'inherit', fontSize: 12, lineHeight: '20px',
          cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.5 : 1,
        },
      }, '⟳')

      const chips = buildChips(text, snapshot, error, now, compact)

      return h('div', {
        title: describe(snapshot, text, now),
        'aria-label': `${text.deepseek} / ${text.minimax}`,
        style: {
          display: 'inline-flex', alignItems: 'center', gap: compact ? 3 : 6,
          flex: '0 1 auto', minWidth: 0, maxWidth: '100%',
          // A header too narrow for even the compact tier truncates instead of clipping mid-glyph.
          overflow: 'hidden', textOverflow: 'ellipsis',
          padding: 0, margin: '0 2px', color: 'inherit',
          font: 'inherit', fontSize: 12, lineHeight: '20px', whiteSpace: 'nowrap',
        },
      }, ...withSeparators(chips), ...(compact ? [] : [refresh]))
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // The Session header row next to the title: the main-surface readout.
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'provider-balance',
          order: 80,
        }, BalancePill))
      },
    }
  },
})
