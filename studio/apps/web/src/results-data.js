export const resultColumns = [
	"sample_id",
	"assay",
	"condition",
	"method",
	"endpoint",
	"value",
	"unit",
	"run_id",
	"replicate_id",
	"qc",
	"source",
];
const scopeColumns = ["assay", "condition", "method", "endpoint", "unit"];
const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/;
const qcValues = new Set(["pass", "review", "fail"]);
export const scopeKey = (row) =>
	JSON.stringify(scopeColumns.map((k) => row[k]));
export const measurementKey = (row) =>
	JSON.stringify(
		["sample_id", "method", "endpoint", "run_id", "replicate_id"].map(
			(k) => row[k],
		),
	);

export function readResultsCsv(text) {
	if (new TextEncoder().encode(text).length > 2 * 1024 * 1024)
		throw Error("Choose a CSV file under 2 MiB.");
	const s = text.replace(/^\uFEFF/, "");
	const records = [];
	let row = [],
		value = "",
		quoted = false,
		closed = false;
	function field() {
		row.push(value.trim());
		value = "";
		closed = false;
	}
	function record() {
		field();
		if (row.some(Boolean)) records.push(row);
		if (records.length > 501)
			throw Error("Import up to 500 result rows at once.");
		row = [];
	}
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (quoted) {
			if (c !== '"') value += c;
			else if (s[i + 1] === '"') {
				value += '"';
				i++;
			} else {
				quoted = false;
				closed = true;
			}
		} else if (c === ",") field();
		else if (c === "\n" || c === "\r") {
			if (c === "\r" && s[i + 1] === "\n") i++;
			record();
		} else if (closed && /[ \t]/.test(c)) continue;
		else if (closed || (c === '"' && value))
			throw Error("Malformed quotes in result CSV.");
		else if (c === '"') quoted = true;
		else value += c;
	}
	if (quoted) throw Error("Unclosed quoted CSV field.");
	record();
	const header = records.shift() || [];
	if (header.length !== new Set(header).size || header.includes(""))
		throw Error("Use unique CSV column names.");
	const missing = resultColumns.filter((k) => !header.includes(k));
	if (missing.length)
		throw Error("Missing columns: " + missing.join(", ") + ".");
	if (!records.length)
		throw Error("Add at least one measured result below the CSV header.");
	return records.map((cells, index) => {
		if (cells.length !== header.length)
			throw Error(
				"Row " +
					(index + 2) +
					" has a different number of fields from the header.",
			);
		return Object.fromEntries(header.map((key, i) => [key, cells[i]]));
	});
}

export function validateResults(input, sampleMap, existing = []) {
	const seen = new Map(existing.map((r) => [measurementKey(r), r]));
	const added = [],
		errors = [];
	let repeated = 0;
	input.forEach((raw, i) => {
		const row = Object.fromEntries(
			resultColumns.map((k) => [k, String(raw[k] ?? "").trim()]),
		);
		const sample = sampleMap.get(row.sample_id);
		const empty = resultColumns.filter((k) => !row[k]);
		let problem;
		if (empty.length) problem = "Missing " + empty.join(", ") + ".";
		else if (!sample) problem = "Unknown sample ID in this campaign.";
		else if (sample.assay !== row.assay || sample.condition !== row.condition)
			problem = "Assay or condition differs from the sample handoff.";
		else if (
			!numberPattern.test(row.value) ||
			!Number.isFinite(Number(row.value))
		)
			problem =
				"Enter a finite observed number. Qualified or censored values need separate review.";
		else if (!qcValues.has(row.qc.toLowerCase()))
			problem = "QC must be pass, review or fail.";
		else if (resultColumns.some((k) => row[k].length > 1024))
			problem = "A result field exceeds 1,024 characters.";
		if (!problem) {
			row.qc = row.qc.toLowerCase();
			row.value = Number(row.value);
			const key = measurementKey(row),
				prior = seen.get(key);
			if (prior) {
				if (resultColumns.every((k) => row[k] === prior[k])) repeated++;
				else
					problem =
						"This sample, method, endpoint, run and replicate already have a different record. Check the source.";
			} else {
				row.sample_name = sample.name;
				seen.set(key, row);
				added.push(row);
			}
		}
		if (problem)
			errors.push({ line: i + 2, id: row.sample_id, message: problem });
	});
	return { added, errors, repeated };
}

export function resultScopes(measurements, sampleMap) {
	const groups = new Map();
	measurements.forEach((m) => {
		const sample = sampleMap.get(m.sample_id);
		if (
			!sample ||
			sample.assay !== m.assay ||
			sample.condition !== m.condition ||
			!Number.isFinite(m.value) ||
			m.qc !== "pass"
		)
			return;
		const key = scopeKey(m);
		if (!groups.has(key))
			groups.set(key, { key, profile: m, samples: new Map() });
		const group = groups.get(key);
		if (!group.samples.has(m.sample_id))
			group.samples.set(m.sample_id, {
				id: m.sample_id,
				name: sample.name,
				values: [],
			});
		group.samples.get(m.sample_id).values.push(m.value);
	});
	return [...groups.values()];
}

export function resultsCsv(entries) {
	const quote = (x) => {
		let s = String(x ?? "");
		if (/^[\s]*[=+@-]/.test(s) && !numberPattern.test(s)) s = "'" + s;
		return '"' + s.replaceAll('"', '""') + '"';
	};
	return [resultColumns, ...entries.map((r) => resultColumns.map((k) => r[k]))]
		.map((r) => r.map(quote).join(","))
		.join("\r\n");
}
