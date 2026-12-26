# Storage Overview

The File System view displays physical disks and their associated partitions or
logical volumes. A logical volume spanning multiple disks appears under each
disk and identifies its shared backing disks.

The overview hides unmounted partitions smaller than 1 GiB. They remain
available in the API response. Disk models and filesystem types are omitted
from the cards.

## API

`GET /api/storage` returns `available`, `disks`, and `volumes`. Disk IDs
correspond to entries in each volume's `disk_ids`. Sizes are in bytes.
Mounted volume usage comes from `psutil.disk_usage`. Unmounted volumes retain
their block size and have null usage values. Filesystem capacity and available
space can differ from raw device sizes because of filesystem overhead and
reserved blocks. Duplicate mounts and virtual filesystems are excluded.

Linux requires `lsblk` with JSON and mountpoint support. Windows and systems
where inventory collection fails return `available: false` with a message.
The endpoint only reads device and mount information.

## Home server inventory

Read-only inspection on 2026-12-26 found the following configuration. Device
names can change after hardware changes or reboot.

| Disk | Model | Capacity (decimal) | Partition | Filesystem | Mount |
| --- | --- | --- | --- | --- | --- |
| sda (SSD) | TS240GSSD220S | 240 GB | sda1 | NTFS | Unmounted |
| sda | | | sda2 | ext4 | /srv |
| sda | | | sda3 | NTFS | Unmounted |
| sda | | | sda4 | ext4 | / |
| sdb (HDD) | ST1000DM010-2EP102 | 1 TB | sdb1 | ext4 | /data |

At inspection, `df -hT` reported 55% used on /, 1% on /srv, and 1% on
/data (rounded up). The latter had approximately 28 KiB used. The fstab
entries for /, /srv, and /data use UUIDs, and /srv and /data have
`nofail`. The swapfile is configured separately. Snap loop devices and
temporary filesystems are omitted from the overview.

When updating infrastructure documentation, record both SSD partitions
mounted at / and /srv, the two unmounted NTFS partitions, and the HDD mounted
at /data. Recheck current usage before recording capacity figures.

## Infrastructure documentation follow-up

The server's `/srv/apps/home-server-infra/HOME_SERVER_CONTEXT.md` section 2
correctly lists the three mounted filesystems. Its 2026-10-14 snapshot
reports / at 25G used (24%) and /srv at 32K used. The current inspection
reported / at 55G used (55%) and /srv at 995M used (1%). /data remains
approximately 28K used. These are time-dependent snapshots.

Add the physical disk models, media types and unmounted NTFS partitions from
the inventory above to section 2. Record the UUID-based fstab mount entries
and the `nofail` options for /srv and /data, plus the separate swapfile entry.
Add `GET /api/storage` and the File System Storage Overview to section 5
after deployment. The infrastructure repository was inspected read-only.
