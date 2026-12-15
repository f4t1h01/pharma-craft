import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { extract, fingerprint, rank, minimumScore } from "./photo-match.mjs";

describe("on-device library search", () => {
	it("rejects blank frames and unsupported dimensions", () => {
		expect(() => extract(new Uint8Array(256 * 256).fill(255), 256, 256)).toThrow(/strokes/);
		expect(() => extract(new Uint8Array(256), 16, 16)).toThrow(/larger photo/);
	});

	it("keeps its first match across position, light gradient and quarter turns", () => {
		function drawing(offset, rotate, fork) {
			const gray = Uint8Array.from({ length: 256 * 256 }, (_, i) => 170 + (i % 256) / 4);
			for (let y = 0; y < 100; y++) {
				const x = 60 + offset + (fork ? Math.abs(y - 50) : Math.min(y, 50));
				for (let k = 0; k < 3; k++) {
					const i = rotate ? (x + k) * 256 + 205 - y : (y + 50) * 256 + x + k;
					gray[i] = 15;
				}
			}
			return extract(gray, 256, 256);
		}
		const templates = [true, false].map((fork) => ({
			id: fork,
			vector: fingerprint(drawing(0, false, fork)),
		}));
		const [best] = rank(drawing(46, true, true), templates);
		expect(best.id).toBe(true);
		expect(best.score).toBeGreaterThan(minimumScore);
	});

	it("has one fingerprint for every available library drawing", () => {
		const read = (file) =>
			JSON.parse(readFileSync(new URL("../../../" + file, import.meta.url), "utf8"));
		const index = read("dist/data/photo-index.json");
		const catalog = read("engine/catalog.json");
		expect(index.map((x) => x.id).sort()).toEqual(catalog.map((x) => x.id).sort());
		expect(index.every((x) => Buffer.from(x.data, "base64").length === 28 * 28)).toBe(true);
	});
});
