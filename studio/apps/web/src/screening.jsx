import { Audit, Handoff } from "./shell";
import { CampaignControls } from "./campaigns";
import { AssayResults } from "./results";
import { assignSampleIds, event } from "./workflow";
import { DiversityPlanner } from "./diversity";
import React, { useEffect, useRef, useState } from "react";
import {
	Activity,
	Boxes,
	Check,
	ClipboardList,
	Download,
	Eye,
	FileUp,
	FlaskConical,
	Layers3,
	ListFilter,
	ReceiptText,
	ScanLine,
	Settings2,
	ShieldCheck,
	Upload,
	X,
} from "lucide-react";
import {
	Dialog,
	DialogContent,
	DialogTitle,
	DialogDescription,
} from "./components/ui/dialog";
import { Btn, Formula, Marker, Viewport } from "./visual";
import { catalog, drugs, display } from "./data";

const titleFor = {
	pending: "Unreviewed",
	queue: "Queue for lab",
	hold: "Hold for review",
	omit: "Confirmed repeat",
	protected: "Preserve run",
	historical: "Prior result",
	invalid: "Correct input",
};
const statusFor = {
	unique: "Distinct entry",
	review: "Review",
	duplicate: "Review match",
	protected: "Protected run",
	historical: "Historical",
	invalid: "Invalid input",
};
const safeAmount = (text) =>
	text.trim() !== "" && Number.isFinite(Number(text)) && Number(text) >= 0
		? Number(text)
		: null;
const cash = (value, currency) =>
	new Intl.NumberFormat("en", {
		style: "currency",
		currency,
		maximumFractionDigits: 2,
	}).format(value);
function download(text, name) {
	const url = URL.createObjectURL(
		new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function csvCell(value) {
	let s = String(value ?? "");
	if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
	return '"' + s.replaceAll('"', '""') + '"';
}
function assessment(row, limits) {
	if (!row.valid) return [];
	const pairs = [
		["mw", limits.mw, "MW"],
		["logp", limits.logp, "Crippen logP"],
		["tpsa", limits.tpsa, "TPSA"],
	];
	return pairs
		.filter(
			([key, max]) =>
				max !== "" && Number.isFinite(Number(max)) && row[key] > Number(max),
		)
		.map(([, max, label]) => label + " above " + max);
}
function actionOf(row, decisions) {
	if (!row.valid) return "invalid";
	if (row.status === "historical") return "historical";
	if (row.status === "protected") return "protected";
	return decisions[row.id]?.action || "pending";
}
function Inspector({ row, inspect, details }) {
	if (!row)
		return (
			<aside className="inspector opsempty">
				Select a row to inspect its structure.
			</aside>
		);
	const known = catalog.find((x) => x.smiles === row.canonicalSmiles);
	const molecule = known || {
		...row,
		smiles: row.canonicalSmiles,
		dimension: 2,
		atoms: [],
	};
	return (
		<aside className="inspector">
			<div className="inspect-top">
				<div className="ops-caption">SPECIMEN INSPECTOR</div>
				<h2>{known?.name || row.name}</h2>
				<p>
					{row.name} · {row.batch || "No lot"}
				</p>
			</div>
			<div className="mini-stage">
				{row.valid ? (
					<Viewport key={row.sampleId} record={molecule} />
				) : (
					<div className="viewport viewempty">
						<ScanLine size={25} />
						Correct the structure to preview
					</div>
				)}
			</div>
			<div className="mini-profile">
				<div className="drow">
					<span>Formula</span>
					<span className="num">{row.formula || "—"}</span>
				</div>
				<div className="drow">
					<span>Molecular weight</span>
					<span className="num">{display(row.mw)} g/mol</span>
				</div>
				<div className="drow">
					<span>Crippen logP</span>
					<span className="num">{display(row.logp)}</span>
				</div>
				<div className="drow">
					<span>TPSA</span>
					<span className="num">{display(row.tpsa)} Å²</span>
				</div>
				<Btn
					kind="plain"
					disabled={!row.valid}
					onClick={() => inspect(known || row)}
				>
					<FlaskConical />
					Open in structure studio
				</Btn>
				<Btn onClick={details}>Inspect assay context</Btn>
			</div>
		</aside>
	);
}
function ImportForm({ busy, submit }) {
	const [raw, setRaw] = useState(""),
		[name, setName] = useState("Pasted batch"),
		[error, setError] = useState(""),
		file = useRef(null);
	const demo = window.BatchLab?.demoCSV || "";
	async function readFile(e) {
		const f = e.target.files?.[0];
		if (!f) return;
		if (f.size > 2097152) {
			setError("Use a CSV file up to 2 MiB.");
			return;
		}
		try {
			setRaw(await f.text());
			setName(f.name);
			setError("");
		} catch {
			setError("This file could not be read.");
		}
	}
	return (
		<form
			onSubmit={async (e) => {
				e.preventDefault();
				setError("");
				try {
					await submit(raw, name);
				} catch (err) {
					setError(err.message);
				}
			}}
		>
			<p className="note">
				Import up to 500 rows. Screening runs on this device. Replacing the
				batch clears its current decisions.
			</p>
			<div className="buttonrow">
				<Btn onClick={() => file.current.click()}>
					<FileUp />
					Choose CSV
				</Btn>
				<Btn onClick={() => download(demo, "pharmacraft-example.csv")}>
					<Download />
					Example CSV
				</Btn>
			</div>
			<input
				type="file"
				ref={file}
				accept=".csv,text/csv"
				hidden
				onChange={readFile}
			/>
			<label>
				Candidate CSV
				<textarea
					className="formfield monofield"
					rows="7"
					placeholder={"name,smiles,assay,condition,batch,purpose,reference"}
					required
					value={raw}
					onChange={(e) => {
						setRaw(e.target.value);
						setName("Pasted batch");
					}}
				/>
			</label>
			<p className="note">
				Include assay, condition and batch to check for repeats. Label controls,
				replicates and historical results in the purpose column. Use reference
				for a prior run ID.
			</p>
			{error && (
				<p className="error" role="alert">
					{error}
				</p>
			)}
			<Btn kind="plain" type="submit" disabled={busy || !raw.trim()}>
				{busy ? "Screening…" : "Screen candidates"}
			</Btn>
		</form>
	);
}
function ConfirmRepeat({ row, match, confirm }) {
	const [checked, setChecked] = useState(false),
		[note, setNote] = useState("");
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				if (checked && note.trim()) confirm(note.trim());
			}}
		>
			<p className="note">
				<b>{row.name}</b> matches {match?.name || row.matchId} (CSV row{" "}
				{row.matchRowNumber || match?.rowNumber}) on the submitted structure and
				assay context.
			</p>
			{row.matchType === "request" && (
				<p className="note">
					The matching request will be kept in the lab queue. Changing that
					request to a hold or unreviewed will reopen this decision.
				</p>
			)}
			{row.matchReference && (
				<p className="note">Prior run reference · {row.matchReference}</p>
			)}
			<label className="checkline">
				<input
					type="checkbox"
					checked={checked}
					onChange={(e) => setChecked(e.target.checked)}
				/>
				I checked the material, lot, protocol and purpose. This extra run can be
				removed from the proposed order.
			</label>
			<label>
				Reason for the decision
				<input
					className="formfield"
					required
					value={note}
					maxLength={300}
					onChange={(e) => setNote(e.target.value)}
					placeholder="Record the evidence or prior run ID"
				/>
			</label>
			<Btn kind="plain" type="submit" disabled={!checked || !note.trim()}>
				Confirm removal from plan
			</Btn>
		</form>
	);
}
export function Screening({ inspect, page, go, campaigns }) {
	const [rows, setRows] = useState([]),
		[active, setActive] = useState(null),
		[busy, setBusy] = useState(true),
		[error, setError] = useState("");
	const [filter, setFilter] = useState("all"),
		[query, setQuery] = useState(""),
		[dialog, setDialog] = useState(null),
		[candidate, setCandidate] = useState(null);
	const current = campaigns.active,
		draft = current?.draft || {},
		sourceCSV = draft.sourceCSV || "",
		filename = draft.filename || "Candidate list";
	const decisions = draft.decisions || {},
		price = String(draft.price ?? ""),
		currency = draft.currency || "USD",
		limits = { mw: "", logp: "", tpsa: "", ...draft.limits };
	const predicted = safeAmount(price),
		prepared = useRef(null);
	function patch(updater) {
		return campaigns.updateDraft(updater).catch((e) => setError(e.message));
	}
	const setPrice = (value) => patch({ price: value }),
		setCurrency = (value) => patch({ currency: value }),
		setLimits = (value) => patch({ limits: value });
	function setDecisions(fn) {
		return patch((d) => {
			const prior = d.decisions || {},
				updated = typeof fn === "function" ? fn(prior) : fn;
			const events = rows
				.filter((r) => updated[r.id]?.action !== prior[r.id]?.action)
				.map((r) =>
					event(
						titleFor[updated[r.id]?.action] || "Decision changed",
						r.name +
							" · " +
							r.sampleId +
							(updated[r.id]?.note ? " · " + updated[r.id].note : ""),
					),
				);
			return {
				decisions: updated,
				queuedCount: rows.filter((r) =>
					["queue", "protected"].includes(actionOf(r, updated)),
				).length,
				decisionCount: Object.keys(updated).length,
				stage: "In review",
				audit: [...(d.audit || []), ...events],
			};
		});
	}
	async function load(text, name) {
		setBusy(true);
		try {
			const next = text.trim()
				? assignSampleIds(await window.BatchLab.screen(text))
				: [];
			if (!next.length) throw new Error("Add at least one candidate row.");
			prepared.current = { csv: text, rows: next };
			const kept = next.filter(
				(r) => r.valid && r.status === "protected",
			).length;
			await campaigns.updateDraft((d) => ({
				sourceCSV: text,
				filename: name,
				decisions: {},
				rowCount: next.length,
				queuedCount: kept,
				protectedCount: kept,
				decisionCount: 0,
				stage: "Intake",
				audit: [
					...(d.audit || []),
					event("Batch imported", name + " · " + next.length + " records"),
				],
			}));
			setFilter("all");
			setQuery("");
			setError("");
			setDialog(null);
		} finally {
			setBusy(false);
		}
	}
	useEffect(() => {
		let alive = true;
		setRows([]);
		setBusy(true);
		setError("");
		setCandidate(null);
		setDialog(null);
		setFilter("all");
		setQuery("");
		async function run() {
			const next = sourceCSV.trim()
				? prepared.current?.csv === sourceCSV
					? prepared.current.rows
					: assignSampleIds(await window.BatchLab.screen(sourceCSV))
				: [];
			if (!alive) return;
			setRows(next);
			setActive(
				next.find((r) => r.valid && r.status !== "historical")?.id ||
					next[0]?.id ||
					null,
			);
			const kept = next.filter(
					(r) => r.valid && r.status === "protected",
				).length,
				queuedCount = next.filter((r) =>
					["queue", "protected"].includes(actionOf(r, decisions)),
				).length;
			if (
				current &&
				(draft.rowCount !== next.length ||
					draft.protectedCount !== kept ||
					draft.queuedCount !== queuedCount)
			)
				await patch({
					rowCount: next.length,
					protectedCount: kept,
					queuedCount,
				});
		}
		run()
			.catch((e) => {
				if (alive) setError(e.message);
			})
			.finally(() => {
				if (alive) setBusy(false);
			});
		return () => {
			alive = false;
		};
	}, [current?.id, sourceCSV, campaigns.viewToken]);
	const row = rows.find((r) => r.id === active),
		match = rows.find((r) => r.id === candidate?.matchId);
	const resolved = rows.filter((r) => actionOf(r, decisions) === "omit"),
		queued = rows.filter((r) =>
			["queue", "protected"].includes(actionOf(r, decisions)),
		);
	const reviews = rows.filter(
		(r) =>
			r.status === "review" ||
			r.status === "duplicate" ||
			r.status === "invalid" ||
			r.pains?.length ||
			assessment(r, limits).length,
	);
	const filtered = rows.filter(
		(r) =>
			(filter === "all" ||
				(filter === "review" && reviews.includes(r)) ||
				(filter === "queue" && queued.includes(r)) ||
				(filter === "omit" && actionOf(r, decisions) === "omit")) &&
			[r.name, r.assay, r.canonicalSmiles, r.reference, r.rowNumber]
				.join(" ")
				.toLowerCase()
				.includes(query.trim().toLowerCase()),
	);
	function recordDecision(r, action, note = "") {
		const time = new Date().toISOString();
		setDecisions((old) => {
			const next = { ...old, [r.id]: { action, note, time } };
			if (action === "omit" && r.matchType === "request") {
				next[r.matchId] = {
					action: "queue",
					note: "Retained measurement supporting CSV row " + r.rowNumber,
					time,
				};
			}
			if (action !== "queue") {
				for (const other of rows) {
					if (
						other.matchType === "request" &&
						other.matchId === r.id &&
						next[other.id]?.action === "omit"
					)
						next[other.id] = {
							action: "pending",
							note: "Reopened after the matching request left the lab queue.",
							time,
						};
				}
			}
			return next;
		});
	}
	function setAction(r, action) {
		if (action === "omit" || action === "hold") {
			setCandidate(r);
			setDialog(action === "omit" ? "confirm" : "hold");
			return;
		}
		recordDecision(r, action);
	}
	function exportList(shortlist) {
		const chosen = shortlist ? queued : rows;
		if (!chosen.length) return;
		const columns = [
			"sample_id",
			"csv_row",
			"name",
			"smiles",
			"canonical_isomeric_smiles",
			"assay",
			"condition",
			"batch",
			"purpose",
			"reference",
			"screen_status",
			"matched_csv_row",
			"matched_reference",
			"PAINS",
			"other_flags",
			"assay_criteria",
			"decision",
			"decision_note",
			"decision_time",
			"unit_cost",
			"currency",
			"potential_variable_cost_avoided",
			"mw",
			"crippen_logp",
			"tpsa",
			"MW_ceiling",
			"logP_ceiling",
			"TPSA_ceiling",
			"additional_context_json",
			"rdkit_version",
			"source_batch",
		];
		const contents = chosen.map((r) => [
			r.sampleId,
			r.rowNumber,
			r.name,
			r.smiles,
			r.canonicalSmiles,
			r.assay,
			r.condition,
			r.batch,
			r.purpose,
			r.reference,
			r.status,
			r.matchRowNumber,
			r.matchReference,
			r.pains?.join(" | "),
			[...(r.flags || []), r.error].filter(Boolean).join(" | "),
			assessment(r, limits).join(" | "),
			titleFor[actionOf(r, decisions)],
			decisions[r.id]?.note,
			decisions[r.id]?.time,
			price,
			predicted === null ? "" : currency,
			actionOf(r, decisions) === "omit" && predicted !== null ? predicted : "",
			r.mw,
			r.logp,
			r.tpsa,
			limits.mw,
			limits.logp,
			limits.tpsa,
			JSON.stringify(r.metadata || {}),
			r.rdkitVersion || "",
			filename,
		]);
		download(
			[columns, ...contents].map((a) => a.map(csvCell).join(",")).join("\r\n"),
			shortlist ? "pharmacraft-lab-queue.csv" : "pharmacraft-review-log.csv",
		);
		patch((d) => ({
			stage: shortlist ? "Handoff prepared" : d.stage,
			audit: [
				...(d.audit || []),
				event(
					shortlist ? "Lab manifest exported" : "Decision log exported",
					chosen.length + " records · " + filename,
				),
			],
		}));
	}
	const cards = [
		[
			"Requested runs",
			rows.filter((r) => r.purposeType !== "historical").length,
			"Historical records excluded",
			Boxes,
		],
		[
			"Review signals",
			reviews.length,
			"Rows with a match, flag or input issue",
			ListFilter,
		],
		[
			"Lab queue",
			queued.length,
			"Selected runs and protected repeats",
			FlaskConical,
		],
		[
			"Potential avoided cost",
			predicted === null ? "—" : cash(resolved.length * predicted, currency),
			resolved.length +
				" confirmed removable " +
				(resolved.length === 1 ? "run" : "runs"),
			ReceiptText,
		],
	];
	if (!current)
		return (
			<div className="opspanel opsempty">
				{campaigns.ready
					? "Open a campaign to start reviewing candidates."
					: "Opening workspace…"}{" "}
				<Btn onClick={() => go("campaigns")}>Campaigns</Btn>
			</div>
		);
	if (page === "handoff")
		return (
			<Handoff
				campaigns={campaigns}
				rows={rows}
				queued={queued}
				decisions={decisions}
				unresolved={
					rows.filter((r) =>
						["pending", "invalid"].includes(actionOf(r, decisions)),
					).length
				}
				download={exportList}
				go={go}
			/>
		);
	if (page === "results")
		return <AssayResults campaigns={campaigns} rows={rows} inspect={inspect} />;
	if (page === "audit") return <Audit campaigns={campaigns} go={go} />;
	return (
		<>
			<div className="workhead">
				<div>
					<small>
						{current.name} / {current.draft.stage || "Intake"}
					</small>
					<h1>Candidate review</h1>
					<p>
						{filename} ·{" "}
						{busy ? "Reading structures…" : rows.length + " records"} ·{" "}
						{current.study || "Screening campaign"}
					</p>
				</div>
				<div className="workactions">
					<Btn onClick={() => setDialog("settings")}>
						<Settings2 />
						Review settings
					</Btn>
					<Btn kind="plain" onClick={() => setDialog("import")}>
						<Upload />
						Import candidates
					</Btn>
				</div>
			</div>
			<CampaignControls campaigns={campaigns} />
			{error && (
				<p className="error" role="alert">
					{error}
				</p>
			)}
			<div className="metrics batchmetrics">
				{cards.map(([label, value, help, Icon]) => (
					<div className="metric" key={label}>
						<div className="metricheader">
							{label}
							<Icon size={16} />
						</div>
						<div className="metricvalue">{value}</div>
						<div className="metricfoot">{help}</div>
					</div>
				))}
			</div>
			<div className="batchtools">
				<div className="buttonrow">
					<label className="select">
						<span className="sr">Filter rows</span>
						<select value={filter} onChange={(e) => setFilter(e.target.value)}>
							<option value="all">All rows</option>
							<option value="review">Review signals</option>
							<option value="queue">Lab queue</option>
							<option value="omit">Confirmed repeats</option>
						</select>
					</label>
					<input
						className="formfield"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						aria-label="Find candidate"
						placeholder="Find a candidate…"
					/>
				</div>
				<div className="buttonrow">
					<DiversityPlanner
						rows={rows}
						decisions={decisions}
						limits={limits}
						onLoadExample={load}
						onQueue={(ids) => {
							setDecisions((old) => {
								const next = { ...old },
									time = new Date().toISOString();
								for (const id of ids) {
									const r = rows.find((row) => row.id === id);
									if (r && actionOf(r, old) === "pending")
										next[id] = {
											action: "queue",
											time,
											note: "Reviewer accepted the MaxMin structural diversity shortlist.",
										};
								}
								return next;
							});
						}}
					/>
					<Btn disabled={!rows.length} onClick={() => exportList(false)}>
						<Download />
						Decision log
					</Btn>
					<Btn
						kind="plain"
						disabled={!queued.length}
						onClick={() => exportList(true)}
					>
						<Download />
						Lab queue
					</Btn>
				</div>
			</div>
			<div className="review-layout">
				<section className="opspanel">
					<div className="ops-panelhead">
						<h2>Candidate register</h2>
						<small>
							{filtered.length} of {rows.length} rows
						</small>
					</div>
					<div className="paper batchtable">
						<table>
							<thead>
								<tr>
									<th>Compound</th>
									<th>Assay context</th>
									<th>Review signal</th>
									<th>Decision</th>
									<th>
										<span className="sr">Inspect entry</span>
									</th>
								</tr>
							</thead>
							<tbody>
								{filtered.map((r) => (
									<tr key={r.id} className={r.id === active ? "current" : ""}>
										<td>
											<button
												className="entrybtn"
												onClick={() => {
													setActive(r.id);
													if (matchMedia("(max-width:1050px)").matches)
														document
															.querySelector(".inspector")
															?.scrollIntoView({ block: "start" });
												}}
											>
												{r.name}
											</button>
											<small>
												Row {r.rowNumber} · {r.formula || "—"}
											</small>
										</td>
										<td>
											{r.assay || "Missing assay"}
											<small>
												{[r.condition, r.batch].filter(Boolean).join(" · ") ||
													"Context missing"}
											</small>
										</td>
										<td>
											<span
												className={
													"pill " + (reviews.includes(r) ? "warn" : "")
												}
											>
												{statusFor[r.status] || r.status}
											</span>
											<small>
												{r.error ||
													(r.eligible
														? "Matches row " + r.matchRowNumber
														: r.pains?.length
															? r.pains.length + " PAINS alerts"
															: assessment(r, limits).join(" · ") ||
																r.flags?.[0] ||
																(r.status === "protected" ? r.purpose : "") ||
																"")}
											</small>
										</td>
										<td>
											{["protected", "historical", "invalid"].includes(
												actionOf(r, decisions),
											) ? (
												<span className="fixedaction">
													{titleFor[actionOf(r, decisions)]}
												</span>
											) : (
												<label>
													<span className="sr">
														{"Decision for " + r.name + " row " + r.rowNumber}
													</span>
													<select
														value={actionOf(r, decisions)}
														onChange={(e) => setAction(r, e.target.value)}
													>
														{[
															"pending",
															"queue",
															"hold",
															...(r.eligible ? ["omit"] : []),
														].map((a) => (
															<option key={a} value={a}>
																{a === "omit" &&
																actionOf(r, decisions) !== "omit"
																	? "Confirm repeat…"
																	: titleFor[a]}
															</option>
														))}
													</select>
												</label>
											)}
										</td>
										<td>
											<button
												className="iconbutton"
												title="Inspect entry"
												aria-label={"Inspect row " + r.rowNumber}
												onClick={() => {
													setActive(r.id);
													setCandidate(r);
													setDialog("entry");
												}}
											>
												<Eye size={16} />
											</button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
						{!filtered.length && (
							<p className="note">
								{busy
									? "Screening structures…"
									: "No rows match the current filter."}
							</p>
						)}
					</div>
				</section>
				<Inspector
					row={row}
					inspect={inspect}
					details={() => {
						setCandidate(row);
						setDialog("entry");
					}}
				/>
			</div>
			<Dialog
				open={Boolean(dialog)}
				onOpenChange={(v) => {
					if (!v) setDialog(null);
				}}
			>
				<DialogContent className="dialog batchdialog">
					<DialogTitle>
						{{
							import: "Import candidate list",
							settings: "Review settings",
							confirm: "Confirm a redundant run",
							hold: "Hold for review",
							entry: candidate?.name || "Candidate details",
						}[dialog] || "Screening"}
					</DialogTitle>
					<DialogDescription className="sr">
						Pre-lab candidate screening workspace
					</DialogDescription>
					{dialog === "import" && <ImportForm busy={busy} submit={load} />}
					{dialog === "settings" && (
						<>
							<h3>Variable cost per run</h3>
							<p className="note">
								Use the part of the quoted price that falls when one run is
								removed. A prepaid or fixed-price plate can have zero marginal
								cost.
							</p>
							<div className="pricefields">
								<label>
									Cost
									<input
										className="formfield"
										type="number"
										min="0"
										step="any"
										value={price}
										onChange={(e) => setPrice(e.target.value)}
										placeholder="Enter lab quote"
									/>
								</label>
								<label>
									Currency
									<select
										className="formfield"
										value={currency}
										onChange={(e) => setCurrency(e.target.value)}
									>
										{["USD", "EUR", "GBP", "UZS"].map((k) => (
											<option key={k}>{k}</option>
										))}
									</select>
								</label>
							</div>
							<h3>Assay-specific review limits</h3>
							<p className="note">
								Optional ceilings flag candidates for review. Set values from
								your assay protocol. A flag preserves the proposed run.
							</p>
							{[
								["mw", "Molecular weight (g/mol)"],
								["logp", "Crippen logP"],
								["tpsa", "TPSA (Å²)"],
							].map(([k, l]) => (
								<label key={k}>
									{l}
									<input
										type="number"
										step="any"
										min={k === "logp" ? undefined : 0}
										className="formfield"
										placeholder="No ceiling"
										value={limits[k]}
										onChange={(e) =>
											setLimits({ ...limits, [k]: e.target.value })
										}
									/>
								</label>
							))}
							<Btn kind="plain" onClick={() => setDialog(null)}>
								Done
							</Btn>
						</>
					)}
					{dialog === "confirm" && candidate && (
						<ConfirmRepeat
							row={candidate}
							match={match}
							confirm={(note) => {
								recordDecision(candidate, "omit", note);
								setDialog(null);
							}}
						/>
					)}
					{dialog === "hold" && candidate && (
						<form
							onSubmit={(e) => {
								e.preventDefault();
								const note = new FormData(e.currentTarget).get("note").trim();
								if (note) {
									recordDecision(candidate, "hold", note);
									setDialog(null);
								}
							}}
						>
							<p className="note">
								Record the follow-up required for {candidate.name}. Held runs
								stay outside the lab queue and the cost estimate.
							</p>
							<label>
								Review note
								<input
									name="note"
									required
									maxLength={300}
									className="formfield"
								/>
							</label>
							<Btn type="submit" kind="plain">
								Record hold
							</Btn>
						</form>
					)}
					{dialog === "entry" && candidate && (
						<>
							<p className="note">
								CSV row {candidate.rowNumber} · {candidate.purpose || "Review"}
							</p>
							<dl>
								{Object.entries(candidate.metadata || {}).map(
									([key, value]) => (
										<React.Fragment key={key}>
											<dt>{key}</dt>
											<dd>{String(value)}</dd>
										</React.Fragment>
									),
								)}
								<dt>Submitted structure</dt>
								<dd className="wrapsmiles">{candidate.smiles}</dd>
								<dt>Isomeric canonical SMILES</dt>
								<dd className="wrapsmiles">
									{candidate.canonicalSmiles || "Unavailable"}
								</dd>
								<dt>Review signals</dt>
								<dd>
									{[
										candidate.error,
										...(candidate.flags || []),
										...(candidate.pains || []),
										...assessment(candidate, limits),
									]
										.filter(Boolean)
										.join(" · ") || "No signals under the current checks."}
								</dd>
								{candidate.matchRowNumber && (
									<>
										<dt>Matching record</dt>
										<dd>
											CSV row {candidate.matchRowNumber}
											{candidate.matchReference
												? " · " + candidate.matchReference
												: ""}
										</dd>
									</>
								)}
								{candidate.valid && (
									<>
										<dt>Calculated descriptors</dt>
										<dd>
											MW {display(candidate.mw, 2)} g/mol · Crippen logP{" "}
											{display(candidate.logp, 2)} · TPSA{" "}
											{display(candidate.tpsa, 2)} Å²
										</dd>
									</>
								)}
							</dl>
							<Btn
								onClick={() => {
									setDialog(null);
									window.scrollTo(0, 0);
								}}
							>
								View structure
							</Btn>
						</>
					)}
				</DialogContent>
			</Dialog>
		</>
	);
}
