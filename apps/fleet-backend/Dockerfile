FROM node:26.13.1-trixie-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates git ripgrep \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/fleet/source/apps/fleet-backend
COPY fleet-sdk /opt/fleet/source/apps/fleet-sdk
COPY fleet-backend /opt/fleet/source/apps/fleet-backend
COPY proactive-dpi-demo/mock-repo-template /opt/fleet/source/apps/proactive-dpi-demo/mock-repo-template
RUN npm ci --prefix ../fleet-sdk --no-audit --no-fund \
  && npm ci --no-audit --no-fund \
  && mkdir -p /var/lib/meall-fleet /workspace \
  && chown -R node:node /var/lib/meall-fleet /workspace /opt/fleet/source

ENV FLEET_HOME=/var/lib/meall-fleet \
    FLEET_DATA_DIR=/var/lib/meall-fleet \
    FLEET_ENV_FILE=/var/lib/meall-fleet/backend.env \
    FLEET_HOST=0.0.0.0 \
    FLEET_PORT=4780 \
    FLEET_START_DIRS=/workspace
EXPOSE 4780
USER node
CMD ["npm", "start"]
