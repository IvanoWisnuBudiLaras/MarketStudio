#!/bin/sh
set -e

mkdir -p /data
if [ ! -f /data/identities.json ]; then
  echo '{"owner-dev": "super-secure-dev-passcode-24chars", "superadmin": "superadmin-dev-password-24chars"}' > /data/identities.json
fi
chmod 0600 /data/identities.json

exec "$@"
