#!/usr/bin/env bash
set -euo pipefail

if [ $# -eq 0 ]; then
  echo "Usage: scripts/install-playwright-deps.sh <browser>..." >&2
  exit 2
fi

if [[ ! $(npx playwright install-deps --dry-run "$@") =~ --no-install-recommends\ ([^\"]+)\" ]]; then
  echo "::error::Could not read the package list from playwright install-deps --dry-run."
  exit 1
fi
read -ra packages <<<"${BASH_REMATCH[1]}"

download_packages() {
  sudo timeout "$1" sh -c \
    'apt-get update && apt-get install -y --no-install-recommends --download-only "$@"' \
    sh "${packages[@]}"
}

if ! download_packages 90s; then
  echo "::warning::The regional Ubuntu mirror failed or took over 90 seconds. Downloading the rest from archive.ubuntu.com."
  timeout 10s bash -c 'while pgrep -x apt-get; do sleep 0.2; done'
  sudo sed -i '/\.archive\.ubuntu\.com/d' /etc/apt/apt-mirrors.txt
  download_packages 5m
fi

sudo apt-get install -y --no-install-recommends --no-download "${packages[@]}"
