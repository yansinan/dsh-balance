Every provider reads the LiteLLM gateway first (`/balance/deepseek`,
`/quota/minimax`, `/quota/stepfun`, `/quota/qwen`) and falls back to a local
credential or the official CLI only when the gateway cannot answer. One code
path for four providers, one place to refresh a credential.

# Balance and quota

Shows DeepSeek balance, MiniMax Token Plan windows, StepFun subscription
credits and Qwen Token Plan quota in the DSH Web UI.

## What it shows

The wide Session header shows every provider:

```
DS ¥16.14 ↗ · MM 5h31%↻2h30m W32%↻5d23h ↗ · SF 93%↻29d22h ↗ · ⟳
```

- **DeepSeek** — account balance by currency.
- **MiniMax** — remaining percentage of the current 5-hour and weekly windows,
  each with a countdown to reset.
- **StepFun** — remaining Step Plan subscription credits as a percentage; the
  tooltip also shows remaining/total credits, plan name and expiry.
- **Qwen** — Qianwen personal Token Plan windows (5-hour, weekly or monthly),
  with reset countdowns.

On a phone (under 720 px) the header shows only the current model and its
provider's remaining amount, for example `V4.1-Flash · ¥16.1` or
`stepfun · 90%↻29d22h`. New Sessions read the staged composer model; existing
Sessions read DSH's shared model directory. The sidebar footer always shows all
three providers, one full row per provider:

```
DeepSeek  ¥16.14          CNY · local
MiniMax   31%   5h 31% ↻2h30m · week 32% ↻5d23h · gateway
StepFun   89%   1.4B / 1.6B credits · Token Plan Plus Monthly · expires 29d22h · gateway
```

Each readout links to that provider's top-up or account page. Hovering shows the
full figures, reset/expiry time and data source; `⟳` forces a refresh. The readout
polls every 60 seconds; a provider that failed is retried every 15 seconds while
the healthy providers stay cached for their full 60 seconds, and countdowns
update every 30 seconds.

## Where the numbers come from

Each provider is read locally first and through a LiteLLM gateway second: when
no local key is configured (or the direct call fails), the Host asks
`{gateway}/quota/minimax`, `{gateway}/balance/deepseek` or
`{gateway}/quota/stepfun`. The gateway defaults to
`http://serverhome.tail2e6efb.ts.net/litellm/hermes` and can be changed with
`DSH_BALANCE_GATEWAY`; the tooltip marks such values with `(gateway)`.

| Provider | Direct endpoint | Gateway route |
|---|---|---|
| DeepSeek | `GET https://api.deepseek.com/user/balance` | `GET {gateway}/balance/deepseek` |
| MiniMax (Token Plan) | `GET {host}/v1/token_plan/remains` | `GET {gateway}/quota/minimax` |
| MiniMax (pay-as-you-go) | `GET {host}/account/query_balance` | — |
| StepFun (Step Plan) | `GET https://api.stepfun.ai/step_plan/v1/usage` | `GET {gateway}/quota/stepfun` |
| Qwen (Token Plan) | `POST https://cs-data.qianwenai.com/data/api.json` with console Cookie | `POST {gateway}/quota/qwen` → the form-preserving `gateway/` bridge container |

The Host half owns the credentials and performs the requests; the browser only
receives the resulting numbers through `/api/balance/snapshot`, authorized by the
same browser session cookie the rest of the Web UI uses. Keys travel in the
`Authorization` header, never in a URL, and are never logged.

The gateway host also exposes the same reads without the `/litellm/hermes`
prefix (`https://litellm.tail2e6efb.ts.net/quota/minimax` etc.), plus
`GET /quota/all` (alias `/quota`) returning `{fetchedAt, ok, providers}` where
each provider is `{ok, status, body}` on success or `{ok:false, status, error}`
on failure, with `body` holding the raw upstream payload. The aggregate is mounted by `gateway/quota_all.py`
through the LiteLLM startup wrapper, so it appears after the proxy is recreated
(`docker compose up -d`; a plain `docker restart` does not apply new file
mounts). The gateway's nginx front keeps a 60-second shared cache for the quota/balance
routes, with the prefixed and prefix-free paths sharing cache keys; the response
header `X-Balance-Cache` reports `MISS` or `HIT`.

## Credentials

The bundle reads the DSH credential store:

- DeepSeek: `DEEPSEEK_API_KEY`
- MiniMax: `MINIMAX_API_KEY`, then `MINIMAX_CN_API_KEY`, then `MINIMAX_SUBSCRIPTION_KEY`
- StepFun: `STEPFUN_API_KEY`, then `STEP_API_KEY`
- Qwen: `BAILIAN_CONSOLE_COOKIE` / `QWEN_CONSOLE_COOKIE` / `ALIBABA_TOKEN_PLAN_COOKIE`,
  plus optional `BAILIAN_CONSOLE_SECTOKEN` / `QWEN_CONSOLE_SEC_TOKEN`

Add them under `refs:` in `$DSH_HOME/.credentials.yaml`, or leave them unset and
use the gateway fallback. A MiniMax key belongs to exactly one platform; the
bundle remembers the host that last answered and otherwise tries the
international hosts before the Chinese ones.

## Warning colours

| Readout | Condition | Colour |
|---|---|---|
| DeepSeek balance | below 5 | amber (warning) |
| DeepSeek balance | below 1 | red (critical) |
| MiniMax window remaining | 20% or less | amber (warning) |
| MiniMax window remaining | 0% | red (critical) |
| StepFun subscription remaining | 20% or less | amber (warning) |
| StepFun subscription remaining | 0% | red (critical) |
| Qwen window remaining | 20% or less | amber (warning) |
| Qwen window remaining | 0% | red (critical) |

Each readout is tinted and bolded independently, so one provider's critical
state never changes another provider's colour.

## Limitations

- MiniMax reports its plan as a 5-hour window plus a weekly window; there is no
  calendar-day window in that API.
- MiniMax reports usage per model family; the readout shows the `general`
  family (text and image models). Video models are not shown.
- StepFun reports subscription credits, not currency.
- Qwen personal Token Plan quota requires a console session cookie; the
  inference API key cannot read it. Cookies expire and must be re-exported.
- Qwen resolution order is gateway → local cookie → official CLI
  (`bl usage token-plan --output json`, reported as `cli backup`). The gateway
  forwards to the `gateway/` bridge container, which owns the single cookie copy
  and itself falls back to the CLI when that cookie is missing or rejected
  (`ret` says `SUCCESS::served by bailian CLI`). So a stale cookie is fixed in one
  place, on one host, and no LiteLLM-side cookie maintenance is needed.
- The bridge image is `python:3.13-slim` rather than alpine because the official
  `bl` binary is a glibc-only ELF; the binary and its config are mounted read-only
  and read-write respectively. Measured: ~17 MB RSS, ~175 MB image.
- `bl usage token-plan` needs console authentication: an `sk-sp-...` key is
  rejected with `No console access token found`, OAuth currently fails at Aliyun
  with `Invalid code challenge method specified`, and `bl auth login --console`
  is the working path.
- The gateway uses the small `gateway/` bridge container in this repository,
  because LiteLLM's generic pass-through re-encodes form bodies as JSON. The
  bridge is standard-library Python (`python:3.13-alpine`, ~17 MB image,
  ~14 MB RSS), runs unprivileged with `cap_drop: ALL` and a read-only rootfs,
  preserves form encoding, and never returns or logs the Cookie. LiteLLM only
  forwards to it, so `config.yaml` hot-reloads without a restart.
- The readouts are Web UI surfaces, so a headless profile shows nothing.

- Provider mapping uses `MODEL_ALIASES` (normalized aliases) then substring
  fallback. Aliases: DeepSeek `deepseek` / `deepseek-flash` / `DeepSeek-V4 Flash`;
  MiniMax `minimax` / `MiniMax.Subscripe` / `subscripe` / `cheep`; StepFun
  `stepfun` / `step` / `step-5`; Qwen `qwen` / `QWEN4` / `qwen4-max` / `AUTO`.
  Unknown models render `—` rather than guessing.

## Gemini

Google AI Studio keys expose the models list but no balance or remaining-quota
endpoint, so Gemini is shown as a **budget** rather than a balance.

`gateway/gemini_spend.py` runs inside the existing LiteLLM container and is
mounted at `/spend/gemini` by `start_litellm_with_metrics.py` — the same hook that
mounts `/metrics`, which is why no extra container or proxy hop is needed. It
aggregates `LiteLLM_SpendLogs.spend` for `gemini/*` over the current calendar
month in `Asia/Shanghai`, converts USD→CNY (`GEMINI_USD_CNY`, default 7.2), and
reports remaining against `GEMINI_BUDGET_USD` (default 10 USD ≈ ¥72), caching for
55 s so a 60 s poll never hits Postgres twice per tick. The mount is wrapped in
try/except so a failure can never stop the proxy from starting. Mounts happen at startup, so the
route exists after the container is recreated; until then the plugin reports
`unavailable` with `gateway:http-404`.

## Qwen backup account (Mintgreen)

Qwen has a second Token Plan subscription on a different account, living on the
Bailian console (not on the Qianwen platform). The display follows LiteLLM's
fallback order:

1. read key 0 from the Qianwen console (`cs-data.qianwenai.com`, cookie
   `~/.dsh/qwen-console-cookie`);
2. if key 0 answers with 0 remaining (or cannot be read), read Mintgreen from
   `bailian-cs.console.aliyun.com` (cookie `~/.dsh/qwen-console-cookie-mintgreen`,
   `commodityCode sfm_tokenplansolo_public_cn`, `consoleSite BAILIAN_ALIYUN`);
3. otherwise fall through to the local cookie / `bl` CLI as before.

Both the gateway bridge (`QWEN_BRIDGE_COOKIE_FILE_ALT`) and the plugin's local
path (`DSH_BALANCE_QWEN_COOKIE_FILE_ALT`) implement the same order, so the two
reads stay consistent. When the backup is in use the envelope is tagged
`qwen_account: "mintgreen"` and the plan name becomes
`Qwen Token Plan (Mintgreen)`.
