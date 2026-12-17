import React, { useEffect, useRef, useState } from "react";
import {
	ArrowUpRight, ChartNoAxesCombined, Database,
	Droplets, ExternalLink, FlaskConical, ScanSearch,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./components/ui/dialog";
import { Btn, Formula } from "./visual";
import { display, imageUrl } from "./data";
import { identifyCompound, lookupPubChem } from "./compound-identity";
import { predictSolubility, solubilityModel } from "./solubility-model";
import { TherapeuticPanel } from "./therapeutic.jsx";
import reportStyles from "./structure-report.css?inline";

const percent = (value) => Number.isFinite(value) ? Math.round(100 * value) + "%" : "—";

function SourceLink({ href, children }) {
	return <a className="srpt-link" href={href} target="_blank" rel="noopener noreferrer">{children}<ExternalLink size={13} aria-hidden="true" /></a>;
}

function Registry({ local }) {
	const [online, setOnline] = useState(null);
	const request = useRef(null);
	useEffect(() => () => request.current?.abort(), []);
	async function check() {
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		setOnline({ status: "checking" });
		try {
			const hit = await lookupPubChem(local.inchiKey, { signal: controller.signal });
			if (!controller.signal.aborted) setOnline(hit);
		} catch {
			if (!controller.signal.aborted) setOnline({ status: "unavailable" });
		}
	}
	const match = online?.status === "matched" ? online : local?.status === "matched" ? local : null;
	return (
		<section className="srpt-section" aria-label="Compound identity">
			<h3><Database aria-hidden="true"/>Compound identity</h3>
			{match ? (
				<>
					<span className="srpt-origin">{online?.status === "matched" ? "Live PubChem match" : "Exact match in local references"}</span>
					<h4>{match.name}</h4>
					<div className="srpt-sources">
						<SourceLink href={match.pubchemUrl}>PubChem CID {match.cid}</SourceLink>
						{match.evidenceUrl && <SourceLink href={match.evidenceUrl}>{match.evidenceLabel || "Experimental publication"}</SourceLink>}
					</div>
				</>
			) : local?.status === "unlisted" ? (
				<>
					<p className="srpt-major">Outside the local index</p>
					<p>The local index covers {local.referenceCount} reference structures. A wider search can identify additional records.</p>
					<Btn onClick={check} disabled={online?.status === "checking"}><ScanSearch size={15}/> {online?.status === "checking" ? "Checking PubChem…" : "Check PubChem online"}</Btn>
					<small className="srpt-hint">Sends only this InChIKey to PubChem.</small>
					<div role="status">
						{online?.status === "not-found" && <p className="srpt-notice">PubChem returned no record for this exact key. Other registries and publications may contain it.</p>}
						{online?.status === "unavailable" && <p className="srpt-notice">The online check could not be completed. You can retry when PubChem is available.</p>}
					</div>
				</>
			) : <p className="srpt-notice">A standard InChIKey could not be verified for this structure.</p>}
			{local?.inchiKey && <div className="srpt-id"><small>Standard InChIKey</small><code>{local.inchiKey}</code></div>}
		</section>
	);
}

function PredictionInterval({ prediction }) {
	const { lower, upper, logS } = prediction;
	const low = Math.min(-8, Math.floor(lower)), high = Math.max(1, Math.ceil(upper));
	const position = (value) => (100 * (value - low) / (high - low)) + "%";
	return (
		<div className="srpt-interval">
			<div className="srpt-ruler" aria-hidden="true">
				<span className="srpt-band" style={{ left: position(lower), width: (100 * (upper - lower) / (high - low)) + "%" }} />
				<i style={{ left: position(logS) }} />
			</div>
			<div className="srpt-ticks" aria-hidden="true"><span>{low} logS</span><span>{high} logS</span></div>
			<p><strong>{display(lower)} to {display(upper)}</strong> · nominal {percent(solubilityModel.nominalCoverage)} prediction interval</p>
		</div>
	);
}

function Solubility({ prediction }) {
	const estimated = prediction?.status === "estimated";
	const overlap = {
		train: "This exact structure was used to train the model.",
		calibration: "This exact structure was used to calibrate the interval.",
		test: "This exact structure belongs to the held-out test set.",
	}[prediction?.datasetSplit];
	return (
		<section className="srpt-section srpt-water" aria-label="Aqueous solubility">
			<h3><Droplets aria-hidden="true"/>Aqueous solubility</h3>
			{estimated ? (
				<>
					<span className="srpt-origin">Model estimate</span>
					<div className="srpt-estimate">{display(prediction.logS)} <span>logS · log₁₀(mol/L)</span></div>
					<PredictionInterval prediction={prediction}/>
				</>
			) : (
				<>
					<strong className="srpt-major">{prediction?.status === "out-of-domain" ? "Outside model scope" : "Estimate unavailable"}</strong>
					<p>{prediction?.reason || "The model could not calculate its inputs from this structure."}</p>
				</>
			)}
			{overlap && <p className="srpt-notice">{overlap}</p>}
			<p className="srpt-footnote">Water solubility varies with pH, temperature and solid form. The model uses molecular structure alone.</p>
		</section>
	);
}

function ConcentrationCheck({ prediction }) {
	const [target, setTarget] = useState("");
	const concentration = Number(target);
	const valid = target.trim() && Number.isFinite(concentration) && concentration > 0;
	const targetLogS = valid ? Math.log10(concentration) - 6 : null;
	let feedback = "";
	if (valid) {
		if (targetLogS > prediction.upper)
			feedback = "The target exceeds the estimated interval. Prioritize a solubility measurement at the assay conditions.";
		else if (targetLogS < prediction.lower)
			feedback = "The target is below the estimated interval. Confirm solubility at the intended pH, temperature and sample form.";
		else feedback = "The target falls inside the estimated interval. A measurement at the assay conditions would resolve the uncertainty.";
	}
	return (
		<details className="srpt-method">
			<summary><Droplets size={16}/> Check an assay concentration</summary>
			<div className="srpt-target">
				<label>Planned concentration (µM)
					<input className="formfield" type="number" min="0" step="any" placeholder="e.g. 100" value={target} onChange={e => setTarget(e.target.value)} />
				</label>
				<p aria-live="polite">{target ? (feedback || "Enter a positive concentration in micromoles per litre.") : "Enter a target to compare it with the estimated aqueous solubility interval."}</p>
			</div>
		</details>
	);
}

function ModelDetails({ onClose }) {
	const { splits, test } = solubilityModel;
	return (
		<details className="srpt-method">
			<summary><ChartNoAxesCombined size={16}/> Model performance and scope</summary>
			<div>
				<p>Experimental aqueous solubility from the Delaney dataset. Chemical scaffold groups were held apart across training, calibration and testing.</p>
				<dl className="srpt-stats">
					<div><dt>Test mean absolute error</dt><dd>{display(test.mae)} logS</dd></div>
					<div><dt>Test interval coverage</dt><dd>{percent(test.coverage)}</dd></div>
					<div><dt>Train / calibration / test</dt><dd>{splits.train} / {splits.calibration} / {splits.test}</dd></div>
				</dl>
				<p>The model returned estimates for {test.count} of {test.totalCount} held-out compounds. Both test metrics use those {test.count} estimates.</p>
				<div className="srpt-sources">
					<a href="#validation" className="srpt-link" onClick={onClose}>Explore held-out results <ArrowUpRight size={14} aria-hidden="true"/></a>
					<SourceLink href="https://doi.org/10.1021/ci034243x">Delaney study</SourceLink>
				</div>
				<small className="srpt-hint">Model version · {solubilityModel.version}</small>
			</div>
		</details>
	);
}

function Observations({ design, measurements }) {
	const lot = design.material;
	const linked = lot ? measurements.filter(m => m.sample_id === lot.sampleId && m.assay === lot.assay && m.condition === lot.condition) : [];
	return (
		<details className="srpt-method">
			<summary><FlaskConical size={16}/> Campaign measurements <span className="srpt-count">{linked.length}</span></summary>
			<div>
				{linked.length ? <ul className="srpt-results">{linked.map(m => (
					<li key={JSON.stringify([m.method,m.endpoint,m.run_id,m.replicate_id])}>
						<b>{m.endpoint} · {m.value} {m.unit}</b>
						<span>{m.method} · {m.condition} · QC {m.qc} · {m.run_id} / {m.replicate_id}</span>
					</li>
				))}</ul> : <p>{lot ? "Measurements will appear here when assay results are recorded for this sample and condition." : "This proposal has no registered physical sample. Measurements appear here after a lot and its assay results are recorded."}</p>}
			</div>
		</details>
	);
}

async function fromStructure(smiles, signal) {
	const rd = await window.PharmaEditor.loadEngine();
	if (signal.aborted) return null;
	const mol = rd.get_mol(smiles);
	if (!mol) throw Error("Unreadable structure");
	try {
		const record = window.PharmaEditor.recordFromMol(rd, mol, null);
		// The editor draws on a dark canvas. Render fresh, dark bonds for this light report.
		const svg = mol.get_svg_with_highlights(JSON.stringify({
			width: 250,
			height: 120,
			clearBackground: false,
			addStereoAnnotation: true,
		})).replace(/#00CC00/gi, "#2d703e").replace(/#CCCC00/gi, "#8b651d");
		return { record: { ...record, svg }, prediction: predictSolubility(record) };
	} finally {
		mol.delete();
	}
}

function Report({ structure, measurements, onClose, parent }) {
	const [data, setData] = useState(null);
	const smiles = structure.smiles;
	const parentSmiles = parent?.smiles || structure.parentSmiles;
	useEffect(() => {
		const controller = new AbortController();
		Promise.allSettled([
			identifyCompound(smiles),
			fromStructure(smiles, controller.signal),
			parentSmiles ? fromStructure(parentSmiles, controller.signal) : null,
		]).then(([identity, model, original]) => {
			if (!controller.signal.aborted) setData({
				original: original.status === "fulfilled" ? original.value?.record : null,
				identity: identity.status === "fulfilled" ? identity.value : null,
				model: model.status === "fulfilled" ? model.value : null,
			});
		});
		return () => controller.abort();
	}, [smiles, parentSmiles]);
	const record = data?.model?.record || structure;
	return (
		<>
			<style>{reportStyles}</style>
			<div className="srpt-header">
				<DialogTitle>Structure analysis</DialogTitle>
				<DialogDescription>{structure.name || "Edited structure"}</DialogDescription>
			</div>
			<div className="srpt-molecule">
				{record.svg && <img alt="" src={imageUrl(record)} />}
				<div><span>Molecular formula</span><strong><Formula value={record.formula || "—"}/></strong></div>
				<div><span>Molecular weight</span><strong>{display(record.mw)} <small>g/mol</small></strong></div>
				<div><span>Crippen logP</span><strong>{display(record.logp)}</strong></div>
			</div>
			{data ? <>
				<TherapeuticPanel record={record} identity={data.identity} parent={data.original} onNavigate={onClose}/>
				<div className="srpt-grid">
					<Registry local={data.identity}/>
					<Solubility prediction={data.model?.prediction}/>
				</div>
				{data.model?.prediction?.status === "estimated" && <ConcentrationCheck prediction={data.model.prediction}/>}
				<ModelDetails onClose={onClose}/>
				{measurements && <Observations design={structure} measurements={measurements}/>}
			</> : <p className="srpt-loading" role="status"><ScanSearch size={18}/> Reading the structure on this device…</p>}
		</>
	);
}

export function AnalyzeStructure({ structure, measurements, parent }) {
	const [open, setOpen] = useState(false);
	const content = useRef(null);
	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild><Btn disabled={!structure?.smiles}><ScanSearch size={16}/>Analyze structure</Btn></DialogTrigger>
			<DialogContent ref={content} className="dialog srpt-dialog" onOpenAutoFocus={event => {
				event.preventDefault();
				content.current?.focus({ preventScroll: true });
			}}>
				{open && <Report parent={parent} key={structure.smiles} structure={structure} measurements={measurements} onClose={()=>setOpen(false)}/>}
			</DialogContent>
		</Dialog>
	);
}
