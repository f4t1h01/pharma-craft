import React, { useState } from "react";
import { ChartNoAxesCombined, ChevronRight, Download, Eye, EyeOff, FlaskConical } from "lucide-react";
import measurements from "../../../research/solubility/holdout.json";
import { solubilityModel as model } from "./solubility-model";
import { TherapeuticValidation } from "./therapeutic-validation";
import { Btn } from "./visual";
import styles from "./validation.css?inline";

const supported = measurements.filter((row) => Number.isFinite(row.logS));
const ranked = [...supported].sort((a, b) => a.logS - b.logS || a.id.localeCompare(b.id));
const threshold = -4;
const belowThreshold = (row) => row.measured < threshold;
const lowCount = supported.filter(belowThreshold).length;
const short = (value) => Number.isFinite(value) ? value.toFixed(2) : "—";
function displayName(row) {
	// Some source names include a measured concentration, which would disclose a hidden outcome.
	const name = row.name?.replace(/\(\s*\d+[.,\d]*\s*(?:mg|[uµμ]g|g|mol)\s*\/\s*(?:ml|l)\s*\)/gi, "");
	return name?.trim() || row.id;
}

function exportReview(slots) {
	const queued = new Set(ranked.slice(0, slots).map((row) => row.id));
	const report = {
		source: "MoleculeNet Delaney / ESOL",
		sourceUrl: "https://deepchem.readthedocs.io/en/latest/api_reference/moleculenet.html#delaney-datasets",
		modelVersion: model.version,
		endpoint: "Aqueous solubility, log10(mol/L)",
		selection: { slots, rule: "Lowest predicted logS among supported test structures", measuredLowThreshold: threshold },
		medianBaseline: model.medianBaseline,
		test: model.test,
		rows: measurements.map((r) => ({ ...r, inVerificationQueue: queued.has(r.id) })),
	};
	const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = "pharmacraft-solubility-holdout.json";
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function AgreementPlot({ revealed, selected, queue }) {
	const values = supported.flatMap((r) => revealed ? [r.logS, r.measured] : [r.logS]);
	const lo = Math.floor(Math.min(...values) / 2) * 2;
	const hi = Math.ceil(Math.max(...values) / 2) * 2;
	const ticks = [];
	for (let t = lo; t <= hi; t += 2) ticks.push(t);
	const x = (v) => 55 + (v - lo) / (hi - lo) * 505;
	const y = (v) => 204 - (v - lo) / (hi - lo) * 176;
	// Prior to reveal the histogram depends only on model output.
	const bins = Array.from({ length: hi - lo }, (_, i) => ({
		left: lo + i, count: supported.filter((r) => r.logS >= lo + i && (i === hi-lo-1 ? r.logS <= hi : r.logS < lo+i+1)).length,
	}));
	const maxBin = Math.max(1, ...bins.map((b) => b.count));
	return (
		<figure className="val-plot" aria-label={revealed ? "Comparison of measured and predicted aqueous solubility" : "Distribution of predicted aqueous solubility"}>
			<figcaption><span>{revealed ? "Predicted vs. measured" : "Distribution of predictions"}</span>
				<small>{revealed ? "Diagonal = exact agreement" : "One-unit bins"}</small></figcaption>
			<svg viewBox="0 0 585 251" role="img" aria-label={revealed ? "Scatter plot, predicted logS horizontally and measured logS vertically" : "Histogram of predicted logS on the held-out compounds"}>
				{ticks.map((t) => <g key={t}>
					<line x1={x(t)} x2={x(t)} y1="28" y2="204" className="plot-grid"/>
					<text x={x(t)} y="221" textAnchor="middle">{t}</text>
					{revealed && <><line x1="55" x2="560" y1={y(t)} y2={y(t)} className="plot-grid"/><text x="43" y={y(t)+4} textAnchor="end">{t}</text></>}
				</g>)}
				<text x="55" y="15">{revealed ? "Measured logS" : "Compounds per bin"}</text>
				{revealed ? <>
					<line x1={x(lo)} y1={y(lo)} x2={x(hi)} y2={y(hi)} className="plot-diagonal"/>
					{supported.map((r) => <circle key={r.id} cx={x(r.logS)} cy={y(r.measured)} r={queue.has(r.id) ? 4 : 3} className={queue.has(r.id) ? "plot-queue" : "plot-sample"}><title>{displayName(r)} · predicted {short(r.logS)} · measured {short(r.measured)}</title></circle>)}
					{selected && <circle cx={x(selected.logS)} cy={y(selected.measured)} r="6.5" className="plot-focus" />}
				</> : bins.map(({ left, count }) => {
					const height = 153 * count / maxBin;
					return <g key={left}>
						<rect x={x(left)+2} y={204-height} width={Math.max(1,x(left+1)-x(left)-4)} height={height} rx="2" className="plot-bar" />
						{count > 0 && <text x={(x(left)+x(left+1))/2} y={198-height} textAnchor="middle">{count}</text>}
					</g>;
				})}
				<text x="308" y="245" textAnchor="middle">Predicted logS · log₁₀(mol/L)</text>
			</svg>
			<div className="val-key">{revealed ? <><span><i />Test compounds</span><span><i className="light" />Verification queue</span></> : <span><i className="light" />Predictions for supported test compounds</span>}</div>
		</figure>
	);
}

export function ModelValidation() {
 const [atc,setAtc]=useState(location.hash==="#validation-atc");
 React.useEffect(()=>{
  const update=()=>setAtc(location.hash==="#validation-atc");
  window.addEventListener("hashchange",update);
  return ()=>window.removeEventListener("hashchange",update);
 },[]);
 return <div className="validation-desk">
  <style>{styles}</style>
  <nav className="val-switch" aria-label="Validation study">
   <a href="#validation" aria-current={!atc?"page":undefined}>Solubility</a>
   <a href="#validation-atc" aria-current={atc?"page":undefined}>Therapeutic groups</a>
  </nav>
  <div hidden={atc}><SolubilityValidation/></div>
  {atc&&<TherapeuticValidation/>}
 </div>;
}

function SolubilityValidation() {
	const [revealed, setRevealed] = useState(false);
	const [slots, setSlots] = useState(6);
	const [selectedId, setSelectedId] = useState(ranked[0]?.id);
	const picks = ranked.slice(0, slots);
	const queue = new Set(picks.map((r) => r.id));
	const selected = supported.find((r) => r.id === selectedId);
	const hits = picks.filter(belowThreshold).length;
	const expected = supported.length ? lowCount * picks.length / supported.length : 0;
	return (
		<div className="validation-desk">

			<div className="workhead"><div><h1>Model validation</h1></div>
				<Btn kind="plain" onClick={() => setRevealed(!revealed)}>{revealed ? <EyeOff/> : <Eye/>}{revealed ? "Hide measurements" : "Reveal measurements"}</Btn>
			</div>
			<div className="val-stats">
				<div><small>Held-out structures</small><strong>{measurements.length}</strong></div>
				<div><small>Model coverage</small><strong>{supported.length}<em> / {measurements.length}</em></strong></div>
				<div><small>Model mean absolute error</small><strong>{revealed ? short(model.test.mae) : "—"}</strong></div>
				<div><small>logP-only model error</small><strong>{revealed ? short(model.test.logPBaselineMae) : "—"}</strong></div>
			</div>
			<div className="val-studies">
				<AgreementPlot revealed={revealed} queue={queue} selected={selected}/>
				<section className="val-inspect opspanel"><h2><ChartNoAxesCombined size={19}/> Inspect a prediction</h2>
					<label>Select a held-out compound
						<select className="formfield" value={selectedId ?? ""} onChange={(e) => setSelectedId(e.target.value)}>
							{ranked.map((r) => <option key={r.id} value={r.id}>{r.id} · {displayName(r)}</option>)}
						</select>
					</label>
					{selected && <><div className="val-values"><div><small>Predicted logS</small><strong>{short(selected.logS)}</strong></div>
						<div><small>Measured logS</small><strong>{revealed ? short(selected.measured) : "Hidden"}</strong></div></div>
						<div className="val-interval">Nominal {Math.round(model.nominalCoverage * 100)}% interval <b>{short(selected.lower)} to {short(selected.upper)}</b></div>
						{revealed && <p className="val-note"><b>{(100 * model.test.coverage).toFixed(1)}%</b> of supported test compounds fell inside their interval.</p>}
						<p className="val-note">All values are log₁₀(mol/L). A difference of one unit corresponds to a tenfold difference in concentration.</p></>}
				</section>
			</div>
			<section className="opspanel val-review">
				<div className="ops-panelhead"><div><h2><FlaskConical size={18}/> Verification queue</h2>
					<p>The lowest predicted solubilities get the available slots. Flag a measured value below 100 µmol/L (logS &lt; −4).</p></div>
					<label>Test slots <select className="formfield" value={slots} onChange={(e) => setSlots(Number(e.target.value))}>
						{[3, 6, 12, 24].filter((n) => n <= supported.length).map((n) => <option key={n}>{n}</option>)}</select></label></div>
				{revealed && <p className="val-observed" role="status"><strong>{hits} of {picks.length}</strong> selected compounds measured below the threshold.
					A uniform random selection of {picks.length} from the same {supported.length} compounds would average <strong>{expected.toFixed(1)}</strong>.</p>}
				<div className="table-scroll"><table className="operational"><thead><tr><th>Compound</th><th>Predicted logS</th><th>Measured logS</th><th>Verification result</th></tr></thead>
					<tbody>{picks.map((row) => <tr key={row.id} className={row.id === selectedId ? "val-selected" : ""}>
						<td><button type="button" onClick={() => setSelectedId(row.id)} aria-label={"Inspect " + displayName(row) + " (" + row.id + ")"}>{displayName(row)} <ChevronRight size={13}/></button><small>{row.id}</small></td>
						<td>{short(row.logS)}</td><td>{revealed ? short(row.measured) : "Hidden"}</td>
						<td>{revealed ? (belowThreshold(row) ? "Below threshold" : "At or above threshold") : "Awaiting reveal"}</td>
					</tr>)}</tbody></table></div>
			</section>
			<footer className="val-foot">
				<p>Public retrospective evaluation. Training and test sets use separate chemical scaffold groups. Only published ESOL measurements are shown here. <a href="https://deepchem.readthedocs.io/en/latest/api_reference/moleculenet.html#delaney-datasets" target="_blank" rel="noreferrer">Dataset and endpoint</a></p>
				{revealed && <Btn onClick={() => exportReview(slots)}><Download/>Export all test results</Btn>}
			</footer>
		</div>
	);
}
