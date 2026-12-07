/**
 * Client half of the balance bundle: one compact readout in the chat Session
 * header (next to the title) showing the DeepSeek balance and the MiniMax
 * quota windows, coloured by how much is left. The data comes from the Host
 * through one authenticated route; no credential reaches the browser.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-balance',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect
    const useCallback = React.useCallback

    /** Labels for the two supported interface languages. */
    const TEXT = {
      zh: {
        refresh: '刷新',
        deepseek: 'DeepSeek 余额',
        minimax: 'MiniMax 额度',
        session: '5h',
        weekly: '周',
        unconfigured: '未配置密钥',
        failed: '查询失败',
        loading: '…',
        unauthorized: '需要登录',
        reset: '重置',
        exhausted: '已用尽',
        low: '偏低',
      },
      en: {
        refresh: 'Refresh',
        deepseek: 'DeepSeek balance',
        minimax: 'MiniMax quota',
        session: '5h',
        weekly: 'week',
        unconfigured: 'no credential configured',
        failed: 'query failed',
        loading: '…',
        unauthorized: 'sign-in required',
        reset: 'resets',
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

    /** Severity ranks; a higher rank wins when the pill mixes states. */
    const NORMAL = 0
    const WARN = 1
    const DANGER = 2

    /** Text and tint per severity; DSH theme tokens first, fixed colours as fallback. */
    const LOOK = {
      [NORMAL]: { color: 'var(--dsw-alias-label-secondary, #6b7280)', background: 'transparent' },
      [WARN]: { color: 'var(--dsw-alias-state-warn-primary, #b45309)', background: 'rgb(217 119 6 / 12%)' },
      [DANGER]: { color: 'var(--dsw-alias-state-error-primary, #dc2626)', background: 'rgb(220 38 38 / 14%)' },
    }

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

    /** Reset moment of one window, in local time. */
    const resetText = (iso) => {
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

    /** Tooltip text describing both providers in full. */
    const describe = (snapshot, text) => {
      if (snapshot === undefined) return `${text.deepseek} / ${text.minimax}: ${text.loading}`
      const lines = []
      const deepseek = snapshot.deepseek
      if (deepseek?.status === 'ok') {
        for (const wallet of deepseek.wallets) {
          const severity = moneySeverity(wallet)
          const mark = severity === DANGER ? ` (${text.exhausted})` : severity === WARN ? ` (${text.low})` : ''
          lines.push(`${text.deepseek} · ${wallet.currency}: ${money(wallet)}${mark}`)
        }
      } else if (deepseek?.status === 'unconfigured') {
        lines.push(`${text.deepseek}: ${text.unconfigured}`)
      } else {
        lines.push(`${text.deepseek}: ${text.failed}`)
      }
      const minimax = snapshot.minimax
      if (minimax?.status === 'ok' && minimax.kind === 'token-plan') {
        const model = generalModel(minimax)
        if (model !== undefined) {
          for (const [label, entry] of [
            [text.session, model.session],
            [text.weekly, model.weekly],
          ]) {
            const percent = remainingPercent(entry)
            if (percent === undefined) continue
            const severity = percentSeverity(percent)
            const mark = severity === DANGER ? ` (${text.exhausted})` : severity === WARN ? ` (${text.low})` : ''
            lines.push(`${text.minimax} · ${label}: ${percent.toFixed(0)}% ${text.reset} ${resetText(entry.resetAt) ?? '-'}${mark}`)
          }
        }
      } else if (minimax?.status === 'ok' && minimax.kind === 'balance') {
        lines.push(`${text.minimax}: ${minimax.currency === 'USD' ? '$' : ''}${minimax.available}`)
      } else if (minimax?.status === 'unconfigured') {
        lines.push(`${text.minimax}: ${text.unconfigured}`)
      } else {
        lines.push(`${text.minimax}: ${text.failed}`)
      }
      return lines.join('\n')
    }

    /** The compact header readout. */
    function BalancePill() {
      const [snapshot, setSnapshot] = useState(undefined)
      const [error, setError] = useState(undefined)
      const [busy, setBusy] = useState(false)

      const load = useCallback(async (force) => {
        setBusy(true)
        try {
          const response = await fetch(`/api/balance/snapshot${force === true ? '?refresh=1' : ''}`, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          if (response.status === 401 || response.status === 403) {
            setError('unauthorized')
            return
          }
          if (!response.ok) {
            setError('failed')
            return
          }
          setError(undefined)
          setSnapshot(await response.json())
        } catch {
          setError('failed')
        } finally {
          setBusy(false)
        }
      }, [])

      useEffect(() => {
        load(false)
        const timer = setInterval(() => { load(false) }, 60_000)
        return () => clearInterval(timer)
      }, [load])

      const text = language()
      const deepseek = snapshot?.deepseek
      const minimax = snapshot?.minimax
      const parts = []
      let worst = NORMAL

      if (error !== undefined) {
        parts.push(h('span', { key: 'error', style: { opacity: 0.8, color: LOOK[DANGER].color } },
          error === 'unauthorized' ? text.unauthorized : text.failed))
        worst = DANGER
      } else if (snapshot === undefined) {
        parts.push(h('span', { key: 'loading', style: { opacity: 0.7 } }, text.loading))
      } else {
        if (deepseek?.status === 'ok' && deepseek.wallets.length > 0) {
          const wallet = deepseek.wallets[0]
          const severity = moneySeverity(wallet)
          worst = Math.max(worst, severity)
          parts.push(h('span', {
            key: 'deepseek',
            style: { fontVariantNumeric: 'tabular-nums', color: LOOK[severity].color, fontWeight: severity === NORMAL ? 400 : 600 },
          }, money(wallet)))
        } else if (deepseek?.status === 'unconfigured') {
          parts.push(h('span', { key: 'deepseek', style: { opacity: 0.7 } }, 'DS —'))
        }
        if (minimax?.status === 'ok' && minimax.kind === 'token-plan') {
          const model = generalModel(minimax)
          const session = remainingPercent(model?.session)
          const weekly = remainingPercent(model?.weekly)
          const worstWindow = Math.max(percentSeverity(session), percentSeverity(weekly))
          worst = Math.max(worst, worstWindow)
          const segments = []
          if (session !== undefined) segments.push(`${text.session} ${session.toFixed(0)}%`)
          if (weekly !== undefined) segments.push(`${text.weekly} ${weekly.toFixed(0)}%`)
          if (segments.length > 0) {
            parts.push(h('span', {
              key: 'minimax',
              style: {
                fontVariantNumeric: 'tabular-nums',
                color: LOOK[worstWindow].color,
                fontWeight: worstWindow === NORMAL ? 400 : 600,
              },
            }, `MM ${segments.join(' · ')}`))
          }
        } else if (minimax?.status === 'ok' && minimax.kind === 'balance') {
          parts.push(h('span', { key: 'minimax', style: { fontVariantNumeric: 'tabular-nums' } },
            `MM ${minimax.currency === 'USD' ? '$' : ''}${minimax.available}`))
        } else if (minimax?.status === 'unconfigured') {
          parts.push(h('span', { key: 'minimax', style: { opacity: 0.7 } }, 'MM —'))
        }
      }

      const children = []
      parts.forEach((part, index) => {
        if (index > 0) children.push(h('span', { key: `sep-${index}`, style: { opacity: 0.4 } }, '·'))
        children.push(part)
      })

      // The pill itself carries the tint, so a warning is visible before reading.
      const look = LOOK[worst]
      return h('button', {
        type: 'button',
        onClick: () => { load(true) },
        disabled: busy,
        title: describe(snapshot, text),
        'aria-label': `${text.deepseek} / ${text.minimax}`,
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 6, flex: 'none',
          padding: '2px 8px', margin: '0 2px', border: 0, borderRadius: 999,
          background: look.background, color: look.color,
          font: 'inherit', fontSize: 12, lineHeight: '20px', cursor: busy ? 'wait' : 'pointer',
          opacity: busy ? 0.6 : 1, whiteSpace: 'nowrap',
        },
      }, ...children)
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
