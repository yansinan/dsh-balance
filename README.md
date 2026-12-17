# dsh-balance-readout

Provider balance and quota in the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) Web UI: DeepSeek balance, MiniMax Token Plan windows, StepFun subscription credits and Qwen Token Plan quota.

[中文说明](README.zh.md)

![Readouts in the Session header and sidebar](docs/pill.png)

```
DS ¥14.40 ↗ · MM 5h31%↻2h30m W32%↻5d23h ↗ · SF 89%↻29d22h ↗ · QW 80%↻31d11h ↗ · ⟳
```

## Current state (v1.6.1)

| Provider | Shown as | Values | Source order |
|---|---|---|---|
| **DeepSeek** | `DS` | account balance per currency | gateway → local key |
| **MiniMax** | `MM` | 5-hour and weekly windows, each with a reset countdown | gateway → local key |
| **StepFun** | `SF` | Step Plan subscription credits + plan name + expiry | gateway → local key |
| **Qwen** | `QW` | Token Plan windows (5h / week / month) + reset countdown | gateway → local cookie → [`bl`](https://bailian.aliyun.com/cli/install.md) CLI; key 0 empty → Mintgreen account |
| **Gemini** | `GM` | remaining of a CNY monthly budget, computed from gateway-recorded spend | gateway `/spend/gemini` (falls back to `—`) |

**All four read through the LiteLLM gateway first.** A local credential is only a
fallback, so a credential is refreshed in one place — the gateway — instead of on
every host that runs DSH.

Qwen has a backup account: key 0 (Qianwen platform) is read first and, once its
remaining quota reaches 0, the reading switches to the Mintgreen account on the
Bailian console — the same order LiteLLM's fallback chain uses. The plan name
shows `(Mintgreen)` while the backup is active.

Surfaces:

- **Desktop header** — every provider in one strip.
- **Phone header** (under 720 px) — only the current model and its provider's
  remaining amount, e.g. `V4.1-Flash · ¥16.1` or `qwen · 80%↻31d11h`.
- **Sidebar footer** — all providers, one full row each, independent of the
  selected model.
- Every readout links to that provider's top-up or account page; hovering shows
  the full figures, reset/expiry time and data source; `⟳` forces a refresh.

Polling: every 60 s; a provider that failed is retried every 15 s while the
other providers keep their 60-second cache, so one failing provider cannot
re-read the healthy ones. `⟳` forces every provider to be read again.
Countdowns refresh every 30 s.

## Which model maps to which provider

The phone header shows the readout of the provider that bills the selected model.
Matching is normalized (lowercase; runs of space, dot, underscore and middle dot
become a single dash), first by alias, then by substring:

| Provider | Aliases |
|---|---|
| DeepSeek | `deepseek`, `deepseek-flash`, `DeepSeek-V4 Flash`, `DeepSeek-V4.1-Flash` |
| MiniMax | `minimax`, `MiniMax.Subscripe`, `subscripe`, `cheep` |
| StepFun | `stepfun`, `step`, `step-5`, `step-5-max` |
| Qwen | `qwen`, `QWEN4`, `qwen4-max`, `AUTO` |
| Gemini | `gemini`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-nano-banana-3` |

An unknown model shows `—` instead of guessing. To add one, extend `MODEL_ALIASES`
at the top of `client.js`.

## Install

Requirements: DSH with a Web profile (`dsh web`), and a reachable LiteLLM gateway
that carries the provider credentials (see [Gateway](#gateway)).

### With an agent (recommended)

Inside a DSH session, the agent installs the bundle with its `plugin_manager`
tool — installing also selects it in the profile:

```
plugin_manager action=install_bundle target=github:yansinan/dsh-balance
```

| Target | When |
|---|---|
| `github:yansinan/dsh-balance` | straight from this repository |
| `/absolute/path/to/dsh-balance` | a local checkout (linked, so edits are live) |
| `dsh-balance-readout` | after it is published to npm |

Confirm it is live:

```
plugin_manager action=list_bundles
```

### By hand

```sh
git clone https://github.com/yansinan/dsh-balance
dsh plugin --profile web add /absolute/path/to/dsh-balance
```

Then enable the bundle once in **Plugins** (or `plugin_manager action=set_bundle`).
A local directory is linked, so editing files changes the plugin without
reinstalling; the client half reloads on disable/enable.

### Credentials

Credentials are **user-owned**: the plugin never asks for them and never writes
them. They live in the DSH credential store (`$DSH_HOME/.credentials.yaml`, mode
600) and are read at request time, so edits apply without a restart:

```yaml
refs:
  DEEPSEEK_API_KEY: sk-...          # fallback only; the gateway normally answers
  MINIMAX_API_KEY: sk-cp-...
  STEPFUN_API_KEY: sk-...
  BAILIAN_CONSOLE_COOKIE: "<optional; the shared cookie file is preferred>"
  BAILIAN_CONSOLE_SECTOKEN: "<optional sec_token from the same console session>"
```

A host may leave all of them unset and read everything through the gateway.

Environment overrides:

| Variable | Default | Meaning |
|---|---|---|
| `DSH_BALANCE_GATEWAY` | `http://serverhome.tail2e6efb.ts.net/litellm/hermes` | gateway base URL |
| `DSH_BALANCE_QWEN_COOKIE_FILE` | `~/.dsh/qwen-console-cookie` | Qwen key 0 console cookie file (Qianwen platform) |
| `DSH_BALANCE_QWEN_COOKIE_FILE_ALT` | `~/.dsh/qwen-console-cookie-mintgreen` | Mintgreen fallback console cookie (Bailian console) |
| `DSH_BALANCE_BL_BIN` | `bl` | official Bailian CLI used as the last-resort Qwen path |

## Gateway

The gateway is a LiteLLM proxy whose `config.yaml` declares pass-through routes
(`auth: false` inside the tailnet, `os.environ/...` expands to the container's
environment):

```yaml
general_settings:
  pass_through_endpoints:
    - path: "/balance/deepseek"
      target: "https://api.deepseek.com/user/balance"
      methods: ["GET"]
      auth: false
      headers:
        Authorization: "Bearer os.environ/DEEPSEEK_API_KEY"
    - path: "/quota/minimax"
      target: "https://www.minimaxi.com/v1/token_plan/remains"
      methods: ["GET"]
      auth: false
      headers:
        Authorization: "Bearer os.environ/MINIMAX_API_KEY"
    - path: "/quota/stepfun"
      target: "https://api.stepfun.ai/step_plan/v1/usage"
      methods: ["GET"]
      auth: false
      headers:
        Authorization: "Bearer os.environ/STEPFUN_API_KEY"
    - path: "/quota/qwen/sectoken"
      target: "http://<bridge-host>:4101/quota/qwen/sectoken"
      methods: ["GET"]
      auth: false
    - path: "/quota/qwen"
      target: "http://<bridge-host>:4101/quota/qwen"
      methods: ["POST"]
      timeout: 30
      auth: false
```

> LiteLLM picks these routes up on its own schedule, so routine work does not
> need a restart: the DSH plugin reloads on disable/enable, and the Qwen bridge
> reloads with `docker compose up -d`. Only a change to `path` / `target` /
> `methods` itself waits for the proxy to reload `config.yaml`.

### Prefix-free quota endpoints

The same quota reads are also exposed at the root of the LiteLLM host, without
the `/litellm/hermes` prefix, so other scripts and services can call them
directly:

| URL | Method | Returns |
|---|---|---|
| `https://litellm.tail2e6efb.ts.net/balance/deepseek` | GET | DeepSeek balance |
| `https://litellm.tail2e6efb.ts.net/quota/minimax` | GET | MiniMax windows |
| `https://litellm.tail2e6efb.ts.net/quota/stepfun` | GET | StepFun subscription |
| `https://litellm.tail2e6efb.ts.net/quota/qwen` | POST | Qwen Token Plan envelope |
| `https://litellm.tail2e6efb.ts.net/spend/gemini` | GET | Gemini monthly budget |
| `https://litellm.tail2e6efb.ts.net/quota/all` | GET | all providers in one JSON (alias: `/quota`) |

`GET /quota/all` returns one object with every provider's raw body:

```json
{
  "fetchedAt": "2026-12-18T00:00:00.000000+00:00",
  "ok": true,
  "providers": {
    "deepseek": { "ok": true, "status": 200, "body": { "balance_infos": [] } },
    "minimax": { "ok": true, "status": 200, "body": { "model_remains": [] } },
    "stepfun": { "ok": true, "status": 200, "body": { "quota": {} } },
    "qwen": { "ok": true, "status": 200, "body": { "data": {} } },
    "gemini": { "ok": true, "status": 200, "body": { "remaining": 0 } }
  }
}
```

`body` is the provider-native payload; `ok` means that provider returned HTTP
200 and each provider fails independently. The aggregate route is mounted by
`gateway/quota_all.py` the same way as `/spend/gemini`, so it appears after the
LiteLLM container is recreated (`docker compose up -d`; a plain `docker restart`
does not apply new file mounts). The nginx front keeps a 60-second shared cache for every
quota/balance route; the `/litellm/hermes/...` and prefix-free paths share the
same cache keys, so one upstream poll per minute serves all callers. The
response also carries `X-Balance-Cache: MISS|HIT` for diagnostics.

### Qwen bridge

Qwen's console API is form-encoded, and LiteLLM's generic pass-through re-encodes
a form body as JSON, which the console answers with an anti-bot page. The bridge
in [`gateway/`](gateway) keeps the form intact, owns the only cookie copy, and
carries a second, independent path through the official CLI:

| Path | What it does |
|---|---|
| `GET /healthz` | `{ok, cookie, backup, cli}` — which paths are usable |
| `GET /quota/qwen/sectoken` | resolve the console `sec_token` |
| `POST /quota/qwen` | key 0 cookie first; at 0% switches to the Mintgreen cookie (`qwen_account`) |
| `GET /quota/qwen/cli` | CLI only, for diagnosing the backup |

```sh
cd gateway
cp .env.example .env                                  # tailnet bind, cookie path, uid
printf '%s' "<cookie header>" > ~/.dsh/qwen-console-cookie
chmod 600 ~/.dsh/qwen-console-cookie
docker compose up -d --build
curl http://127.0.0.1:4101/healthz                    # {"ok":true,"cookie":true,"cli":true}
```

The bridge mounts **two** cookie files: `QWEN_BRIDGE_COOKIE_FILE` (key 0, Qianwen
platform) and `QWEN_BRIDGE_COOKIE_FILE_ALT` (Mintgreen, Bailian console). Key 0 is
queried first; when its remaining quota is 0 the bridge answers with the
Mintgreen reading and tags the envelope `qwen_account: mintgreen`.

The image is `python:3.13-slim` (the `bl` binary is glibc-only), runs unprivileged
with `cap_drop: ALL` and a read-only rootfs, and mounts `bl` read-only plus its
config directory read-write so a re-login on the host takes effect immediately.
Measured: ~17 MB RSS, ~175 MB image.

`bl usage token-plan` needs console authentication: an `sk-sp-...` inference key
is rejected with `No console access token found`, OAuth currently fails at Aliyun
with `Invalid code challenge method specified`, and `bl auth login --console` is
the working way to mint the credential.

## Warning colours

| Readout | Condition | Colour |
|---|---|---|
| DeepSeek balance | below 5 | amber, bold |
| DeepSeek balance | below 1 | red, bold |
| MiniMax / StepFun / Qwen remaining | 20% or less | amber, bold |
| MiniMax / StepFun / Qwen remaining | 0% | red, bold |

Thresholds are constants at the top of `client.js` (`MONEY_WARN`, `MONEY_DANGER`,
`PERCENT_WARN`).

## Top-up shortcuts

| Readout | Opens |
|---|---|
| `DS …` | `https://platform.deepseek.com/top_up` |
| `MM …` | `https://platform.minimaxi.com/console/plan` or `https://platform.minimax.io/console/plan` |
| `SF …` | `https://platform.stepfun.ai/account-overview` |
| `QW …` | `https://platform.qianwenai.com/home/analytics/token-plan/individual` |

## How it works

One package, two halves:

- **Host** (`index.js`) — reads credentials, queries the gateway, caches each
  provider for 60 s (10 s after that provider failed), and serves `/api/balance/snapshot`
  behind DSH's own connection admission (same browser session cookie as the rest
  of the Web UI).
- **Client** (`client.js`) — registers the chat-header readout, the New Session
  leading-seat readout and the sidebar footer strip; one shared poll loop feeds
  every surface.

## Security

- No credential is stored in this repository; nothing is written by the plugin.
- The browser never receives a key — only the numbers on `/api/balance/snapshot`.
- Keys travel in headers, never in URLs, so they cannot land in access logs;
  failures are reported as a status code plus a short reason.
- Audit any copy before installing it:

  ```sh
  grep -rInE 'sk-[A-Za-z0-9_-]{16,}|api[_-]?key\s*[:=]\s*\S' . --exclude-dir=.git
  ```

## Publishing (optional)

Publishable as `dsh-balance-readout` (`publishConfig.access: public`, no `private`
flag). Bump `version` first, then `npm publish`.

## Limitations

- MiniMax exposes a 5-hour window plus a weekly window; there is no calendar-day
  window. The readout shows the `general` family; video models are not shown.
- StepFun reports subscription credits, not currency.
- Qwen quota needs a console session; cookies expire. Fix the one file (or
  re-run `bl auth login --console`) on the bridge host and every client recovers
  on the next poll.
- Gemini has no quota API: a key can list models but Google returns no balance.
  The readout is therefore a **budget**, not a balance. `gateway/gemini_spend.py`
  is mounted inside the existing LiteLLM proxy (same mechanism as `/metrics`) at
  `/spend/gemini`; it sums `LiteLLM_SpendLogs.spend` for `gemini/*` models this
  calendar month (Asia/Shanghai), converts USD→CNY with `GEMINI_USD_CNY`
  (default 7.2) and compares against `GEMINI_BUDGET_USD` (**default 10 USD**,
  ≈¥72). The plugin shows the remaining CNY, so the existing money thresholds
  apply.
- The spend route is a startup mount, so it appears on the **next** LiteLLM
  container start — no restart is needed for anything else. Until then the row
  falls back to `—` with `gateway:http-404` in the tooltip.
- The readouts are Web UI surfaces, so a headless profile shows nothing.

## License

MIT — see [LICENSE](LICENSE).
