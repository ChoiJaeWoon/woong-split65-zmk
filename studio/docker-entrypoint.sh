#!/usr/bin/env sh
set -eu

CERT_DIR="/data/certs"
mkdir -p "$CERT_DIR"

if [ ! -f "$CERT_DIR/studio.crt" ] || [ ! -f "$CERT_DIR/studio.key" ]; then
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
    -days 3650 -nodes \
    -keyout "$CERT_DIR/studio.key" \
    -out "$CERT_DIR/studio.crt" \
    -subj "/CN=Woong Split65 Studio" \
    -addext "subjectAltName=IP:192.168.123.123,IP:100.97.109.34,DNS:home-server.tail95aaa4.ts.net,DNS:localhost,IP:127.0.0.1"
  chmod 600 "$CERT_DIR/studio.key"
  chmod 644 "$CERT_DIR/studio.crt"
fi

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
