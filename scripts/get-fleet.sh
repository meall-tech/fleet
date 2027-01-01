#!/bin/sh
# Issue #181: bootstrap installer for the fleet single binary, meant to be
# attached as the `get-fleet.sh` release asset so the canonical one-liner is:
#
#   curl -fsSL https://github.com/meall-tech/fleet/releases/latest/download/get-fleet.sh | sh
#
# What it does (POSIX sh, no bashisms):
#   1. detects OS (linux/darwin) and arch (x64/arm64) -> asset fleet-<os>-<arch>;
#      refuses clearly on unsupported platforms;
#   2. resolves the release to install from: --version arg or FLEET_INSTALL_VERSION
#      if given, else the GitHub API's releases/latest (i.e. the release the
#      attached script was published with, as long as it is the newest one);
#   3. downloads the binary AND the release's single combined SHA256SUMS into a
#      temp dir and verifies the binary's sha256 BEFORE executing/installing it —
#      nothing downloaded ever runs before verification;
#   4. installs to ~/.local/bin/fleet (FLEET_INSTALL_DIR overrides), warning when
#      that dir is not on PATH; an existing binary at the target is backed up as
#      fleet.bak-<timestamp> and the upgrade is reported;
#   5. hands off to `fleet install` (the binary subcommand sets Fleet itself up:
#      token, pack bundle, services) — skipped with --no-setup; --core-only maps
#      to `fleet install --core`; on upgrade, `fleet service update
#      --if-installed` / `fleet service core update --if-installed` pick the new
#      binary up for already-installed services.
#
# This script only BOOTSTRAPS the binary. `fleet install` (run as the handoff)
# sets Fleet itself up; see docs/install-and-upgrade.md.
#
# Test seams (for CI/local tests; never needed interactively):
#   FLEET_RELEASES_API  API base, e.g. a local mock (default github api releases)
#   FLEET_RELEASES_URL  download base, e.g. a local mock (default github releases)
#   FLEET_SKIP_UPDATE   1 = skip the `fleet service update` upgrade step
#
# Requires: sh, curl (or wget), sha256sum (or shasum). Never sudo; the binary
# goes into the user's own bin dir.
set -eu

repo="meall-tech/fleet"
api_base="${FLEET_RELEASES_API:-https://api.github.com/repos/$repo/releases}"
base="${FLEET_RELEASES_URL:-https://github.com/$repo/releases}"

version=""
core_only=0
no_setup=0

usage() {
  cat <<EOF
Usage: get-fleet.sh [--help] [--core-only] [--no-setup] [--version VERSION | VERSION]

Bootstrap-install the fleet single binary from a GitHub release.

Options:
  --help       Show this help and exit.
  --core-only  Hand off to \`fleet install --core\` (skip the Web UI service).
  --no-setup   Install only the binary; skip the \`fleet install\` handoff.
  --version VERSION (or VERSION)
               Install this release tag (default: latest). Same as
               FLEET_INSTALL_VERSION.

Environment:
  FLEET_INSTALL_VERSION  Release tag to install (overridden by VERSION arg).
  FLEET_INSTALL_DIR      Install directory (default: ~/.local/bin).
EOF
}

fetch() {
  # fetch <url> <outfile>: https only for real github URLs (the test seams may
  # point at a local mock).
  if command -v curl >/dev/null 2>&1; then
    case "$1" in
      https://*) curl -fsSL --proto '=https' --tlsv1.2 -o "$2" "$1" ;;
      *) curl -fsSL -o "$2" "$1" ;;
    esac
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$2" "$1"
  else
    echo "get-fleet: need curl or wget to download from $repo releases" >&2
    exit 1
  fi
}

api_get() {
  # api_get <path> <outfile>: GET an API endpoint, tolerating missing auth rate
  # limits with a clear message.
  if ! fetch "$api_base/$1" "$2"; then
    echo "get-fleet: could not reach the GitHub API ($api_base/$1)." >&2
    echo "get-fleet: if this is a rate limit, pass a version: get-fleet.sh v1.2.0" >&2
    exit 1
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --core-only) core_only=1 ;;
    --no-setup) no_setup=1 ;;
    --version)
      shift
      if [ "$#" -eq 0 ] || [ -z "$1" ]; then
        echo "get-fleet: --version needs a release tag" >&2; exit 1
      fi
      case "$1" in -*) echo "get-fleet: --version needs a release tag" >&2; exit 1 ;; esac
      if [ -n "$version" ]; then echo "get-fleet: supply only one version" >&2; exit 1; fi
      version="$1" ;;
    -*) usage >&2; echo "get-fleet: unknown option: $1" >&2; exit 1 ;;
    *)
      if [ -n "$version" ]; then echo "get-fleet: supply only one version" >&2; exit 1; fi
      version="$1" ;;
  esac
  shift
done
version="${version:-${FLEET_INSTALL_VERSION:-}}"

# --- 1. OS/arch detection -> fleet-<os>-<arch> (asset naming from #179) -------
case "$(uname -s)" in
  Darwin) os="darwin" ;;
  Linux) os="linux" ;;
  *)
    echo "get-fleet: unsupported OS: $(uname -s)." >&2
    echo "get-fleet: fleet releases cover linux and darwin only." >&2
    exit 1
    ;;
esac
case "$(uname -m)" in
  x86_64|amd64) arch="x64" ;;
  aarch64|arm64) arch="arm64" ;;
  *)
    echo "get-fleet: unsupported architecture: $(uname -m)." >&2
    echo "get-fleet: fleet releases cover x64 and arm64 only." >&2
    exit 1
    ;;
esac
asset="fleet-$os-$arch"

# --- 2. Resolve the release tag -----------------------------------------------
# The asset comes from the SAME release this script was published with; when no
# version is pinned, releases/latest is that release (as long as the script is
# attached to the newest release, which the release workflow guarantees).
if [ -z "$version" ] || [ "$version" = "latest" ]; then
  echo "get-fleet: resolving the latest release of $repo"
  tmp_latest=$(mktemp)
  api_get "latest" "$tmp_latest"
  version=$(tr ',' '\n' < "$tmp_latest" | sed -n 's/.*"tag_name" *: *"\([^"]*\)".*/\1/p' | head -1)
  rm -f "$tmp_latest"
  [ -n "$version" ] || {
    echo "get-fleet: could not resolve the latest release tag from the GitHub API." >&2
    exit 1
  }
fi
echo "get-fleet: installing $version $asset"

url="$base/download/$version"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT INT TERM

fetch "$url/$asset" "$tmp/$asset" || {
  echo "get-fleet: could not download $asset from release $version." >&2
  echo "get-fleet: check https://github.com/$repo/releases for available versions." >&2
  exit 1
}
fetch "$url/SHA256SUMS" "$tmp/SHA256SUMS" || {
  echo "get-fleet: could not download SHA256SUMS from release $version." >&2
  exit 1
}

# --- 3. Verify the checksum BEFORE executing/installing anything ---------------
if command -v sha256sum >/dev/null 2>&1; then
  grep " $asset\$" "$tmp/SHA256SUMS" > "$tmp/expected.sum" 2>/dev/null || true
  [ -s "$tmp/expected.sum" ] || {
    echo "get-fleet: $asset is not listed in release $version's SHA256SUMS." >&2
    exit 1
  }
  (cd "$tmp" && sha256sum -c expected.sum) || {
    echo "get-fleet: checksum mismatch for $asset — refusing to install it." >&2
    exit 1
  }
else
  expected=$(sed -n "s/^\\([0-9a-f]\\{64\\}\\)  $asset\$/\\1/p" "$tmp/SHA256SUMS")
  [ -n "$expected" ] || {
    echo "get-fleet: $asset is not listed in release $version's SHA256SUMS." >&2
    exit 1
  }
  actual=$(shasum -a 256 "$tmp/$asset" | cut -d' ' -f1)
  [ "$actual" = "$expected" ] || {
    echo "get-fleet: checksum mismatch for $asset — refusing to install it." >&2
    echo "get-fleet: expected $expected, got $actual." >&2
    exit 1
  }
fi
echo "get-fleet: checksum verified against the release SHA256SUMS."

# --- 4. Install (backup an existing binary first) -------------------------------
install_dir="${FLEET_INSTALL_DIR:-$HOME/.local/bin}"
install_bin="$install_dir/fleet"
if [ -e "$install_bin" ]; then
  stamp=$(date +%Y%m%d%H%M%S)
  mv "$install_bin" "$install_bin.bak-$stamp"
  echo "get-fleet: backed up the previous binary to $install_bin.bak-$stamp"
fi
mkdir -p "$install_dir"
mv "$tmp/$asset" "$install_bin"
chmod 0755 "$install_bin"
echo "get-fleet: installed $version $asset -> $install_bin"

case ":$PATH:" in
  *":$install_dir:"*) ;;
  *)
    echo "get-fleet: note: $install_dir is not on your PATH." >&2
    echo "get-fleet: add it, e.g.  export PATH=\"\$HOME/.local/bin:\$PATH\"  (in your shell profile)." >&2
    ;;
esac

# --- 5. Upgrade already-installed services, then hand off to `fleet install` ---
if [ "${FLEET_SKIP_UPDATE:-0}" != "1" ] && [ "$no_setup" != 1 ] && [ -x "$install_bin" ]; then
  # --if-installed skips quietly when no service for this binary exists, so
  # this is a no-op on first install and picks a replaced binary up on upgrade.
  "$install_bin" service update --if-installed || true
  "$install_bin" service core update --if-installed || true
fi

if [ "$no_setup" = 1 ]; then
  echo "get-fleet: --no-setup, skipping the \`fleet install\` handoff."
  exit 0
fi

install_args=""
if [ "$core_only" = 1 ]; then
  install_args="--core"
  echo "get-fleet: --core-only, handing off to \`fleet install --core\`."
fi
exec "$install_bin" install $install_args
