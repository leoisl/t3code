#!/bin/bash
# desktop.sh FOLDER VERSION [FRONTEND]: runs the official Linux desktop app, such as
# 0.1.18-nightly.20261224.6733, with the folder FRONTEND (apps/web/dist by default) as its custom frontend and a
# copy of FOLDER/home as its data. It runs until you stop it.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
app=$1/app-$2
data=$1/desktop
frontend=$(realpath "${3:-apps/web/dist}")

if [ ! -d "$app" ]; then
  curl -fsSL -o "$app.deb" "https://github.com/pingdotgg/t3code/releases/download/v$2/T3-Code-$2-amd64.deb"
  dpkg-deb -x "$app.deb" "$app"
  rm "$app.deb"
fi
[ -d "$data" ] || cp -r "$1/home" "$data"
printf '{"customFrontend":{"directory":"%s"}}' "$frontend" > "$data/userdata/desktop-settings.json"

# HOME keeps the app's own settings out of yours.
export DISPLAY=:77 HOME=$data T3CODE_HOME=$data T3CODE_TELEMETRY_ENABLED=false
Xvfb "$DISPLAY" -screen 0 1440x900x24 &
trap 'kill $(jobs -p)' EXIT
sleep 2
dbus-run-session -- "$app"/opt/*/t3code --no-sandbox --password-store=basic --remote-debugging-port=9333
