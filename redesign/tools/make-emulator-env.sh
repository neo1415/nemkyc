#!/usr/bin/env bash
# Writes a backend env file with FAKE values for running apps/backend against the Firebase Local
# Emulator Suite. Every secret is generated locally and thrown away; nothing here reaches Firebase.
# Usage: redesign/tools/make-emulator-env.sh <output-dir-outside-the-repo>
set -euo pipefail
out="${1:?usage: make-emulator-env.sh <output-dir>}"
mkdir -p "$out"
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$out/throwaway.pem" 2>/dev/null
key=$(awk 'BEGIN{ORS="\\n"}{print}' "$out/throwaway.pem")
cat > "$out/backend.env" <<EOF
# FAKE values only - Firebase Local Emulator Suite. Never put real credentials here.
NODE_ENV=development
PORT=3002
TYPE=service_account
PROJECT_ID=demo-nemforms
GCLOUD_PROJECT=demo-nemforms
PRIVATE_KEY_ID=throwaway-local-key
PRIVATE_KEY="$key"
CLIENT_EMAIL=emulator@demo-nemforms.iam.gserviceaccount.com
CLIENT_ID=0
AUTH_URI=https://accounts.google.com/o/oauth2/auth
TOKEN_URI=https://oauth2.googleapis.com/token
UNIVERSE_DOMAIN=googleapis.com
FIREBASE_STORAGE_BUCKET=demo-nemforms.appspot.com
FIREBASE_DATABASE_URL=https://demo-nemforms.firebaseio.com
REACT_APP_FIREBASE_KEY=fake-api-key
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199
STORAGE_EMULATOR_HOST=http://127.0.0.1:9199
ENCRYPTION_KEY=$(openssl rand -hex 32)
CSRF_SECRET=$(openssl rand -hex 32)
EVENTS_IP_SALT=$(openssl rand -hex 32)
ENABLE_EVENTS_LOGGING=true
ENABLE_IP_GEOLOCATION=false
VERIFICATION_MODE=mock
MOCK_IDENTITY_PROVIDERS=true
# Mail can never leave: unreachable SMTP host, every recipient suppressed, allow-list of one dead address.
EMAIL_USER=noreply@example.invalid
EMAIL_PASS=not-a-real-password
EMAIL_HOST=127.0.0.1
EMAIL_PORT=1
SKIP_EMAIL_VERIFY=true
EMAIL_SUPPRESS_PATTERN=@
EMAIL_ALLOWLIST=nobody@example.invalid
FRONTEND_URL=http://localhost:5173
APP_URL=http://localhost:5173
SUPER_ADMIN_EMAIL=superadmin@example.invalid
# Support tickets: every test and screenshot run comes from this one machine, so lift the per-connection limit.
SUPPORT_TICKETS_PER_IP_PER_HOUR=1000
# Staff sign-in codes by email are on in production. The seed and the older e2e scripts sign in
# as staff with a bare ID token, so this test stack turns them off; e2e/staff-email-2fa.cjs starts
# its own backend with them on (the code goes to a local SMTP sink and to the console).
STAFF_EMAIL_2FA=off
EOF
chmod 600 "$out/backend.env" "$out/throwaway.pem"
echo "wrote $out/backend.env"
