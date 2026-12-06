#!/usr/bin/env bash
# One-time setup of the website's database login. Run it yourself in a terminal:
#
#   bash scripts/set-database-secret.sh
#
# It creates a strong random password for the restricted "ascel_web" database role and:
#   1. copies the SQL that sets that password to your clipboard (paste it into the Supabase SQL editor and Run),
#   2. writes WEB_DATABASE_URL to .env (git-ignored) for local development and the data import,
#   3. stores WEB_DATABASE_URL as an encrypted secret on the "ascelstack" Cloudflare Worker.
# The password is never printed on screen.
set -euo pipefail
cd "$(dirname "$0")/.."

POOLER_HOST="aws-1-ap-northeast-2.pooler.supabase.com"
PROJECT_REF="suvzsfncstuvgpvuyioc"
PASSWORD="$(openssl rand -hex 24)"
URL="postgresql://ascel_web.${PROJECT_REF}:${PASSWORD}@${POOLER_HOST}:6543/postgres"

printf "alter role ascel_web with password '%s';\n" "$PASSWORD" | pbcopy
echo "Step 1 of 3: the SQL is on your clipboard."
echo "  Open the Supabase SQL editor for AscelStackOfficial, paste it (Cmd+V) and press Run."
read -r -p "  Press Enter here once it says Success... " _

touch .env
grep -v '^WEB_DATABASE_URL=' .env > .env.tmp || true
printf 'WEB_DATABASE_URL=%s\n' "$URL" >> .env.tmp
mv .env.tmp .env
chmod 600 .env
echo "Step 2 of 3: saved WEB_DATABASE_URL to .env"

printf '%s' "$URL" | npx wrangler secret put WEB_DATABASE_URL --name ascelstack
echo "Step 3 of 3: saved WEB_DATABASE_URL on the ascelstack Worker."
printf 'placeholder' | pbcopy
echo "Done. Clipboard cleared."
