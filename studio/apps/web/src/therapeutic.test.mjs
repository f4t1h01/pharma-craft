import report from "../../../research/therapeutic/benchmark.json" with { type: "json" };
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { classEvidence, atcModel } from "./therapeutic.js";
const source = readFileSync(new URL("../../../dist/data/drugs.js", import.meta.url), "utf8");
const { drugs, variants } = JSON.parse(
	source.slice(source.indexOf("{"), source.lastIndexOf("}") + 1),
);

describe("Therapeutic context", () => {
	it("looks up full identity independently of similarity", () => {
		expect(classEvidence(null, "RZVAJINKPMORJF-UHFFFAOYSA-N")).toMatchObject({
			status: "known",
			codes: ["N02"],
		});
		expect(classEvidence(drugs[0], "RZVAJINKPMORJF-XXXXXXXXSA-N").status).not.toBe("known");
		expect(classEvidence(drugs[0], null).status).toBe("unsupported");
	});
	it("preserves several recorded ATC groups", () => {
		expect(classEvidence(null, "BSYNRYMUTXBXSQ-UHFFFAOYSA-N").codes).toEqual(["A01", "B01", "N02"]);
	});
	it("reports hypotheses separately for a new edit", () => {
		const answer = classEvidence(variants[0], "GGUOCFNAWIODMF-UHFFFAOYSA-N");
		expect(answer).toMatchObject({ status: "hypothesis", codes: ["N02"] });
		expect(answer.neighbors).toHaveLength(9);
		expect(answer.neighbors[0].name).toBe("Acetaminophen");
	});
	it("withholds a class when neighbors disagree or data is unusable", () => {
		expect(
			classEvidence(
				variants.find((r) => r.id === "caffeine-edit"),
				"unlisted",
			),
		).toMatchObject({ status: "abstain", codes: [] });
		for (const props of [
			{ fp: [] },
			{ fp: [2048] },
			{ smiles: "CC.CC" },
			{ formula: "C5H5Fe" },
			{ heavy: 81 },
		]) {
			expect(classEvidence({ ...drugs[0], ...props }, "unlisted").status).toBe("unsupported");
		}
	});
	it("replays all held-out predictions from the training split only", () => {
		const splits = new Map(
			readFileSync(new URL("../../../research/therapeutic/splits.csv", import.meta.url), "utf8")
				.trim()
				.split("\n")
				.slice(1)
				.map((s) => s.split(",")),
		);
		const train = new Map(
			atcModel.rows
				.filter((r) => splits.get(r[1]) === "train")
				.map(([key, id, name, codes, fp]) => [key, { id, name, codes, fp }]),
		);
		let n = 0,
			issued = 0,
			hits = 0;
		for (const [key, id, , codes, fp] of atcModel.rows) {
			if (splits.get(id) !== "test") continue;
			n++;
			const r = classEvidence({ ...drugs[0], fp }, key, train);
			if (r.status === "hypothesis") {
				issued++;
				hits += Number(codes.includes(r.codes[0]));
			}
		}
		expect({ n, issued, hits }).toEqual({ n: 358, issued: 151, hits: 118 });
	});
});

describe("ATC generalization checks", () => {
	it("distinguishes persistence, switches and withdrawals after removing the first match", () => {
		for (const [id, expected] of [
			["paracetamol-chloro", "N02"],
			["methyl-salicylate-edit", "N02"],
			["omeprazole-edit", null],
		]) {
			const v = variants.find((r) => r.id === id);
			const result = classEvidence(v, "unlisted");
			expect(result.status).toBe("hypothesis");
			expect(result.withoutClosest).toBe(expected);
			if (id === "methyl-salicylate-edit") expect(result.codes).toEqual(["P03"]);
		}
	});
	it("keeps the external subset nested and rejects inconsistent summaries", () => {
		const { source, retained, ...excluded } = report.exclusions;
		expect(Object.values(excluded).reduce((a, b) => a + b, retained)).toBe(source);
		expect(retained).toBe(report.external.n);
		expect(report.novel.n).toBeLessThan(report.external.n);
		expect(report.stress[0]).toMatchObject(report.external.deployed);
		for (const data of [report.test, report.external, report.novel, report.validation]) {
			expect(data.bands.reduce((a, b) => a + b.n, 0)).toBe(data.n);
			expect(data.bands.reduce((a, b) => a + b.hits, 0)).toBe(data.deployed.hits);
			for (const ranker of Object.values(data.models)) {
				expect(ranker.issued).toBe(data.n);
				expect(ranker.hits).toBeLessThanOrEqual(ranker.top3);
				expect(ranker.top3).toBeLessThanOrEqual(data.n);
			}
		}
	});
});
