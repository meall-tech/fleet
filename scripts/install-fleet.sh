#!/bin/sh
# Issue #179 (nice-to-have): install the fleet single binary from a GitHub
# release. Intended eventual use as `curl ... | sh` with a published release
# URL; NOT published yet — a maintainer wires the URL up with the first
# binary release. Until then run it from a checkout: scripts/install-fleet.sh
#
# What it does:
#   1. detects os/arch (darwin/linux x86_64/arm64) and maps them to the
#      release asset names fleet-<os>-<arch>;
#   2. downloads the binary + the release's single combined SHA256SUMS from
#      https://github.com/meall-tech/fleet/releases (latest release by default,
#      or FLEET_RELEASE_TAG / arg 1);
#   3. verifies the downloaded binary against SHA256SUMS;
#   4. installs it as ~/.local/bin/fleet (FLEET_INSTALL_BIN overrides);
#   5. runs `fleet install` (skipped with FLEET_SKIP_INSTALL=1).
#
# Requires: sh, curl (or wget), sha256sum/shasum. Never runs as root; sudo is
# not used — the binary goes into the user's own bin dir.
set -eu

repo="meall-tech/fleet"
base="${FLEET_RELEASES_URL:-https://github.com/$repo/releases}"
tag="${FLEET_RELEASE_TAG:-${1:-}}"
install_bin="${FLEET_INSTALL_BIN:-$HOME/.local/bin/fleet}"

case "$(uname -s)/$(uname -m)" in
  Darwin/arm64 | Darwin/arm64e) asset="fleet-darwin-arm64" ;;
  Darwin/x86_64) asset="fleet-darwin-x64" ;;
  Linux/aarch64) asset="fleet-linux-arm64" ;;
  Linux/x86_64) asset="fleet-linux-x64" ;;
  *) echo "install-fleet: unsupported platform $(uname -s)/$(uname -m)" >&2; exit 1 ;;
esac

fetch() {
  # fetch <path-on-release> <outfile>  (https only, unless overridden for tests)
  if command -v curl >/dev/null 2>&1; then
    if [ "${FLEET_RELEASES_URL:-}" = "" ]; then
      curl -fL --proto '=https' --tlsv1.2 -o "$2" "$base/$1"
    else
      curl -fL -o "$2" "$base/$1"   # test seam: FLEET_RELEASES_URL points elsewhere
    fi
  else
    wget -O "$2" "$base/$1"
  fi
}

if [ -z "$tag" ] || [ "$tag" = "latest" ]; then
  echo "install-fleet: resolving the latest release of $repo"
  tag=$(fetch latest - | sed -n 's#.*href="'"$repo"'/releases/tag/\([^"]*\)".*#\1#p' | head -1)
  [ -n "$tag" ] || { echo "install-fleet: could not resolve the latest release tag" >&2; exit 1; }
  echo "install-fleet: latest release is $tag"
fi
url="$base/download/$tag"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fetch "download/$tag/$asset" "$tmp/$asset"
fetch "download/$tag/SHA256SUMS" "$tmp/SHA256SUMS"

# Verify against the release's combined SHA256SUMS (asset names are unique per
# line, and the file must actually list our asset — an empty/mismatched file
# fails the check).
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$tmp" && grep " $asset\$" SHA256SUMS | sha256sum -c -)
else
  expected=$(sed -n "s#^\([0-9a-f]\{64\}\)  $asset\$#\1#p" "$tmp/SHA256SUMS")
  [ -n "$expected" ] || { echo "install-fleet: $asset not listed in SHA256SUMS" >&2; exit 1; }
  actual=$(shasum -a 256 "$tmp/$asset" | cut -d' ' -f1)
  [ "$actual" = "$expected" ] || { echo "install-fleet: checksum mismatch for $asset" >&2; exit 1; }
fi

mkdir -p "$(dirname "$install_bin")"
mv "$tmp/$asset" "$install_bin"
chmod 0755 "$install_bin"
echo "install-fleet: installed $tag $asset -> $install_bin"

if [ "${FLEET_SKIP_INSTALL:-0}" = "1" ]; then
  echo "install-fleet: FLEET_SKIP_INSTALL=1, skipping \`fleet install\`"
  exit 0
fi

case ":$PATH:" in
  *":$(dirname "$install_bin"):"*) ;;
  *) echo "install-fleet: note: $(dirname "$install_bin") is not on your PATH" >&2 ;;
esac
exec "$install_bin" install
