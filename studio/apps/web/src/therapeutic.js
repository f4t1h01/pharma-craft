import model from "../../../dist/therapeutic.json" with { type: "json" };

export const atcModel = model;
const index = new Map(
	model.rows.map(([key, id, name, codes, fp, smiles]) => [
		key,
		{ key, id, name, codes, fp, smiles },
	]),
);
const unsupported = (reason) => ({ status: "unsupported", reason, neighbors: [], codes: [] });

export function classEvidence(record, key, rows = index) {
	if (!key)
		return unsupported(
			"A standard InChIKey is required to distinguish a reference match from a prediction.",
		);
	if (rows.has(key)) {
		const entry = rows.get(key);
		return { status: "known", entry, codes: entry.codes, neighbors: [] };
	}
	if (
		!record?.smiles ||
		/[.*]/.test(record.smiles) ||
		!Array.isArray(record.fp) ||
		!record.fp.length ||
		!record.fp.every((i) => Number.isInteger(i) && i >= 0 && i < 2048) ||
		!(record.heavy >= 6 && record.heavy <= 80) ||
		!record.formula ||
		!/^(?:Cl|Br|[CHNOPSIFB]|[0-9+-])+$/.test(record.formula) ||
		!/C(?!l)/.test(record.formula)
	)
		return unsupported(
			"Use a single organic structure with 6–80 heavy atoms and elements covered by the reference collection.",
		);
	const bits = new Set(record.fp);
	const neighbors = [];
	for (const { id, name, codes, fp, smiles } of rows.values()) {
		let common = 0;
		for (const bit of fp) if (bits.has(bit)) common++;
		const similarity = common / (bits.size + fp.length - common);
		neighbors.push({ id, name, codes, smiles, similarity });
	}
	neighbors.sort((a, b) => b.similarity - a.similarity);
	const answer = classify(neighbors);
	if (answer.status === "hypothesis") {
		const alternate = classify(neighbors.slice(1));
		answer.withoutClosest = alternate.codes[0] || null;
	}
	return answer;
}

function classify(neighbors) {
	const nearest = neighbors.slice(0, model.k);
	if (!nearest.length) return unsupported("No reference structures are available.");
	const weights = new Map(),
		support = new Map();
	let total = 0;
	for (const { codes, similarity } of nearest) {
		const weight = similarity ** model.power;
		total += weight;
		for (const code of codes) {
			weights.set(code, (weights.get(code) || 0) + weight);
			if (similarity >= 0.3) support.set(code, (support.get(code) || 0) + 1);
		}
	}
	const [code, value] = [...weights].sort(
		([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0),
	)[0];
	const strength = total ? value / total : 0;
	const count = support.get(code) || 0;
	let reason = "";
	if (nearest[0].similarity < model.minSimilarity)
		reason = "Even the closest structure falls below the similarity threshold.";
	else if (count < model.minSupport)
		reason = "Fewer than two close references support the same leading group.";
	else if (strength < model.minVote) reason = "The closest references point to different groups.";
	return {
		status: reason ? "abstain" : "hypothesis",
		reason,
		codes: reason ? [] : [code],
		neighbors: nearest,
		strength,
		count,
	};
}
