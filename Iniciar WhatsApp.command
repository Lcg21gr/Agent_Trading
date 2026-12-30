#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
printf '\033[8;48;96t'
if [[ ! -d node_modules ]]; then
  npm ci
fi
if [[ ! -f .env ]]; then
  npm run setup
fi
exec node --env-file-if-exists=.env src/server.js
