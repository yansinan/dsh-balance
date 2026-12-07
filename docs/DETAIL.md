# Balance and quota

Shows what the configured providers have left, in the chat header of the Web UI.

## What it shows

One compact readout in the Session header row, next to the Session title:

```
¥13.95 · MM 5h 0% · week 56%
```

- **DeepSeek** — the account balance of the DeepSeek API key (`¥13.95`).
- **MiniMax** — the remaining percentage of the Token Plan's current 5-hour
  window and its weekly window (`MM 5h … · week …`).

Hovering the readout lists the reset time of each window; clicking it forces a
refresh. It also refreshes by itself every minute.

## Where the numbers come from

| Provider | Source |
|---|---|
| DeepSeek | `GET https://api.deepseek.com/user/balance` with the API key |
| MiniMax (Token Plan) | `GET {host}/v1/token_plan/remains` with the subscription key |
| MiniMax (pay-as-you-go) | `GET {host}/account/query_balance` with the API key |

The Host half of this bundle owns the credentials and performs the requests;
the browser only receives the resulting numbers through `/api/balance/snapshot`,
authorized by the same browser session cookie the rest of the Web UI uses.

## Credentials

The bundle reads the DSH credential store:

- DeepSeek: `DEEPSEEK_API_KEY`
- MiniMax: `MINIMAX_API_KEY`, then `MINIMAX_CN_API_KEY`, then `MINIMAX_SUBSCRIPTION_KEY`

Add them under `refs:` in `$DSH_HOME/.credentials.yaml`, or through any surface
that writes a credential reference.

A MiniMax key belongs to exactly one platform. The bundle tries the last host
that answered first and otherwise walks the international hosts before the
Chinese ones, skipping a host that answers "invalid api key".

## Warning colours

The readout colours itself from how much is left:

| Reading | Threshold | Colour |
|---|---|---|
| DeepSeek balance | below 5 | amber (warning) |
| DeepSeek balance | below 1 | red (critical) |
| MiniMax window remaining | 20% or less | amber (warning) |
| MiniMax window remaining | 0% | red (critical) |

The strongest state tints the whole pill and bolds the affected number, so a
spent window is visible before reading it. Hovering the readout still lists
every figure with its reset time.

## Limitations

- MiniMax reports its plan as a 5-hour window plus a weekly window; there is no
  calendar-day window in that API, so "today" is the current 5-hour window.
- MiniMax reports usage per model family; the readout shows the `general`
  family (text and image models). Video models are not shown.
- A window's remaining percentage is the provider's own figure; the used and
  total counts are kept for the tooltip only when the provider reports them.
- The readout is a Web UI surface. The headless profile has no chat header, so
  nothing is shown there.
