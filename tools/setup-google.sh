#!/usr/bin/env bash
# Fill the Google sign-in block in .env from the JSON that Google Cloud Console
# downloads for an OAuth client. Run it ON THE SERVER so the secret never has to
# travel anywhere else.
#
#   chmod +x tools/setup-google.sh
#   ./tools/setup-google.sh ~/client_secret_XXXX.json
#
# It backs up .env first, then updates only the five keys below, leaving every
# other setting (AI gateway, upload token, ...) untouched.
set -euo pipefail

ENV_FILE="${ENV_FILE:-$(cd "$(dirname "$0")/.." && pwd)/.env}"
JSON_FILE="${1:-}"

die() { printf 'error: %s\n' "$1" >&2; exit 1; }

[ -n "$JSON_FILE" ] || die "pakai: $0 <file-json-dari-google-cloud>"
[ -f "$JSON_FILE" ] || die "file tidak ada: $JSON_FILE"
[ -f "$ENV_FILE" ] || die "tidak menemukan .env di $ENV_FILE"

# The console wraps the real client in a "web" (or "installed") object; handle both.
python3 - "$JSON_FILE" <<'PY' > /tmp/setup-google.values
import json, sys
data = json.load(open(sys.argv[1]))
client = data.get('web') or data.get('installed') or data
cid = client.get('client_id', '').strip()
secret = client.get('client_secret', '').strip()
redirects = client.get('redirect_uris', []) or []
if not cid or not secret:
    sys.exit('JSON tidak memuat client_id/client_secret')
print(cid)
print(secret)
print(','.join(redirects))
PY

CLIENT_ID=$(sed -n 1p /tmp/setup-google.values)
CLIENT_SECRET=$(sed -n 2p /tmp/setup-google.values)
REDIRECTS=$(sed -n 3p /tmp/setup-google.values)
rm -f /tmp/setup-google.values

# Which callback will this deployment actually use? Prefer a registered one that
# already points at our path, so the value in .env matches the console exactly.
REDIRECT_URI="https://dts-lab.web.id/slidoo/api/auth/callback"
if [ -n "$REDIRECTS" ]; then
  match=$(printf '%s' "$REDIRECTS" | tr ',' '\n' | grep -F '/slidoo/api/auth/callback' | head -1 || true)
  [ -n "$match" ] && REDIRECT_URI="$match"
fi

SESSION_SECRET=$(openssl rand -base64 48 | tr -d '\n')

BACKUP="${ENV_FILE}.bak-$(date +%Y%m%d-%H%M%S)"
cp -p "$ENV_FILE" "$BACKUP"

# Update in place: replace the key if a (commented or active) line exists,
# otherwise append. Values with slashes survive because we never use sed 's///'.
python3 - "$ENV_FILE" "$CLIENT_ID" "$CLIENT_SECRET" "$REDIRECT_URI" "$SESSION_SECRET" <<'PY'
import io, sys
path, cid, secret, uri, session = sys.argv[1:6]
wanted = {
    'GOOGLE_CLIENT_ID': cid,
    'GOOGLE_CLIENT_SECRET': secret,
    'GOOGLE_REDIRECT_URI': uri,
    'SLIDOO_SESSION_SECRET': session,
    'SLIDOO_COOKIE_SECURE': '1',
}
lines = io.open(path, encoding='utf-8').read().splitlines()
seen = set()
out = []
for line in lines:
    stripped = line.lstrip('# ').strip()
    key = stripped.split('=', 1)[0] if '=' in stripped else None
    if key in wanted and key not in seen:
        out.append('%s=%s' % (key, wanted[key]))
        seen.add(key)
    else:
        out.append(line)
for key, value in wanted.items():
    if key not in seen:
        out.append('%s=%s' % (key, value))
io.open(path, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
PY

chmod 600 "$ENV_FILE"

printf 'selesai. .env diperbarui (backup: %s)\n' "$BACKUP"
printf '  GOOGLE_CLIENT_ID      = %s\n' "$(printf '%s' "$CLIENT_ID" | cut -c1-18)…"
printf '  GOOGLE_CLIENT_SECRET  = (tersimpan, %s karakter)\n' "${#CLIENT_SECRET}"
printf '  GOOGLE_REDIRECT_URI   = %s\n' "$REDIRECT_URI"
printf '  SLIDOO_SESSION_SECRET = (baru dibuat, %s karakter)\n' "${#SESSION_SECRET}"
printf '  SLIDOO_COOKIE_SECURE  = 1\n'
printf '\nDaerah redirect yang terdaftar di JSON: %s\n' "${REDIRECTS:-tidak ada}"
printf 'Lalu: docker compose up -d --force-recreate slidoo\n'
