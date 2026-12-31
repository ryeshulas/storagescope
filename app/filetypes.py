"""Extension -> category mapping, using the same groups as Synology Storage Analyzer."""

CATEGORIES = {
    "Videos": "mp4 mkv avi mov wmv flv m4v mpg mpeg ts m2ts mts webm vob 3gp ogv rmvb iso_video divx",
    "Pictures": "jpg jpeg png gif bmp tif tiff webp heic heif raw cr2 cr3 nef arw dng orf rw2 raf svg psd ico avif jxl",
    "Audio": "mp3 flac wav aac m4a ogg opus wma alac aiff aif ape mka mid midi",
    "Documents": "pdf doc docx xls xlsx ppt pptx odt ods odp rtf txt md csv tsv epub mobi azw3 pages numbers key log json xml yaml yml ini conf nfo srt sub ass vtt",
    "Disk Image files": "iso img vmdk vdi qcow2 vhd vhdx dmg raw_img vma zst_vma",
    "Zipped files": "zip rar 7z tar gz tgz bz2 xz zst lz4 lzma cab tbz2 txz",
    "Executable files": "exe msi bat cmd sh com dll so bin app apk deb rpm appimage jar ps1",
    "Web pages": "html htm php css js mjs asp aspx jsp",
    "Database files": "db sqlite sqlite3 mdb accdb sql frm ibd wal shm",
}

EXT_TO_CAT = {}
for _cat, _exts in CATEGORIES.items():
    for _e in _exts.split():
        EXT_TO_CAT[_e] = _cat

ORDER = list(CATEGORIES.keys()) + ["Other"]


def split_ext(name: str):
    """Return (ext, category) for a file name. Handles .vma.zst / .tar.gz style names."""
    low = name.lower()
    if low.startswith("ecryptfs_fnek_encrypted."):  # encrypted name: a dot in it is not an extension
        return "", "Other"
    dot = low.rfind(".")
    if dot <= 0 or dot == len(low) - 1:
        return "", "Other"
    ext = low[dot + 1:]
    if len(ext) > 10:
        return "", "Other"
    # Proxmox backups: vzdump-*.vma.zst / .tar.zst -> treat as disk images
    if ext in ("zst", "lzo", "gz") and (".vma." in low or low.startswith("vzdump-")):
        return "vma." + ext if ".vma." in low else ext, "Disk Image files"
    return ext, EXT_TO_CAT.get(ext, "Other")
