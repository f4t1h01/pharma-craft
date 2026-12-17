import { GraphPanel } from "./graph-panel.jsx";
import React, { useState, useEffect, useMemo } from "react";
import { BookOpen, ExternalLink, Network, ShieldQuestion } from "lucide-react";
import { identifyCompound } from "./compound-identity";
import { atcModel as model, classEvidence } from "./therapeutic.js";
import benchmark from "../../../research/therapeutic/benchmark.json";
import css from "./therapeutic.css?inline";

const pct = (x) => (100 * x).toFixed(1) + "%";
const label = {
	known: "Reference match",
	hypothesis: "Class hypothesis",
	abstain: "Insufficient evidence",
	unsupported: "Outside model scope",
};

function ChEMBL({ entry }) {
	return (
		<a
			href={"https://www.ebi.ac.uk/chembl/explore/compound/" + entry.id}
			target="_blank"
			rel="noopener noreferrer"
		>
			{entry.name} <ExternalLink size={12} aria-hidden="true" />
		</a>
	);
}

function Summary({ result, title }) {
	const Icon =
		result.status === "known"
			? BookOpen
			: result.status === "hypothesis"
				? Network
				: ShieldQuestion;
	return (
		<div className={"atc-card atc-" + result.status}>
			<div className="atc-over">
				<span>{title}</span>
				<b>
					<Icon size={14} />
					{label[result.status]}
				</b>
			</div>
			{result.entry && (
				<div className="atc-ref">
					<ChEMBL entry={result.entry} /> · {result.entry.id}
				</div>
			)}
			{result.codes.map((code) => (
				<div key={code} className="atc-group">
					<code>{code}</code>
					<strong>{model.groups[code]}</strong>
				</div>
			))}
			{result.status === "hypothesis" && (
				<p>
					{result.count} close references support this group. The closest is{" "}
					<ChEMBL entry={result.neighbors[0]} /> at {result.neighbors[0].similarity.toFixed(2)}{" "}
					similarity.
				</p>
			)}
			{result.reason && <p>{result.reason}</p>}
		</div>
	);
}

function Sketch({ smiles, name }) {
	const [src, setSrc] = useState("");
	useEffect(() => {
		let live = true;
		window.PharmaEditor.loadEngine()
			.then((rd) => {
				if (!live) return;
				const mol = rd.get_mol(smiles);
				if (!mol) return;
				try {
					const svg = mol.get_svg_with_highlights(
						JSON.stringify({ width: 300, height: 154, clearBackground: false }),
					);
					setSrc("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg));
				} finally {
					mol.delete();
				}
			})
			.catch(() => {
				if (live) setSrc("");
			});
		return () => {
			live = false;
		};
	}, [smiles]);
	return src ? <img alt={name + " structure"} src={src} /> : <span>Diagram unavailable</span>;
}

function StructurePair({ record, result }) {
	const [id, setId] = useState(result.neighbors[0].id);
	const item = result.neighbors.find((n) => n.id === id) || result.neighbors[0];
	return (
		<div className="atc-compare">
			<div className="atc-sketch">
				<b>Input structure</b>
				<Sketch name="Input" smiles={record.smiles} />
				<code>{record.smiles}</code>
			</div>
			<div className="atc-sketch">
				<select
					aria-label="Compare reference structure"
					value={item.id}
					onChange={(e) => setId(e.target.value)}
				>
					{result.neighbors.map((n, i) => (
						<option key={n.id} value={n.id}>
							{i + 1}. {n.name}
						</option>
					))}
				</select>
				<Sketch key={item.id} name={item.name} smiles={item.smiles} />
				<span>{item.codes.map((c) => model.groups[c]).join(" · ")}</span>
			</div>
		</div>
	);
}

function Sensitivity({ result }) {
	const same = result.withoutClosest === result.codes[0];
	const band = benchmark.test.bands.filter((b) => result.neighbors[0].similarity >= b.lo).at(-1);
	return (
		<div className={same ? "atc-stable" : "atc-fragile"}>
			<b>
				{same
					? "Same group after removing the closest match"
					: result.withoutClosest
						? "Group changes without the closest match"
						: "Depends on the closest match"}
			</b>
			<p>
				Excluding {result.neighbors[0].name}, the model{" "}
				{same
					? "still selects " + result.codes[0]
					: result.withoutClosest
						? "selects " + result.withoutClosest + " (" + model.groups[result.withoutClosest] + ")"
						: "withholds the hypothesis"}
				.
			</p>
			{band?.issued > 0 && (
				<p>
					On the ChEMBL test, {band.hits} of {band.issued} answers matched at this similarity level
					(
					{band.lo >= 0.6
						? "≥ 0.60"
						: band.lo >= 0.45
							? "0.45 to below 0.60"
							: "0.30 to below 0.45"}
					). These counts describe past results only.
				</p>
			)}
		</div>
	);
}

function Evidence({ result, record, onNavigate }) {
	const v = model.validation;
	const [expanded, setExpanded] = useState(false);
	return (
		<details className="atc-details" onToggle={(e) => setExpanded(e.currentTarget.open)}>
			<summary>
				{result.neighbors.length
					? "See similar structures and validation"
					: "Data source and validation"}
			</summary>
			{expanded && (
				<div>
					{result.neighbors.length > 0 && (
						<>
							<StructurePair record={record} result={result} />
							<div className="atc-row atc-col">
								<span>ChEMBL reference</span>
								<span>ATC groups</span>
								<span>Tanimoto</span>
							</div>
							{result.neighbors.map((n) => (
								<div className="atc-row" key={n.id}>
									<ChEMBL entry={n} />
									<span>
										{n.codes.map((c) => (
											<code
												key={c}
												title={model.groups[c]}
												className={result.codes.includes(c) ? "atc-shared" : ""}
											>
												{c}
											</code>
										))}
									</span>
									<span className="atc-score">
										<i>
											<i style={{ width: pct(n.similarity) }} />
										</i>
										{n.similarity.toFixed(2)}
									</span>
								</div>
							))}
						</>
					)}
					<p>
						Exact matches use the full standard InChIKey. For other molecules, nine neighbors vote
						using Morgan fingerprints, radius 2 and 2,048 bits. Each vote is weighted by similarity
						to the sixth power. Two references must reach 0.30 similarity and support the leading
						group, with at least 45% of the vote. Fingerprints omit stereochemistry.
					</p>
					<p>
						On {v.n} molecules with held-out scaffolds, the model returned {v.issued} hypotheses (
						{pct(v.coverage)} coverage). The first group matched a recorded group in {v.hits} cases
						({pct(v.top1)} of answers). This test covers ATC-labelled compounds only.
					</p>
					<p>
						In a separate ATC-SMILES check, {benchmark.external.deployed.hits} of{" "}
						{benchmark.external.deployed.issued} answers matched among {benchmark.external.n}{" "}
						structures. Close analogues were frequent.{" "}
						<a onClick={onNavigate} href="#validation-atc">
							Compare models and exclusions
						</a>
					</p>
					<div className="atc-source">
						<a href="https://www.ebi.ac.uk/chembl/" target="_blank" rel="noreferrer">
							{model.version}
						</a>{" "}
						· {model.rows.length.toLocaleString("en-US")} curated structures ·{" "}
						{Object.keys(model.groups).length} level 2 groups · Adapted under{" "}
						<a
							href="https://creativecommons.org/licenses/by-sa/3.0/"
							target="_blank"
							rel="noreferrer"
						>
							{model.license}
						</a>
					</div>
				</div>
			)}
		</details>
	);
}

export function TherapeuticPanel({ record, identity, parent, onNavigate }) {
	const [keys, setKeys] = useState(null);
	const smiles = record?.smiles,
		original = parent?.smiles;
	useEffect(() => {
		let current = true;
		Promise.all([
			identity?.inchiKey ? identity : identifyCompound(smiles),
			original ? identifyCompound(original) : null,
		]).then(([now, before]) => {
			if (current) setKeys({ smiles, original, now: now.inchiKey, before: before?.inchiKey });
		});
		return () => {
			current = false;
		};
	}, [smiles, original, identity?.inchiKey]);
	const ready = keys && keys.smiles === smiles && keys.original === original;
	const result = useMemo(
		() => (ready ? classEvidence(record, keys.now) : null),
		[ready, keys, record],
	);
	const prior = useMemo(
		() => (ready && original ? classEvidence(parent, keys.before) : null),
		[ready, keys, parent, original],
	);
	if (!result) return <p role="status">Checking therapeutic references…</p>;
	return (
		<section className="atc-panel" aria-label="Therapeutic context">
			<style>{css}</style>
			<div className="atc-head">
				<h3>Therapeutic context</h3>
				<span>ATC · Level 2</span>
			</div>
			<div className={"atc-cards" + (prior ? " atc-pair" : "")}>
				{prior && <Summary result={prior} title="Original" />}
				<Summary result={result} title={prior ? "Comparison" : "Current structure"} />
			</div>
			<p className="atc-limit">
				{result.status === "hypothesis" ? "The proposed class describes similar compounds. " : ""}A
				structural match cannot establish a treatment, safety, efficacy or approval status.
			</p>
			{result.status === "hypothesis" && <Sensitivity result={result} />}
			<GraphPanel key={"graph-" + smiles} smiles={smiles} result={result} />
			<Evidence onNavigate={onNavigate} result={result} record={record} key={smiles} />
		</section>
	);
}
