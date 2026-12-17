import { describe, expect, it } from "vitest";
import { graphInput, inferGraph } from "./atc-graph.js";
import fixtures from "../../../research/therapeutic/graph-cases.json" with { type: "json" };
import report from "../../../research/therapeutic/graph-report.json" with { type: "json" };
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

describe("GraphNet", () => {
	it("deploys the evaluated checkpoint", () => {
		const weightFile = readFileSync(new URL("../../../dist/atc-graph.json", import.meta.url));
		expect(createHash("sha256").update(weightFile).digest("hex")).toBe(report.sha256);
		expect(report.export.test).toEqual(report.runs[report.winner].test);
	});
	for (const { doc, smiles, logits } of fixtures) {
		it("matches PyTorch logits and explains margins for " + smiles, () => {
			const { scores, choices } = inferGraph(graphInput(doc));
			expect(scores.length).toBe(85);
			expect(Math.max(...scores.map((x, i) => Math.abs(x - logits[i])))).toBeLessThan(0.0001);
			for (const row of choices) {
				expect(row.contributions.reduce((a, b) => a + b, row.bias)).toBeCloseTo(row.margin, 4);
			}
		});
	}
	it("rejects fragments and unsupported elements", () => {
		const doc = structuredClone(fixtures[0].doc);
		doc.molecules[0].atoms.push({ z: 6 });
		expect(() => graphInput(doc)).toThrow("Disconnected");
		doc.molecules[0].atoms[0].z = 79;
		expect(() => graphInput(doc)).toThrow("Unsupported atom");
	});
});
