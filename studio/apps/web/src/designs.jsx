import React, { useState } from "react";
import {
	Boxes,
	FlaskConical,
	GitBranch,
	Library,
	Pencil,
	Plus,
} from "lucide-react";
import { Btn } from "./visual";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "./components/ui/dialog";
import { appendDesign, assignSampleIds, event } from "./workflow";
import { display, tanimoto, imageUrl } from "./data";
import { AnalyzeStructure } from "./structure-report";

export function SaveDesign({ campaigns, base, modified, onDone }) {
	const [name, setName] = useState(
			modified.name === "Edited structure"
				? base.name + " analog"
				: modified.name,
		),
		[hypothesis, setHypothesis] = useState(""),
		[error, setError] = useState(""),
		[busy, setBusy] = useState(false);
	return (
		<form
			onSubmit={async (e) => {
				e.preventDefault();
				if (!name.trim()) return;
				setBusy(true);
				try {
					const design = {
						id: crypto.randomUUID(),
						name: name.trim(),
						hypothesis: hypothesis.trim(),
						smiles: modified.smiles,
						parentSmiles: base.smiles,
						parentName: base.name,
						formula: modified.formula,
						mw: modified.mw,
						logp: modified.logp,
						tpsa: modified.tpsa,
						qed: modified.qed,
						deltaTpsa: modified.tpsa - base.tpsa,
						deltaLogP: modified.logp - base.logp,
						similarity: tanimoto(base, modified),
						svg: modified.svg,
						createdAt: new Date().toISOString(),
					};
					await campaigns.updateDraft((d) => ({
						designs: [...(d.designs || []), design],
						audit: [
							...(d.audit || []),
							event("Design proposed", design.name + " · parent " + base.name),
						],
					}));
					onDone();
				} catch (e) {
					setError(e.message);
				} finally {
					setBusy(false);
				}
			}}
		>
			<p className="note">
				Campaign · {campaigns.active?.name}. This proposal records the parent
				structure and calculated changes.
			</p>
			<label>
				Design name
				<input
					required
					maxLength={100}
					className="formfield"
					value={name}
					onChange={(e) => setName(e.target.value)}
				/>
			</label>
			<label>
				Design hypothesis
				<textarea
					maxLength={600}
					className="formfield"
					value={hypothesis}
					onChange={(e) => setHypothesis(e.target.value)}
					placeholder="Which property change would you test?"
				/>
			</label>
			{error && <p className="error">{error}</p>}
			<Btn type="submit" kind="plain" disabled={busy || !name.trim()}>
				Save to design series
			</Btn>
		</form>
	);
}
export function FromSmiles({ inspect, done }) {
	const [name, setName] = useState(""),
		[smiles, setSmiles] = useState(""),
		[busy, setBusy] = useState(false),
		[error, setError] = useState("");
	return (
		<form
			onSubmit={async (e) => {
				e.preventDefault();
				setBusy(true);
				try {
					await inspect({
						name: name.trim() || "Custom structure",
						smiles: smiles.trim(),
					});
					done();
				} catch (e) {
					setError(e.message);
				} finally {
					setBusy(false);
				}
			}}
		>
			<label>
				Structure name
				<input
					className="formfield"
					value={name}
					maxLength={100}
					onChange={(e) => setName(e.target.value)}
					placeholder="Custom structure"
				/>
			</label>
			<label>
				SMILES
				<textarea
					required
					maxLength={1600}
					className="formfield monofield"
					value={smiles}
					onChange={(e) => setSmiles(e.target.value)}
					placeholder="Enter one molecular structure"
				/>
			</label>
			{error && (
				<p className="error" role="alert">
					{error}
				</p>
			)}
			<Btn type="submit" kind="plain" disabled={busy || !smiles.trim()}>
				Open structure
			</Btn>
		</form>
	);
}
function Register({ design, campaigns, done }) {
	const [error, setError] = useState(""),
		[busy, setBusy] = useState(false);
	return (
		<form
			onSubmit={async (e) => {
				e.preventDefault();
				setBusy(true);
				const f = new FormData(e.currentTarget);
				try {
					const fields = {
						name: design.name,
						smiles: design.smiles,
						purpose: "review",
						reference: "",
						...Object.fromEntries(
							["assay", "condition", "batch"].map((k) => [
								k,
								String(f.get(k)).trim(),
							]),
						),
					};
					if (!fields.assay || !fields.condition || !fields.batch)
						throw new Error("Enter a method, conditions and physical lot ID.");
					await campaigns.updateDraft((d) => {
						const live = (d.designs || []).find((x) => x.id === design.id);
						if (!live || live.material)
							throw new Error("This design was already registered or changed.");
						const sourceCSV = appendDesign(d.sourceCSV, fields),
							records = assignSampleIds(window.BatchLab.parseCSV(sourceCSV));
						if (records.length > 500)
							throw new Error("The campaign is at the 500-row limit.");
						const material = {
							sampleId: records.at(-1).sampleId,
							...fields,
							registeredAt: new Date().toISOString(),
						};
						return {
							sourceCSV,
							filename: d.filename || "Design samples",
							rowCount: records.length,
							designs: d.designs.map((x) =>
								x.id === design.id ? { ...x, material } : x,
							),
							audit: [
								...(d.audit || []),
								event(
									"Physical sample registered",
									design.name +
										" · " +
										fields.batch +
										" · " +
										material.sampleId,
								),
							],
						};
					});
					done();
				} catch (e) {
					setError(e.message);
				} finally {
					setBusy(false);
				}
			}}
		>
			<p className="note">
				Register an available material for {design.name}. Its structure and
				design lineage stay linked to the candidate review.
			</p>
			{[
				["batch", "Physical lot ID"],
				["assay", "Assay or method with version"],
				["condition", "Measurement conditions"],
			].map(([key, label]) => (
				<label key={key}>
					{label}
					<input className="formfield" required name={key} maxLength={180} />
				</label>
			))}
			{error && <p className="error">{error}</p>}
			<Btn type="submit" kind="plain" disabled={busy}>
				Register in candidate review
			</Btn>
		</form>
	);
}
export function DesignSeries({ campaigns, inspect, library, fromSmiles, go }) {
	const [sample, setSample] = useState(null),
		[search, setSearch] = useState("");
	const campaign = campaigns.active,
		designs = (campaign?.draft?.designs || []).filter((d) =>
			[d.name, d.parentName, d.hypothesis]
				.join(" ")
				.toLowerCase()
				.includes(search.toLowerCase()),
		);
	return (
		<>
			<div className="workhead">
				<div>
					<small>{campaign?.name || "Active campaign"}</small>
					<h1>Design series</h1>
					<p>
						Track proposed structures, their parent compounds and the samples
						registered for testing.
					</p>
				</div>
				<div className="workactions">
					<Btn onClick={fromSmiles}>Enter SMILES</Btn>
					<Btn kind="plain" onClick={library}>
						<Library />
						Choose a starting compound
					</Btn>
				</div>
			</div>
			<div className="opspanel">
				<div className="ops-panelhead">
					<h2>Proposed structures</h2>
					<input
						type="search"
						className="formfield"
						aria-label="Search designs"
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						placeholder="Search designs"
					/>
				</div>
				{designs.length ? (
					<div className="designgrid">
						{designs.map((d) => (
							<article className="designcard" key={d.id}>
								<div className="designfigure">
									<img alt={d.name + " structure"} src={imageUrl(d)} />
									<span className="pill">
										{d.material ? "Sample registered" : "Proposed"}
									</span>
								</div>
								<h3>{d.name}</h3>
								<p className="lineage">
									<GitBranch size={14} />
									{d.parentName}
								</p>
								<div className="designmeasures">
									<span>
										Δ logP{" "}
										<b>
											{d.deltaLogP > 0 ? "+" : ""}
											{display(d.deltaLogP, 2)}
										</b>
									</span>
									<span>
										Δ TPSA{" "}
										<b>
											{d.deltaTpsa > 0 ? "+" : ""}
											{display(d.deltaTpsa, 2)}
										</b>
									</span>
								</div>
								{d.hypothesis && <p>{d.hypothesis}</p>}
								<div className="buttonrow">
									<AnalyzeStructure
										structure={d}
										measurements={campaign?.draft?.measurements || []}
									/>
									<Btn onClick={() => inspect(d)}>Open structure</Btn>
									{d.material ? (
										<Btn onClick={() => go("screening")}>Review sample</Btn>
									) : (
										<Btn kind="plain" onClick={() => setSample(d)}>
											Register sample
										</Btn>
									)}
								</div>
							</article>
						))}
					</div>
				) : (
					<div className="opsempty">
						<GitBranch size={24} />
						<h3>
							{search
								? "No matching designs"
								: "Start a design from a known molecule"}
						</h3>
						<p>
							Choose a compound, edit one group in Structure studio and save the
							comparison to this series. A sample enters the review queue after
							you register its physical lot.
						</p>
						<Btn onClick={library}>Browse compound library</Btn>
					</div>
				)}
			</div>
			<Dialog
				open={!!sample}
				onOpenChange={(open) => {
					if (!open) setSample(null);
				}}
			>
				<DialogContent className="dialog">
					<DialogTitle>Register physical sample</DialogTitle>
					<DialogDescription className="sr">
						Link the proposed structure to a physical lot and a planned
						measurement.
					</DialogDescription>
					{sample && (
						<Register
							design={sample}
							campaigns={campaigns}
							done={() => {
								setSample(null);
								go("screening");
							}}
						/>
					)}
				</DialogContent>
			</Dialog>
		</>
	);
}
