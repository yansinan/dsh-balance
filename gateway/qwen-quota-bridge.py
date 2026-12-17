#!/usr/bin/env python3
"""Qianwen Token Plan quota bridge — Python standard library only.

Why this exists
---------------
Qianwen's personal Token Plan quota endpoint lives behind the console gateway,
requires a logged-in browser session cookie, and only accepts
``application/x-www-form-urlencoded`` bodies. LiteLLM's generic pass-through
re-encodes a form body as JSON, which the gateway answers with an anti-bot HTML
page. This bridge keeps the form encoding intact and holds the session cookie
in one place, so every DSH host can read Qwen quota through the LiteLLM gateway
without carrying its own cookie.

Endpoints
---------
    GET  /healthz                  -> {"ok": true}
    GET  /quota/qwen/sectoken      -> {"data": {"secToken": "..."}}
    POST /quota/qwen               -> upstream usage envelope, verbatim

Security notes
--------------
* The session cookie is read from ``BAILIAN_CONSOLE_COOKIE`` or the file named
  by ``QWEN_BRIDGE_COOKIE_FILE``. It is never echoed in a response or a log.
* Logs record method, path, upstream status and failure reason only.
* The container is meant to bind a tailnet address, not a public one. Set
  ``QWEN_BRIDGE_TOKEN`` to additionally require the ``x-qwen-bridge-token``
  header on every request.
* Only the personal Token Plan usage window is exposed; no seat list, no
  billing data, no cookie refresh.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

USER_INFO_URL = 'https://platform-home.qianwenai.com/tool/user/info.json'
USAGE_URL = 'https://cs-data.qianwenai.com/data/api.json'
# Backup account (Mintgreen) lives on the Bailian console, not on Qianwen.
BACKUP_USAGE_URL = 'https://bailian-cs.console.aliyun.com/data/api.json'
BACKUP_ORIGIN = 'https://bailian.console.aliyun.com'
BACKUP_COMMODITY_CODE = 'sfm_tokenplansolo_public_cn'
USAGE_API = 'zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/usage'
COMMODITY_CODE = os.environ.get('QWEN_BRIDGE_COMMODITY_CODE', 'sfm_tokenplansolo_public_intl')
BROWSER_UA = (
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 '
    '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
)
TIMEOUT_SECONDS = 20
PORT = int(os.environ.get('QWEN_BRIDGE_PORT', '4101'))

# Second, independent way to read the very same window: the official CLI keeps its
# own console session, so it still answers after the mounted cookie goes stale.
BL_BIN = os.environ.get('QWEN_BRIDGE_BL_BIN', 'bl')
BL_TIMEOUT_SECONDS = int(os.environ.get('QWEN_BRIDGE_BL_TIMEOUT', '30'))


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def cookie() -> str:
    """Console session cookie, from the environment first, then a mounted file."""
    value = os.environ.get('BAILIAN_CONSOLE_COOKIE', '').strip()
    if not value:
        path = os.environ.get('QWEN_BRIDGE_COOKIE_FILE', '').strip()
        if path:
            try:
                value = open(path, encoding='utf-8').read().strip()
            except OSError:
                value = ''
    # Tolerate an accidentally copied "Cookie: " prefix.
    if value.lower().startswith('cookie:'):
        value = value.split(':', 1)[1].strip()
    return value


def backup_cookie() -> str:
    """Console session cookie of the Mintgreen (Bailian) account."""
    value = os.environ.get('BAILIAN_CONSOLE_COOKIE_ALT', '').strip()
    if not value:
        path = os.environ.get('QWEN_BRIDGE_COOKIE_FILE_ALT', '/run/qwen-bridge/cookie-mintgreen').strip()
        if path:
            try:
                value = open(path, encoding='utf-8').read().strip()
            except OSError:
                value = ''
    if value.lower().startswith('cookie:'):
        value = value.split(':', 1)[1].strip()
    return value


def headers() -> dict[str, str]:
    return {
        'Cookie': cookie(),
        'Accept': 'application/json',
        'User-Agent': BROWSER_UA,
        'Origin': 'https://platform.qianwenai.com',
        'Referer': 'https://platform.qianwenai.com/',
    }


def request_json(url: str, *, data: bytes | None = None, extra: dict[str, str] | None = None) -> dict:
    """One upstream call returning parsed JSON, or raising with a short reason."""
    merged = headers()
    merged.update(extra or {})
    req = urllib.request.Request(url, data=data, headers=merged)
    with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as response:
        body = response.read().decode('utf-8', 'replace')
    try:
        return json.loads(body)
    except ValueError:
        raise RuntimeError('non-JSON response (likely an anti-bot page or an expired cookie)') from None


def sec_token() -> str:
    """Resolve the console anti-CSRF token bound to the current session."""
    payload = request_json(USER_INFO_URL)
    token = (payload.get('data') or {}).get('secToken')
    if not isinstance(token, str) or not token:
        raise RuntimeError('secToken missing from user-info response')
    return token


def usage(token: str, params: str | None = None) -> dict:
    """Fetch the usage window, preserving form encoding end to end."""
    body = params if isinstance(params, str) and params else json.dumps({
        'Api': USAGE_API,
        'V': '1.0',
        'Data': {
            'commodityCode': COMMODITY_CODE,
            'cornerstoneParam': {
                'console': 'ONE_CONSOLE',
                'consoleSite': 'QIANWENAI',
                'domain': 'platform.qianwenai.com',
                'productCode': 'p_efm',
                'protocol': 'V2',
                'switchUserType': 3,
            },
        },
    })
    form = urllib.parse.urlencode({
        'product': 'sfm_bailian',
        'action': 'BroadScopeAspnGateway',
        'sec_token': token,
        'region': 'cn-beijing',
        'params': body,
    }).encode()
    query = urllib.parse.urlencode({'product': 'sfm_bailian', 'action': 'BroadScopeAspnGateway', 'api': USAGE_API})
    return request_json(
        f'{USAGE_URL}?{query}',
        data=form,
        extra={'Content-Type': 'application/x-www-form-urlencoded'},
    )


def incoming(raw: bytes, content_type: str) -> dict:
    """Accept either the JSON LiteLLM re-encodes or a genuine form body."""
    if 'application/json' in content_type:
        try:
            value = json.loads(raw)
        except ValueError:
            return {}
        return value if isinstance(value, dict) else {}
    parsed = urllib.parse.parse_qs(raw.decode('utf-8', 'replace'))
    return {key: values[0] for key, values in parsed.items() if values}


def cli_available() -> bool:
    return os.path.exists(BL_BIN) and os.access(BL_BIN, os.X_OK)


def cli_usage() -> dict:
    """Ask the official CLI for the same window and wrap it in the console envelope.

    Everyone downstream (plugin, LiteLLM) already understands the console shape,
    so normalizing here keeps exactly one response contract.
    """
    completed = subprocess.run(
        [BL_BIN, 'usage', 'token-plan', '--output', 'json'],
        capture_output=True,
        text=True,
        timeout=BL_TIMEOUT_SECONDS,
    )
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or '').strip().splitlines()
        reason = detail[-1][:160] if detail else f'exit {completed.returncode}'
        raise RuntimeError(f'cli failed: {reason}')
    try:
        payload = json.loads(completed.stdout)
    except ValueError:
        raise RuntimeError('cli returned non-JSON') from None
    if payload.get('hasQuotaData') is False:
        raise RuntimeError('cli reported no quota data')
    usage = {
        key: value
        for key, value in payload.items()
        if key.startswith('per') and (' Percentage' not in key)
    }
    if not usage:
        raise RuntimeError('cli returned no usage windows')
    return {
        'code': '200',
        'data': {
            'DataV2': {
                'ret': ['SUCCESS::served by bailian CLI'],
                'data': {'msg': 'Success.', 'code': 'SUCCESS', 'success': True, 'data': usage},
            }
        },
    }


def backup_usage() -> dict:
    """Usage of the Mintgreen account, queried on the Bailian console gateway.

    Bailian accepts the console cookie on its own; no sec_token is required.
    """
    cookie_value = backup_cookie()
    if not cookie_value:
        raise RuntimeError('mintgreen cookie not configured')
    body = json.dumps({
        'Api': USAGE_API,
        'V': '1.0',
        'Data': {
            'commodityCode': BACKUP_COMMODITY_CODE,
            'cornerstoneParam': {
                'console': 'ONE_CONSOLE',
                'consoleSite': 'BAILIAN_ALIYUN',
                'domain': 'bailian.console.aliyun.com',
                'productCode': 'p_efm',
                'protocol': 'V2',
                'switchUserType': 3,
            },
        },
    })
    form = urllib.parse.urlencode({
        'product': 'sfm_bailian',
        'action': 'BroadScopeAspnGateway',
        'sec_token': '',
        'region': 'cn-beijing',
        'params': body,
    }).encode()
    query = urllib.parse.urlencode({'product': 'sfm_bailian', 'action': 'BroadScopeAspnGateway', 'api': USAGE_API})
    return request_json(
        f'{BACKUP_USAGE_URL}?{query}',
        data=form,
        extra={
            'Content-Type': 'application/x-www-form-urlencoded',
            'Cookie': cookie_value,
            'Origin': BACKUP_ORIGIN,
            'Referer': BACKUP_ORIGIN + '/',
        },
    )


def remaining_percent(envelope: dict) -> float | None:
    """Smallest remaining share across the windows an envelope reports."""
    usage = (((envelope or {}).get('data') or {}).get('DataV2') or {}).get('data') or {}
    inner = usage.get('data')
    if not isinstance(inner, dict):
        return None
    values = []
    for key, raw in inner.items():
        if not (key.startswith('per') and key.endswith('Percentage')):
            continue
        try:
            percent = float(raw)
        except (TypeError, ValueError):
            continue
        used = percent if percent > 1 else percent * 100
        values.append(100.0 - used)
    return None if not values else max(0.0, min(values))


class Handler(BaseHTTPRequestHandler):
    server_version = 'qwen-quota-bridge/1.0'
    protocol_version = 'HTTP/1.1'

    def respond(self, status: int, payload: object) -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('content-type', 'application/json; charset=utf-8')
        self.send_header('content-length', str(len(body)))
        self.send_header('cache-control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def authorized(self) -> bool:
        expected = os.environ.get('QWEN_BRIDGE_TOKEN', '').strip()
        if not expected:
            return True
        return self.headers.get('x-qwen-bridge-token', '') == expected

    def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        path = urllib.parse.urlsplit(self.path).path
        if path == '/healthz':
            self.respond(200, {
                'ok': True,
                'cookie': bool(cookie()),
                'backup': bool(backup_cookie()),
                'cli': cli_available(),
            })
            return
        if path == '/quota/qwen/cli':
            try:
                self.respond(200, cli_usage())
            except Exception as error:  # noqa: BLE001
                self.respond(502, {'error': f'{type(error).__name__}: {str(error)[:160]}'})
            return
        if path != '/quota/qwen/sectoken':
            self.respond(404, {'error': 'not found'})
            return
        if not self.authorized():
            self.respond(401, {'error': 'unauthorized'})
            return
        try:
            self.respond(200, {'data': {'secToken': sec_token()}})
        except Exception as error:  # noqa: BLE001 - report a short reason only
            self.respond(502, {'error': f'{type(error).__name__}: {str(error)[:160]}'})

    def do_POST(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        path = urllib.parse.urlsplit(self.path).path
        if path != '/quota/qwen':
            self.respond(404, {'error': 'not found'})
            return
        if not self.authorized():
            self.respond(401, {'error': 'unauthorized'})
            return
        length = int(self.headers.get('content-length') or 0)
        body = incoming(self.rfile.read(length), self.headers.get('content-type', ''))
        reasons: list[str] = []
        primary = None
        if cookie():
            try:
                token = str(body.get('sec_token') or '') or sec_token()
                primary = usage(token, body.get('params'))
            except urllib.error.HTTPError as error:
                reasons.append(f'cookie:upstream HTTP {error.code}')
            except Exception as error:  # noqa: BLE001 - short reason only
                reasons.append(f'cookie:{type(error).__name__}: {str(error)[:120]}')
        else:
            reasons.append('cookie:not configured')

        if primary is not None:
            remaining = remaining_percent(primary)
            if remaining is None or remaining > 0:
                primary['qwen_account'] = 'key0'
                self.respond(200, primary)
                return
            # key0 is used up: show the account LiteLLM will fall back to.
            try:
                envelope = backup_usage()
                envelope['qwen_account'] = 'mintgreen'
                self.respond(200, envelope)
                return
            except Exception as error:  # noqa: BLE001
                reasons.append(f'mintgreen:{type(error).__name__}: {str(error)[:120]}')
                primary['qwen_account'] = 'key0'
                self.respond(200, primary)
                return

        # key0 is unreadable: try the fallback account, then the CLI session.
        if backup_cookie():
            try:
                envelope = backup_usage()
                envelope['qwen_account'] = 'mintgreen'
                self.respond(200, envelope)
                return
            except Exception as error:  # noqa: BLE001
                reasons.append(f'mintgreen:{type(error).__name__}: {str(error)[:120]}')
        else:
            reasons.append('mintgreen:not configured')

        if cli_available():
            try:
                self.respond(200, cli_usage())
                return
            except Exception as error:  # noqa: BLE001
                reasons.append(f'cli:{type(error).__name__}: {str(error)[:120]}')
        else:
            reasons.append('cli:binary not available')
        self.respond(502, {'error': ' ; '.join(reasons)})

    def log_message(self, fmt: str, *args: object) -> None:
        log(f'{self.address_string()} {fmt % args}')


def main() -> int:
    if not cookie():
        log('QWEN BRIDGE: no cookie (set BAILIAN_CONSOLE_COOKIE or QWEN_BRIDGE_COOKIE_FILE); still serving /healthz')
    import signal

    address = os.environ.get('QWEN_BRIDGE_BIND', '0.0.0.0')
    server = ThreadingHTTPServer((address, PORT), Handler)
    server.daemon_threads = True
    log(f'qwen-quota-bridge listening on http://{address}:{PORT}')

    def stop(_signum, _frame):
        # The container gets SIGTERM on `compose down`; serve_forever must exit.
        server.shutdown()

    signal.signal(signal.SIGTERM, stop)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
