import React, { useMemo, useRef, useState } from "react";
import {
	Download,
	FilePlus2,
	FlaskConical,
	Import,
	Microscope,
} from "lucide-react";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "./components/ui/dialog";
import { Btn, Marker } from "./visual";
import { sampleId, event as workflowEvent } from "./workflow";
import {
	readResultsCsv,
	resultColumns,
	resultScopes,
	resultsCsv,
	validateResults,
} from "./results-data";
import styles from "./results.css?inline";

const format = (x) =>
	Number.isFinite(x)
		? Number(x.toPrecision(7)).toString()
		: "Outside numeric range";
const labelFor = {
	method: "Measurement method / version",
	endpoint: "Measured endpoint",
	value: "Observed numeric value",
	unit: "Unit",
	run_id: "Laboratory run ID",
	replicate_id: "Replicate ID",
	source: "Source record or file",
};
function download(text, name) {
	const url = URL.createObjectURL(
		new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function Issues({ issues }) {
	if (!issues.length) return null;
	return (
		<div className="ar-issue" role="alert">
			<strong>
				Review {issues.length} input {issues.length === 1 ? "issue" : "issues"}
			</strong>
			<ul>
				{issues.slice(0, 12).map((e, i) => (
					<li key={i}>
						Row {e.line}
						{e.id ? " · " + e.id : ""} · {e.message}
					</li>
				))}
			</ul>
			{issues.length > 12 && <p>Showing the first 12 issues.</p>}
		</div>
	);
}
function ResultsEntry({ samples, existing, onCommit, mode }) {
	const [selected, setSelected] = useState(samples.keys().next().value || "");
	const [fields, setFields] = useState({
		method: "",
		endpoint: "",
		value: "",
		unit: "",
		run_id: "",
		replicate_id: "",
		qc: "",
		source: "",
	});
	const [raw, setRaw] = useState(""),
		[error, setError] = useState(""),
		[preview, setPreview] = useState(null),
		[saving, setSaving] = useState(false);
	const file = useRef();
	const current = samples.get(selected);
	const template = () => {
		const blanks = [...samples.values()].map((s) => ({
			sample_id: s.sampleId,
			assay: s.assay,
			condition: s.condition,
		}));
		download(resultsCsv(blanks), "pharmacraft-result-template.csv");
	};
	function check(e) {
		e.preventDefault();
		setError("");
		setPreview(null);
		try {
			const input =
				mode === "import"
					? readResultsCsv(raw)
					: [
							{
								...fields,
								sample_id: selected,
								assay: current?.assay || "",
								condition: current?.condition || "",
							},
						];
			setPreview(validateResults(input, samples, existing));
		} catch (err) {
			setError(err.message);
		}
	}
	function change(fn) {
		setPreview(null);
		setError("");
		fn();
	}
	async function readFile(e) {
		const f = e.target.files?.[0];
		if (!f) return;
		try {
			if (f.size > 2 * 1024 * 1024)
				throw Error("Choose a CSV file under 2 MiB.");
			const txt = await f.text();
			change(() => setRaw(txt));
		} catch (err) {
			setError(err.message);
			setPreview(null);
		}
	}
	return (
		<>
			<form onSubmit={check}>
				{mode === "import" ? (
					<>
						<p className="note">
							Use the sample ID, assay and condition from the campaign handoff.
							Give each observation a source, method, unit, run, replicate and
							QC status (pass, review or fail).
						</p>
						<div className="ar-actions">
							<Btn onClick={() => file.current?.click()}>
								<Import />
								Choose result CSV
							</Btn>
							<Btn onClick={template}>
								<Download />
								Blank template
							</Btn>
						</div>
						<input
							type="file"
							accept=".csv,text/csv"
							hidden
							ref={file}
							onChange={readFile}
						/>
						<label>
							Result CSV
							<textarea
								rows="6"
								value={raw}
								required
								className="ar-field monofield"
								onChange={(e) => change(() => setRaw(e.target.value))}
								placeholder={resultColumns.join(",")}
							/>
						</label>
					</>
				) : (
					<>
						<p className="note">
							Record the observed value as reported by the laboratory. Give each
							independent reading its own replicate ID.
						</p>
						<div className="ar-form">
							<label className="ar-span">
								Campaign sample
								<select
									className="ar-field"
									required
									value={selected}
									onChange={(e) => change(() => setSelected(e.target.value))}
								>
									{[...samples.values()].map((r) => (
										<option key={r.sampleId} value={r.sampleId}>
											{r.name} · {r.sampleId}
										</option>
									))}
								</select>
							</label>
							{current && (
								<p className="note ar-span">
									{current.assay} · {current.condition}
								</p>
							)}
							{Object.entries(labelFor).map(([k, label]) => (
								<label key={k}>
									{label}
									<input
										className="ar-field"
										required
										maxLength="1024"
										value={fields[k]}
										inputMode={k === "value" ? "decimal" : "text"}
										onChange={(e) =>
											change(() =>
												setFields({ ...fields, [k]: e.target.value }),
											)
										}
									/>
								</label>
							))}
							<label>
								QC status
								<select
									required
									className="ar-field"
									value={fields.qc}
									onChange={(e) =>
										change(() => setFields({ ...fields, qc: e.target.value }))
									}
								>
									<option value="">Choose status</option>
									<option value="pass">Pass</option>
									<option value="review">Needs review</option>
									<option value="fail">Fail</option>
								</select>
							</label>
						</div>
					</>
				)}
				<div className="ar-actions">
					<Btn
						type="submit"
						disabled={mode === "import" ? !raw.trim() : !current}
					>
						Check results
					</Btn>
				</div>
			</form>
			{error && (
				<p role="alert" className="ar-issue">
					{error}
				</p>
			)}
			{preview && (
				<>
					<Issues issues={preview.errors} />
					<p className="ar-readings">
						{preview.added.length} new · {preview.repeated} already recorded ·{" "}
						{preview.errors.length} to correct
					</p>
					{preview.added.length > 0 && (
						<div className="ar-table">
							<table>
								<thead>
									<tr>
										<th>Sample</th>
										<th>Endpoint</th>
										<th>Reading</th>
										<th>QC</th>
									</tr>
								</thead>
								<tbody>
									{preview.added.slice(0, 8).map((r, i) => (
										<tr key={i}>
											<td>{r.sample_name}</td>
											<td>{r.endpoint}</td>
											<td>
												{r.value} {r.unit}
											</td>
											<td>{r.qc}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
					<div className="ar-actions">
						<Btn
							kind="plain"
							disabled={
								saving || !!preview.errors.length || !preview.added.length
							}
							onClick={async () => {
								setSaving(true);
								setError("");
								try {
									await onCommit(preview.added);
								} catch (err) {
									setError(err.message || "The results could not be saved.");
								} finally {
									setSaving(false);
								}
							}}
						>
							Record {preview.added.length}{" "}
							{preview.added.length === 1 ? "observation" : "observations"}
						</Btn>
					</div>
				</>
			)}
		</>
	);
}
function ScopeComparison({ groups }) {
	const [selected, setSelected] = useState(""),
		[first, setFirst] = useState(""),
		[second, setSecond] = useState("");
	const relevant = groups.filter((g) => g.samples.size >= 2);
	const g = relevant.find((s) => s.key === selected) || relevant[0];
	if (!g)
		return (
			<p className="ar-empty">
				A comparison appears when two campaign samples have QC-passed readings
				for the same assay, condition, method, endpoint and unit.
			</p>
		);
	const choices = [...g.samples.values()];
	const a = g.samples.get(first) || choices[0];
	const b =
		(second !== a.id && g.samples.get(second)) ||
		choices.find((s) => s.id !== a.id);
	// Summing pre-scaled values avoids overflow from repeated finite observations.
	const mean = (s) =>
		s.values.reduce((total, v) => total + v / s.values.length, 0);
	return (
		<>
			<div className="ar-controls">
				<label>
					Matched context
					<select
						className="ar-field"
						value={g.key}
						onChange={(e) => {
							setSelected(e.target.value);
							setFirst("");
							setSecond("");
						}}
					>
						{relevant.map((x) => (
							<option key={x.key} value={x.key}>
								{[
									x.profile.assay,
									x.profile.condition,
									x.profile.method,
									x.profile.endpoint,
									x.profile.unit,
								].join(" · ")}
							</option>
						))}
					</select>
				</label>
			</div>
			<div className="ar-controls">
				<label>
					First sample
					<select
						className="ar-field"
						value={a.id}
						onChange={(e) => setFirst(e.target.value)}
					>
						{choices.map((s) => (
							<option key={s.id} value={s.id}>
								{s.name} · {s.id}
							</option>
						))}
					</select>
				</label>
				<label>
					Second sample
					<select
						className="ar-field"
						value={b.id}
						onChange={(e) => setSecond(e.target.value)}
					>
						{choices
							.filter((s) => s.id !== a.id)
							.map((s) => (
								<option key={s.id} value={s.id}>
									{s.name} · {s.id}
								</option>
							))}
					</select>
				</label>
			</div>
			<p className="ar-summary">
				<strong>
					Difference of observed means · {format(mean(b) - mean(a))}{" "}
					{g.profile.unit}
				</strong>
				<br />
				{a.name} {format(mean(a))} ({a.values.length} readings) · {b.name}{" "}
				{format(mean(b))} ({b.values.length} readings).
			</p>
			<p className="note">
				Second sample minus first. Means include every QC-passed reading in this
				context. Review run and replicate IDs below before interpreting the
				difference.
			</p>
		</>
	);
}
export function AssayResults({ campaigns, rows = [], inspect }) {
	const active = campaigns?.active;
	const [dialog, setDialog] = useState(null),
		[notice, setNotice] = useState(""),
		[sampleFilter, setSampleFilter] = useState("");
	const measurements = active?.draft?.measurements || [];
	const samples = useMemo(
		() =>
			new Map(
				rows
					.filter(
						(r) =>
							r.valid &&
							r.assay &&
							r.condition &&
							r.purposeType !== "historical" &&
							r.status !== "historical",
					)
					.map((r) => {
						const id = r.sampleId || sampleId(r);
						return [id, { ...r, sampleId: id }];
					}),
			),
		[rows],
	);
	const groups = useMemo(
		() => resultScopes(measurements, samples),
		[measurements, samples],
	);
	const linked = (m) => {
		const s = samples.get(m.sample_id);
		return s && s.assay === m.assay && s.condition === m.condition;
	};
	const linkedResults = measurements.filter(linked);
	const flagged = measurements.filter((m) => !linked(m) || m.qc !== "pass");
	const availableFilters = [
		...new Map(
			measurements.map((m) => [
				m.sample_id,
				samples.get(m.sample_id)?.name || m.sample_name || m.sample_id,
			]),
		).entries(),
	];
	const activeFilter = availableFilters.some(([key]) => key === sampleFilter)
		? sampleFilter
		: "";
	const visibleMeasurements = activeFilter
		? measurements.filter((m) => m.sample_id === activeFilter)
		: measurements;
	async function commit(list) {
		const validation = validateResults(list, samples, measurements);
		if (validation.errors.length || !validation.added.length) {
			setNotice(
				"These results are already recorded or conflict with current records. Recheck the import.",
			);
			setDialog(null);
			return;
		}
		let stored = 0;
		await campaigns.updateDraft((d) => {
			const history = d.measurements || [];
			const pending = validateResults(list, samples, history);
			if (pending.errors.length) throw Error(pending.errors[0].message);
			if (!pending.added.length) return {};
			stored = pending.added.length;
			return {
				measurements: [...history, ...pending.added],
				audit: [
					...(d.audit || []),
					workflowEvent(
						"Results recorded",
						pending.added.length +
							" observations from " +
							new Set(pending.added.map((m) => m.source)).size +
							" source record(s). Runs: " +
							[...new Set(pending.added.map((m) => m.run_id))].join(", "),
					),
				],
			};
		});
		setNotice(
			stored
				? "Recorded " +
						stored +
						" laboratory " +
						(stored === 1 ? "observation." : "observations.")
				: "No new observations were recorded.",
		);
		setDialog(null);
	}
	return (
		<>
			<style>{styles}</style>
			<div className="pagehead">
				<div>
					<Marker>EXPERIMENTAL READOUTS</Marker>
					<h1>
						Assay results<span className="punct">.</span>
					</h1>
				</div>
				<div className="ar-actions">
					<Btn
						disabled={!samples.size}
						onClick={() => {
							setNotice("");
							setDialog("entry");
						}}
					>
						<FilePlus2 />
						Enter result
					</Btn>
					<Btn
						kind="plain"
						disabled={!samples.size}
						onClick={() => {
							setNotice("");
							setDialog("import");
						}}
					>
						<Import />
						Import results
					</Btn>
				</div>
			</div>
			<p className="note">
				Link laboratory observations to campaign samples and compare matched
				readouts. Calculated molecular properties are available in the studio.
			</p>
			<div className="ar-tiles">
				<div>
					<small>Observed readings</small>
					<strong>{measurements.length}</strong>
				</div>
				<div>
					<small>Linked samples measured</small>
					<strong>{new Set(linkedResults.map((m) => m.sample_id)).size}</strong>
				</div>
				<div>
					<small>QC or link issues</small>
					<strong>{flagged.length}</strong>
				</div>
			</div>
			{notice && (
				<p className="ar-summary" role="status">
					{notice}
				</p>
			)}
			{!samples.size && (
				<p className="note">
					Open or import a campaign batch with valid structures, assays and
					conditions to enter returning measurements.
				</p>
			)}
			<section className="ar-panel">
				<h2>Compare measured values</h2>
				<ScopeComparison groups={groups} />
			</section>
			<section className="ar-panel">
				<h2>Laboratory observations</h2>
				{measurements.length ? (
					<>
						<p className="note">
							Each observation keeps its original unit, method, source and QC
							disposition.
						</p>
						<div className="ar-controls">
							<label>
								Filter observations by sample
								<select
									className="ar-field"
									value={activeFilter}
									onChange={(e) => setSampleFilter(e.target.value)}
								>
									<option value="">All measured samples</option>
									{availableFilters.map(([id, name]) => (
										<option value={id} key={id}>
											{name} · {id}
										</option>
									))}
								</select>
							</label>
						</div>
						<div className="ar-table">
							<table>
								<thead>
									<tr>
										<th>Sample</th>
										<th>Measured endpoint</th>
										<th>Observed value</th>
										<th>Assay / condition</th>
										<th>Run / replicate / source</th>
										<th>QC</th>
										<th>Structure</th>
									</tr>
								</thead>
								<tbody>
									{[...visibleMeasurements].reverse().map((m, i) => (
										<tr
											key={[
												m.sample_id,
												m.run_id,
												m.replicate_id,
												m.method,
												m.endpoint,
												i,
											].join(":")}
										>
											<td>
												{samples.get(m.sample_id)?.name ||
													m.sample_name ||
													"Unlinked sample"}
												<small>{m.sample_id}</small>
											</td>
											<td>
												{m.endpoint}
												<small>{m.method}</small>
											</td>
											<td>
												{format(m.value)} {m.unit}
											</td>
											<td>
												{m.assay}
												<small>{m.condition}</small>
											</td>
											<td>
												{m.run_id} · {m.replicate_id}
												<small>{m.source}</small>
											</td>
											<td>
												<span
													className={
														"ar-qc " +
														(m.qc === "pass" && linked(m) ? "" : "warn")
													}
												>
													{!linked(m) ? "Check sample link" : m.qc}
												</span>
											</td>
											<td>
												<Btn
													disabled={!linked(m)}
													onClick={() => inspect(samples.get(m.sample_id))}
												>
													<FlaskConical />
													Open studio
												</Btn>
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
						<div className="ar-actions">
							<Btn
								onClick={() =>
									download(
										resultsCsv(measurements),
										"pharmacraft-measurements.csv",
									)
								}
							>
								<Download />
								Export readings
							</Btn>
						</div>
					</>
				) : (
					<div className="ar-empty">
						<Microscope size={28} aria-hidden="true" />
						<p>
							When laboratory data arrives, import the return CSV or enter one
							reading. Preserve separate rows for repeat measurements.
						</p>
					</div>
				)}
			</section>
			<Dialog
				open={!!dialog}
				onOpenChange={(v) => {
					if (!v) setDialog(null);
				}}
			>
				<DialogContent className="dialog ar-dialog">
					<DialogTitle>
						{dialog === "import"
							? "Import laboratory results"
							: "Enter a laboratory result"}
					</DialogTitle>
					<DialogDescription className="sr">
						Record a measured value linked to its sample, assay context and
						source.
					</DialogDescription>
					{dialog && (
						<ResultsEntry
							key={(active?.id || "") + dialog}
							mode={dialog}
							samples={samples}
							existing={measurements}
							onCommit={commit}
						/>
					)}
				</DialogContent>
			</Dialog>
		</>
	);
}
