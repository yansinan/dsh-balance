# glibc (not musl) because the official Bailian CLI is a glibc-only ELF binary.
FROM python:3.13-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# The bridge runs as the same uid that owns the cookie and CLI config on the host.
RUN useradd --uid 1000 --home-dir /home/bridge --create-home --shell /usr/sbin/nologin bridge

WORKDIR /app
COPY --chmod=644 qwen-quota-bridge.py /app/qwen_quota_bridge.py

ENV PYTHONUNBUFFERED=1 \
    HOME=/home/bridge \
    QWEN_BRIDGE_PORT=4101 \
    QWEN_BRIDGE_BIND=0.0.0.0 \
    QWEN_BRIDGE_COOKIE_FILE=/run/qwen-bridge/cookie \
    QWEN_BRIDGE_BL_BIN=/usr/local/bin/bl

EXPOSE 4101

HEALTHCHECK --interval=60s --timeout=8s --start-period=8s --retries=3 \
  CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:4101/healthz',timeout=6)" || exit 1

CMD ["python", "/app/qwen_quota_bridge.py"]
