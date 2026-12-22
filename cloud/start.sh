#!/bin/sh
# Everything of the online copy in one container. If one part stops, all stop, and the host starts the container again.
set -e
export PORT="${PORT:-10000}"
mkdir -p "$DATA_DIR"
sed "s/__PORT__/$PORT/" /app/nginx.conf > /tmp/nginx.conf
nginx -c /tmp/nginx.conf -g 'daemon off;' & A=$!
PORT=4000 node --max-old-space-size=160 backend.mjs & B=$!
BACKEND_URL=http://127.0.0.1:4000 node --max-old-space-size=64 simulator.mjs & C=$!
node --max-old-space-size=64 practice.mjs & D=$!

# A free host puts a service to sleep after 15 minutes without a request from outside.
if [ -n "$RENDER_EXTERNAL_URL" ] && [ "${STAY_AWAKE:-true}" = true ]; then
  (while sleep 600; do wget -q -T 20 -O /dev/null "$RENDER_EXTERNAL_URL/api/incident/build" || true; done) &
fi

trap 'kill $A $B $C $D 2>/dev/null; exit 0' TERM INT
while kill -0 $A && kill -0 $B && kill -0 $C && kill -0 $D; do sleep 2; done 2>/dev/null
echo '[cloud] a part stopped, stopping the rest'
kill $A $B $C $D 2>/dev/null || true
exit 1
