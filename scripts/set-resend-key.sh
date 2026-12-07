#!/bin/zsh
# Creates a Resend key that can only send from ascelstack.com and stores it as the website Worker's
# RESEND_API_KEY secret. The key goes straight from Resend into Cloudflare and is never printed.
# Run it yourself, signed in to both Resend (`npx resend-cli login`) and Cloudflare (`npx wrangler login`).
set -euo pipefail
export PATH="/Volumes/SujoySSD/Development/Node.js/current/bin:$PATH"
cd "${0:A:h}/.."

DOMAIN_ID="${1:-341d0868-a1e3-496e-9b67-4149c1083210}" # ascelstack.com in Resend

npx -y resend-cli@latest api-keys create --name "ascelstack.com team mailbox" --permission sending_access --domain-id "$DOMAIN_ID" --json \
  | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const t=JSON.parse(s).token;if(!t){console.error("Resend did not return a key.");process.exit(1)}process.stdout.write(t)})' \
  | npx wrangler secret put RESEND_API_KEY

echo "Done: RESEND_API_KEY is set on the ascelstack Worker."
