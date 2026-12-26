"""Read-only Linux block-device inventory and filesystem usage."""

import json
import os
import platform
import re
import subprocess

import psutil


LSBLK_COMMAND = [
    "lsblk", "--json", "--bytes", "--output",
    "NAME,PATH,MAJ:MIN,SIZE,TYPE,FSTYPE,MOUNTPOINTS,ROTA,MODEL,LABEL",
]
VIRTUAL_FILESYSTEMS = {
    "autofs", "bpf", "cgroup", "cgroup2", "debugfs", "devpts", "devtmpfs",
    "efivarfs", "fusectl", "hugetlbfs", "mqueue", "nsfs", "overlay",
    "proc", "pstore", "ramfs", "securityfs", "squashfs", "sysfs",
    "tmpfs", "tracefs",
}
CONTAINER_FILESYSTEMS = {"crypto_luks", "lvm2_member", "linux_raid_member", "swap"}


def _media_type(rota):
    if rota in (True, 1, "1"):
        return "HDD"
    if rota in (False, 0, "0"):
        return "SSD"
    return "Unknown"


def _size(value):
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return None


def _mountpoints(node):
    points = node.get("mountpoints") or []
    if isinstance(points, str):
        points = [points]
    return [point for point in points if isinstance(point, str) and point.startswith("/")]


def build_storage_inventory(blockdevices, partitions, usage):
    """Build a disk/volume graph. `usage` is injected for deterministic tests."""
    disks = {}
    nodes = {}

    def visit(node, parents):
        kind = node.get("type")
        name = node.get("name")
        if not name or kind == "loop" or re.fullmatch(r"(?:z?ram)\d+", name):
            return
        identity = node.get("maj:min") or name
        if kind == "disk":
            disks[identity] = {
                "id": identity, "name": name,
                "device": node.get("path") or "/dev/" + name,
                "model": (node.get("model") or "").strip() or None,
                "media_type": _media_type(node.get("rota")),
                "size_bytes": _size(node.get("size")),
            }
            parents = {identity}
        children = node.get("children") or []
        entry = nodes.setdefault(identity, {"node": node, "parents": set()})
        entry["parents"].update(parents)
        for child in children:
            visit(child, parents)

    for node in blockdevices:
        visit(node, set())

    # Only use mounts represented by the block tree and visible to this process.
    mounts = {part.mountpoint: part for part in partitions
              if part.fstype and part.fstype.lower() not in VIRTUAL_FILESYSTEMS}
    volumes = []
    for identity, entry in nodes.items():
        node = entry["node"]
        fs = (node.get("fstype") or "").lower()
        if not entry["parents"] or fs in VIRTUAL_FILESYSTEMS or fs in CONTAINER_FILESYSTEMS:
            continue
        if not fs and (node.get("type") == "disk" or node.get("children")):
            continue
        if node.get("children") and not fs:
            continue
        if node.get("type") == "disk" and not fs:
            continue
        points = sorted(set(_mountpoints(node)), key=lambda p: (len(p), p))
        device = node.get("path") or "/dev/" + node["name"]
        mount = next((p for p in points if p in mounts and
                      mounts[p].fstype.lower() == fs and
                      os.path.realpath(mounts[p].device) == os.path.realpath(device)), None)
        total = _size(node.get("size"))
        used = available = percent = None
        if mount:
            try:
                stats = usage(mount)
                total, used, available, percent = stats.total, stats.used, stats.free, stats.percent
            except (OSError, psutil.Error):
                pass
        parent_ids = sorted(entry["parents"])
        media = {disks[key]["media_type"] for key in parent_ids if key in disks}
        volumes.append({
            "id": identity,
            "name": node.get("label") or mount or node["name"],
            "device": device,
            "type": node.get("type"),
            "filesystem": fs or None,
            "disk_ids": parent_ids,
            "media_type": next(iter(media)) if len(media) == 1 else "Mixed" if media else "Unknown",
            "mountpoint": mount, "mounted": bool(mount),
            "total_bytes": total, "used_bytes": used,
            "available_bytes": available, "usage_percent": percent,
        })
    return {"available": True, "disks": list(disks.values()), "volumes": volumes}


def get_storage():
    if platform.system() != "Linux":
        return {"available": False, "message": "Storage inventory requires Linux.", "disks": [], "volumes": []}
    try:
        result = subprocess.run(LSBLK_COMMAND, capture_output=True, text=True,
                                check=True, timeout=5)
        devices = json.loads(result.stdout)["blockdevices"]
        partitions = psutil.disk_partitions(all=True)
        return build_storage_inventory(devices, partitions, psutil.disk_usage)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, psutil.Error):
        return {"available": False, "message": "Storage inventory is unavailable.", "disks": [], "volumes": []}
