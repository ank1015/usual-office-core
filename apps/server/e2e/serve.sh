#!/bin/sh
# The Worker for the browser tests, on the port given: `wrangler dev` on the built app
# (../web/dist), with a local D1 database made afresh by the migrations, and the test hook that
# returns codes instead of sending them. Agents work on the workbooks' rooms, as devices do, so
# that the browsers see their changes and where they are.
set -eu
cd "$(dirname "$0")/.."
port=$1
# A database per port, so that checkouts testing at once (PREVIEW_PORT) do not share one.
state=.wrangler/e2e-$port
rm -rf "$state"
wrangler d1 migrations apply DB --local --persist-to "$state" >/dev/null
# The Worker sees the address it is served at (not usualoffice.com, its route): OAuth's issuer is
# that address.
exec wrangler dev --port "$port" --persist-to "$state" --var DEV_CODES:on \
  --infer-origin-from-routes=false --show-interactive-dev-session=false
