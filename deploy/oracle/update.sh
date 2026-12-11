#!/usr/bin/env bash
# Pull the latest code and restart the worker.  Run on the VM:  bash /opt/xreply/deploy/oracle/update.sh
set -euo pipefail
BRANCH="${BRANCH:-main}"
cd /opt/xreply
git fetch origin "$BRANCH"
git reset --hard "origin/$BRANCH"
npm ci --omit=dev
sudo systemctl restart xreply-worker
sleep 3
systemctl --no-pager --lines=5 status xreply-worker
