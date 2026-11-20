import React, { useState } from "react";
import {
	Activity,
	BookOpen,
	Boxes,
	ChevronDown,
	ChevronRight,
	CircleHelp,
	ClipboardCheck,
	FlaskConical,
	FolderKanban,
	History,
	Layers3,
	Menu,
	Microscope,
	PanelLeftClose,
	PanelLeftOpen,
	SearchCheck,
	ScatterChart,
	UserRound,
	Workflow,
	X,
} from "lucide-react";
import { Btn } from "./visual";
const groups = [
	["Workspace", [["campaigns", "Campaigns", FolderKanban]]],
	[
		"Active campaign",
		[
			["designs", "Design series", Microscope],
			["screening", "Candidate review", SearchCheck],
			["handoff", "Lab handoff", ClipboardCheck],
			["results", "Assay results", Activity],
			["audit", "Decision history", History],
		],
	],
	[
		"Molecular design",
		[
			["studio", "Structure studio", FlaskConical],
			["library", "Compound library", Layers3],
			["notebook", "Lab notebook", BookOpen],
			["validation", "Model validation", ScatterChart],
		],
	],
];
export const names = Object.fromEntries(
	groups.flatMap(([, links]) => links.map(([id, label]) => [id, label])),
);
export function Shell({
	page,
	go,
	campaigns,
	user,
	connected,
	auth,
	account,
	methods,
	children,
}) {
	const [drawer, setDrawer] = useState(false),
		[compact, setCompact] = useState(false);
	const current = campaigns.active;
	const choose = (p) => {
		setDrawer(false);
		go(p);
	};
	return (
		<div
			className={
				"ops-frame " +
				(compact ? "compact " : "") +
				(drawer ? "drawer-open" : "")
			}
		>
			{drawer && (
				<button
					className="sideveil"
					aria-label="Close navigation"
					onClick={() => setDrawer(false)}
				/>
			)}
			<aside className="ops-side" aria-label="Application sidebar">
				<button
					className="ops-brand"
					onClick={() => choose("campaigns")}
					aria-label="PharmaCraft campaigns"
				>
					<img src="icon.svg" alt="" />
					<span>PharmaCraft</span>
				</button>
				<button
					className="tenant"
					onClick={() => choose("campaigns")}
					title="Campaign workspace"
				>
					<span className="tenant-icon">
						<Workflow size={18} />
					</span>
					<span>
						<b>ChemioSims</b>
						<small>Research workspace</small>
					</span>
					<ChevronDown size={14} />
				</button>
				<nav aria-label="Application">
					{groups.map(([label, links]) => (
						<section key={label}>
							<h2>{label}</h2>
							{links.map(([id, name, Icon]) => (
								<a
									href={"#" + id}
									key={id}
									title={name}
									className={page === id ? "selected" : ""}
									aria-current={page === id ? "page" : undefined}
									onClick={(e) => {
										e.preventDefault();
										choose(id);
									}}
								>
									<Icon size={17} />
									<span>{name}</span>
									{id === "screening" && current?.draft?.rowCount > 0 && (
										<small>{current.draft.rowCount}</small>
									)}
								</a>
							))}
						</section>
					))}
				</nav>
				<div className="sidebottom">
					<button onClick={methods} title="Method reference">
						<CircleHelp size={17} />
						<span>Method reference</span>
					</button>
					<button
						onClick={() => setCompact(!compact)}
						title={compact ? "Expand navigation" : "Collapse navigation"}
					>
						{compact ? (
							<PanelLeftOpen size={17} />
						) : (
							<PanelLeftClose size={17} />
						)}
						<span>Collapse sidebar</span>
					</button>
				</div>
			</aside>
			<div className="ops-app">
				<div className="ops-top">
					<button
						className="mobilemenu iconbutton"
						aria-label="Open navigation"
						onClick={() => setDrawer(true)}
					>
						<Menu size={18} />
					</button>
					<div className="crumbs">
						<button onClick={() => choose("campaigns")}>Workspace</button>
						<ChevronRight size={13} />
						<span>{names[page]}</span>
					</div>
					<div className="ops-status">
						<span className="live-dot" />
						{connected ? "Local server" : "On this device"}
					</div>
					<button
						className="userpill"
						aria-label={
							user
								? "Account settings"
								: connected
									? "Sign in"
									: "Device notebook"
						}
						onClick={
							user ? account : connected ? auth : () => choose("notebook")
						}
					>
						<UserRound size={15} />
						<span>
							{user?.email?.split("@")[0] ||
								(connected ? "Sign in" : "Local profile")}
						</span>
					</button>
				</div>
				<main className="shell ops-main" id="main" tabIndex="-1">
					{children}
				</main>
			</div>
		</div>
	);
}

export function Handoff({
	campaigns,
	rows,
	queued,
	unresolved,
	decisions,
	download,
	go,
}) {
	const a = campaigns.active;
	return (
		<>
			<div className="workhead">
				<div>
					<small>{a?.name || "Active campaign"}</small>
					<h1>Lab handoff</h1>
					<p>
						Review the selected measurements and export the sample manifest for
						the lab.
					</p>
				</div>
				<Btn
					kind="plain"
					disabled={!queued.length}
					onClick={() => download(true)}
				>
					<ClipboardCheck />
					Export lab queue
				</Btn>
			</div>
			<div className="handoff-cards">
				<div>
					<small>Submitted rows</small>
					<strong>{rows.length}</strong>
				</div>
				<div>
					<small>Queued measurements</small>
					<strong>{queued.length}</strong>
				</div>
				<div>
					<small>Protected measurements</small>
					<strong>
						{queued.filter((r) => r.status === "protected").length}
					</strong>
				</div>
				<div>
					<small>Awaiting a decision or correction</small>
					<strong>{unresolved}</strong>
				</div>
			</div>
			<div className="opspanel">
				<div className="ops-panelhead">
					<h2>Sample manifest</h2>
					<Btn onClick={() => go("screening")}>Review candidates</Btn>
				</div>
				{queued.length ? (
					<div className="table-scroll">
						<table className="operational">
							<thead>
								<tr>
									<th>Candidate / sample ID</th>
									<th>Method and conditions</th>
									<th>Lot</th>
									<th>Purpose</th>
								</tr>
							</thead>
							<tbody>
								{queued.map((r) => (
									<tr key={r.id}>
										<td>
											<b>{r.name}</b>
											<small>{r.sampleId}</small>
										</td>
										<td>
											{r.assay || "Unspecified"}
											<small>{r.condition}</small>
										</td>
										<td>{r.batch || "—"}</td>
										<td>
											{r.purpose || "Review"}
											{decisions[r.id]?.note && (
												<small>{decisions[r.id].note}</small>
											)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				) : (
					<p className="opsempty">
						Queue a candidate in the review workspace to create the manifest.
					</p>
				)}
			</div>
			<div className="handoff-foot">
				<span>
					Unreviewed and invalid rows stay available in the complete decision
					log.
				</span>
				<Btn onClick={() => download(false)} disabled={!rows.length}>
					Export decision log
				</Btn>
			</div>
		</>
	);
}
export function Audit({ campaigns, go }) {
	const [q, setQ] = useState("");
	const entries = [...(campaigns.active?.draft?.audit || [])]
		.reverse()
		.filter((e) =>
			[e.action, e.detail].join(" ").toLowerCase().includes(q.toLowerCase()),
		);
	return (
		<>
			<div className="workhead">
				<div>
					<small>{campaigns.active?.name || "Active campaign"}</small>
					<h1>Decision history</h1>
					<p>
						Review recorded selections, holds, exclusions, imports and lab
						handoffs for this campaign.
					</p>
				</div>
			</div>
			<div className="opspanel">
				<div className="ops-panelhead">
					<h2>Activity log</h2>
					<input
						className="formfield"
						type="search"
						value={q}
						onChange={(e) => setQ(e.target.value)}
						placeholder="Search activity"
						aria-label="Search activity"
					/>
				</div>
				{entries.length ? (
					<div className="table-scroll">
						<table className="operational">
							<thead>
								<tr>
									<th>Time</th>
									<th>Action</th>
									<th>Detail</th>
								</tr>
							</thead>
							<tbody>
								{entries.map((e, i) => (
									<tr key={e.id || i}>
										<td>{e.time ? new Date(e.time).toLocaleString() : "—"}</td>
										<td>
											<b>{e.action || "Activity"}</b>
										</td>
										<td>{e.detail || "—"}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				) : (
					<div className="opsempty">
						{q
							? "No activity matches that search."
							: "Decisions recorded in this campaign will appear here."}
						<br />
						<Btn onClick={() => go("screening")}>Open candidate review</Btn>
					</div>
				)}
			</div>
		</>
	);
}
