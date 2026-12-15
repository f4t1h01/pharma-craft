import { createInterface } from "node:readline";
import { readFileSync, writeFileSync } from "node:fs";
import {
	extract,
	fingerprint,
	rank,
	softLimit,
	minimumScore,
} from "../../apps/web/src/photo-match.mjs";
const path = new URL("../../dist/data/photo-index.json", import.meta.url);
const evaluate = process.argv.includes("--evaluate");
const templates = evaluate
	? JSON.parse(readFileSync(path)).map(({ id, data }) => ({
			id,
			vector: Buffer.from(data, "base64"),
		}))
	: [];
const stats = {};
for await (const line of createInterface({ input: process.stdin })) {
	const [id, condition, w, h, hex] = JSON.parse(line);
	const gray = Buffer.from(hex, "hex");
	if (!evaluate) {
		templates.push({
			id,
			data: Buffer.from(fingerprint(extract(gray, w, h))).toString("base64"),
		});
		continue;
	}
	const row = (stats[condition] ??= {
		known: 0,
		first: 0,
		wrongFirst: 0,
		unknown: 0,
		falseHits: 0,
		soft: 0,
	});
	row[id ? "known" : "unknown"]++;
	let drawing;
	try {
		drawing = extract(gray, w, h);
	} catch {
		continue;
	}
	const matches = rank(drawing, templates);
	if (id && drawing.sharpness < softLimit) row.soft++;
	if (matches[0].score < minimumScore) continue;
	if (!id) row.falseHits++;
	else {
		if (matches[0].id === id) row.first++;
		else row.wrongFirst++;
	}
}
if (evaluate) console.table(stats);
else writeFileSync(path, JSON.stringify(templates) + "\n");
