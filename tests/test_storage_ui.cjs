const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const container = { innerHTML: "", textContent: "" };
const context = vm.createContext({
  document: {
    addEventListener() {},
    getElementById() { return container; },
  },
  setInterval() {},
  fetch() { return new Promise(() => {}); },
  console,
});
const source = fs.readFileSync(path.join(__dirname, "../static/app.js"), "utf8");
vm.runInContext(source, context);

async function testStorageRendering() {
  const disks = [
    { id: "8:0", name: "sda", model: "Example SSD model", media_type: "SSD", size_bytes: 1024 },
    { id: "8:16", name: "sdb", model: "Example HDD model", media_type: "HDD", size_bytes: 2048 },
  ];
  const volumes = [
    { name: "<pool>", device: "/dev/dm-0", type: "lvm", filesystem: "ext4",
      disk_ids: ["8:0", "8:16"], media_type: "Mixed", mountpoint: "/pool",
      total_bytes: 1024, used_bytes: 950, available_bytes: 74, usage_percent: 93 },
    { name: "sda1", device: "/dev/sda1", type: "part", filesystem: "ntfs",
      disk_ids: ["8:0"], media_type: "SSD", mountpoint: null,
      total_bytes: 2 * 1024 ** 3, used_bytes: null, available_bytes: null, usage_percent: null },
    { name: "tiny", device: "/dev/tiny", type: "part", filesystem: "ntfs",
      disk_ids: ["8:0"], mounted: false, mountpoint: null,
      total_bytes: 512 * 1024 ** 2, used_bytes: null, available_bytes: null, usage_percent: null },
  ];
  context.fetch = async () => ({ ok: true, json: async () => ({ available: true, disks, volumes }) });
  await context.loadStorage();
  assert.match(container.innerHTML, /&lt;pool&gt;/);
  assert.match(container.innerHTML, /Shared across · sda, sdb/);
  assert.match(container.innerHTML, /progress-bar danger/);
  assert.match(container.innerHTML, /Unmounted/);
  assert.match(container.innerHTML, /Usage unavailable/);
  assert.doesNotMatch(container.innerHTML, /Example SSD model|Example HDD model|Partition|ext4|ntfs|\/dev\/tiny/);
  assert.match(container.innerHTML, /\/dev\/sda1/);
  context.fetch = async () => ({ ok: true, json: async () => ({ available: false, message: "Linux required" }) });
  await context.loadStorage();
  assert.equal(container.textContent, "Linux required");
}

testStorageRendering().then(() => console.log("Storage UI checks passed")).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
