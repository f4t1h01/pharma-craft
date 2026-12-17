import React, { useState } from "react";
import { Download } from "lucide-react";
import { Btn } from "./visual";
import report from "../../../research/therapeutic/benchmark.json";

import graph from "../../../research/therapeutic/graph-report.json";
const names = {
	graph: "GraphNet",
	neighbors: "Weighted neighbors",
	ridge: "Kernel ridge",
	trees: "Extra trees",
	mlp: "Fingerprint MLP",
};
const scopes = {
	test: "ChEMBL · unseen scaffolds",
	external: "ATC-SMILES · all",
	novel: "ATC-SMILES · unseen scaffolds",
};
const pct = (a, b) => ((100 * a) / b).toFixed(1) + "%";
function download() {
	const blob = new Blob([JSON.stringify({ ...report, graph }, null, 2)], {
		type: "application/json",
	});
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = "pharmacraft-atc-benchmark.json";
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function TherapeuticValidation() {
	const [scope, setScope] = useState("test");
	const [metric, setMetric] = useState("hits");
	const [level, setLevel] = useState(0);
	const data = report[scope],
		deployed = data.deployed,
		stress = report.stress[level];
	const ordered = Object.entries(
		scope === "test" ? { ...data.models, graph: graph.export.test } : data.models,
	).sort(([, a], [, b]) => b[metric] - a[metric]);
	return (
		<section className="atcv">
			<div className="workhead">
				<div>
					<h1>Therapeutic groups</h1>
				</div>
				<Btn onClick={download}>
					<Download size={16} />
					Export results
				</Btn>
			</div>
			<div className="atcv-intro">
				<p>
					Can a structure recover one of its recorded level 2 ATC groups? Compare models on the same
					molecules, then check how withholding uncertain answers changes the result.
				</p>
				<select
					aria-label="Evaluation dataset"
					value={scope}
					onChange={(e) => setScope(e.target.value)}
				>
					{Object.entries(scopes).map(([id, title]) => (
						<option key={id} value={id}>
							{title} ({report[id].n})
						</option>
					))}
				</select>
			</div>
			<div aria-live="polite" className="val-stats">
				<div>
					<small>Correct answers</small>
					<strong>
						{deployed.hits}
						<em> / {deployed.issued}</em>
					</strong>
					<span>{pct(deployed.hits, deployed.issued)} of issued hypotheses</span>
				</div>
				<div>
					<small>Coverage</small>
					<strong>{pct(deployed.issued, data.n)}</strong>
					<span>
						{deployed.issued} answers for {data.n} structures
					</span>
				</div>
				<div>
					<small>Wrong group</small>
					<strong>{deployed.issued - deployed.hits}</strong>
					<span>Issued but unmatched</span>
				</div>
				<div>
					<small>Withheld</small>
					<strong>{data.n - deployed.issued}</strong>
					<span>Insufficient evidence</span>
				</div>
			</div>
			<div className="val-studies">
				<figure className="val-plot">
					<figcaption>
						<span>All structures ranked</span>
						<div className="atcv-buttons">
							{["hits", "top3"].map((m, i) => (
								<button
									type="button"
									key={m}
									aria-pressed={metric === m}
									onClick={() => setMetric(m)}
								>
									Top {i === 0 ? 1 : 3}
								</button>
							))}
						</div>
					</figcaption>
					{ordered.map(([key, r]) => (
						<div className="atcv-model" key={key}>
							<div>
								<span>{names[key]}</span>
								<b>
									{r[metric]} / {data.n} · {pct(r[metric], data.n)}
								</b>
							</div>
							<div className="atcv-track">
								<div style={{ width: pct(r[metric], data.n) }} />
							</div>
						</div>
					))}
					<p>
						Each model ranks every molecule. A hit means at least one recorded code appears{" "}
						{metric === "hits" ? "first" : "in the first three positions"}.
					</p>
				</figure>
				<section className="val-inspect opspanel">
					<h2>Why some answers are withheld</h2>
					<p>
						The studio uses weighted neighbors. The cards above count only first choices supported
						by at least two close references and 45% of the weighted vote.
					</p>
					<p>
						With no filter, {data.models.neighbors.hits} of {data.n} first choices match (
						{pct(data.models.neighbors.hits, data.n)}).
					</p>
					<p>
						{scope === "test"
							? "1,928 training molecules and 358 test molecules have disjoint scaffolds. The 328 validation structures were used for model selection."
							: scope === "novel"
								? "These 74 structures are a subset of the 260 external examples. No reference shares their scaffold. Other close analogues can still occur."
								: "The external check removes shared connectivity. 182 of 260 queries still have a reference with similarity at least 0.60."}
					</p>
				</section>
			</div>
			<GraphExperiment scope={scope} metric={metric} />
			<div className="opspanel atcv-stress">
				<div>
					<h2>Remove close analogues</h2>
					<p>
						Replay the external test on all {report.external.n} structures. Exclude neighbors at or
						above the chosen Tanimoto similarity before voting.
					</p>
				</div>
				<div className="atcv-buttons">
					{report.stress.map((s, i) => (
						<button type="button" key={i} aria-pressed={level === i} onClick={() => setLevel(i)}>
							{i === 0 ? "Keep all" : "≥ " + s.boundary.toFixed(2)}
						</button>
					))}
				</div>
				<div className="atcv-segments" aria-hidden="true">
					{[stress.hits, stress.issued - stress.hits, report.external.n - stress.issued].map(
						(n, i) => (
							<i key={i} style={{ width: pct(n, report.external.n) }} />
						),
					)}
				</div>
				<div className="atcv-key" aria-live="polite">
					<span>{stress.hits} correct</span>
					<span>{stress.issued - stress.hits} wrong</span>
					<span>{report.external.n - stress.issued} withheld</span>
					<b>{pct(stress.hits, stress.issued)} correct among answers</b>
				</div>
			</div>
			<details className="atcv-method">
				<summary>Sources, selection and limitations</summary>
				<p>
					Kernel ridge ranked first on validation, 163 correct versus 161 for weighted neighbors.
					The original classifier remains in Studio for its inspectable references and tested
					refusal rule. These small differences do not establish a reliable advantage.
				</p>
				<p>
					GraphNet reads atoms and bonds. The other four models use 2,048-bit Morgan fingerprints
					and were refitted for the external comparison on all 2,614 ChEMBL references. Comparing
					datasets directly can mislead because the reference banks and difficulty differ.
				</p>
				<p>
					Of 4,545 ATC-SMILES entries, 2,238 overlapping structures were removed, along with
					unmapped, duplicate or unsupported entries. The labels belong to the same ATC system. The
					external test does not measure treatment effects, safety or regulatory approval.
				</p>
				<p>
					<a href="https://www.ebi.ac.uk/chembl/" target="_blank" rel="noreferrer">
						ChEMBL 37
					</a>{" "}
					·{" "}
					<a href="https://github.com/lookwei/ATC_CNN" target="_blank" rel="noreferrer">
						ATC-SMILES
					</a>{" "}
					·{" "}
					<a href="https://www.kegg.jp/kegg/rest/keggapi.html" target="_blank" rel="noreferrer">
						KEGG mappings
					</a>
				</p>
			</details>
		</section>
	);
}

function GraphExperiment({ scope, metric }) {
	const experiment = graph.export[scope],
		agreement = graph.agreement;
	return (
		<section className="opspanel atcv-graph">
			<div className="atcv-graph-head">
				<h2>GraphNet · Does pretraining help?</h2>
				<span>4 layers · 426,325 parameters</span>
			</div>
			<p>
				We trained the network to recover hidden atom types and molecular fingerprints on 239,581
				ZINC graphs. We then compared three paired runs on the same 1,928 labeled structures. Each
				pair uses the same seed.
			</p>
			{scope === "test" ? (
				<>
					<table>
						<thead>
							<tr>
								<th>Test · {metric === "hits" ? "Top 1" : "Top 3"}</th>
								<th>From scratch</th>
								<th>Pretrained</th>
							</tr>
						</thead>
						<tbody>
							{[41, 83, 127].map((seed) => (
								<tr key={seed}>
									<th scope="row">Seed {seed}</th>
									{["scratch", "transfer"].map((mode) => {
										const run = graph.runs[mode + seed];
										return (
											<td key={mode}>
												{pct(run.test[metric], run.test.n)}
												{mode + seed === graph.winner ? " *" : ""}
											</td>
										);
									})}
								</tr>
							))}
							<tr>
								<th scope="row">Mean</th>
								<td>{pct(graph.scratch[metric], 1)}</td>
								<td>{pct(graph.transfer[metric], 1)}</td>
							</tr>
						</tbody>
					</table>
					<p>
						* Studio uses the checkpoint with the most first-choice matches on validation. The
						network ranked {graph.runs[graph.winner].validation.hits} of 328 correctly there.
					</p>
					<p>
						Among 151 answers issued by weighted neighbors, the two models agreed on{" "}
						{agreement.agree.n}. Of those, {agreement.agree.graph} were correct. In the{" "}
						{agreement.differ.n} disagreements, neighbors matched {agreement.differ.neighbors}{" "}
						records and GraphNet matched {agreement.differ.graph}.
					</p>
				</>
			) : (
				<p>
					The frozen network matched{" "}
					<strong>
						{experiment[metric]} of {experiment.n} ({pct(experiment[metric], experiment.n)})
					</strong>{" "}
					at {metric === "hits" ? "Top 1" : "Top 3"}. Its training set stayed fixed at 1,928. The
					four models above were refitted on 2,614 examples, so we report this separately.
				</p>
			)}
		</section>
	);
}
