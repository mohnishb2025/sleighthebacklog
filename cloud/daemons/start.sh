#!/bin/sh
# Starts one Night Workshop loop inside a Vercel Daemon instance.
# Usage: sh /app/start.sh head-elf | krampus
# Secrets come from the project's environment variables and are never printed.
set -eu

ROLE="${1:-}"
case "$ROLE" in
  head-elf|krampus) ;;
  *) echo "usage: start.sh head-elf|krampus" >&2; exit 2 ;;
esac

missing=""
# The droids use Factory's own models (billed to the Factory account behind FACTORY_API_KEY).
# AI_GATEWAY_API_KEY is optional: it is only needed for the gateway models in factory-settings.json.
for name in FACTORY_API_KEY GH_TOKEN VERCEL_TOKEN; do
  eval "value=\${$name:-}"
  [ -n "$value" ] || missing="$missing $name"
done
if [ "$ROLE" = krampus ] && [ -z "${VERCEL_AUTOMATION_BYPASS_SECRET:-}" ]; then missing="$missing VERCEL_AUTOMATION_BYPASS_SECRET"; fi
if [ -n "$missing" ]; then
  echo "[start] missing environment variables:$missing" >&2
  # Wait instead of exiting, so the daemon does not restart in a tight loop.
  exec sleep infinity
fi

REPO_URL="${NIGHT_WORKSHOP_REPO_URL:-https://github.com/mohnishb2025/sleighthebacklog.git}"
REPO=/work/night-workshop

git config --global user.name "Night Workshop Head Elf"
git config --global user.email "night-workshop-bot@users.noreply.github.com"
git config --global credential.helper '!gh auth git-credential'

echo "[start] $ROLE: cloning $REPO_URL"
rm -rf "$REPO" /work/night-workshop-wt
git clone --quiet "$REPO_URL" "$REPO"
cd "$REPO"
echo "[start] $ROLE: main is at $(git rev-parse --short HEAD)"
pnpm install --frozen-lockfile --reporter=silent

if [ "$ROLE" = krampus ]; then
  # No-op when the image already has the browser build this lockfile needs.
  pnpm --filter krampus exec playwright install chromium
fi

export HEAD_ELF_REPO_ROOT="$REPO"
export HEAD_ELF_WORKTREE_ROOT=/work/night-workshop-wt
export HEAD_ELF_DROID_PATH=/usr/local/bin/droid
export HEAD_ELF_BOARD_SCOPE="${HEAD_ELF_BOARD_SCOPE:-mohnishs-projects-98a26d2d}"
export KRAMPUS_MODEL="${KRAMPUS_MODEL:-claude-opus-5-5}"
# Krampus plays every playtest in a Vercel Sandbox microVM (credentials: the daemon's Vercel OIDC token).
# KRAMPUS_SANDBOX=off falls back to the Chromium in this image.
export KRAMPUS_SANDBOX="${KRAMPUS_SANDBOX:-on}"

echo "[start] $ROLE: starting the loop"
cd "$REPO/$ROLE"
exec ./node_modules/.bin/tsx src/cli.ts run
