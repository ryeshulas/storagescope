"""Build a small fake NAS tree under a folder for local testing."""
import os, random, sys

root = sys.argv[1] if len(sys.argv) > 1 else "/tmp/scan"
random.seed(1)

def mk(path, size, data=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data if data is not None else os.urandom(size))

v1 = os.path.join(root, "volume1")
v2 = os.path.join(root, "volume2")
for i in range(40):
    mk(f"{v1}/media/movies/Movie {i} (20{i%25:02d})/Movie {i}.mkv", random.randint(2, 8) * 1024 * 1024)
for i in range(30):
    mk(f"{v1}/media/tv/Show {i%5}/Season 1/S01E{i:02d}.mp4", random.randint(1, 4) * 1024 * 1024)
for i in range(200):
    mk(f"{v1}/photo/{2020 + i % 6}/IMG_{i:04d}.jpg", random.randint(100, 900) * 1024)
for i in range(50):
    mk(f"{v1}/homes/ron/Documents/report_{i}.pdf", random.randint(20, 400) * 1024)
for i in range(10):
    mk(f"{v1}/public/Downloads/setup_{i}.exe", 1500 * 1024)
    mk(f"{v1}/public/Downloads/archive_{i}.zip", 2500 * 1024)
mk(f"{v1}/public/readme.txt", 2000)
# duplicates
blob = os.urandom(3 * 1024 * 1024)
mk(f"{v1}/public/#recycle/old/Movie copy.mkv", 0, blob)
mk(f"{v1}/homes/ron/Videos/Movie copy.mkv", 0, blob)
mk(f"{v1}/temp/Movie copy (2).mkv", 0, blob)
# same size, different content (must NOT be a duplicate)
mk(f"{v1}/temp/same_size_a.bin", 0, b"a" * (2 * 1024 * 1024))
mk(f"{v1}/temp/same_size_b.bin", 0, b"b" * (2 * 1024 * 1024))
# hardlink (torrent <-> movie) must count once and not be a duplicate
mk(f"{v1}/media/torrents/Movie 0.mkv", 0, b"")
os.remove(f"{v1}/media/torrents/Movie 0.mkv")
os.link(f"{v1}/media/movies/Movie 0 (2000)/Movie 0.mkv", f"{v1}/media/torrents/Movie 0.mkv")
# fake snapshot folder (not btrfs here, shows as unmeasured)
mk(f"{v1}/@snapshot/public/GMT-2026.12.29/readme.txt", 2000)
for i in range(20):
    mk(f"{v2}/docker/app{i}/data.db", random.randint(50, 500) * 1024)
    mk(f"{v2}/docker/app{i}/config.yml", 2000)
mk(f"{v2}/proxmox/dump/vzdump-lxc-101-2026_12_29.tar.zst", 6 * 1024 * 1024)
print("test data in", root)
