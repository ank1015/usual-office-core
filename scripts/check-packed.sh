#!/bin/sh
# The packages as a project outside this repository gets them: packed (scripts/pack.ts), installed
# from their tarballs into a new project, then used as published. Node converts Office files with
# the core (examples/node-convert), and the React app (examples/react-app) type-checks against the
# published declarations and builds with Vite.
# Offline: everything else comes from pnpm's store.
set -eu
cd "$(dirname "$0")/.."
root=$(pwd)
node scripts/pack.ts >/dev/null
dir=$(mktemp -d "${TMPDIR:-/tmp}/usual-office-packed.XXXXXX")
trap 'rm -rf "$dir"' EXIT
cp -R examples/react-app/. "$dir/"
rm -rf "$dir/node_modules" "$dir/dist"
cp examples/node-convert/main.ts "$dir/convert.ts"
tgz() { echo "file:$root/packed/usual-office-$1-0.1.0.tgz"; }
cat > "$dir/package.json" <<JSON
{
  "name": "usual-office-packed-check",
  "private": true,
  "type": "module",
  "dependencies": {
    "@usual-office/core": "$(tgz core)",
    "@usual-office/session": "$(tgz session)",
    "@usual-office/editor": "$(tgz editor)",
    "@usual-office/embed": "$(tgz embed)",
    "react": "^19.3.1",
    "react-dom": "^19.3.1"
  },
  "devDependencies": {
    "@types/node": "^26.6.11",
    "@types/react": "^19.3.3",
    "@types/react-dom": "^19.3.0",
    "@vitejs/plugin-react": "^6.3.0",
    "typescript": "^7.0.2",
    "vite": "^8.4.0"
  }
}
JSON
# The tarballs name each other by version, as the registry would: here they are the files.
cat > "$dir/pnpm-workspace.yaml" <<YAML
overrides:
  '@usual-office/core': $(tgz core)
  '@usual-office/session': $(tgz session)
  '@usual-office/editor': $(tgz editor)
YAML
cd "$dir"
pnpm install --offline --silent
node convert.ts --out out >/dev/null
test -s out/book.uoffice
# The published declarations, as the project's compiler reads them.
pnpm exec tsc -p tsconfig.json
pnpm exec vite build --logLevel warn
test -f node_modules/@usual-office/embed/dist/embed.js
echo "The packed packages install and work."
