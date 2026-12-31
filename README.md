# StorageScope

![Usage view](docs/usage.png)

A self-hosted storage analyzer for a NAS, modeled on Synology's Storage Analyzer. It scans your volumes every night and shows where the space went:

- **Usage.** A pie chart and table of shared folders for each volume. Click to drill down into sub-folders, with each folder's change since the previous report. Drag a volume's title to place it beside, above or below the others; the layout is remembered in your browser.
- **File Type.** Space by category (Videos, Pictures, Documents and so on), with a chart for each volume. Click a category to see it broken down by extension. You can filter by share.
- **Duplicates.** Matched by size and full content hash, sorted by the space you'd get back. Hardlinks are recognized, so a torrent and its imported movie are not reported as a duplicate.
- **Size.** The largest files, filterable by share and file type.
- **Least Recently Accessed, Most Recently Modified and Oldest Modified.**
- **Growth History.** Trend lines for your largest shares, or for any folder you pick.
- **Timeline.** Every nightly report stays on a timeline, so you can go back and compare.
- **Several NAS systems on one page.** Link other systems that run StorageScope and switch between them.
- **Accurate Btrfs snapshots.** `@snapshot` folders are measured with btrfs tools, which report each snapshot's *exclusive* space. Ordinary disk-usage tools count every snapshot as a full copy. Any space that is left over, such as metadata or data shared only between snapshots, appears as *Unaccounted*. The totals therefore add up to what the volume actually reports as used.

StorageScope only reads your files. It never deletes or changes anything.

## Install (UGREEN / Dockhand)

1. Create the data folder, for example `/volume2/docker/storagescope`.
2. Add a stack in Dockhand using `docker-compose.yml`, and adjust the data path and port.
3. Open `http://<nas-ip>:8096`. With `SCAN_ON_START=true`, the first scan starts immediately. On a large NAS the first run can take a while, because duplicate hashing is slow the first time. Later scans only hash new or changed files.

The container runs **privileged** so that btrfs-progs can read snapshot sizes. Your volumes are mounted **read-only**. If you'd rather not run it privileged, remove `privileged: true`. Snapshot folders will then show as "not measured", and everything else still works.

### Updating

Redeploy the stack in Dockhand. The compose files set `pull_policy: always`, so every deploy fetches the newest image. The version in the page header shows what is running. To release a new version, bump `VERSION` and push to `main`.

If your stack was made before that setting was added, add it once under the `image:` line:

```
    pull_policy: always
```

## Link several NAS systems

1. Run StorageScope on each NAS. For a Synology, start from `docker-compose.synology.yml`.
2. On the NAS whose page you want to open, set a name for it and list the others, then redeploy:

   ```
   - SYSTEM_NAME=UGREEN
   - PEERS=Synology=http://192.168.1.20:8096
   ```
   Separate several systems with commas. Use IP addresses, because names like `nas.local` often don't resolve inside a container.
3. The Overview now shows every system's volumes, and the buttons at the top switch between systems.

Each NAS keeps scanning on its own schedule and stores its own reports. Only the main NAS needs the `PEERS` setting; it must be able to reach the others' port. If a system is off, the rest still work.

StorageScope has no login. Anyone who can open the main page can also see the linked systems' reports, so keep these ports off the internet.

## Build it yourself instead of using GHCR

```
git clone https://github.com/ryeshulas/storagescope.git
cd storagescope
sudo docker compose build
```
Or, in the compose file, replace `image:` with `build: .`.

## Settings (environment variables)

| Variable | Default | What it does |
|---|---|---|
| `SCAN_TIME` | `02:00` | Daily scan time (24-hour clock, container's `TZ`). Leave it empty to scan manually only. |
| `SCAN_ON_START` | `false` | Run a scan when the container starts and no report exists yet. |
| `EXCLUDE` | — | Comma-separated folder names or paths to skip, e.g. `@docker,volume1/temp/cache`. |
| `SNAPSHOT_DIRS` | `@snapshot,@sharesnap,.snapshots` | Folder names that are measured as snapshots instead of walked. |
| `MEASURE_SNAPSHOTS` | `true` | Turn off to skip btrfs measurement. |
| `SNAPSHOT_DU_TIMEOUT` | `900` | Seconds allowed per snapshot when quotas are off and `btrfs filesystem du` is used. |
| `DUPLICATES` | `true` | Find duplicate files. |
| `DUP_MIN_SIZE_MB` | `1` | Ignore smaller files when looking for duplicates. |
| `DUP_MAX_HASH_GB` | `500` | Maximum amount of new data to hash per scan. Whatever is left over is hashed on the next scan. |
| `TOP_N` | `500` | Rows kept for each file list. |
| `KEEP_SCANS` | `90` | Reports kept on the timeline. |
| `KEEP_FULL_SCANS` | `14` | Newest reports that keep every folder level. Older reports keep `HISTORY_DEPTH` levels, which is enough for trends. |
| `HISTORY_DEPTH` | `3` | Folder depth kept in older reports. |
| `SYSTEM_NAME` | `This NAS` | This system's name when several are linked. |
| `PEERS` | — | Other systems to show here, as `Name=http://address:port`, comma-separated. |
| `SHOW_UNACCOUNTED` | `true` | Show volume space not explained by files or snapshots. |

## How it counts

- Sizes are logical file sizes, as in Synology's tool.
- A hardlinked file is counted once, in the first folder where it's found.
- Snapshot sizes come from Btrfs quota groups when quotas are enabled. UGOS enables them for its snapshot feature. Otherwise they come from `btrfs filesystem du`, which is slower.
- Mount points nested inside a volume, such as Docker overlay folders, are skipped so the same data isn't counted twice.
- The scan reads with `O_NOATIME` on read-only mounts, so it never changes the access times shown under "Least Recently Accessed".

### Encrypted shared folders

Synology keeps an encrypted shared folder on disk as `@name@`, with scrambled file and folder names inside. Sizes are right, but the names can't be read there, so they are shown as "Unknown - encrypted".

## Development

```
pip install -r requirements.txt
python tests/make_testdata.py /tmp/scan
SCAN_ROOT=/tmp/scan DATA_DIR=/tmp/ssdata uvicorn app.main:app --reload --port 8080
```
Each sub-folder of `SCAN_ROOT` is treated as one volume (`volume1` is shown as "Volume 1").
