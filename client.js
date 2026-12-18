/**
 * Client half of the balance bundle.
 *
 * - Chat header: all providers on wide screens, only the current model's
 *   provider on a phone.
 * - Sidebar footer: every provider, always visible.
 *
 * The Host owns the credentials and serves one authenticated snapshot route;
 * the browser only receives numbers. A failed provider is retried every 15
 * seconds; providers with a good reading keep their 60-second cache.
 */
window.__ModuleLoader__.load({
  id: 'dsh-balance-readout',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect
    const useCallback = React.useCallback
    const useMemo = React.useMemo
    const useRef = React.useRef
    const useSyncExternalStore = React.useSyncExternalStore

    const TEXT = {
      zh: {
        deepseek: 'DeepSeek 余额',
        minimax: 'MiniMax 额度',
        stepfun: 'StepFun 订阅额度',
        qwen: 'Qwen Token Plan 额度',
        gemini: 'Gemini 额度',
        noQuotaApi: 'Google 未提供额度接口，用量请看 AI Studio',
        session: '5h',
        weekly: '周',
        weekShort: '周',
        unconfigured: '未配置密钥',
        failed: '查询失败',
        loading: '…',
        unauthorized: '需要登录',
        reset: '重置',
        resetsIn: '后重置',
        expires: '到期',
        topUp: '打开充值页',
        refresh: '刷新',
        exhausted: '已用尽',
        low: '偏低',
        balances: '余额与额度',
        noMapping: '当前模型没有对应的余额数据',
      },
      en: {
        deepseek: 'DeepSeek balance',
        minimax: 'MiniMax quota',
        stepfun: 'StepFun subscription',
        qwen: 'Qwen Token Plan quota',
        gemini: 'Gemini quota',
        noQuotaApi: 'Google exposes no quota API; check usage in AI Studio',
        session: '5h',
        weekly: 'week',
        weekShort: 'W',
        unconfigured: 'no credential configured',
        failed: 'query failed',
        loading: '…',
        unauthorized: 'sign-in required',
        reset: 'resets',
        resetsIn: 'to reset',
        expires: 'expires',
        topUp: 'Open top-up page',
        refresh: 'Refresh',
        exhausted: 'used up',
        low: 'low',
        balances: 'Balances',
        noMapping: 'No balance data is mapped to the current model',
      },
    }

    const PROVIDERS = ['deepseek', 'minimax', 'stepfun', 'qwen', 'gemini']
    const SHORT = { deepseek: 'DS', minimax: 'MM', stepfun: 'SF', qwen: 'QW', gemini: 'GM' }
    const MONEY_WARN = 5
    const MONEY_DANGER = 1
    const PERCENT_WARN = 20
    const COMPACT_WIDTH = 720
    const POLL_MS = 60_000
    const RETRY_MS = 15_000
    const NORMAL = 0
    const WARN = 1
    const DANGER = 2
    const LOOK = {
      [NORMAL]: { color: 'var(--dsw-alias-label-secondary, #6b7280)', background: 'transparent' },
      [WARN]: { color: 'var(--dsw-alias-state-warn-primary, #b45309)', background: 'rgb(217 119 6 / 12%)' },
      [DANGER]: { color: 'var(--dsw-alias-state-error-primary, #dc2626)', background: 'rgb(220 38 38 / 14%)' },
    }

    const language = () => {
      const tag = (document.documentElement.lang || '').slice(0, 2).toLowerCase()
      return TEXT[tag] === undefined ? TEXT.en : TEXT[tag]
    }

    // One snapshot stream shared by the header and the sidebar.
    const listeners = new Set()
    let state = { snapshot: undefined, error: undefined, busy: false, now: Date.now() }
    let started = false
    let inFlight = false
    let failed = false
    let pollTimer = 0
    let clockTimer = 0

    const publish = (next) => {
      state = next
      for (const listener of listeners) listener()
    }

    const schedule = () => {
      if (!started) return
      clearTimeout(pollTimer)
      // Automatic polls never force a refresh: the Host keeps each provider's
      // own TTL, so one failing provider cannot re-read the healthy ones.
      pollTimer = setTimeout(() => { load(false) }, failed ? RETRY_MS : POLL_MS)
    }

    const load = async (force) => {
      if (inFlight) return
      inFlight = true
      publish({ ...state, busy: true })
      try {
        const response = await fetch(`/api/balance/snapshot${force === true ? '?refresh=1' : ''}`, {
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        })
        if (response.status === 401 || response.status === 403) {
          failed = true
          publish({ ...state, error: 'unauthorized', busy: false })
          return
        }
        if (!response.ok) {
          failed = true
          publish({ ...state, error: 'failed', busy: false })
          return
        }
        const snapshot = await response.json()
        // ai-balance-service returns { schema, generatedAt, providers };
        // keep the existing flat view used by the renderers.
        const view = snapshot?.providers !== undefined && snapshot.providers !== null && typeof snapshot.providers === 'object'
          ? { ...snapshot, ...snapshot.providers }
          : snapshot
        failed = PROVIDERS.some(id => view?.[id]?.status === 'failed')
        publish({ snapshot: view, error: undefined, busy: false, now: Date.now() })
      } catch {
        failed = true
        publish({ ...state, error: 'failed', busy: false })
      } finally {
        inFlight = false
        schedule()
      }
    }

    const subscribe = (listener) => {
      listeners.add(listener)
      if (!started) {
        started = true
        clockTimer = setInterval(() => { publish({ ...state, now: Date.now() }) }, 30_000)
        load(false)
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          started = false
          clearTimeout(pollTimer)
          clearInterval(clockTimer)
        }
      }
    }
    const getSnapshot = () => state
    const useBalance = () => useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

    const useCompact = () => {
      const [compact, setCompact] = useState(() => window.innerWidth < COMPACT_WIDTH)
      useEffect(() => {
        const measure = () => { setCompact(window.innerWidth < COMPACT_WIDTH) }
        measure()
        window.addEventListener('resize', measure)
        return () => { window.removeEventListener('resize', measure) }
      }, [])
      return compact
    }

    const emptySubscribe = () => () => {}
    const emptySnapshot = () => undefined

    /** Current Session model selection from DSH's shared model directory. */
    const useCurrentModel = (sessionId, modelDirectories) => {
      // The Session binding can appear after the first render; resolve on each
      // render (the resolver caches) instead of memoising an early miss.
      let directory
      if (sessionId !== undefined && modelDirectories !== undefined) {
        try { directory = modelDirectories.directoryFor(sessionId) } catch { directory = undefined }
      }
      const store = directory?.store
      const subscribeModel = useCallback(callback => store === undefined ? () => {} : store.subscribe(callback), [store])
      const readModel = useCallback(() => store === undefined ? undefined : store.getSnapshot(), [store])
      const modelState = useSyncExternalStore(subscribeModel, readModel, emptySnapshot)
      const selection = modelState?.current
      const label = selection === undefined
        ? undefined
        : modelState?.groups
          ?.flatMap(group => group.models)
          .find(model => model.id === selection.model)?.name ?? selection.model
      return { selection, label }
    }

    const money = (wallet) => {
      const symbol = wallet.currency === 'CNY' ? '¥' : wallet.currency === 'USD' ? '$' : ''
      const amount = Number(wallet.total)
      const value = Number.isFinite(amount)
        ? amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : wallet.total
      return `${symbol}${value}`
    }
    const shortMoney = (wallet) => {
      const symbol = wallet.currency === 'CNY' ? '¥' : wallet.currency === 'USD' ? '$' : ''
      const amount = Number(wallet.total)
      const value = Number.isFinite(amount)
        ? amount.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        : wallet.total
      return `${symbol}${value}`
    }
    const credits = (value) => {
      const number = Number(value)
      if (!Number.isFinite(number)) return String(value ?? '')
      if (number >= 1e9) return `${(number / 1e9).toFixed(number % 1e9 === 0 ? 0 : 1)}B`
      if (number >= 1e6) return `${(number / 1e6).toFixed(number % 1e6 === 0 ? 0 : 1)}M`
      if (number >= 1e3) return `${(number / 1e3).toFixed(number % 1e3 === 0 ? 0 : 1)}K`
      return String(number)
    }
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
    const windowPercent = (entry) => {
      if (typeof entry?.remainingPercent === 'number') return entry.remainingPercent
      if (typeof entry?.total === 'number' && entry.total > 0 && typeof entry.used === 'number') {
        return Math.max(0, 100 - (entry.used / entry.total) * 100)
      }
      return undefined
    }
    const moneySeverity = (wallet) => {
      const amount = Number(wallet.total)
      if (!Number.isFinite(amount)) return NORMAL
      if (amount < MONEY_DANGER) return DANGER
      if (amount < MONEY_WARN) return WARN
      return NORMAL
    }
    const percentSeverity = (percent) => {
      if (percent === undefined) return NORMAL
      if (percent <= 0) return DANGER
      if (percent <= PERCENT_WARN) return WARN
      return NORMAL
    }
    const minimaxSeverity = (provider) => Math.max(
      percentSeverity(windowPercent(provider?.models?.find(entry => entry.model === 'general')?.session)),
      percentSeverity(windowPercent(provider?.models?.find(entry => entry.model === 'general')?.weekly)),
    )
    const severityOf = (id, provider) => {
      if (provider?.status === 'failed') return DANGER
      if (id === 'deepseek') return moneySeverity(provider?.wallets?.[0] ?? {})
      if (id === 'gemini') return moneySeverity({ total: String(provider?.remaining ?? '') })
      if (id === 'minimax') return minimaxSeverity(provider)
      return percentSeverity(provider?.remainingPercent)
    }
    const sourceMark = (provider) =>
      provider?.source === 'gateway' ? ' (gateway)' : provider?.source === 'cli' ? ' (cli backup)' : ''

    /** Budget readouts are plain CNY numbers, not wallet objects. */
    const cny = (value) => `¥${Number(value ?? 0).toFixed(2)}`

    const providerTitle = (id, text) => id === 'deepseek'
      ? text.deepseek
      : id === 'minimax'
        ? text.minimax
        : id === 'stepfun'
          ? text.stepfun
          : id === 'qwen'
            ? text.qwen
            : text.gemini

    const describeProvider = (id, provider, text, now) => {
      if (provider === undefined) return `${providerTitle(id, text)}: ${text.loading}`
      if (provider.status === 'unconfigured') return `${providerTitle(id, text)}: ${text.unconfigured}`
      if (provider.status === 'unavailable') return `${providerTitle(id, text)}: ${text.noQuotaApi}${provider.reason === undefined ? '' : ` — ${provider.reason}`}`
      if (id === 'gemini' && provider.status === 'ok') {
        const left = `${cny(provider.remaining)} / ${cny(provider.budget)}`
        const today = provider.spentToday === undefined ? '' : ` · 今日 ${cny(provider.spentToday)}`
        return `${text.gemini}: ${left} 预算剩余${today} · 本月 ${cny(provider.spent)}${provider.calls === undefined ? '' : ` · ${provider.calls} 次调用`}${sourceMark(provider)}`
      }
      if (provider.status === 'failed') return `${providerTitle(id, text)}: ${text.failed} — ${provider.reason ?? ''}`
      const lines = []
      if (id === 'deepseek') {
        for (const wallet of provider.wallets ?? []) {
          const severity = moneySeverity(wallet)
          const mark = severity === DANGER ? ` (${text.exhausted})` : severity === WARN ? ` (${text.low})` : ''
          lines.push(`${text.deepseek} · ${wallet.currency}: ${money(wallet)}${mark}${sourceMark(provider)}`)
        }
      } else if (id === 'minimax') {
        const model = provider.models?.find(entry => entry.model === 'general') ?? provider.models?.[0]
        for (const [label, entry] of [[text.session, model?.session], [text.weekly, model?.weekly]]) {
          const percent = windowPercent(entry)
          if (percent === undefined) continue
          const left = duration(entry?.resetAt, now)
          const at = clock(entry?.resetAt)
          const when = left !== undefined ? `${left} ${text.resetsIn}` : at !== undefined ? `${text.reset} ${at}` : ''
          lines.push(`${text.minimax} · ${label}: ${percent.toFixed(0)}%${when === '' ? '' : ` — ${when}`}${sourceMark(provider)}`)
        }
      } else if (id === 'stepfun') {
        const left = duration(provider.resetAt ?? provider.expiresAt, now)
        const at = clock(provider.resetAt ?? provider.expiresAt)
        const when = provider.resetAt !== undefined
          ? left !== undefined ? `${left} ${text.resetsIn}` : `${text.reset} ${at ?? ''}`
          : left !== undefined ? `${text.expires} ${left}` : `${text.expires} ${at ?? ''}`
        lines.push(`${text.stepfun}: ${provider.remainingPercent.toFixed(1)}% — ${credits(provider.remainingCredits)} / ${credits(provider.totalCredits)} credits${provider.planName === '' ? '' : ` · ${provider.planName}`} · ${when}${sourceMark(provider)}`)
      } else {
        for (const window of provider.windows ?? []) {
          const left = duration(window.resetAt, now)
          const at = clock(window.resetAt)
          const when = left !== undefined ? `${left} ${text.resetsIn}` : at !== undefined ? `${text.reset} ${at}` : ''
          lines.push(`${text.qwen} · ${window.label}: ${window.remainingPercent.toFixed(0)}%${when === '' ? '' : ` — ${when}`}${sourceMark(provider)}`)
        }
      }
      return lines.join('\n')
    }

    /**
     * Model aliases seen in DSH pickers, mapped to the provider they bill.
     * Keys are normalized: lowercase, and any run of space, dot, underscore or
     * middle dot turns into a single dash.
     */
    const MODEL_ALIASES = {
      deepseek: ['deepseek', 'deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-1-flash'],
      minimax: ['minimax', 'minimax-subscripe', 'subscripe', 'cheep', 'minimax-m'],
      stepfun: ['stepfun', 'step', 'step-5', 'step-5-max'],
      qwen: ['qwen', 'qwen4', 'qwen4-max', 'auto'],
      gemini: ['gemini', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-nano-banana-3', 'gemini-fast', 'gemini-image'],
    }

    /** Normalize a provider id or model id so aliases compare predictably. */
    const normalizeModelKey = (value) => String(value ?? '')
      .toLowerCase()
      .replace(/[\s_.·]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')

    const providerForSelection = (selection) => {
      const provider = normalizeModelKey(selection?.provider)
      const model = normalizeModelKey(selection?.model)
      for (const [id, aliases] of Object.entries(MODEL_ALIASES)) {
        if (aliases.includes(provider) || aliases.includes(model)) return id
      }
      // Fall back to substrings for ids nobody has aliased yet.
      if (provider.includes('step') || model.includes('step-')) return 'stepfun'
      if (provider.includes('deepseek') || model.includes('deepseek')) return 'deepseek'
      if (provider.includes('minimax') || model.includes('subscripe') || model.includes('cheep')) return 'minimax'
      if (provider.includes('qwen') || model.includes('qwen')) return 'qwen'
      if (provider.includes('gemini') || model.includes('gemini')) return 'gemini'
      return undefined
    }

    /** Short model caption for the phone header. */
    const shortModelLabel = (model) => {
      if (model === undefined || model === null || model === '') return undefined
      const label = String(model)
        .replace(/^deepseek-/i, '')
        .replace(/^step-/i, '')
      return label.length > 18 ? `${label.slice(0, 17)}…` : label
    }

    /** Compact MiniMax text keeps both windows and their countdowns. */
    const minimaxParts = (provider, text, now) => {
      const model = provider.models?.find(entry => entry.model === 'general') ?? provider.models?.[0]
      const parts = []
      for (const [label, entry] of [[text.session, model?.session], [text.weekShort, model?.weekly]]) {
        const percent = windowPercent(entry)
        if (percent === undefined) continue
        const left = duration(entry?.resetAt, now)
        parts.push(`${label}${percent.toFixed(0)}%${left === undefined ? '' : `↻${left}`}`)
      }
      return parts
    }

    const providerParts = (id, provider, text, now, compact, showLabel) => {
      if (provider?.status === 'failed') return [`${SHORT[id]} ✕`]
      if (provider?.status === 'unavailable') return [compact ? '—' : `${SHORT[id]} —`]
      if (id === 'gemini' && provider?.status === 'ok') {
        const value = cny(provider.remaining)
        return [compact ? value : `${SHORT[id]} ${value}`]
      }
      if (id === 'deepseek' && provider?.wallets?.length > 0) {
        return [compact ? shortMoney(provider.wallets[0]) : `${SHORT[id]} ${money(provider.wallets[0])}`]
      }
      if (id === 'minimax' && provider?.status === 'ok') {
        const parts = minimaxParts(provider, text, now)
        if (!compact) parts.unshift(SHORT[id])
        return parts
      }
      if (id === 'stepfun' && provider?.status === 'ok') {
        const left = duration(provider.resetAt ?? provider.expiresAt, now)
        const value = `${provider.remainingPercent.toFixed(0)}%${left === undefined ? '' : `↻${left}`}`
        return [compact ? value : `${SHORT[id]} ${value}`]
      }
      if (id === 'qwen' && provider?.status === 'ok') {
        const left = duration(provider.resetAt, now)
        const value = `${provider.remainingPercent.toFixed(0)}%${left === undefined ? '' : `↻${left}`}`
        return [compact ? value : `${SHORT[id]} ${value}`]
      }
      return [compact ? '—' : `${SHORT[id]} —`]
    }

    const summaryOf = (id, provider, text) => {
      if (provider?.status === 'failed') return `${SHORT[id]} ✕`
      if (provider?.status === 'unavailable') return `${SHORT[id]} —`
      if (id === 'gemini' && provider?.status === 'ok') return `${SHORT[id]} ${cny(provider.remaining)}`
      if (id === 'deepseek' && provider?.wallets?.length > 0) return `${SHORT[id]} ${shortMoney(provider.wallets[0])}`
      if (id === 'minimax' && provider?.status === 'ok') {
        const model = provider.models?.find(entry => entry.model === 'general') ?? provider.models?.[0]
        const values = [windowPercent(model?.session), windowPercent(model?.weekly)].filter(value => value !== undefined)
        return `${SHORT[id]} ${values.length === 0 ? '—' : `${Math.min(...values).toFixed(0)}%`}`
      }
      if (id === 'stepfun' && provider?.status === 'ok') return `${SHORT[id]} ${provider.remainingPercent.toFixed(0)}%`
      if (id === 'qwen' && provider?.status === 'ok') return `${SHORT[id]} ${provider.remainingPercent.toFixed(0)}%`
      return `${SHORT[id]} —`
    }

    const chip = (id, provider, text, now, compact, showLabel, summary, modelLabel) => {
      const severity = severityOf(id, provider)
      const look = LOOK[severity]
      const parts = summary ? [summaryOf(id, provider, text)] : providerParts(id, provider, text, now, compact, showLabel)
      const style = {
        display: 'inline-flex', alignItems: 'center', gap: compact ? 3 : 5, flex: 'none',
        padding: compact ? '1px 5px' : '2px 8px', borderRadius: 999,
        background: look.background, color: look.color,
        fontWeight: severity === NORMAL ? 400 : 600, whiteSpace: 'nowrap', textDecoration: 'none',
      }
      const children = []
      if (compact && modelLabel !== undefined) {
        children.push(h('span', { key: `${id}-model`, style: { opacity: 0.75 } }, modelLabel))
        children.push(h('span', { key: `${id}-model-sep`, style: { opacity: 0.4 } }, '·'))
      }
      parts.forEach((part, index) => children.push(h('span', { key: `${id}-${index}` }, part)))
      if (provider?.topUpUrl === undefined) return h('span', { key: id, style, title: describeProvider(id, provider, text, now) }, ...children)
      return h('a', {
        key: id,
        href: provider.topUpUrl,
        target: '_blank',
        rel: 'noopener noreferrer',
        title: `${text.topUp}: ${providerTitle(id, text)}\n${describeProvider(id, provider, text, now)}`,
        'aria-label': `${text.topUp}: ${providerTitle(id, text)}`,
        style,
      }, ...children, ...(compact ? [] : [h('span', { key: 'arrow', style: { opacity: 0.55, fontSize: 11 } }, '↗')]))
    }

    function RefreshButton({ text, busy }) {
      return h('button', {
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
    }

    /** Chat-header readout. */
    function BalancePill({ sessionId, modelDirectories }) {
      const { snapshot, error, busy, now } = useBalance()
      const compact = useCompact()
      const text = language()
      const model = useCurrentModel(sessionId, modelDirectories)
      const selection = model.selection
      const current = providerForSelection(selection)
      const ids = compact ? (current === undefined ? [] : [current]) : PROVIDERS
      const modelLabel = compact ? shortModelLabel(model.label) : undefined
      const chips = ids.map(id => chip(id, snapshot?.[id], text, now, compact, true, false, modelLabel))
      const title = compact && current !== undefined
        ? describeProvider(current, snapshot?.[current], text, now)
        : PROVIDERS.map(id => describeProvider(id, snapshot?.[id], text, now)).join('\n')
      return h('div', {
        title: error !== undefined ? (error === 'unauthorized' ? text.unauthorized : text.failed) : compact && current === undefined ? text.noMapping : title,
        'aria-label': text.balances,
        style: {
          display: 'inline-flex', alignItems: 'center', gap: compact ? 3 : 6,
          flex: '0 1 auto', minWidth: 0, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis',
          padding: 0, margin: '0 2px', color: 'inherit',
          font: 'inherit', fontSize: 12, lineHeight: '20px', whiteSpace: 'nowrap',
        },
      },
        ...(error !== undefined
          ? [h('span', { key: 'error', style: { color: LOOK[DANGER].color } }, error === 'unauthorized' ? text.unauthorized : text.failed)]
          : snapshot === undefined
            ? [h('span', { key: 'loading', style: { opacity: 0.7 } }, text.loading)]
            : compact && current === undefined
              ? [h('span', { key: 'unknown', style: { opacity: 0.7 } }, '—')]
              : chips),
        ...(compact ? [] : [h(RefreshButton, { key: 'refresh', text, busy })]),
      )
    }

    /** Read the staged model from the composer until a blank Session gets a binding. */
    const useDomCurrentModel = () => {
      const [selection, setSelection] = useState(undefined)
      useEffect(() => {
        const read = () => {
          const element = document.querySelector('[data-slot="conversation.input.model"] [data-provider-id][data-model-id]')
            ?? document.querySelector('[data-provider-id][data-model-id]')
          const provider = element?.getAttribute('data-provider-id')
          const model = element?.getAttribute('data-model-id')
          const label = element?.textContent?.trim()
          setSelection(previous => previous?.provider === provider && previous?.model === model && previous?.label === label ? previous : { provider, model, label })
        }
        read()
        const observer = new MutationObserver(read)
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-provider-id', 'data-model-id'] })
        return () => { observer.disconnect() }
      }, [])
      return selection
    }

    /** New Session has no Session header row; use the resident leading seat on phones. */
    function LeadingBalancePill() {
      const { snapshot, error, now } = useBalance()
      const compact = useCompact()
      const text = language()
      const selection = useDomCurrentModel()
      const current = providerForSelection(selection)
      const [hasSessionHeader, setHasSessionHeader] = useState(() =>
        document.querySelector('[data-slot="conversation.session.header.actions"]') !== null)
      useEffect(() => {
        const check = () => { setHasSessionHeader(document.querySelector('[data-slot="conversation.session.header.actions"]') !== null) }
        check()
        const observer = new MutationObserver(check)
        observer.observe(document.body, { subtree: true, childList: true })
        return () => { observer.disconnect() }
      }, [])
      if (!compact || hasSessionHeader) return null
      return h('div', {
        title: error !== undefined ? text.failed : current === undefined ? text.noMapping : describeProvider(current, snapshot?.[current], text, now),
        'aria-label': text.balances,
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 3, flex: '0 1 auto',
          minWidth: 0, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis',
          color: 'inherit', font: 'inherit', fontSize: 12, lineHeight: '20px', whiteSpace: 'nowrap',
        },
      },
        ...(error !== undefined
          ? [h('span', { key: 'error', style: { color: LOOK[DANGER].color } }, text.failed)]
          : snapshot === undefined
            ? [h('span', { key: 'loading', style: { opacity: 0.7 } }, text.loading)]
            : current === undefined
              ? [h('span', { key: 'unknown', style: { opacity: 0.7 } }, '—')]
              : [chip(current, snapshot?.[current], text, now, true, false, false, shortModelLabel(selection?.label ?? selection?.model))]),
      )
    }

    /** One full provider row in the expanded sidebar. */
    const SidebarProviderRow = ({ id, provider, text, now }) => {
      const severity = severityOf(id, provider)
      const look = LOOK[severity]
      const label = id === 'deepseek'
        ? 'DeepSeek'
        : id === 'minimax'
          ? 'MiniMax'
          : id === 'stepfun'
            ? 'StepFun'
            : id === 'qwen'
              ? 'Qwen'
              : 'Gemini'
      const source = provider?.source === 'gateway'
        ? 'gateway'
        : provider?.source === 'local'
          ? 'local'
          : provider?.source === 'cli'
            ? 'cli backup'
            : ''
      let value = '—'
      let detail = ''
      if (provider?.status === 'failed') {
        value = '✕'
        detail = provider.reason ?? text.failed
      } else if (id === 'gemini' && provider?.status === 'ok') {
        value = cny(provider.remaining)
        const today = provider.spentToday === undefined ? '' : `今日 ${cny(provider.spentToday)} · `
        detail = `${today}本月 ${cny(provider.spent)} / 预算 ${cny(provider.budget)}${provider.calls === undefined ? '' : ` · ${provider.calls} 次`}${source === '' ? '' : ` · ${source}`}`
      } else if (provider?.status === 'unavailable') {
        detail = text.noQuotaApi
      } else if (provider?.status === 'unconfigured') {
        detail = text.unconfigured
      } else if (id === 'deepseek' && provider?.wallets?.length > 0) {
        const wallet = provider.wallets[0]
        value = money(wallet)
        detail = `${wallet.currency}${source === '' ? '' : ` · ${source}`}`
      } else if (id === 'minimax' && provider?.status === 'ok') {
        const model = provider.models?.find(entry => entry.model === 'general') ?? provider.models?.[0]
        const values = [windowPercent(model?.session), windowPercent(model?.weekly)].filter(percent => percent !== undefined)
        value = values.length === 0 ? '—' : `${Math.min(...values).toFixed(0)}%`
        const windows = []
        for (const [name, entry] of [[text.session, model?.session], [text.weekly, model?.weekly]]) {
          const percent = windowPercent(entry)
          if (percent === undefined) continue
          const left = duration(entry?.resetAt, now)
          windows.push(`${name} ${percent.toFixed(0)}%${left === undefined ? '' : ` ↻${left}`}`)
        }
        detail = `${windows.join(' · ')}${source === '' ? '' : ` · ${source}`}`
      } else if (id === 'stepfun' && provider?.status === 'ok') {
        value = `${provider.remainingPercent.toFixed(0)}%`
        const left = duration(provider.resetAt ?? provider.expiresAt, now)
        const when = provider.resetAt !== undefined
          ? left === undefined ? '' : ` ↻${left}`
          : left === undefined ? '' : ` ${text.expires} ${left}`
        detail = `${credits(provider.remainingCredits)} / ${credits(provider.totalCredits)} credits${provider.planName === '' ? '' : ` · ${provider.planName}`}${when}${source === '' ? '' : ` · ${source}`}`
      } else if (id === 'qwen' && provider?.status === 'ok') {
        value = `${provider.remainingPercent.toFixed(0)}%`
        const windows = (provider.windows ?? []).map(window => {
          const left = duration(window.resetAt, now)
          return `${window.label} ${window.remainingPercent.toFixed(0)}%${left === undefined ? '' : ` ↻${left}`}`
        })
        detail = `${windows.join(' · ')}${provider.planName === '' ? '' : ` · ${provider.planName}`}${source === '' ? '' : ` · ${source}`}`
      }
      const style = {
        display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0,
        padding: '4px 6px', borderRadius: 8, boxSizing: 'border-box',
        background: look.background, color: look.color, textDecoration: 'none',
      }
      const content = [
        h('div', { key: 'line', style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, minWidth: 0 } },
          h('span', { style: { fontSize: 11, fontWeight: 600, flex: 'none' } }, label),
          h('span', { style: { fontSize: 12, fontWeight: severity === NORMAL ? 400 : 700, fontVariantNumeric: 'tabular-nums', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, value),
        ),
        h('div', { key: 'detail', style: { fontSize: 9, lineHeight: '13px', opacity: 0.8, whiteSpace: 'normal', overflowWrap: 'anywhere' } }, detail),
      ]
      if (provider?.topUpUrl === undefined) return h('div', { key: id, style, title: describeProvider(id, provider, text, now) }, ...content)
      return h('a', {
        key: id,
        href: provider.topUpUrl,
        target: '_blank',
        rel: 'noopener noreferrer',
        title: `${text.topUp}: ${label}\n${describeProvider(id, provider, text, now)}`,
        style,
      }, ...content)
    }

    /** Sidebar footer: all providers, independent of the selected model. */
    function SidebarBalances({ wide }) {
      const { snapshot, error, now } = useBalance()
      const text = language()
      if (!wide) {
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' } },
          ...PROVIDERS.map(id => {
            const provider = snapshot?.[id]
            const severity = severityOf(id, provider)
            const look = LOOK[severity]
            const style = {
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: 20, height: 20, borderRadius: 999, border: 0,
              background: look.background, color: look.color,
              font: 'inherit', fontSize: 9, fontWeight: 600, textDecoration: 'none',
            }
            const label = SHORT[id]
            const title = describeProvider(id, provider, text, now)
            return provider?.topUpUrl === undefined
              ? h('span', { key: id, style, title }, label)
              : h('a', { key: id, href: provider.topUpUrl, target: '_blank', rel: 'noopener noreferrer', style, title }, label)
          }),
        )
      }
      const rows = PROVIDERS.map(id => SidebarProviderRow({ id, provider: snapshot?.[id], text, now }))
      return h('div', {
        title: error === 'unauthorized' ? text.unauthorized : error === 'failed' ? text.failed : PROVIDERS.map(id => describeProvider(id, snapshot?.[id], text, now)).join('\n'),
        style: {
          display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 100%', minWidth: 0,
          boxSizing: 'border-box', padding: '4px 0', overflow: 'hidden',
        },
      },
        ...(error !== undefined
          ? [h('div', { key: 'error', style: { color: LOOK[DANGER].color, fontSize: 11, padding: '4px 6px' } }, error === 'unauthorized' ? text.unauthorized : text.failed)]
          : snapshot === undefined
            ? [h('div', { key: 'loading', style: { opacity: 0.7, fontSize: 11, padding: '4px 6px' } }, text.loading)]
            : rows),
      )
    }

    return {
      inject: ['slots', 'modelDirectories'],
      apply(ctx) {
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'provider-balance',
          order: 80,
          inject: () => ({ modelDirectories: ctx.modelDirectories }),
        }, BalancePill))
        ctx.slots.inject('conversation.header.leading', () => ctx.slots.register({
          name: 'conversation.header.leading',
        }, LeadingBalancePill))
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'provider-balances',
          order: 50,
          label: () => language().balances,
        }, SidebarBalances))
      },
    }
  },
})
