#!/bin/sh
# Run as the NAS user who owns the existing uploader's checkpoint.
set -eu

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
runtime=${NAS_RUNTIME:-/volume1/docker/Files/kindred/deploy/ugreen}
library=${NAS_LIBRARY_SOURCE:-/volume1/Family/Photos}
backend=${SUNDAYROLL_FLICKR_BACKEND:-"$here/../../backend"}
checkpoint="$HOME/.kindred-library/flickr"
service=kindred-nas-direct-flickr.service

test -O "$checkpoint/backup.sqlite"
test -f "$backend/Dockerfile.flickr"
test -d "$library"
test -d "$runtime/data/photos/originals"
test -d "$runtime/data/backend/worker-status"
systemctl --user is-active --quiet "$service"

sudo -v
api_container=$(sudo docker ps --filter label=com.docker.compose.project=kindred \
    --filter label=com.docker.compose.service=api --format '{{.ID}}')
if [ -z "$api_container" ]; then
    echo "The NAS API image is required to build the Flickr uploader." >&2
    exit 1
fi
base_image=$(sudo docker container inspect --format '{{.Config.Image}}' "$api_container")

settings=$(mktemp "$here/flickr-settings.XXXXXX")
cutover=false
compose() {
    sudo docker compose -f "$here/docker-compose.flickr.yml" --env-file "$runtime/.env" \
        --env-file "$runtime/.env.railway" --env-file "$settings" "$@"
}
finish() {
    result=$?
    if [ "$cutover" = true ] && [ "$result" -ne 0 ]; then
        if compose stop flickr-upload; then
            systemctl --user start "$service"
        else
            echo "Check the Docker uploader before restarting the old service." >&2
        fi
    fi
    if [ "$result" -ne 0 ]; then
        rm -f "$settings"
    fi
}
trap finish EXIT
trap 'exit 1' HUP INT TERM

cat > "$settings" <<ENV
SUNDAYROLL_API_IMAGE=$base_image
SUNDAYROLL_FLICKR_IMAGE=sundayroll-flickr:current
SUNDAYROLL_FLICKR_BACKEND=$backend
SUNDAYROLL_FLICKR_UID=$(id -u)
SUNDAYROLL_FLICKR_GID=$(id -g)
SUNDAYROLL_FLICKR_CHECKPOINT=$checkpoint
NAS_LIBRARY_SOURCE=$library
KINDRED_DATA_ROOT=$runtime/data
ENV

compose config --quiet
compose build flickr-upload
compose run --rm --no-deps --entrypoint python flickr-upload -c '
import os
from pathlib import Path
import main
import flickr_nas_backup

assert os.access("/app/flickr-backup/backup.sqlite", os.R_OK | os.W_OK)
assert os.access("/status", os.W_OK)
assert all(Path(path).is_dir() and os.access(path, os.R_OK | os.X_OK)
           for path in ("/data/library", "/data/originals"))
'

cutover=true
systemctl --user stop "$service"
compose up -d --no-build --wait --wait-timeout 120 flickr-upload
systemctl --user disable "$service"
cutover=false
compose ps flickr-upload
