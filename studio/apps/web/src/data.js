export const { drugs, variants, rdkitVersion } = window.PHARMA_DATA;
export const catalog = [...drugs, ...variants];
export const known = new Map(catalog.map((item) => [item.id, item]));
export const categories = [
	...new Set(drugs.map((record) => record.category)),
].sort();
export const presetFor = (base) =>
	variants.find((variant) => variant.sourceId === base.id);
export const display = (value, digits = 2) =>
	Number.isFinite(value) ? value.toFixed(digits) : "—";
export const metrics = [
	["mw", "Molecular weight", 2, "g/mol"],
	["logp", "Crippen logP", 2, ""],
	["tpsa", "Polar surface area", 2, "Å²"],
	["qed", "Drug-likeness", 3, ""],
	["hbd", "H-bond donors", 0, ""],
	["hba", "H-bond acceptors", 0, ""],
	["rotors", "Rotatable bonds", 0, ""],
	["rings", "Rings", 0, ""],
	["heavy", "Heavy atoms", 0, ""],
];
export function tanimoto(left, right) {
	const a = new Set(left.fp),
		b = new Set(right.fp);
	const intersection = [...a].filter((bit) => b.has(bit)).length;
	return intersection / (a.size + b.size - intersection || 1);
}
export function imageUrl(record, highlight = false, light = true) {
	let svg = (highlight && record.editSvg) || record.svg || "";
	if (light)
		svg = svg
			.replace(/#DDE2F4/gi, "#374537")
			.replace(/#FF7582/gi, "#b3473c")
			.replace(/#AAB6FF/gi, "#5257a4")
			.replace(/#A5EEA0/gi, "#41783e");
	return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
export function compress(record) {
	const { editSvg, sourceUrl, retrievedAt, reference, ...snapshot } = record;
	return { record: snapshot };
}
export function unpack(item) {
	return item?.record || (item?.ref ? known.get(item.ref) : undefined);
}
export const localKey = "pharmacraft.notebook.v1";
export function readNotebook() {
	try {
		return JSON.parse(localStorage.getItem(localKey) || "[]");
	} catch {
		return [];
	}
}
export async function api(path, data) {
	const options = {
		credentials: "same-origin",
		headers: { Accept: "application/json" },
	};
	if (data !== undefined)
		Object.assign(options, {
			method: "POST",
			headers: { ...options.headers, "Content-Type": "application/json" },
			body: JSON.stringify(data),
		});
	const response = await fetch("/api" + path, options);
	if (!response.headers.get("content-type")?.includes("application/json"))
		throw new Error("The account service is unavailable.");
	const json = await response.json();
	if (!response.ok)
		throw new Error(
			Array.isArray(json.message)
				? json.message.join(" ")
				: json.message || "The request could not be completed.",
		);
	return json;
}
