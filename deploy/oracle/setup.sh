#!/usr/bin/env bash
# One-time setup of the engine worker on an Oracle Cloud Always Free Ubuntu VM.
#
#   curl -fsSL <raw url of this file> -o setup.sh   (or scp it over)
#   bash setup.sh                 # step 1: installs Node, makes a GitHub deploy key, prints it
#   bash setup.sh                 # step 2 (after adding the key on GitHub): clones and installs
#
# Then create /opt/xreply/.env (see deploy/oracle/README.md) and run:
#   sudo systemctl enable --now xreply-worker
set -euo pipefail

REPO_SSH="${REPO_SSH:-git@github.com:lakshan-droid/twitter-reply-app.git}"
BRANCH="${BRANCH:-main}"
APP_DIR=/opt/xreply
KEY="$HOME/.ssh/xreply_deploy"

echo "==> System packages"
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl git

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "==> Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v

# Small VMs (the 1 GB AMD micro shape) need swap for npm install.
if [ "$(free -m | awk '/^Mem:/{print $2}')" -lt 2000 ] && ! swapon --show | grep -q swapfile; then
  echo "==> 2 GB swap"
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "==> GitHub deploy key (read-only)"
if [ ! -f "$KEY" ]; then
  ssh-keygen -t ed25519 -N '' -C "xreply-worker@$(hostname)" -f "$KEY"
fi
grep -q 'Host github.com' "$HOME/.ssh/config" 2>/dev/null || cat >> "$HOME/.ssh/config" <<EOF
Host github.com
  IdentityFile $KEY
  IdentitiesOnly yes
EOF
chmod 600 "$HOME/.ssh/config"
ssh-keyscan github.com >> "$HOME/.ssh/known_hosts" 2>/dev/null

if ! git ls-remote "$REPO_SSH" >/dev/null 2>&1; then
  echo
  echo "Add this key on GitHub: repo → Settings → Deploy keys → Add deploy key (leave 'Allow write access' OFF):"
  echo
  cat "$KEY.pub"
  echo
  echo "Then run this script again."
  exit 0
fi

echo "==> Code ($BRANCH) into $APP_DIR"
sudo mkdir -p "$APP_DIR" && sudo chown "$USER":"$USER" "$APP_DIR"
if [ ! -d "$APP_DIR/.git" ]; then
  git clone --branch "$BRANCH" "$REPO_SSH" "$APP_DIR"
else
  git -C "$APP_DIR" fetch origin "$BRANCH" && git -C "$APP_DIR" checkout "$BRANCH" && git -C "$APP_DIR" reset --hard "origin/$BRANCH"
fi
cd "$APP_DIR"
npm ci --omit=dev

echo "==> systemd service"
sed "s/__USER__/$USER/g" deploy/oracle/xreply-worker.service | sudo tee /etc/systemd/system/xreply-worker.service >/dev/null
sudo systemctl daemon-reload

echo
echo "Done. Next:"
echo "  1. nano $APP_DIR/.env   (paste the keys, including SUPABASE_DB_URL), then: chmod 600 $APP_DIR/.env"
echo "  2. sudo systemctl enable --now xreply-worker"
echo "  3. journalctl -u xreply-worker -f      (should say 'on Supabase Postgres')"
