#!/usr/bin/env bash
# Point the AUR package at a published release: scripts/update-aur.sh 2.4.0
# Then copy PKGBUILD and .SRCINFO into your netflix-linux-bin AUR clone and push.
set -euo pipefail

version="${1:?usage: $0 <version>}"
dir="$(cd "$(dirname "$0")/.." && pwd)/packaging/aur/netflix-linux-bin"
repo=https://github.com/u61d/netflix-linux

sha() { curl -fsSL "$1" | sha256sum | cut -d' ' -f1; }
deb_sha=$(sha "$repo/releases/download/v$version/netflix-linux_${version}_amd64.deb")
license_sha=$(sha "https://raw.githubusercontent.com/u61d/netflix-linux/v$version/LICENSE")

sed -i \
  -e "s/^pkgver=.*/pkgver=$version/" \
  -e "s/^pkgrel=.*/pkgrel=1/" \
  -e "/^sha256sums=(/,/)/c\\
sha256sums=('$deb_sha'\\
            '$license_sha')" \
  "$dir/PKGBUILD"

# .SRCINFO has to come from makepkg, so this part only works on Arch
if command -v makepkg >/dev/null; then
  (cd "$dir" && makepkg --printsrcinfo > .SRCINFO)
else
  echo "no makepkg here: run 'makepkg --printsrcinfo > .SRCINFO' on Arch" >&2
fi
