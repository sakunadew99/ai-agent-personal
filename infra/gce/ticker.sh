#!/bin/sh
# One reminder/check-in worker round every 10 minutes (runs in the "ticker" container).
# The service token comes from the environment (.env on the VM); it is never written in this file.
HOST=api
PORT=8000
TICK_URL="http://${HOST}:${PORT}/api/v1/internal/tick"
HEADER="X-Service-Token: ${SERVICE_TOKEN}"
while true; do
  sleep 600
  curl -fsS -m 120 -o /dev/null -X POST -H "$HEADER" "$TICK_URL" || echo "tick failed"
done
