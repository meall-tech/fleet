#!/bin/bash
set -eu
export FLEET_HOME=/var/lib/meall-fleet
export FLEET_DATA_DIR=/var/lib/meall-fleet
export FLEET_ENV_FILE=/var/lib/meall-fleet/backend.env
mkdir -p /var/lib/meall-fleet /workspace
if [ ! -f "$FLEET_ENV_FILE" ]; then
  umask 077
  printf 'FLEET_TOKEN=fleet_%s\nFLEET_PROVIDER=faux\nFLEET_DEVICE_NAME=meall-fleet\nFLEET_PORT=4780\nFLEET_HOST=0.0.0.0\nFLEET_START_DIRS=/workspace\n' "$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')" > "$FLEET_ENV_FILE"
fi
exec /opt/meall-fleet/apps/fleet-backend/docker/core-supervisor.sh
