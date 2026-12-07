#!/usr/bin/env bash
# Frees a GitHub machine's disk for the browser checks (.github/workflows/ci.yml, jobs preview and screens).
#
# The browser keeps its shared memory in files under /tmp (Playwright launches Chromium with
# --disable-dev-shm-usage): about 2 MB of disk for each response it holds. A check that loads the app's roughly 2,000
# modules from Vite several times holds thousands of them: brokers.mjs held 8.7 GB in 4,500 files after 54 s
# (run 47833902129; scripts/ci/disk-use.mjs names them), and chats.mjs and clientpage.mjs took about 30 GB each in run
# 47822624498, which failed them with net::ERR_INSUFFICIENT_RESOURCES when the disk ran out. GitHub's machine has one
# 72 GB disk, about 40 GB free after the 7 Dec clearing. This also removes the tool caches and SDKs these jobs never
# use (the checks run in the browser image; the runner itself needs only Docker and Node). It only deletes software
# preinstalled on the runner, never the checkout or anything a check reads.
set -u
echo "Before:"; df -h /
paths=(
  /usr/local/lib/android /usr/share/dotnet /opt/ghc /usr/local/.ghcup /usr/local/share/boost
  "${AGENT_TOOLSDIRECTORY:-/opt/hostedtoolcache}"
  /usr/lib/jvm /usr/share/swift /usr/local/share/powershell /usr/local/share/chromium /opt/microsoft /opt/google
  /opt/az /usr/lib/google-cloud-sdk /usr/share/miniconda /usr/lib/mono /opt/pipx /usr/local/share/vcpkg
  /usr/share/kotlinc /home/runner/.rustup /home/runner/.cargo /usr/local/julia*
)
existing=()
for path in "${paths[@]}"; do [ -e "$path" ] && existing+=("$path"); done
echo "Removing ${#existing[@]} preinstalled folders: ${existing[*]}"
sudo rm -rf "${existing[@]}"
if command -v docker > /dev/null; then docker image prune --all --force | tail -1; fi
echo "After:"; df -h
