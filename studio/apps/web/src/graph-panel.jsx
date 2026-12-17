import React, { useState } from "react";
import { Network } from "lucide-react";
import { inTraining, graphInput, inferGraph } from "./atc-graph.js";
import { atcModel } from "./therapeutic.js";

function run(rd, smiles) {
	const mol = rd.get_mol(smiles);
	if (!mol) throw new Error("Invalid structure");
	try {
		const { choices } = inferGraph(graphInput(JSON.parse(mol.get_json())));
		return choices.map(({ code, against, contributions }) => {
			const atoms = contributions
				.map((_, i) => i)
				.filter((i) => contributions[i] > 0)
				.sort((i, j) => contributions[j] - contributions[i])
				.slice(0, 3);
			const svg = mol.get_svg_with_highlights(
				JSON.stringify({
					width: 380,
					height: 190,
					atoms,
					bonds: [],
					highlightColour: [0.57, 0.87, 0.69],
					clearBackground: false,
				}),
			);
			return {
				code,
				against,
				atoms,
				src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg),
			};
		});
	} finally {
		mol.delete();
	}
}

export function GraphPanel({ smiles, result }) {
	const [rows, setRows] = useState(null),
		[index, select] = useState(0),
		[status, setStatus] = useState("");
	if (result.status === "unsupported") return null;
	async function analyze() {
		if (rows) {
			setRows(null);
			return;
		}
		setStatus("Running…");
		try {
			const rd = await window.PharmaEditor.loadEngine();
			setRows(run(rd, smiles));
			select(0);
			setStatus("");
		} catch {
			setStatus(
				"Graph analysis unavailable for this input. Check the structure and the local RDKit engine.",
			);
		}
	}
	const row = rows?.[index];
	const known = result.status === "known";
	const match = rows && result.codes.includes(rows[0].code);
	return (
		<div className="graph-panel">
			<button
				className="graph-run"
				type="button"
				aria-expanded={!!rows}
				disabled={status === "Running…"}
				onClick={analyze}
			>
				<Network size={16} />
				{rows ? "Hide graph network" : "Run graph network"}
				<span>Experimental</span>
			</button>
			{status && <p role="status">{status}</p>}
			{row && (
				<>
					<p className="graph-verdict">
						{known
							? (match
									? "First choice matches a recorded group. "
									: "First choice differs from the record. ") +
								(inTraining(result.entry.id)
									? "This record was in supervised training."
									: "This record was outside supervised training.")
							: result.status === "abstain"
								? "Insufficient evidence remains. The network always ranks groups, even for unfamiliar inputs."
								: match
									? "Both models rank " + rows[0].code + " first."
									: "Models disagree. Neighbors favor " +
										result.codes[0] +
										", the network favors " +
										rows[0].code +
										"."}
					</p>
					<div className="graph-grid">
						<div className="graph-ranks">
							{rows.map(({ code }, i) => (
								<button
									type="button"
									key={code}
									aria-pressed={i === index}
									onClick={() => select(i)}
								>
									<span>{i + 1}</span>
									<strong>{code}</strong>
									{atcModel.groups[code]}
								</button>
							))}
						</div>
						<figure aria-live="polite">
							<img
								src={row.src}
								alt={"Atom contributions for " + row.code + " over " + row.against}
							/>
							<figcaption>
								{row.atoms.length
									? "Largest positive atom contributions to " + row.code + " vs " + row.against
									: "No positive atom contributions for " + row.code + " vs " + row.against}
							</figcaption>
						</figure>
					</div>
					<p>
						Select a group to inspect its score. Each atom includes context up to four bonds away.
						Highlights explain the ranking only. Activity and clinical use are unknown.
					</p>
				</>
			)}
		</div>
	);
}
