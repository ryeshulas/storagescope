"""Settings, all from environment variables."""
import os


def _int(name, default):
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


def _bool(name, default):
    return os.environ.get(name, str(default)).strip().lower() in ("1", "true", "yes", "on")


# Each sub-folder of SCAN_ROOT is treated as one volume (e.g. /scan/volume1 -> "Volume 1")
SCAN_ROOT = os.environ.get("SCAN_ROOT", "/scan")
DATA_DIR = os.environ.get("DATA_DIR", "/data")
DB_PATH = os.path.join(DATA_DIR, "storagescope.db")

# Daily scan time, 24h HH:MM in the container's TZ. Empty = manual only.
SCAN_TIME = os.environ.get("SCAN_TIME", "02:00").strip()
SCAN_ON_START = _bool("SCAN_ON_START", False)

# Comma-separated names or path globs to skip entirely (matched against the
# folder name and against the path relative to the volume).
EXCLUDE = [p.strip() for p in os.environ.get("EXCLUDE", "").split(",") if p.strip()]

# Folder names treated as Btrfs snapshot containers (measured, not walked).
SNAPSHOT_DIRS = [p.strip() for p in os.environ.get("SNAPSHOT_DIRS", "@snapshot,.snapshots").split(",") if p.strip()]
MEASURE_SNAPSHOTS = _bool("MEASURE_SNAPSHOTS", True)
# Fallback per-snapshot `btrfs filesystem du` timeout (only used when quotas are off).
SNAPSHOT_DU_TIMEOUT = _int("SNAPSHOT_DU_TIMEOUT", 900)

# Duplicates
DUPLICATES = _bool("DUPLICATES", True)
DUP_MIN_SIZE = _int("DUP_MIN_SIZE_MB", 1) * 1024 * 1024
# Stop full-hashing new files after this many GB per scan (cache carries over).
DUP_MAX_HASH_GB = _int("DUP_MAX_HASH_GB", 500)

TOP_N = _int("TOP_N", 500)              # rows kept for each file list
KEEP_SCANS = _int("KEEP_SCANS", 90)     # scans kept in history
KEEP_FULL_SCANS = _int("KEEP_FULL_SCANS", 14)  # newest scans that keep every folder level
HISTORY_DEPTH = _int("HISTORY_DEPTH", 3)        # folder depth kept for older scans

# Show volume space not explained by files or snapshot exclusive sizes
# (metadata, data shared only between snapshots). Only for whole-volume mounts.
SHOW_UNACCOUNTED = _bool("SHOW_UNACCOUNTED", True)

PORT = _int("PORT", 8080)
