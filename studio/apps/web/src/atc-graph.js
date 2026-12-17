import model from "../../../dist/atc-graph.json" with { type: "json" };

const width = 128;
const elements = [6, 7, 8, 9, 15, 16, 17, 35, 53, 5];
let params;
export const inTraining = (id) => model.train.includes(id);

// Decode little-endian binary16 without requiring browser Float16Array support.
function unpack(encoded) {
	const bytes = atob(encoded),
		data = new Float32Array(bytes.length / 2);
	for (let i = 0; i < data.length; i++) {
		const bits = bytes.charCodeAt(2 * i) | (bytes.charCodeAt(2 * i + 1) << 8);
		const e = (bits >> 10) & 31,
			frac = bits & 1023;
		if (e === 31) throw new Error("Invalid network weights");
		data[i] = (bits & 32768 ? -1 : 1) * (e ? (1024 + frac) * 2 ** (e - 25) : frac * 2 ** -24);
	}
	return data;
}

export function graphInput(doc) {
	const g = doc.molecules[0],
		defaults = doc.defaults;
	const meta = g.extensions?.find((e) => e.name === "rdkitRepresentation");
	const aromatic = new Set(meta?.aromaticAtoms),
		aromaticBonds = new Set(meta?.aromaticBonds);
	const edges = g.atoms.map(() => []);
	g.bonds.forEach((bond, k) => {
		const [i, j] = bond.atoms;
		const kind = aromaticBonds.has(k) ? 4 : (bond.bo ?? defaults.bond.bo);
		if (![1, 2, 3, 4].includes(kind)) throw new Error("Unsupported bond");
		edges[i].push([j, kind]);
		edges[j].push([i, kind]);
	});
	const atoms = g.atoms.map((a, i) => {
		const category = 1 + elements.indexOf(a.z ?? defaults.atom.z);
		if (!category) throw new Error("Unsupported atom");
		return [
			category,
			12 + Math.min(5, edges[i].length),
			18 + Math.min(4, a.impHs ?? defaults.atom.impHs),
			25 + Math.max(-2, Math.min(2, a.chg ?? defaults.atom.chg)),
			28 + Number(aromatic.has(i)),
		];
	});
	if (atoms.length < 6 || atoms.length > 80 || !atoms.some((a) => a[0] === 1))
		throw new Error("Unsupported size or composition");
	const seen = new Set([0]);
	for (const i of seen) for (const [j] of edges[i]) seen.add(j);
	if (seen.size !== atoms.length) throw new Error("Disconnected graph");
	return { atoms, edges };
}

function linear(x, name, silu = false) {
	const w = params[name + ".weight"],
		b = params[name + ".bias"];
	const y = new Float32Array(b.length);
	let k = 0;
	for (let i = 0; i < y.length; i++) {
		let v = b[i];
		for (let j = 0; j < x.length; j++) v += w[k++] * x[j];
		y[i] = silu ? v / (1 + Math.exp(-v)) : v;
	}
	return y;
}

function residual(x, h, name) {
	const w = params[name + ".weight"],
		b = params[name + ".bias"];
	let mean = 0,
		variance = 0;
	for (let i = 0; i < width; i++) {
		x[i] += h[i];
		mean += x[i];
	}
	mean /= width;
	for (let i = 0; i < width; i++) variance += (x[i] - mean) ** 2;
	const sd = Math.sqrt(variance / width + 1e-5);
	for (let i = 0; i < width; i++) x[i] = ((x[i] - mean) / sd) * w[i] + b[i];
	return x;
}

// Mirrors graph_net.py in evaluation mode, with sparse neighbor sums and no padding.
export function inferGraph({ atoms, edges }) {
	params ??= Object.fromEntries(Object.entries(model.params).map(([k, v]) => [k, unpack(v)]));
	const emb = params["embedding.weight"];
	let h = atoms.map((row) => {
		const x = new Float32Array(width);
		for (let j = 0; j < width; j++) {
			let value = 0;
			for (const token of row) value += emb[token * width + j];
			x[j] = value / Math.sqrt(5);
		}
		return x;
	});
	const layers = [h];
	for (let i = 0; i < 4; i++) {
		const name = "blocks." + i;
		h = h.map((v, k) => {
			const x = new Float32Array(5 * width);
			x.set(v);
			for (const [neighbor, t] of edges[k]) {
				for (let j = 0; j < width; j++) x[t * width + j] += h[neighbor][j];
			}
			return residual(linear(x, name + ".mix", true), v, name + ".norm");
		});
		layers.push(h);
	}
	const pooled = new Float64Array(width),
		scale = 1 / Math.sqrt(h.length);
	const nodes = h.map((_, k) => {
		const x = new Float32Array(5 * width);
		layers.forEach((layer, i) => x.set(layer[k], i * width));
		const v = linear(x, "projection", true);
		for (let j = 0; j < width; j++) pooled[j] += v[j] * scale;
		return v;
	});
	const scores = linear(pooled, "readout");
	const rank = Array.from(scores.keys())
		.sort((a, b) => scores[b] - scores[a])
		.slice(0, 3);
	const weights = params["readout.weight"],
		bias = params["readout.bias"];
	const choices = rank.map((a, k) => {
		const b = rank[k === 0 ? 1 : 0];
		// Per-node contributions sum to the pairwise logit margin minus the intercept.
		const contributions = nodes.map((v) => {
			let value = 0;
			for (let j = 0; j < width; j++)
				value += v[j] * (weights[a * width + j] - weights[b * width + j]);
			return value * scale;
		});
		return {
			code: model.labels[a],
			against: model.labels[b],
			bias: bias[a] - bias[b],
			margin: scores[a] - scores[b],
			contributions,
		};
	});
	return { scores, choices };
}
