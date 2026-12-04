// SSH sends the key on stdin. Never include it in arguments or diagnostics.
"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");

async function configure() {
  let input = "";
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 1024) throw Error("Invalid input");
  }
  const key = input.trim();
  if (!/^sk-[A-Za-z0-9_-]{16,}$/.test(key)) throw Error("Expected an OpenAI API key");
  const file = path.resolve(__dirname, "../private/config.json");
  const config = JSON.parse((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, ""));
  config.apiKey = key;
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    await fs.writeFile(temp, JSON.stringify(config, null, 2), { flag: "wx" });
    await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }); }
  console.log("Key saved.");
  for (const action of ["/End", "/Run"]) {
    execFileSync("schtasks.exe", [action, "/TN", "NetflixSubtitleCache"], { stdio: "ignore" });
  }
}
configure().catch(() => { console.error("Configuration did not finish."); process.exitCode = 1; });
