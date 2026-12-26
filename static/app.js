const REFRESH_INTERVAL_MS = 5000;

const CPU_MA_WINDOW = 5;
const cpuHistory = [];
let lastServicesSnapshot = null;

document.addEventListener(
    "DOMContentLoaded",
    () => {
        initSidebarNavigation();
        loadFileRoots();
    }
);

function initSidebarNavigation() {
  const buttons = document.querySelectorAll(".sidebar-button");
  const views = document.querySelectorAll(".dashboard-view");

  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      const targetView = button.dataset.view;

      buttons.forEach((item) => {
        item.classList.toggle(
          "active",
          item === button
        );
      });

      views.forEach((view) => {
        view.classList.toggle(
          "active",
          view.dataset.view === targetView
        );
      });

      document.querySelector(".dashboard-scroll").scrollTop = 0;
      if (targetView === "filesystem") loadStorage();
    });
  });
}

let storageLoading = false;
const SMALL_UNMOUNTED_VOLUME_BYTES = 1024 ** 3;

function isVisibleStorageVolume(volume) {
  return volume.mounted || volume.mountpoint != null || volume.type !== "part" ||
    volume.total_bytes == null || volume.total_bytes >= SMALL_UNMOUNTED_VOLUME_BYTES;
}

function formatStorageBytes(bytes) {
  if (bytes == null) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

async function loadStorage() {
  if (storageLoading) return;
  const container = document.getElementById("storageContent");
  if (!container) return;
  storageLoading = true;
  try {
    const response = await fetch("/api/storage");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!data.available) {
      container.textContent = data.message || "Storage inventory unavailable.";
      return;
    }
    if (!data.disks.length) {
      container.textContent = "No physical disks found.";
      return;
    }
    container.innerHTML = data.disks.map(disk => {
      const volumes = data.volumes.filter(volume =>
        volume.disk_ids.includes(disk.id) && isVisibleStorageVolume(volume));
      return `<div class="storage-disk">
        <div class="storage-disk-heading">
          <strong>${escapeHtml(disk.name)} · ${escapeHtml(disk.media_type)}</strong>
          <span>${formatStorageBytes(disk.size_bytes)}</span>
        </div>
        <div class="storage-volumes">${volumes.length
          ? volumes.map(volume => renderStorageVolume(volume, data.disks)).join("")
          : '<span class="storage-caption">No volumes detected</span>'}</div>
      </div>`;
    }).join("");
  } catch (error) {
    container.textContent = "Failed to load storage inventory.";
  } finally {
    storageLoading = false;
  }
}

function renderStorageVolume(volume, disks) {
  const percent = volume.usage_percent == null ? null : Math.min(100, Math.max(0, Number(volume.usage_percent)));
  const state = percent >= 90 ? "danger" : percent >= 75 ? "warning" : "";
  const shared = volume.disk_ids.length > 1
    ? disks.filter(disk => volume.disk_ids.includes(disk.id)).map(disk => disk.name).join(", ")
    : "";
  return `<article class="storage-volume surface-item">
    <div class="storage-volume-title"><strong>${escapeHtml(volume.name)}</strong>
      <span class="storage-badge">${escapeHtml(volume.media_type)}</span></div>
    <div class="storage-caption">${escapeHtml(volume.device)}</div>
    ${shared ? `<div class="storage-caption">Shared across · ${escapeHtml(shared)}</div>` : ""}
    <div class="storage-caption">Mount point · ${escapeHtml(volume.mountpoint || "Unmounted")}</div>
    <dl class="storage-amounts">
      <div><dt>Total</dt><dd>${formatStorageBytes(volume.total_bytes)}</dd></div>
      <div><dt>Used</dt><dd>${formatStorageBytes(volume.used_bytes)}</dd></div>
      <div><dt>Available</dt><dd>${formatStorageBytes(volume.available_bytes)}</dd></div>
    </dl>
    ${percent == null ? '<div class="storage-caption">Usage unavailable</div>' :
      `<div class="storage-caption">${percent.toFixed(1)}% used</div>
      <div class="progress-track" role="progressbar" aria-label="Volume usage" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}">
        <div class="progress-bar ${state}" style="width:${percent}%"></div>
      </div>`}
  </article>`;
}

setInterval(() => {
  if (document.querySelector('.dashboard-view.active[data-view="filesystem"]')) loadStorage();
}, 30000);

async function fetchSystemMetrics() {
  const response = await fetch("/api/system");

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.json();
}

function setProgress(id, value) {
  const element = document.getElementById(id);

  const safeValue = Math.min(Math.max(value, 0), 100);

  element.style.width = `${safeValue}%`;

  element.classList.remove("warning", "danger");

  if (safeValue >= 90) {
    element.classList.add("danger");
  } else if (safeValue >= 75) {
    element.classList.add("warning");
  }
}

function updateSystemInfo(data) {
  document.getElementById("hostname").textContent = data.system.hostname;

  document.getElementById("system-info").textContent =
    `${data.system.os} · ${data.system.architecture}`;
}

function updateCpu(cpu) {
  const smoothedCpu = getCpuMovingAverage(cpu.usage_percent);

  const displayValue = smoothedCpu.toFixed(1);

  document.getElementById("cpu-value").textContent = `${displayValue}%`;

  document.getElementById("cpu-detail").textContent =
    `${cpu.physical_cores} physical · ${cpu.logical_cores} logical cores`;

  setProgress("cpu-progress", smoothedCpu);

  return smoothedCpu;
}
function updateMemory(memory) {
  document.getElementById("memory-value").textContent =
    `${memory.usage_percent}%`;

  document.getElementById("memory-detail").textContent =
    `${memory.used_gb} / ${memory.total_gb} GB`;

  setProgress("memory-progress", memory.usage_percent);
}

function updateDisk(disk) {
  document.getElementById("disk-value").textContent = `${disk.usage_percent}%`;

  document.getElementById("disk-detail").textContent =
    `${disk.used_gb} / ${disk.total_gb} GB`;

  setProgress("disk-progress", disk.usage_percent);
}

function updateUptime(uptime) {
  document.getElementById("uptime-value").textContent = uptime.formatted;
}

function updateGpu(gpu) {
  const container = document.getElementById("gpu-content");

  if (!gpu.available) {
    container.innerHTML = `
            <div class="gpu-empty">
                ${gpu.message}
            </div>
        `;

    return;
  }

  container.innerHTML = `
        <div class="gpu-name">
            ${gpu.name}
        </div>

        <div class="gpu-stats">
            <span>
                Usage ${gpu.usage_percent}%
            </span>

            <span>
                VRAM ${gpu.memory_used_mb}
                / ${gpu.memory_total_mb} MB
            </span>

            <span>
                ${gpu.temperature_c}°C
            </span>
        </div>
    `;
}

function updateHealthItem(id, value) {
  const displayValue = Number(value.toFixed(1));

  const element = document.getElementById(id);

  const label = element.querySelector("span:last-child");

  element.classList.remove("warning", "danger");

  if (displayValue >= 90) {
    element.classList.add("danger");

    label.textContent = `Critical · ${displayValue}%`;
  } else if (displayValue >= 75) {
    element.classList.add("warning");

    label.textContent = `Watch · ${displayValue}%`;
  } else {
    label.textContent = `Normal · ${displayValue}%`;
  }
}

function updateHealth(data, smoothedCpu) {
  updateHealthItem("health-cpu", smoothedCpu);

  updateHealthItem("health-memory", data.memory.usage_percent);

  updateHealthItem("health-disk", data.disk.usage_percent);
}

function updateTimestamp() {
  const now = new Date();

  document.getElementById("last-updated").textContent =
    `Last updated ${now.toLocaleTimeString()}`;
}

async function refreshDashboard() {
  try {
    const [data, serviceData] = await Promise.all([
      fetchSystemMetrics(),
      fetchServices(),
    ]);

    updateSystemInfo(data);
    const smoothedCpu = updateCpu(data.cpu);

    updateMemory(data.memory);
    updateDisk(data.disk);
    updateUptime(data.uptime);
    updateGpu(data.gpu);
    updateServices(serviceData);

    updateHealth(data, smoothedCpu);
    updateTimestamp();
  } catch (error) {
    console.error("Dashboard refresh failed:", error);
  }
}

refreshDashboard();

setInterval(refreshDashboard, REFRESH_INTERVAL_MS);

function getCpuMovingAverage(currentValue) {
  cpuHistory.push(currentValue);

  if (cpuHistory.length > CPU_MA_WINDOW) {
    cpuHistory.shift();
  }

  const sum = cpuHistory.reduce((acc, value) => acc + value, 0);

  return sum / cpuHistory.length;
}

async function fetchServices() {
  const response = await fetch("/api/services");

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.json();
}

function updateServices(data) {
  const services = data.services;

  const container = document.getElementById("service-list");
  const snapshot = JSON.stringify(services);

  if (snapshot === lastServicesSnapshot) {
    return;
  }

  const scrollViewport = document.querySelector(".dashboard-scroll");
  const scrollTop = scrollViewport.scrollTop;

  document.getElementById("service-count").textContent =
    `${services.length} listening`;

  if (services.length === 0) {
    container.innerHTML = `
            <div class="service-empty">
                No listening services detected.
            </div>
        `;

    scrollViewport.scrollTop = scrollTop;
    lastServicesSnapshot = snapshot;
    return;
  }

  container.innerHTML = services
    .map(
      (service) => `

            <div class="service-row surface-item">

                <div class="service-name">
                    ${service.name}
                </div>

                <div class="service-process">
                    ${service.process}
                </div>

                <div>
                    <span class="service-port">
                        :${service.port}
                    </span>
                </div>

                <div class="service-pid">
                    PID ${service.pid ?? "-"}
                </div>

            </div>

        `,
    )
    .join("");

  // WebKit can reset an ancestor's scroll when its descendants are replaced.
  scrollViewport.scrollTop = scrollTop;
  lastServicesSnapshot = snapshot;
}


const fileTreeEl = document.getElementById("filesystemTree");
const fileDetailEl = document.getElementById("filesystemDetail");


async function loadFileRoots() {
    try {
        const response = await fetch("/api/files/roots");

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();

        fileTreeEl.innerHTML = "";

        for (const root of data.roots) {
            renderRootNode(root);
        }

    } catch (error) {
        console.error("Failed to load file roots:", error);

        fileTreeEl.innerHTML = `
            <div class="tree-error">
                Failed to load filesystem roots
            </div>
        `;
    }
}

function renderRootNode(root) {
    const node = document.createElement("div");
    node.className = "tree-node";

    const row = document.createElement("div");
    row.className = "tree-node-row";

    const toggle = document.createElement("span");
    toggle.className = "tree-toggle";

    const toggleIcon = document.createElement("img");
    toggleIcon.className = "tree-toggle-icon";
    toggleIcon.alt = "";

    const icon = document.createElement("img");
    icon.className = "tree-icon";
    icon.alt = "";
    icon.src = "/static/icons/folder.svg";

    const name = document.createElement("span");
    name.className = "tree-name";
    name.textContent = root.name;

    if (root.available) {
        toggleIcon.src = "/static/icons/keyboard_arrow_right_24dp_1F1F1F_FILL0_wght400_GRAD0_opsz24.svg";
        toggle.appendChild(toggleIcon);
    }

    row.append(toggle, icon, name);

    const children = document.createElement("div");
    children.className = "tree-children";
    children.hidden = true;

    node.append(row, children);
    fileTreeEl.appendChild(node);

    if (!root.available) {
        row.style.opacity = "0.4";
        return;
    }

    let loaded = false;

    row.addEventListener("click", async () => {
        showFileDetail({
            name: root.name,
            type: "directory",
            path: root.path,
            size: null,
            modified: null,
        });

        const willOpen = children.hidden;

        if (willOpen && !loaded) {
            const success = await loadDirectory(
                root.id,
                "",
                children
            );

            loaded = success;
        }

        children.hidden = !willOpen;

        toggleIcon.src = willOpen
            ? "/static/icons/keyboard_arrow_down_24dp_1F1F1F_FILL0_wght400_GRAD0_opsz24.svg"
            : "/static/icons/keyboard_arrow_right_24dp_1F1F1F_FILL0_wght400_GRAD0_opsz24.svg";

        icon.src = willOpen
            ? "/static/icons/folder-open.svg"
            : "/static/icons/folder.svg";
    });
}

async function loadDirectory(
    rootId,
    subpath,
    container
) {
    container.innerHTML = `
        <div class="tree-loading">
            Loading...
        </div>
    `;

    try {
        const params = new URLSearchParams({
            root: rootId,
            subpath: subpath,
        });

        const response = await fetch(
            `/api/files?${params.toString()}`
        );

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();

        container.innerHTML = "";

        if (data.items.length === 0) {
            container.innerHTML = `
                <div class="tree-empty">
                    Empty directory
                </div>
            `;

            return true;
        }

        for (const item of data.items) {
            renderFileNode(
                rootId,
                data.path,
                item,
                container
            );
        }

        return true;

    } catch (error) {
        console.error(
            "Failed to load directory:",
            error
        );

        container.innerHTML = `
            <div class="tree-error">
                Unable to read directory
            </div>
        `;

        return false;
    }
}

function renderFileNode(
    rootId,
    parentPath,
    item,
    container
) {
    const node = document.createElement("div");
    node.className = "tree-node";

    const row = document.createElement("div");
    row.className = "tree-node-row";

    const toggle = document.createElement("span");
    toggle.className = "tree-toggle";

    const toggleIcon = document.createElement("img");
    toggleIcon.className = "tree-toggle-icon";
    toggleIcon.alt = "";

    const icon = document.createElement("img");
    icon.className = "tree-icon";
    icon.alt = "";
    icon.src = getFileIcon(item, false);

    const name = document.createElement("span");
    name.className = "tree-name";
    name.textContent = item.name;

    const isDirectory =
        item.type === "directory";

    // 초기 상태
    if (isDirectory) {
        toggleIcon.src = "/static/icons/keyboard_arrow_right_24dp_1F1F1F_FILL0_wght400_GRAD0_opsz24.svg";
        toggle.appendChild(toggleIcon);
    }

    row.append(toggle, icon, name);

    const children = document.createElement("div");
    children.className = "tree-children";
    children.hidden = true;

    node.append(row, children);
    container.appendChild(node);

    let loaded = false;

    row.addEventListener("click", async (event) => {
        event.stopPropagation();

        const fullPath =
            `${parentPath}/${item.name}`;

        showFileDetail({
            ...item,
            path: fullPath,
        });

        if (!isDirectory) {
            return;
        }

        const willOpen = children.hidden;

        if (willOpen && !loaded) {
            const success = await loadDirectory(
                rootId,
                item.subpath,
                children
            );

            loaded = success;
        }

        children.hidden = !willOpen;

        toggleIcon.src = willOpen
            ? "/static/icons/keyboard_arrow_down_24dp_1F1F1F_FILL0_wght400_GRAD0_opsz24.svg"
            : "/static/icons/keyboard_arrow_right_24dp_1F1F1F_FILL0_wght400_GRAD0_opsz24.svg";

        icon.src = getFileIcon(item, willOpen);
    });
}

function showFileDetail(item) {
    fileDetailEl.innerHTML = `
        <div class="file-detail-title">
            ${escapeHtml(item.name)}
        </div>

        <div class="file-detail-row">
            <div class="file-detail-label">Type</div>
            <div class="file-detail-value">
                ${escapeHtml(item.type)}
            </div>
        </div>

        <div class="file-detail-row">
            <div class="file-detail-label">Path</div>
            <div class="file-detail-value file-detail-code">
                ${escapeHtml(item.path)}
            </div>
        </div>

        <div class="file-detail-row">
            <div class="file-detail-label">Size</div>
            <div class="file-detail-value file-detail-code">
                ${formatFileSize(item.size)}
            </div>
        </div>

        <div class="file-detail-row">
            <div class="file-detail-label">Modified</div>
            <div class="file-detail-value file-detail-code">
                ${formatModified(item.modified)}
            </div>
        </div>
    `;
}

function formatFileSize(bytes) {
    if (bytes === null || bytes === undefined) {
        return "—";
    }

    const units = ["B", "KB", "MB", "GB", "TB"];

    let value = bytes;
    let unitIndex = 0;

    while (
        value >= 1024 &&
        unitIndex < units.length - 1
    ) {
        value /= 1024;
        unitIndex++;
    }

    return `${value.toFixed(
        unitIndex === 0 ? 0 : 1
    )} ${units[unitIndex]}`;
}


function formatModified(value) {
    if (!value) {
        return "—";
    }

    const date = new Date(value);

    return date.toLocaleString();
}


function escapeHtml(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}





// File Tree Icon Helper
function getFileIcon(item, isOpen = false) {
    const name = item.name;
    const lower = name.toLowerCase();

    // -----------------------------
    // 1. Directory name mapping
    // -----------------------------
    if (item.type === "directory") {
        const folderIcons = {
            ".github": "folder-github",
            ".vscode": "folder-vscode",
            "app": "folder-src",
            "src": "folder-src",
            "static": "folder-public",
            "public": "folder-public",
            "docs": "folder-docs",
            "doc": "folder-docs",
            "tests": "folder-test",
            "test": "folder-test",
            "images": "folder-images",
            "image": "folder-images",
            "assets": "folder-images",
            "data": "folder-database",
            "database": "folder-database",
            "db": "folder-database",
            "node_modules": "folder-node",
            "venv": "folder-python",
            ".venv": "folder-python",
            "__pycache__": "folder-python",
            "config": "folder-config",
            "configs": "folder-config",
            "scripts": "folder-scripts",
            "logs": "folder-log",
            "log": "folder-log",
            "backup": "folder-backup",
            "backups": "folder-backup",
        };

        const base = folderIcons[lower];

        if (base) {
            const openCandidate = `/static/icons/${base}-open.svg`;

            if (isOpen) {
                return openCandidate;
            }

            return `/static/icons/${base}.svg`;
        }

        return isOpen
            ? "/static/icons/folder-open.svg"
            : "/static/icons/folder.svg";
    }

    // -----------------------------
    // 2. Exact filename mapping
    // -----------------------------
    const exactFileIcons = {
        "dockerfile": "docker",
        ".gitignore": "git",
        ".gitattributes": "git",
        ".gitmodules": "git",
        "requirements.txt": "python",
        "package.json": "nodejs",
        "package-lock.json": "nodejs",
        "pyproject.toml": "python",
        "readme.md": "readme",
        "license": "license",
        "license.md": "license",
        "makefile": "makefile",
    };

    if (exactFileIcons[lower]) {
        return `/static/icons/${exactFileIcons[lower]}.svg`;
    }

    // -----------------------------
    // 3. Extension mapping
    // -----------------------------
    const extensionIcons = {
        "py": "python",
        "js": "javascript",
        "mjs": "javascript",
        "cjs": "javascript",
        "ts": "typescript",
        "tsx": "react_ts",
        "jsx": "react",
        "html": "html",
        "htm": "html",
        "css": "css",
        "scss": "sass",
        "sass": "sass",
        "json": "json",
        "yaml": "yaml",
        "yml": "yaml",
        "md": "markdown",
        "txt": "document",
        "log": "log",
        "xml": "xml",
        "csv": "table",
        "sql": "database",
        "sh": "console",
        "bash": "console",
        "ps1": "powershell",
        "bat": "console",
        "cmd": "console",
        "ini": "settings",
        "toml": "settings",
        "env": "tune",
        "png": "image",
        "jpg": "image",
        "jpeg": "image",
        "gif": "image",
        "svg": "svg",
        "webp": "image",
        "pdf": "pdf",
        "zip": "zip",
        "tar": "zip",
        "gz": "zip",
        "7z": "zip",
        "db": "database",
        "sqlite": "database",
        "sqlite3": "database",
    };

    const extension = lower.includes(".")
        ? lower.split(".").pop()
        : "";

    const iconName = extensionIcons[extension];

    if (iconName) {
        return `/static/icons/${iconName}.svg`;
    }

    // -----------------------------
    // 4. Fallback
    // -----------------------------
    return "/static/icons/file.svg";
}

