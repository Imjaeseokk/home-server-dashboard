import json
import subprocess
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from app.main import storage
from app.storage import build_storage_inventory, get_storage


def node(name, kind, size=1000, fs=None, mounts=None, rota=None, children=None, **extra):
    result = {"name": name, "path": "/dev/" + name, "type": kind,
              "size": size, "fstype": fs, "mountpoints": mounts or [],
              "rota": rota, **extra}
    if children:
        result["children"] = children
    return result


def partition(device, mount, fs="ext4"):
    return SimpleNamespace(device=device, mountpoint=mount, fstype=fs)


class StorageTests(unittest.TestCase):
    def test_disk_hierarchy_usage_and_unmounted(self):
        devices = [
            node("sda", "disk", rota=False, model=" SSD ", children=[
                node("sda1", "part", fs="ntfs"),
                node("sda2", "part", fs="ext4", mounts=["/srv", "/alias"]),
            ]),
            node("sdb", "disk", rota=True, children=[
                node("sdb1", "part", fs="ext4", mounts=["/data"]),
            ]),
            node("loop0", "loop", fs="squashfs", mounts=["/snap/x"]),
        ]
        mounts = [partition("/dev/sda2", "/srv"), partition("/dev/sda2", "/alias"),
                  partition("/dev/sdb1", "/data"), partition("/dev/loop0", "/snap/x", "squashfs")]
        usage = lambda _: SimpleNamespace(total=900, used=300, free=550, percent=36.0)
        result = build_storage_inventory(devices, mounts, usage)
        self.assertEqual([d["media_type"] for d in result["disks"]], ["SSD", "HDD"])
        self.assertEqual(result["disks"][0]["model"], "SSD")
        volumes = result["volumes"]
        self.assertEqual(len(volumes), 3)
        self.assertFalse(volumes[0]["mounted"])
        self.assertEqual(volumes[0]["total_bytes"], 1000)
        self.assertIsNone(volumes[0]["used_bytes"])
        self.assertEqual(volumes[1]["mountpoint"], "/srv")
        self.assertEqual(volumes[1]["used_bytes"], 300)
        self.assertEqual(volumes[2]["media_type"], "HDD")

    def test_shared_logical_volume_and_container_filtering(self):
        logical = node("dm-0", "lvm", fs="ext4", mounts=["/pool"], **{"maj:min": "253:0"})
        devices = [
            node("sda", "disk", rota=False, children=[
                node("sda1", "part", fs="LVM2_member", children=[logical])]),
            node("sdb", "disk", rota=True, children=[
                node("sdb1", "part", fs="LVM2_member", children=[logical])]),
            node("zram0", "disk", fs="swap"),
        ]
        result = build_storage_inventory(devices, [partition("/dev/dm-0", "/pool")],
                                       lambda _: SimpleNamespace(total=10, used=1, free=9, percent=10))
        self.assertEqual(len(result["disks"]), 2)
        self.assertEqual(len(result["volumes"]), 1)
        self.assertEqual(result["volumes"][0]["disk_ids"], ["sda", "sdb"])
        self.assertEqual(result["volumes"][0]["media_type"], "Mixed")

    def test_usage_error_preserves_volume(self):
        devices = [node("sda", "disk", fs="ext4", mounts=["/"], rota=None)]
        def denied(_):
            raise PermissionError()
        result = build_storage_inventory(devices, [partition("/dev/sda", "/")], denied)
        self.assertTrue(result["volumes"][0]["mounted"])
        self.assertIsNone(result["volumes"][0]["usage_percent"])
        self.assertEqual(result["disks"][0]["media_type"], "Unknown")

    def test_overmounted_device_is_not_counted_as_mounted(self):
        devices = [node("sda", "disk", children=[
            node("sda1", "part", fs="ext4", mounts=["/pool"])])]
        result = build_storage_inventory(devices, [partition("/dev/sdb1", "/pool")],
                                         lambda _: self.fail("Wrong device used"))
        self.assertFalse(result["volumes"][0]["mounted"])

    @patch("app.storage.platform.system", return_value="Windows")
    @patch("app.storage.subprocess.run")
    def test_windows_never_invokes_lsblk(self, run, _system):
        self.assertFalse(storage()["available"])
        run.assert_not_called()

    @patch("app.storage.platform.system", return_value="Linux")
    @patch("app.storage.subprocess.run", side_effect=subprocess.TimeoutExpired("lsblk", 5))
    def test_failure_is_graceful(self, _run, _system):
        self.assertFalse(get_storage()["available"])

    @patch("app.storage.platform.system", return_value="Linux")
    @patch("app.storage.psutil.disk_partitions", return_value=[])
    @patch("app.storage.subprocess.run")
    def test_endpoint_with_lsblk_json(self, run, _parts, _system):
        run.return_value = SimpleNamespace(stdout=json.dumps({"blockdevices": [node("sda", "disk", rota=False)]}))
        self.assertTrue(storage()["available"])
        self.assertEqual(storage()["disks"][0]["name"], "sda")


if __name__ == "__main__":
    unittest.main()
