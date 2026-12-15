import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { contributions, extract, fingerprint, rank, minimumScore } from "./photo-match.mjs";
import { initialFrame, cropFrame } from "./photo-frame.mjs";

describe("cropping the original drawing", () => {
	const image = initialFrame({ naturalWidth: 1000, naturalHeight: 500 });
	it.each([
		[0, 100, 100, 400, 300],
		[1, 200, 250, 600, 200],
		[2, 500, 100, 400, 300],
		[3, 200, 50, 600, 200],
	])("maps a backwards drag after %i quarter turns", (turn, x, y, w, h) => {
		expect(cropFrame({ ...image, turn }, [0.5, 0.8], [0.1, 0.2])).toEqual({
			turn,
			crop: { x, y, w, h },
		});
	});
	it("keeps the full-resolution offset when cropping twice", () => {
		const first = cropFrame(image, [0.1, 0.1], [0.9, 0.9]);
		expect(cropFrame({ ...first, turn: 1 }, [0.75, 0.6], [0.25, 0.2])).toEqual({
			turn: 1,
			crop: { x: 260, y: 150, w: 320, h: 200 },
		});
		expect(image.crop).toEqual({ x: 0, y: 0, w: 1000, h: 500 });
	});
	it("rejects accidental taps and strips too narrow for the matcher", () => {
		expect(cropFrame(image, [0.5, 0.5], [0.51, 0.51])).toBeNull();
		expect(cropFrame(image, [0, 0], [1, 0.15])).toBeNull();
	});
});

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
		// The camera rotated clockwise by 90°, so alignment rotates back by 270°.
		expect(best.angle).toBe(270);
		expect(best.query).toHaveLength(28 * 28);
		expect(contributions(best).reduce((sum, x) => sum + x, 0)).toBeCloseTo(best.score, 10);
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
