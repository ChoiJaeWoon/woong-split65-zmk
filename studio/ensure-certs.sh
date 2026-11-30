#!/usr/bin/env sh
set -eu

mkdir -p ./certs
if [ -f ./certs/studio.crt ] && [ -f ./certs/studio.key ]; then
  exit 0
fi

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
  -days 3650 -nodes \
  -keyout ./certs/studio.key \
  -out ./certs/studio.crt \
  -subj "/CN=Woong Split65 Studio" \
  -addext "subjectAltName=IP:192.168.123.123,IP:100.97.109.34,DNS:home-server.tail95aaa4.ts.net,DNS:localhost,IP:127.0.0.1"
chmod 600 ./certs/studio.key
chmod 644 ./certs/studio.crt
