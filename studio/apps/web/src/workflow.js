// Reordering distinct samples leaves their application IDs intact. Repeated identical
// submissions retain separate physical rows via a deterministic occurrence suffix.
export function sampleId(row) {
	if (row.sampleId) return row.sampleId;
	const fields = [
		row.name,
		row.smiles,
		row.assay,
		row.condition,
		row.batch,
		row.purpose,
		row.reference,
		Object.entries(row.metadata || {}).sort(([a], [b]) => a.localeCompare(b)),
	];
	const bytes = new TextEncoder().encode(JSON.stringify(fields));
	let hash = 14695981039346656037n;
	for (const b of bytes)
		hash = BigInt.asUintN(64, (hash ^ BigInt(b)) * 1099511628211n);
	return "PC-" + hash.toString(36).toUpperCase();
}
export function assignSampleIds(rows) {
	const seen = new Map();
	return rows.map((r) => {
		const id = sampleId(r),
			n = (seen.get(id) || 0) + 1;
		seen.set(id, n);
		return { ...r, sampleId: n === 1 ? id : id + "-" + n };
	});
}
export function event(action, detail) {
	return {
		id: crypto.randomUUID(),
		time: new Date().toISOString(),
		action,
		detail,
	};
}
export function appendDesign(csv, fields) {
	const raw = String(csv || "").trimEnd();
	let old = raw ? window.BatchLab.parseCSV(raw) : [];
	const standard = [
		"name",
		"smiles",
		"assay",
		"condition",
		"batch",
		"purpose",
		"reference",
	];
	const extra = new Set(old.flatMap((r) => Object.keys(r.metadata || {})));
	const headers = [...standard, ...extra];
	const rows = [...old, fields];
	const cell = (v) => '"' + String(v ?? "").replaceAll('"', '""') + '"';
	return [
		headers,
		...rows.map((r) => headers.map((k) => r[k] ?? r.metadata?.[k] ?? "")),
	]
		.map((r) => r.map(cell).join(","))
		.join("\r\n");
}
