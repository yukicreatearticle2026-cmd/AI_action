#!/bin/bash
set -eu
umask 077
export XDG_RUNTIME_DIR=/tmp/runtime
export DBUS_SESSION_BUS_ADDRESS=unix:path=/tmp/runtime/bus
if [ ! -S "$XDG_RUNTIME_DIR/bus" ]; then
  mkdir -p "$XDG_RUNTIME_DIR" "$HOME/.gemini/antigravity-cli"
  dbus-daemon --session --address="$DBUS_SESSION_BUS_ADDRESS" --fork
  test -s "$HOME/.unlock" || node -p 'require("crypto").randomBytes(32).toString("hex")' > "$HOME/.unlock"
  gnome-keyring-daemon --unlock --components=secrets < "$HOME/.unlock" >/dev/null
  gnome-keyring-daemon --start --components=secrets >/dev/null
fi
exec "$@"
