// Fails on hard-coded colours, arbitrary sizes and shadows inside src/ui (generated token files excluded).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const skip = new Set(["tokens.css", "tokens.values.ts", "tokens.json", "check.mjs", "build.mjs"]);
const rules = [
  [/#[0-9a-fA-F]{3,8}\b/, "hex colour"],
  [/\b(rgb|rgba|hsl|hsla)\(/, "rgb()/hsl() literal"],
  [/\[[^\]]*\d(px|rem|em|vh|vw|dvh)\]/, "arbitrary size [...px]"],
  [/shadow-\[/, "arbitrary shadow-["],
  [/\bz-\[/, "arbitrary z-["],
];
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx?|css)$/.test(name) && !skip.has(name) && !name.endsWith(".test.ts")) files.push(p);
  }
})(root);

let bad = 0;
for (const file of files) {
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    // styles.css may use px inside token declarations (--spacing, --blur, dvh utility): only flag hex/rgb there.
    for (const [re, label] of rules) {
      if (file.endsWith("styles.css") && label !== "hex colour" && label !== "rgb()/hsl() literal") continue;
      if (re.test(line)) { bad++; console.error(`${relative(root, file)}:${i + 1}: ${label}: ${line.trim()}`); }
    }
  });
}
if (bad) { console.error(`\n${bad} token violation(s).`); process.exit(1); }
console.log(`check:tokens ok (${files.length} files)`);
