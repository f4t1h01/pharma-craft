import React, { useState } from "react";
import {
	Activity,
	Atom,
	BookmarkPlus,
	Box,
	ChartNoAxesCombined,
	Check,
	Cpu,
	Droplet,
	FlaskConical,
	Focus,
	GitCompareArrows,
	Layers3,
	Library as LibraryIcon,
	ScanSearch,
	Search,
	SlidersHorizontal,
	Weight,
} from "lucide-react";
import { Btn, Formula, Marker } from "./visual";
import { AnalyzeStructure } from "./structure-report";
import {
	categories,
	display,
	drugs,
	imageUrl,
	metrics,
	rdkitVersion,
	tanimoto,
	variants,
} from "./data";
const icons = [Weight, Droplet, Layers3, Activity];
const metricNotes = [
	"Average molecular mass",
	"Calculated lipophilicity",
	"Topological surface area",
	"QED score · 0–1",
];
export function Heading({ label, title, aside }) {
	return (
		<div className="secttitle">
			<div>
				<Marker>{label}</Marker>
				<h2>{title}</h2>
			</div>
			{aside}
		</div>
	);
}
export function Filters({ record }) {
	return (
		<>
			<h3>Rule checks</h3>
			{[
				["Lipinski", record.lipinski],
				["Veber", record.veber],
			].map(([name, rule]) => (
				<div className="drow" key={name}>
					<span>{name}</span>
					<span className={"pill " + (!rule.pass ? "warn" : "")}>
						{rule.pass ? "Pass" : "Outside criteria"} · {rule.violations.length}{" "}
						{rule.violations.length === 1 ? "violation" : "violations"}
					</span>
				</div>
			))}
			<div className="drow">
				<span>PAINS alerts</span>
				<strong className={"pill " + (record.pains.length ? "warn" : "")}>
					{record.pains.length}
				</strong>
			</div>
			{record.pains.length > 0 && (
				<p className="note">{record.pains.join(", ")}</p>
			)}
		</>
	);
}
function Guide({ base, choose }) {
	const presets = variants.filter((x) => x.sourceId === base.id);
	const [pick, setPick] = useState(presets[0]?.id || "");
	if (!presets.length) return null;
	const v = presets.find((x) => x.id === pick) || presets[0];
	return (
		<div className="guide">
			<div>
				<div className="minilabel">
					<FlaskConical size={14} /> GUIDED EDIT
				</div>
				{presets.length === 1 ? (
					<strong>{v.action}</strong>
				) : (
					<select
						aria-label="Guided modification"
						value={v.id}
						onChange={(e) => setPick(e.target.value)}
					>
						{presets.map((x) => (
							<option value={x.id} key={x.id}>
								{x.action}
							</option>
						))}
					</select>
				)}
				<p>Predict what will change, then compare the calculated values.</p>
			</div>
			<Btn kind="plain" onClick={() => choose(v)}>
				<GitCompareArrows />
				Run comparison
			</Btn>
		</div>
	);
}
export function Profile({ record, choose }) {
	return (
		<>
			<Heading
				label="DESCRIPTORS"
				title="Molecular properties"
				aside={
					<div className="buttonrow">
						<span className="engine">
							<Cpu size={14} /> RDKit {rdkitVersion}
						</span>
						<AnalyzeStructure structure={record} />
					</div>
				}
			/>
			<div className="metrics">
				{metrics.slice(0, 4).map(([key, title, digits, unit], i) => {
					const Icon = icons[i];
					return (
						<article className="metric" key={key}>
							<div className="metricheader">
								{title}
								<Icon size={18} />
							</div>
							<div className="metricvalue">
								{display(record[key], digits)}
								<small>{unit}</small>
							</div>
							<div className="metricfoot">{metricNotes[i]}</div>
						</article>
					);
				})}
			</div>
			<Guide key={record.id} base={record} choose={choose} />
			<div className="detailsgrid">
				<section className="paper">
					<h3>Structural descriptors</h3>
					{metrics.slice(4).map(([k, label]) => (
						<div className="drow" key={k}>
							<span>{label}</span>
							<span className="num">{record[k]}</span>
						</div>
					))}
					<div className="drow">
						<span>Formal charge</span>
						<span className="num">{record.charge ?? "—"}</span>
					</div>
				</section>
				<section className="paper">
					<Filters record={record} />
					<p className="note">
						These filters describe molecular features. Experimental data are
						needed to assess biological activity.
					</p>
				</section>
			</div>
		</>
	);
}
function PairCard({ role, record, onShow, selected, highlight }) {
	return (
		<div className={"paper comphead " + (selected ? "chosen" : "")}>
			<img src={imageUrl(record, highlight)} alt={record.name + " structure"} />
			<div>
				<small>{role}</small>
				<h3>{record.name}</h3>
				<Formula value={record.formula} />
			</div>
			<button
				className="iconbutton"
				aria-label={"Show " + role.toLowerCase() + " in viewer"}
				title={"Show " + role.toLowerCase() + " in viewer"}
				onClick={onShow}
			>
				<Focus size={16} />
			</button>
		</div>
	);
}
export function Compare({
	saveDesign,
	live,
	base,
	result,
	choose,
	save,
	show,
	active,
	edit,
}) {
	const [pick, setPick] = useState("");
	const options = drugs.filter((r) => r.id !== base.id);
	const custom = pick && options.find((r) => r.id === pick);
	if (!result)
		return (
			<>
				<Heading label="STRUCTURAL ANALYSIS" title="Compare two structures" />
				<Guide key={base.id} base={base} choose={choose} />
				<section className="paper comparepick">
					<h3>Choose a comparison compound</h3>
					<div className="buttonrow">
						<select
							className="formfield"
							aria-label="Comparison compound"
							value={pick}
							onChange={(e) => setPick(e.target.value)}
						>
							<option value="">Select a compound</option>
							{options.map((r) => (
								<option key={r.id} value={r.id}>
									{r.name}
								</option>
							))}
						</select>
						<Btn onClick={() => choose(custom)} disabled={!custom}>
							<GitCompareArrows />
							Compare compounds
						</Btn>
						<Btn onClick={edit}>Open editor</Btn>
					</div>
				</section>
			</>
		);
	const sim = live?.similarity ?? tanimoto(base, result);
	return (
		<>
			<Heading
				label="STRUCTURAL ANALYSIS"
				title="Property comparison"
				aside={
					<div className="buttonrow">
						<AnalyzeStructure structure={result} />
						<Btn onClick={save}>
							<BookmarkPlus />
							Save experiment
						</Btn>
						<Btn kind="plain" onClick={saveDesign}>
							<FlaskConical />
							Save design
						</Btn>
					</div>
				}
			/>
			<div className="comparepair">
				<PairCard
					role="ORIGINAL"
					record={base}
					selected={active.smiles === base.smiles}
					highlight={
						result.sourceId === base.id && result.id === "paracetamol-chloro"
					}
					onShow={() => show(base)}
				/>
				<PairCard
					role="COMPARISON"
					record={result}
					selected={active.smiles === result.smiles}
					highlight={result.id === "paracetamol-chloro"}
					onShow={() => show(result)}
				/>
			</div>
			<div className="simrow">
				<span>
					<GitCompareArrows size={17} />
					Tanimoto similarity
				</span>
				<div className="simmeter" aria-hidden="true">
					<i style={{ width: sim * 100 + "%" }} />
				</div>
				<strong>{display(sim, 3)}</strong>
				<small>
					Morgan · radius 2 · 2048 bits ·{" "}
					{live ? "Python RDKit" : "Local comparison"}
				</small>
			</div>
			<section className="paper tablewrap">
				<table className="resulttable">
					<thead>
						<tr>
							<th>Descriptor</th>
							<th>Original</th>
							<th>Comparison</th>
							<th>Change Δ</th>
						</tr>
					</thead>
					<tbody>
						{metrics.map(([k, title, d, u]) => {
							const original = live?.original[k] ?? base[k],
								modified = live?.modified[k] ?? result[k];
							const diff = live?.deltas[k] ?? modified - original;
							return (
								<tr key={k}>
									<td>
										{title}
										{u ? " (" + u + ")" : ""}
									</td>
									<td>{display(original, d)}</td>
									<td>{display(modified, d)}</td>
									<td className="change">
										{diff > 0 ? "+" : ""}
										{display(diff, d)}
									</td>
								</tr>
							);
						})}
						{[
							["Lipinski violations", "lipinski"],
							["Veber violations", "veber"],
							["PAINS alerts", "pains"],
						].map(([label, k]) => {
							const a = k === "pains" ? base[k] : base[k].violations,
								b = k === "pains" ? result[k] : result[k].violations;
							return (
								<tr key={k}>
									<td>{label}</td>
									<td>{a.length}</td>
									<td>{b.length}</td>
									<td>
										{b.length > a.length ? "+" : ""}
										{b.length - a.length}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
				{result.pains.length > 0 && (
					<p className="note">Comparison alerts · {result.pains.join(", ")}</p>
				)}
			</section>
			<div className="buttonrow rowspace">
				<Btn onClick={() => choose(null)}>
					<SlidersHorizontal />
					Choose another comparison
				</Btn>
				<Btn onClick={edit}>Continue editing</Btn>
			</div>
		</>
	);
}
export function Library({ open }) {
	const [query, setQuery] = useState(""),
		[category, setCategory] = useState("");
	const rows = drugs.filter(
		(r) =>
			(!category || r.category === category) &&
			[r.name, r.cid, r.formula, r.smiles]
				.join(" ")
				.toLowerCase()
				.includes(query.toLowerCase().trim()),
	);
	return (
		<>
			<div className="pagehead">
				<div>
					<Marker>COMPOUND COLLECTION</Marker>
					<h1>
						Compound library<span className="punct">.</span>
					</h1>
				</div>
				<span className="engine">
					{rows.length} of {drugs.length} compounds
				</span>
			</div>
			<div className="libraryfilter">
				<label className="search">
					<Search size={19} />
					<input
						type="search"
						placeholder="Search by name, formula or PubChem CID"
						aria-label="Search compounds"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
				</label>
				<label className="select">
					<span className="sr">Filter by category</span>
					<select
						value={category}
						onChange={(e) => setCategory(e.target.value)}
					>
						<option value="">All categories</option>
						{categories.map((c) => (
							<option key={c}>{c}</option>
						))}
					</select>
				</label>
			</div>
			{rows.length ? (
				<div className="librarygrid">
					{rows.map((r) => (
						<button key={r.id} className="compoundcard" onClick={() => open(r)}>
							<span className="thumb">
								<img loading="lazy" alt="" src={imageUrl(r)} />
							</span>
							<small>CID {r.cid}</small>
							<strong>{r.name}</strong>
							<span>
								{r.category} · <Formula value={r.formula} />
							</span>
						</button>
					))}
				</div>
			) : (
				<div className="empty">
					<ScanSearch />
					<h2>No matching compounds</h2>
					<p>Try a shorter name or clear the category filter.</p>
					<Btn
						onClick={() => {
							setQuery("");
							setCategory("");
						}}
					>
						Clear filters
					</Btn>
				</div>
			)}
		</>
	);
}
