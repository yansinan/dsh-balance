"""Unified quota snapshot mounted inside the LiteLLM proxy.

GET /quota/all returns the raw payload of every provider quota/balance route in
one document. It deliberately does not parse provider fields: consumers can use
the existing provider-native shapes (documented in
back-end/litellm-gateway-ops/references/provider-quota-and-budget-routing.md) or
reuse dsh-balance's parsers.

Every provider is read through the same nginx front as the individual routes,
so the 60-second shared proxy cache is reused and no extra credentials or
upstream clients live here. Mounting happens at LiteLLM startup, the same way
as /spend/gemini, so a new route appears after the next proxy restart.
"""

from __future__ import annotations

import asyncio
import os
from datetime import datetime, timezone

import httpx
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route

BASE_URL = os.environ.get('QUOTA_ALL_BASE_URL', 'http://nginx').rstrip('/')
HOST = os.environ.get('QUOTA_ALL_HOST', 'litellm.tail2e6efb.ts.net')
TIMEOUT = float(os.environ.get('QUOTA_ALL_TIMEOUT', '35'))

PROVIDERS = (
    ('deepseek', 'GET', '/balance/deepseek'),
    ('minimax', 'GET', '/quota/minimax'),
    ('stepfun', 'GET', '/quota/stepfun'),
    ('qwen', 'POST', '/quota/qwen'),
    ('gemini', 'GET', '/spend/gemini'),
)


async def _read(client: httpx.AsyncClient, method: str, path: str) -> dict:
    try:
        if method == 'POST':
            response = await client.post(path, json={})
        else:
            response = await client.get(path)
        try:
            body = response.json()
        except ValueError:
            body = response.text[:2000]
        return {'ok': response.status_code == 200, 'status': response.status_code, 'body': body}
    except Exception as error:  # noqa: BLE001 - one provider must not fail the snapshot
        return {'ok': False, 'status': None, 'error': f'{type(error).__name__}: {str(error)[:160]}'}


async def quota_all(_request):
    """Return all provider routes in one response, with per-provider status."""
    headers = {'Host': HOST, 'Accept': 'application/json'}
    async with httpx.AsyncClient(base_url=BASE_URL, headers=headers, timeout=TIMEOUT) as client:
        values = await asyncio.gather(*(_read(client, method, path) for _, method, path in PROVIDERS))
    providers = {name: value for (name, _, _), value in zip(PROVIDERS, values)}
    return JSONResponse({
        'fetchedAt': datetime.now(timezone.utc).isoformat(),
        'ok': all(item['ok'] for item in providers.values()),
        'providers': providers,
    })


def mount_litellm_app(target) -> None:
    """Mount onto the running proxy app (same pattern as Prometheus /metrics)."""
    target.mount('/quota/all', Starlette(routes=[Route('/', quota_all, methods=['GET'])]))
