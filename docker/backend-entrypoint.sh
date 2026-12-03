#!/bin/sh
set -e

mkdir -p /data
if [ "$MARKETSTUDIO_ENV" = "development" ] || [ "$MARKETSTUDIO_ENV" = "test" ]; then
  if [ ! -f /data/identities.json ]; then
    echo '{"owner-dev": "super-secure-dev-passcode-24chars", "superadmin": "superadmin-dev-password-24chars"}' > /data/identities.json
  fi
  chmod 0600 /data/identities.json
fi

exec "$@"
