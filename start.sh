#!/bin/sh
# Starts WebEDI Suite. Without a suitable Node.js it offers to download one into the folder .runtime, nothing is installed on the system.
set -eu
cd "$(dirname "$0")"

good() { "$1" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 24 || (a === 24 && b >= 15) ? 0 : 1)' 2>/dev/null; }
node=
for n in "$PWD/.runtime/node/bin/node" "$(command -v node || true)"; do
  if [ -n "$n" ] && [ -x "$n" ] && good "$n"; then node=$n; break; fi
done

if [ -z "$node" ]; then
  case "$(uname -s)" in Linux) os=linux ;; Darwin) os=darwin ;; *) os= ;; esac
  case "$(uname -m)" in x86_64 | amd64) arch=x64 ;; aarch64 | arm64) arch=arm64 ;; *) arch= ;; esac
  base=${WEBEDI_NODE_MIRROR:-https://nodejs.org/dist/latest-v24.x}
  echo "Node.js 24.15 or newer was not found."
  if [ -z "$os" ] || [ -z "$arch" ]; then echo "Install it from https://nodejs.org and try again."; exit 1; fi
  printf 'Download it from %s into this folder only (.runtime), about 50 MB? [Y/n] ' "$base"
  read -r answer || answer=n
  case "$answer" in '' | [yYeE]*) ;; *) echo "Install it from https://nodejs.org and try again."; exit 1 ;; esac
  if command -v curl >/dev/null; then fetch() { curl -fSL --progress-bar -o "$2" "$1"; }; elif command -v wget >/dev/null; then fetch() { wget -q -O "$2" "$1"; }; else echo "curl or wget is needed."; exit 1; fi
  mkdir -p .runtime
  fetch "$base/SHASUMS256.txt" .runtime/SHASUMS256.txt
  line=$(grep -E "^[0-9a-f]{64} +node-v[0-9.]+-$os-$arch\.tar\.gz$" .runtime/SHASUMS256.txt | head -n 1)
  hash=${line%% *}; file=${line##* }
  [ -n "$file" ] || { echo "No Node.js for $os $arch at $base"; exit 1; }
  fetch "$base/$file" ".runtime/$file"
  if command -v sha256sum >/dev/null; then sum=$(sha256sum ".runtime/$file"); else sum=$(shasum -a 256 ".runtime/$file"); fi
  if [ "${sum%% *}" != "$hash" ]; then rm -f ".runtime/$file"; echo "The downloaded file is damaged (SHA-256 differs)."; exit 1; fi
  rm -rf .runtime/node; mkdir .runtime/node
  tar -xzf ".runtime/$file" -C .runtime/node --strip-components=1
  rm -f ".runtime/$file" .runtime/SHASUMS256.txt
  node=$PWD/.runtime/node/bin/node
fi
exec "$node" scripts/start.mjs "$@"
