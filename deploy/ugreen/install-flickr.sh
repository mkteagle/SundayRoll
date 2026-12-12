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
docker_nas() {
    sudo env DOCKER_BUILDKIT=0 /usr/bin/docker --host unix:///run/docker.sock "$@"
}

echo "Checking the local Docker engine"
docker_nas version --format 'Docker Engine {{.Server.Version}}'
api_container=$(docker_nas ps --filter name='^/kindred-api-1$' --format '{{.ID}}')
if [ -z "$api_container" ]; then
    api_container=$(docker_nas ps --filter label=com.docker.compose.project=kindred \
        --filter label=com.docker.compose.service=api --latest --format '{{.ID}}')
fi
if [ -z "$api_container" ]; then
    echo "The NAS API image is required to build the Flickr uploader." >&2
    exit 1
fi
api_image_id=$(docker_nas inspect --type container --format '{{.Image}}' "$api_container")
base_image=sundayroll-flickr-base:current
docker_nas image tag "$api_image_id" "$base_image"

settings=$(mktemp "$here/flickr-settings.XXXXXX")
cutover=false
compose() {
    docker_nas compose -f "$here/docker-compose.flickr.yml" --env-file "$runtime/.env" \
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
echo "Building the Flickr upload image"
docker_nas build --build-arg "SUNDAYROLL_API_IMAGE=$base_image" -t sundayroll-flickr:current \
    -f "$backend/Dockerfile.flickr" "$backend"
compose run --rm --no-deps --entrypoint python flickr-upload -c '
import os
from pathlib import Path
import main
import flickr_nas_backup

assert os.access("/checkpoint/backup.sqlite", os.R_OK | os.W_OK)
assert os.access("/status", os.W_OK)
assert all(Path(path).is_dir() and os.access(path, os.R_OK | os.X_OK)
           for path in ("/data/library", "/data/originals"))
'

cutover=true
echo "Switching the existing checkpoint to Docker"
systemctl --user stop "$service"
compose up -d --no-build --wait --wait-timeout 120 flickr-upload
systemctl --user disable "$service"
cutover=false
docker_nas inspect --format '{{.Name}} {{.State.Status}} {{.State.Health.Status}}' sundayroll-flickr-upload
