#!/usr/bin/env bash
# C2: latest HBAR funding + interval per venue. C3: Oct-2025 history reachable?
set -u
OUT="$(dirname "$0")/fixtures"; mkdir -p "$OUT"
START=$(date -j -u -f "%Y-%m-%d" "2025-10-03" "+%s" 2>/dev/null || date -u -d 2025-10-03 +%s)
END=$(date -j -u -f "%Y-%m-%d" "2025-10-17" "+%s" 2>/dev/null || date -u -d 2025-10-17 +%s)
S=$((START*1000)); E=$((END*1000))

echo "== binance latest";   curl -s "https://fapi.binance.com/fapi/v1/premiumIndex?symbol=HBARUSDT" | tee "$OUT/binance-latest.json"; echo
echo "== binance interval"; curl -s "https://fapi.binance.com/fapi/v1/fundingInfo" | tee "$OUT/binance-fundinginfo.json" | grep -o '"symbol":"HBARUSDT"[^}]*' || echo "(HBARUSDT not in fundingInfo => default 8h)"
echo "== binance history";  curl -s "https://fapi.binance.com/fapi/v1/fundingRate?symbol=HBARUSDT&startTime=$S&endTime=$E&limit=1000" | tee "$OUT/binance-history.json" | head -c 400; echo

echo "== bybit latest";     curl -s "https://api.bybit.com/v5/market/tickers?category=linear&symbol=HBARUSDT" | tee "$OUT/bybit-latest.json"; echo
echo "== bybit interval";   curl -s "https://api.bybit.com/v5/market/instruments-info?category=linear&symbol=HBARUSDT" | tee "$OUT/bybit-instrument.json" | grep -o '"fundingInterval":[0-9]*'
echo "== bybit history";    curl -s "https://api.bybit.com/v5/market/funding/history?category=linear&symbol=HBARUSDT&startTime=$S&endTime=$E&limit=200" | tee "$OUT/bybit-history.json" | head -c 400; echo

echo "== okx latest";       curl -s "https://www.okx.com/api/v5/public/funding-rate?instId=HBAR-USDT-SWAP" | tee "$OUT/okx-latest.json"; echo
echo "== okx history";      curl -s "https://www.okx.com/api/v5/public/funding-rate-history?instId=HBAR-USDT-SWAP&before=$S&limit=100" | tee "$OUT/okx-history.json" | head -c 400; echo

echo "== hyperliquid latest";  curl -s -X POST https://api.hyperliquid.xyz/info -H 'content-type: application/json' -d '{"type":"metaAndAssetCtxs"}' > "$OUT/hyperliquid-latest.json"; python3 -c "import json;m,c=json.load(open('$OUT/hyperliquid-latest.json'));i=[u['name'] for u in m['universe']].index('HBAR');print(c[i])"
echo "== hyperliquid history"; curl -s -X POST https://api.hyperliquid.xyz/info -H 'content-type: application/json' -d "{\"type\":\"fundingHistory\",\"coin\":\"HBAR\",\"startTime\":$S,\"endTime\":$E}" | tee "$OUT/hyperliquid-history.json" | head -c 400; echo
