# Kindred on UGREEN NAS

This directory packages the complete Kindred runtime as one UGOS Docker
Project. The core database, API, and web services can run while the NAS RAID is
initializing. Do not start photo imports, automatic scans, or mobile backups
until storage synchronization has completed.

## Services

- `database`: PostgreSQL 16 with pgvector, private to the Docker network
- `api`: FastAPI and the local ML pipeline
- `web`: the production Next.js standalone server
- `tunnel`: outbound-only Cloudflare Tunnel ingress, disabled until the
  `public` Compose profile is explicitly enabled

No container publishes a host port. Cloudflare routes public hostnames directly
to the private service names (`http://web:3000` and `http://api:8000`). UGOS,
PostgreSQL, SMB, NFS, and Docker must remain private.

## Persistent folders

All state lives below `data/` beside the Compose file:

```text
data/
  postgres/     Database and vector metadata
  photos/       NAS originals (added by the storage-provider phase)
  backend/      Backend working data
  model-cache/  Downloaded ML models and caches
```

Back up `postgres/` and `photos/`. The model cache is reproducible and does not
need backup protection.

## Before first start

1. Copy `.env.example` to `.env` and replace the database, API, scan, and cookie secrets.
2. Set `PUBLIC_WEB_URL` and `PUBLIC_API_URL` to your installation's HTTPS addresses.
3. Start the private database, API, and web services through UGOS Docker or run
   `docker compose up -d database api web` from this directory.
4. Create the first owner with
   `docker compose exec api python bootstrap_owner.py owner --name "Household Owner"`.
5. If using Cloudflare Tunnel, route your web hostname to `http://web:3000`
   and your API hostname to `http://api:8000`. Set the connector token in the
   private environment file and start the `public` Compose profile.
6. Let NAS storage synchronization finish before importing media or using mobile backup.

The API applies PostgreSQL migrations on startup. The local PostgreSQL included
with this project works for a standalone installation. Flickr, Railway, and
object storage are optional. See the [NAS setup guide](../../apps/web/content/docs/self-hosting/nas.mdx).

On an existing installation, the server operator can make an admin a household
owner with `docker compose exec api python bootstrap_owner.py USERNAME --claim-existing`.
An installation can have multiple owners. Transferring ownership moves the
signed-in owner's grant to the chosen member.

## Checkpoint import worker

The `library-worker` service runs independently from the API using the
same commit-tagged API image. It mirrors media to the configured storage providers. API recreation no longer terminates the
import job. Both importer entry points share a nonblocking checkpoint lock;
checkpoint writes use unique temporary files and atomic replacement.

The worker reads only the staged media at `/data/photos/imports/AllPhotos`.
It does not download or extract Google Takeout exports. Original HEIC files
remain on the NAS. Flickr receives JPEG conversions for HEIC files.

Persistent operational files under `data/backend/`:

- `staged-import-progress.json`: import receipts and per-file failures.
- `nas-worker-status.json`: active phase, completion, or retry cooldown.
- `nas-worker-import.log` and `nas-worker-index.log`: phase output.

A PID file alone is not proof of a live worker. Check Docker's container/process
state and advancing logs. The worker retries unsuccessful passes after five
minutes and exits successfully when both passes finish without failures.
Use `library_status.py` inside the API container to verify final counts.

## Git-based production releases

The NAS Git checkout is `/volume1/docker/Files/kindred-git`. The original
`/volume1/docker/Files/kindred/deploy/ugreen` directory remains the runtime
location for `.env`, database files, originals, model caches, and checkpoints.
Do not copy those data directories into Git.

From an SSH session on the NAS, deploy the current remote main branch with:

```sh
sudo /volume1/docker/Files/kindred-git/deploy/ugreen/deploy.py deploy
```

The command fetches Git, fast-forwards the clean NAS checkout, resolves one exact
commit, creates a clean release worktree, builds a commit-tagged API image,
and recreates only Kindred's API, library-worker, and video-worker containers.
The public web app deploys separately through the Vercel Git integration. The
optional NAS web container is left running at its existing revision. Database,
tunnel, Firefox, and other Docker projects are outside the deployment operation.
Production source bind mounts are removed: the running code comes from the
image, not a separately copied Python file.

After recreation it checks the running image's Git revision label and container
health, then tests library counts, gallery loading, and an image preview. A failed
rollout restores the previous application containers. Normal Docker layer caching
is retained; source changes still produce a new build and deployment is verified
against the exact commit. `--no-cache` is not needed for ordinary code updates.

```sh
# Inspect deployed commit, image IDs, and current container status.
sudo /volume1/docker/Files/kindred-git/deploy/ugreen/deploy.py status

# Deploy an explicit Git commit or tag.
sudo /volume1/docker/Files/kindred-git/deploy/ugreen/deploy.py deploy --ref COMMIT_OR_TAG

# Restore the preceding backend release without pulling or building.
sudo /volume1/docker/Files/kindred-git/deploy/ugreen/deploy.py rollback
```

Release worktrees, rendered Compose snapshots, and current/previous deployment
records live under `data/deployments/`. Backend and NAS web have separate
`backend-current.json` / `backend-previous.json` and `web-current.json` /
`web-previous.json` records. Older combined records are read as a migration
fallback, with services restricted to the requested target even on rollback.
One shared lock prevents overlapping deployments.

Use this script for application updates and rollback. The original UGOS
`docker-compose.yaml` is retained as bootstrap configuration; it is no longer
overwritten with a release that would also repin the other target. Recreating
application containers through that old file could revert their versions.
The target's current record identifies its authoritative Compose snapshot.
No credentials are printed by verification.

Only if you intentionally maintain the separate NAS web copy:

```sh
sudo /volume1/docker/Files/kindred-git/deploy/ugreen/deploy.py deploy --target web
sudo /volume1/docker/Files/kindred-git/deploy/ugreen/deploy.py status --target web
sudo /volume1/docker/Files/kindred-git/deploy/ugreen/deploy.py rollback --target web
```

These commands affect only the NAS web container, never Vercel or the backend.
They do not remove the NAS web container or change tunnel routing.
To adopt this launcher from an older checkout, run the default `deploy` command
(without an old `--ref`): it fetches main and re-executes the updated script
before building. A deployment already running keeps its existing behavior.

A push to GitHub does not itself deploy the NAS backend: run the deployment
command after pushing. Vercel handles public web deployments independently.
The NAS repository uses SSH with a repository-scoped, read-only GitHub deploy
key belonging to the NAS `mkteagle` administrator. The private key stays at
`/home/mkteagle/.ssh/kindred_github_ed25519`; the root-owned checkout configures
its SSH command explicitly so `sudo` deployments use that key. GitHub access
does not depend on the Mac's credentials.

From the configured Mac, `ssh kindred-nas` logs in as `mkteagle` using the separate
`~/.ssh/kindred_nas_ed25519` key. Run the `sudo` deployment command above after
connecting; UGOS administrator privileges still require the account password.
SSH must be enabled in UGOS while connecting; check its automatic shutdown timer
if port 22 starts refusing connections again.

### Background processing and browsing responsiveness

The importer (including receipt reconciliation) and video queue check
host pressure before starting each item. If I/O `some avg10` reaches 40% or
memory `full avg10` reaches 5%, they wait and recheck every two seconds until
I/O is at most 15% and memory at most 1%. In-flight items finish normally.
This favors interactive browsing over import throughput; sustained pressure
from other NAS services can keep processing waiting. Worker logs report waiting
and resuming. Hosts without PSI retain the existing processing behavior.

### Per-photo indexing

Apply the database migrations before replacing the discovery, preview, R2, and
Flickr workers. Discovery commits small groups of files throughout a scan.
Each registration makes the file available to the preview worker and queues
its Flickr backup. Saving a preview schedules the R2 upload for that photo.
The publisher reconciles older and managed thumbnails in the background.

Keep the preview directory and both SQLite checkpoints across upgrades. The
new queues start with newly registered or changed files and newly saved
previews. The R2 publisher uses its catalog connection for the ready queue.
If that connection uses a role other than `kindred_r2_catalog_writer`, grant
it `SELECT, UPDATE (due_at, attempts), DELETE` on `nas_photo_r2_jobs`.

## Alternate names in search

Search recognizes common nicknames and can also use aliases confirmed by the
library owner, such as a former surname. A nickname search can find multiple
people with that first name. It leaves their records separate.

After applying the catalog migrations, register a confirmed group of names
from the API container. The first argument supplies the display name. Supply
each alternate full name as a separate argument.

```sh
docker compose exec api python person_search_aliases.py "Eleanor Harper" "Ellie Harper" "Eleanor Ellis" "Ellie Ellis"
```

The catalog stores these names privately. Registering them leaves the source
albums, face groups, and tags intact.
