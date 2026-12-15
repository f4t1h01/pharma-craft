// Fixed-size visual fingerprints. A match identifies a similar drawing, never a chemical graph.
const SIDE = 28;
export const softLimit = 0.8;
export const minimumScore = 0.9;

export function extract(gray, w, h) {
	if (Math.min(w, h) < 64 || Math.max(w, h) > 768 || gray.length !== w * h)
		throw new Error("Frame one drawing more closely and use a larger photo.");
	const stride = w + 1;
	const sum = new Uint32Array(stride * (h + 1));
	for (let y = 0; y < h; y++) {
		let row = 0;
		for (let x = 0; x < w; x++) {
			row += gray[y * w + x];
			sum[(y + 1) * stride + x + 1] = row + sum[y * stride + x + 1];
		}
	}
	// Local contrast suppresses broad shadows. Only keep dark strokes surrounded by
	// brighter paper, to avoid matching the edge of the sheet against a chemical bond.
	const radius = Math.max(5, Math.round(Math.min(w, h) / 42));
	const ink = new Uint8Array(gray.length);
	const xs = new Uint32Array(w),
		ys = new Uint32Array(h);
	let total = 0,
		energy = 0,
		gradient = 0;
	for (let y = radius; y < h - radius; y++) {
		for (let x = radius; x < w - radius; x++) {
			const i = y * w + x,
				a = (y - radius) * stride + x - radius,
				b = (y + radius) * stride + x - radius;
			const mean =
				(sum[b + 2 * radius] - sum[b] - sum[a + 2 * radius] + sum[a]) / (4 * radius * radius);
			const contrast = mean - gray[i];
			if (contrast < 19 || mean < 70) continue;
			const d = radius - 1;
			const across = Math.max(
				Math.min(gray[i - d], gray[i + d]),
				Math.min(gray[i - d * w], gray[i + d * w]),
				Math.min(gray[i - d * w - d], gray[i + d * w + d]),
				Math.min(gray[i - d * w + d], gray[i + d * w - d]),
			);
			if (across - gray[i] < contrast * 0.65) continue;
			const v = Math.min(255, Math.round((contrast - 18) * 1.5));
			ink[i] = v;
			xs[x] += v;
			ys[y] += v;
			total += v;
			energy += contrast ** 2;
			gradient += (gray[i - 1] - gray[i + 1]) ** 2 + (gray[i - w] - gray[i + w]) ** 2;
		}
	}
	function bound(hist, step) {
		let left = total * 0.009,
			k = step > 0 ? 0 : hist.length - 1;
		while (left > hist[k]) {
			left -= hist[k];
			k += step;
		}
		return k;
	}
	if (total < 3000) throw new Error("No clear strokes found. Use dark lines on light paper.");
	const x0 = bound(xs, 1),
		x1 = bound(xs, -1),
		y0 = bound(ys, 1),
		y1 = bound(ys, -1);
	const size = Math.max(x1 - x0, y1 - y0);
	if (size < 24 || total > 255 * w * h * 0.18)
		throw new Error("Crop to a single structure on plain paper and try again.");
	const scale = (SIDE - 5) / size;
	const points = [];
	const padding = Math.round(size * 0.07);
	for (let y = Math.max(0, y0 - padding); y <= Math.min(h - 1, y1 + padding); y++)
		for (let x = Math.max(0, x0 - padding); x <= Math.min(w - 1, x1 + padding); x++) {
			const v = ink[y * w + x];
			if (v) points.push((x - (x0 + x1) / 2) * scale, (y - (y0 + y1) / 2) * scale, v);
		}
	return { points, sharpness: Math.sqrt(gradient / energy), ink, width: w, height: h };
}

export function fingerprint({ points }, degrees = 0) {
	const rad = (degrees * Math.PI) / 180,
		c = Math.cos(rad),
		s = Math.sin(rad);
	const bins = new Float32Array(SIDE * SIDE);
	for (let i = 0; i < points.length; i += 3) {
		const x = points[i] * c - points[i + 1] * s + (SIDE - 1) / 2;
		const y = points[i] * s + points[i + 1] * c + (SIDE - 1) / 2;
		if (x < 0 || y < 0 || x >= SIDE - 1 || y >= SIDE - 1) continue;
		const j = Math.floor(y) * SIDE + Math.floor(x),
			u = x % 1,
			v = y % 1,
			value = points[i + 2];
		bins[j] += value * (1 - u) * (1 - v);
		bins[j + 1] += value * u * (1 - v);
		bins[j + SIDE] += value * (1 - u) * v;
		bins[j + SIDE + 1] += value * u * v;
	}
	const max = Math.max(...bins);
	if (!max) throw new Error("No drawing detected.");
	return Uint8Array.from(bins, (v) => Math.round(255 * Math.sqrt(v / max)));
}

function norm(a) {
	return Math.sqrt(a.reduce((sum, x) => sum + x * x, 0));
}

export function rank(drawing, templates) {
	const matches = templates.map(({ id, vector }) => ({
		id,
		vector,
		length: norm(vector),
		score: 0,
	}));
	for (const angle of [0, -6, 6, -12, 12, 90, 180, 270]) {
		const query = fingerprint(drawing, angle),
			length = norm(query);
		for (const match of matches) {
			let dot = 0;
			for (let i = 0; i < query.length; i++) dot += query[i] * match.vector[i];
			const score = dot / (length * match.length);
			if (!match.query || score > match.score) Object.assign(match, { score, angle, query });
		}
	}
	return matches
		.sort((a, b) => b.score - a.score)
		.slice(0, 3)
		.map(({ id, score, angle, query, vector }) => ({ id, score, angle, query, vector }));
}

// Each cell contributes its normalised product to the cosine similarity.
export function contributions({ query, vector }) {
	const divisor = norm(query) * norm(vector);
	return Float64Array.from(query, (value, i) => (value * vector[i]) / divisor);
}
