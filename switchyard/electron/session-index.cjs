// Read-only accelerator. The caller still owns all recovery and writes.
const fs = require("node:fs");
const path = require("node:path");
const {execFile} = require("node:child_process");
const run = require("node:util").promisify(execFile);
const binary = process.resourcesPath && __dirname.includes("app.asar/")
  ? path.join(process.resourcesPath, "switchyard-index")
  : path.resolve(__dirname, "../rust/session-index/target/release/switchyard-index");

async function scan(dir, files, executable=binary) {
  if (files.length < 12 || !fs.existsSync(executable)) return new Map();
  try {
    const {stdout} = await run(executable, [], {
      cwd:dir, env:{LANG:"C"}, timeout:15000, maxBuffer:8*1024*1024,
      windowsHide:true,
    });
    const result = new Map();
    for (const line of stdout.split("\n")) {
      if (!line) continue;
      const row = JSON.parse(line);
      if (!row || typeof row.id !== "string" || !["idle","stopped","error"].includes(row.state)) continue;
      result.set(row.id, row);
    }
    return result;
  } catch {
    return new Map();
  }
}
module.exports = {scan,binary};
