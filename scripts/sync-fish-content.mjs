// Sync single source content/fish-content.json -> public/chat/fish-content.json (frontend fetch copy)
// Usage: node scripts/sync-fish-content.mjs [--check]
import { readFileSync, writeFileSync } from "node:fs";
const src = new URL("../content/fish-content.json", import.meta.url);
const dst = new URL("../public/chat/fish-content.json", import.meta.url);
const data = readFileSync(src, "utf8");
JSON.parse(data); // validate
if (process.argv.includes("--check")) {
  let cur = "";
  try { cur = readFileSync(dst, "utf8"); } catch {}
  if (cur !== data) { console.error("fish-content out of sync: run node scripts/sync-fish-content.mjs"); process.exit(1); }
  console.log("fish-content in sync");
} else {
  writeFileSync(dst, data);
  console.log("synced content/fish-content.json -> public/chat/fish-content.json");
}
