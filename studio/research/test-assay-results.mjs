import assert from "node:assert/strict";
import {
	readResultsCsv,
	resultScopes,
	resultsCsv,
	validateResults,
} from "../apps/web/src/results-data.js";

const samples = new Map(
	["A", "B", "C"].map((id) => [
		id,
		{ name: "Sample " + id, assay: "Method 5", condition: "pH 7" },
	]),
);
const row = (id, value, changes = {}) => ({
	sample_id: id,
	assay: "Method 5",
	condition: "pH 7",
	method: "UV v4",
	endpoint: "Absorbance",
	value,
	unit: "AU",
	run_id: "R1",
	replicate_id: "1",
	qc: "pass",
	source: 'reader,"file".csv',
	...changes,
});
const inputs = [
	row("A", "0.20"),
	row("A", "0.24", { replicate_id: "2" }),
	row("B", "0.28"),
	row("B", "10", { replicate_id: "3", qc: "fail" }),
	row("B", "400", { run_id: "R2", unit: "mAU" }),
	row("C", "0.50", { method: "UV v5" }),
	row("C", "0.56", { endpoint: "Other" }),
	row("B", "9", { replicate_id: "4", qc: "review" }),
];
const data = validateResults(readResultsCsv(resultsCsv(inputs)), samples);
assert.equal(data.added.length, 8);
assert.deepEqual(data.errors, []);
const groups = resultScopes(data.added, samples),
	shared = groups.filter((g) => g.samples.size >= 2);
assert.equal(shared.length, 1);
assert.deepEqual(shared[0].samples.get("A").values, [0.2, 0.24]);
assert.deepEqual(shared[0].samples.get("B").values, [0.28]);
assert.equal(shared[0].samples.has("C"), false);
assert.equal(resultScopes(data.added, new Map()).length, 0);
const second = validateResults(inputs, samples, data.added);
assert.equal(second.repeated, 8);
assert.equal(second.added.length, 0);
assert.deepEqual(second.errors, []);
assert.equal(
	validateResults([row("A", ".22")], samples, data.added).errors.length,
	1,
);
for (const fix of [
	{ condition: "pH 6" },
	{ assay: "Other" },
	{ sample_id: "absent" },
	{ value: "<0.5" },
	{ value: "Infinity" },
	{ value: "" },
	{ qc: "valid" },
	{ unit: "" },
	{ source: "" },
	{ run_id: "" },
	{ replicate_id: "" },
]) {
	assert.equal(validateResults([row("A", 1, fix)], samples).errors.length, 1);
}
assert.equal(validateResults([row("A", 1), row("A", 1)], samples).repeated, 1);
assert.throws(() => readResultsCsv("name,value\na,1"), /Missing columns/);
assert.throws(() => readResultsCsv("a,a\n1,2"), /unique/);
assert.throws(() => readResultsCsv('"bad'), /Unclosed/);
const csv = resultsCsv([row("B", "-1.25", { source: "unit, one\nline" })]);
assert.equal(readResultsCsv(csv)[0].source, "unit, one\nline");
const plus = validateResults([row("A", "-4.2e-3")], samples);
assert.equal(plus.added[0].value, -0.0042);
console.log(
	"Assay result checks passed: exact sample/context, CSV quoting, real numeric values, QC, isolated scopes, replicates, conflicts, idempotency.",
);
