#!/usr/bin/env bash
# Ignideck bootstrap for Linux (Debian/Ubuntu, Arch and derivatives) and macOS.
# Checks Git and Node.js, then hands over to the shared Node installer (bin/ignideck.mjs install).
# Never runs sudo, never installs Docker. Missing prerequisites are installed only with --install-missing and only
# where no privilege escalation is needed (Homebrew on macOS); otherwise the exact command is printed.
#
#   bash bootstrap/install.sh --secrets-file ../secrets.env
#   bash bootstrap/install.sh --secrets-file ../secrets.env --dry-run
#   bash bootstrap/install.sh --yes --components claude-code,claude-auto,shell
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
install_missing=0
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --install-missing) install_missing=1; args+=("$1") ;;
    --secrets-file)
      [ $# -ge 2 ] || { echo "--secrets-file needs a path" >&2; exit 2; }
      f="$2"; [ -f "$f" ] || { echo "Secrets file not found: $f" >&2; exit 2; }
      args+=("--secrets-file" "$(cd "$(dirname "$f")" && pwd)/$(basename "$f")"); shift ;;
    *) args+=("$1") ;;
  esac
  shift
done

os="$(uname -s)"; arch="$(uname -m)"
family="unknown"
if [ "$os" = "Linux" ] && [ -r /etc/os-release ]; then
  . /etc/os-release
  case " ${ID:-} ${ID_LIKE:-} " in
    *" arch "*) family="arch" ;;
    *" debian "*|*" ubuntu "*) family="debian" ;;
    *" fedora "*|*" rhel "*) family="fedora" ;;
  esac
fi
echo "Ignideck bootstrap: $os $arch${family:+ ($family)}, shell ${SHELL:-unknown}"

hint() {
  case "$os/$family" in
    Darwin/*) echo "brew install $1" ;;
    Linux/debian) echo "sudo apt-get install -y $2" ;;
    Linux/arch) echo "sudo pacman -S --needed $3" ;;
    Linux/fedora) echo "sudo dnf install -y $2" ;;
    *) echo "install $1 with your package manager" ;;
  esac
}
need() { # name brew-pkg apt-pkg pacman-pkg
  command -v "$1" >/dev/null 2>&1 && return 0
  if [ "$install_missing" = 1 ] && [ "$os" = "Darwin" ] && command -v brew >/dev/null 2>&1; then
    echo "Installing $1 with Homebrew (authorized by --install-missing)..."; brew install "$2"; return 0
  fi
  echo "Missing prerequisite: $1. Install it with: $(hint "$2" "$3" "$4")" >&2
  echo "(This script never runs sudo.)" >&2
  exit 1
}
need git git git git
need node node nodejs nodejs
ver="$(node -p 'process.versions.node')"
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>20||(a===20&&b>=10)?0:1)'; then
  echo "Node.js 20.10+ is required (found $ver). Debian/Ubuntu: use NodeSource or nvm; Arch: pacman -S nodejs; macOS: brew upgrade node" >&2
  exit 1
fi
exec node "$repo/bin/ignideck.mjs" install "${args[@]}"
