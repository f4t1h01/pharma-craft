import { Shell, names } from "./shell";
import { CampaignsHub, useCampaigns } from "./campaigns";
import { DesignSeries, SaveDesign, FromSmiles } from "./designs";
import { FromPhoto } from "./photo";
import { installScrollThumb } from "./ui/scroll-thumb";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Activity, BookOpen, GitCompareArrows } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./components/ui/tabs";
import {
	Dialog,
	DialogContent,
	DialogTitle,
	DialogDescription,
} from "./components/ui/dialog";
import { Screening } from "./screening";
import { ModelValidation } from "./validation";
import { Stage, Btn, Header, Marker } from "./visual";
import { Compare, Profile, Library } from "./analysis";
import { Notebook, SaveForm, AuthForm } from "./notebook";
import {
	api,
	compress,
	drugs,
	known,
	localKey,
	rdkitVersion,
	readNotebook,
	unpack,
} from "./data";
const methods = (
	<>
		<p className="note">
			Every result starts with a molecular graph. The library links each
			original structure to its PubChem compound record.
		</p>
		<dl>
			<dt>Structure &amp; 3D</dt>
			<dd>
				Library conformers are generated with RDKit ETKDGv3. Drag or use the
				arrow keys to rotate. A calculated conformer is one possible geometry.
			</dd>
			<dt>Descriptors &amp; filters</dt>
			<dd>
				Crippen logP estimates lipophilicity. TPSA measures topological polar
				surface area. QED summarizes eight molecular properties on a scale of
				0–1. Lipinski and Veber are screening rules. PAINS marks patterns
				associated with assay interference.
			</dd>
			<dt>Similarity</dt>
			<dd>
				Morgan fingerprints use a radius of 2 and 2,048 bits. Tanimoto divides
				shared bits by all distinct bits. A value of 1 indicates identical
				fingerprints under these settings.
			</dd>
			<dt>Calculation mode</dt>
			<dd>
				Library records use Python RDKit {rdkitVersion}. The editor validates
				and calculates arbitrary edits with bundled RDKit.js. The Python
				service, when available, also generates new 3D conformers. The offline
				editor displays other new structures in 2D.
			</dd>
			<dt>Reference comparison</dt>
			<dd>
				PubChem can use different calculation methods and rounding. Its XLogP
				and the Crippen logP shown here can differ for the same structure.
			</dd>
			<dt>Identity and solubility</dt>
			<dd>
				Analyze structure checks the standard InChIKey against local references.
				A separate online check can query PubChem. Aqueous solubility estimates
				come from a regression fitted to published Delaney measurements.
				The Model validation workspace compares predictions with held-out observations.
			</dd>
		</dl>
		<p className="methodlinks">
			<a
				href="https://www.rdkit.org/docs/RDKit_Book.html"
				target="_blank"
				rel="noreferrer"
			>
				RDKit Book
			</a>
			<a
				href="https://pubchem.ncbi.nlm.nih.gov/compound/1983"
				target="_blank"
				rel="noreferrer"
			>
				PubChem record
			</a>
		</p>
	</>
);
function route() {
	const key = location.hash.slice(1).replace(/^\//, "");
	if (key === "validation-atc") return "validation";
	return Object.hasOwn(names, key) ? key : "screening";
}
function App() {
	const [page, setPage] = useState(route),
		[base, setBase] = useState(drugs[0]),
		[result, setResult] = useState(null),
		[view, setView] = useState(null),
		[tab, setTab] = useState("profile");
	const [dialog, setDialog] = useState(null),
		[toast, setToast] = useState(""),
		[local, setLocal] = useState(readNotebook),
		[remote, setRemote] = useState([]),
		[user, setUser] = useState(null),
		[connected, setConnected] = useState(false),
		[project, setProject] = useState(null),
		[history, setHistory] = useState(null);
	const campaigns = useCampaigns({ user, connected });
	useEffect(() => {
		if (campaigns.ready && !campaigns.active)
			campaigns
				.ensureInitial({
					name: "Analytical screening pilot",
					study: "Pre-lab screening",
					objective:
						"Review a batch of candidate compounds before committing laboratory capacity.",
				})
				.catch((e) => setToast(e.message));
	}, [campaigns.ready, campaigns.active?.id, user?.id]);
	useEffect(() => {
		document.title = "PharmaCraft · " + (names[page] || "Workspace");
	}, [page]);
	const [liveChemistry, setLiveChemistry] = useState(false),
		[livePair, setLivePair] = useState(null);
	useEffect(() => {
		if (location.protocol === "file:") return;
		let alive = true;
		api("/health")
			.then((r) => {
				if (alive)
					setLiveChemistry(r.status === "ok" || r.chemEngine?.status === "ok");
			})
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, []);
	useEffect(() => {
		let alive = true;
		setLivePair(null);
		if (!result || !liveChemistry) return;
		api("/compare", { original: base.smiles, modified: result.smiles })
			.then((pair) => {
				if (alive && typeof pair.similarity === "number")
					setLivePair({
						...pair,
						baseSmiles: base.smiles,
						editSmiles: result.smiles,
					});
			})
			.catch(() => {
				if (alive)
					setToast(
						"Using the locally calculated comparison. The chemistry service is unavailable.",
					);
			});
		return () => {
			alive = false;
		};
	}, [base, result, liveChemistry]);
	const verifiedPair =
		livePair?.baseSmiles === base.smiles &&
		livePair?.editSmiles === result?.smiles
			? livePair
			: null;
	const visual = tab === "comparison" && result ? view || result : base;
	useEffect(() => {
		const detect = () => setPage(route());
		addEventListener("hashchange", detect);
		const onStorage = () => setLocal(readNotebook());
		addEventListener("storage", onStorage);
		return () => {
			removeEventListener("hashchange", detect);
			removeEventListener("storage", onStorage);
		};
	}, []);
	useEffect(() => {
		let alive = true;
		if (location.protocol === "file:") return;
		api("/auth/me")
			.then(({ user }) => {
				if (alive) {
					setConnected(true);
					setUser(user);
				}
			})
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, []);
	useEffect(() => {
		let alive = true;
		if (user)
			api("/projects")
				.then((r) => {
					if (alive) setRemote(r.projects);
				})
				.catch((e) => {
					if (alive) setToast(e.message);
				});
		else setRemote([]);
		return () => {
			alive = false;
		};
	}, [user]);
	useEffect(() => {
		if (toast) {
			const t = setTimeout(() => setToast(""), 3200);
			return () => clearTimeout(t);
		}
	}, [toast]);
	function go(p) {
		setPage(p);
		if (route() !== p) location.hash = p;
		window.scrollTo(0, 0);
	}
	function select(r) {
		setBase(r);
		setResult(null);
		setView(null);
		setProject(null);
		setTab("profile");
		go("studio");
	}
	async function inspect(input) {
		if (!input?.smiles)
			throw new Error("A valid molecular structure is required.");
		const cached = drugs.find(
			(r) => r.smiles === (input.canonicalSmiles || input.smiles),
		);
		if (input.lipinski && input.veber && input.atoms) {
			select(input);
			return;
		}
		if (cached) {
			select({ ...cached, name: input.name || cached.name });
			return;
		}
		const smiles = input.canonicalSmiles || input.smiles;
		let record = null;
		if (liveChemistry) {
			try {
				record = await api("/analyze", { smiles });
			} catch {}
		}
		if (!record) {
			const rd = await window.PharmaEditor.loadEngine(),
				mol = rd.get_mol(smiles);
			if (!mol) throw new Error("RDKit could not read this SMILES.");
			try {
				record = window.PharmaEditor.recordFromMol(rd, mol, null);
			} finally {
				mol.delete();
			}
		}
		select({
			...record,
			name: input.name || "Custom structure",
			category: "Custom structure",
		});
	}
	function inspectSafe(input) {
		return inspect(input).catch((e) => setToast(e.message));
	}
	function choose(r) {
		setResult(r);
		setView(r);
		setTab("comparison");
		if (r)
			window.setTimeout(() => {
				document
					.querySelector('[role="tablist"]')
					?.scrollIntoView({ block: "start" });
			}, 30);
	}
	function edit() {
		window.PharmaEditor.open({
			record: visual,
			onResult: ({ modified }) => choose(modified),
		});
	}
	async function save({ id, name, note, requestId }) {
		const snapshot = {
			schemaVersion: 2,
			rdkitVersion,
			base: compress(base),
			edited: compress(result),
			note,
		};
		if (user) {
			const body = id
				? { snapshot, requestId }
				: { name, drugId: base.id, snapshot, requestId };
			const r = await api(
				id ? "/projects/" + id + "/revisions" : "/projects",
				body,
			);
			setProject(r.project.id);
			setRemote((old) => [
				r.project,
				...old.filter((p) => p.id !== r.project.id),
			]);
		} else {
			const entries = readNotebook();
			const now = new Date().toISOString(),
				revision = { id: crypto.randomUUID(), createdAt: now, snapshot };
			let item = id ? entries.find((p) => p.id === id) : null;
			if (id && !item)
				throw new Error("This project is no longer on this device.");
			if (!item)
				item = {
					id: crypto.randomUUID(),
					name,
					drugId: base.id,
					revisions: [],
				};
			const next = [
				{ ...item, revisions: [...item.revisions, revision] },
				...entries.filter((p) => p.id !== item.id),
			];
			try {
				localStorage.setItem(localKey, JSON.stringify(next));
			} catch {
				throw new Error(
					"Browser storage is full or unavailable. Enable local storage or save through an account.",
				);
			}
			setLocal(next);
			setProject(item.id);
		}
		setDialog(null);
		setToast("Revision saved to your notebook.");
	}
	async function openHistory(p, server) {
		try {
			const h = server
				? await api("/projects/" + p.id)
				: { project: p, revisions: p.revisions };
			setHistory({ ...h, server });
			setDialog("history");
		} catch (e) {
			setToast(e.message);
		}
	}
	function restore(revision) {
		const a = unpack(revision.snapshot.base),
			b = unpack(revision.snapshot.edited);
		if (!a || !b) {
			setToast("This revision could not be read.");
			return;
		}
		setBase(a);
		setResult(b);
		setView(b);
		setTab("comparison");
		setProject(history.server === Boolean(user) ? history.project.id : null);
		setDialog(null);
		go("studio");
	}
	const dialogTitles = {
		design: "Save molecular design",
		smiles: "Enter a structure",
		photo: "Structure from a photo",
		account: "Account",
		methods: "Calculation methods",
		save: "Save experiment",
		auth: "Notebook account",
		history: history?.project?.name || "Project history",
	};
	const projects = (user ? remote : local).filter((p) => p.drugId === base.id);
	return (
		<>
			<a
				className="skip"
				href="#main"
				onClick={(e) => {
					e.preventDefault();
					document.getElementById("main").focus();
				}}
			>
				Skip to workspace
			</a>
			<Shell
				page={page}
				go={go}
				campaigns={campaigns}
				connected={connected}
				user={user}
				auth={() => setDialog("auth")}
				account={() => setDialog("account")}
				methods={() => setDialog("methods")}
			>
				{campaigns.error && !campaigns.ready && (
					<div className="error" role="alert">
						{campaigns.error}
					</div>
				)}
				{["screening", "handoff", "audit", "results"].includes(page) && (
					<Screening
						inspect={inspectSafe}
						page={page}
						go={go}
						campaigns={campaigns}
					/>
				)}
				{page === "campaigns" && (
					<CampaignsHub campaigns={campaigns} onOpen={() => go("screening")} />
				)}
				{page === "validation" && <ModelValidation />}
				{page === "designs" && (
					<DesignSeries
						campaigns={campaigns}
						inspect={inspectSafe}
						library={() => go("library")}
						fromSmiles={() => setDialog("smiles")}
						fromPhoto={() => setDialog("photo")}
						go={go}
					/>
				)}
				{page === "studio" ? (
					<>
						<div className="pagehead">
							<div>
								<h1>
									Structure studio
								</h1>
							</div>
							<div className="buttonrow">
								<Btn onClick={() => go("designs")}>Design series</Btn>
								<Btn kind="plain" onClick={() => setDialog("smiles")}>
									Enter SMILES
								</Btn>
								<Btn kind="plain" onClick={() => setDialog("photo")}>
									From photo
								</Btn>
							</div>
						</div>
						<Stage
							base={base}
							record={visual}
							library={() => go("library")}
							edit={edit}
							showBase={() => setView(base)}
						/>
						<Tabs value={tab} onValueChange={setTab}>
							<TabsList
								variant="line"
								className="workspace-tabs"
								aria-label="Analysis"
							>
								<TabsTrigger value="profile">
									<Activity size={15} />
									Property profile
								</TabsTrigger>
								<TabsTrigger value="comparison">
									<GitCompareArrows size={15} />
									Comparison
								</TabsTrigger>
							</TabsList>
							<TabsContent value="profile">
								<Profile record={base} choose={choose} />
							</TabsContent>
							<TabsContent value="comparison">
								<Compare
									key={base.id}
									live={verifiedPair}
									base={base}
									result={result}
									active={visual}
									choose={choose}
									edit={edit}
									show={(r) => {
										setView(r);
										window.scrollTo({ top: 0, behavior: "instant" });
									}}
									save={() => setDialog("save")}
									saveDesign={() => setDialog("design")}
								/>
							</TabsContent>
						</Tabs>
					</>
				) : page === "library" ? (
					<Library open={select} />
				) : page === "notebook" ? (
					<Notebook
						local={local}
						remote={remote}
						user={user}
						connected={connected}
						auth={() => setDialog("auth")}
						logout={async () => {
							try {
								await api("/auth/logout", {});
								setUser(null);
								setProject(null);
							} catch (e) {
								setToast(e.message);
							}
						}}
						open={openHistory}
						studio={() => go("studio")}
					/>
				) : null}
			</Shell>
			<Dialog
				open={!!dialog}
				onOpenChange={(open) => {
					if (!open) setDialog(null);
				}}
			>
				<DialogContent
					className={dialog === "photo" ? "dialog photo-dialog" : "dialog"}
				>
					<DialogTitle>{dialogTitles[dialog] || "Workspace"}</DialogTitle>
					<DialogDescription className="sr">
						{dialog === "history"
							? "Choose a saved revision to reopen."
							: "Molecular studio workspace."}
					</DialogDescription>
					{dialog === "methods" && methods}
					{dialog === "smiles" && (
						<FromSmiles inspect={inspect} done={() => setDialog(null)} />
					)}
					{dialog === "photo" && (
						<FromPhoto inspect={inspect} done={() => setDialog(null)} />
					)}
					{dialog === "design" && result && (
						<SaveDesign
							base={base}
							modified={result}
							campaigns={campaigns}
							onDone={() => {
								setDialog(null);
								go("designs");
							}}
						/>
					)}
					{dialog === "account" && (
						<>
							<p>{user?.email}</p>
							<Btn
								onClick={async () => {
									try {
										await api("/auth/logout", {});
										setUser(null);
										setProject(null);
										setDialog(null);
									} catch (e) {
										setToast(e.message);
									}
								}}
							>
								Sign out
							</Btn>
						</>
					)}
					{dialog === "save" && (
						<SaveForm
							projects={projects}
							current={projects.some((p) => p.id === project) ? project : ""}
							account={!!user}
							initialName={base.name + " study"}
							onSave={save}
						/>
					)}
					{dialog === "auth" && (
						<AuthForm
							onSuccess={async (path, body) => {
								const r = await api("/auth/" + path, body);
								setUser(r.user);
								setProject(null);
								setDialog(null);
								setToast("Signed in to your notebook.");
							}}
						/>
					)}
					{dialog === "history" && history && (
						<>
							<p className="note">
								Choose a revision to reopen its comparison.
							</p>
							{history.revisions.map((r, i) => (
								<button
									className="notecard"
									key={r.id}
									onClick={() => restore(r)}
								>
									<div>
										<strong>Revision {i + 1}</strong>
										<small>
											{r.snapshot.note || unpack(r.snapshot.edited)?.name} ·{" "}
											{new Date(r.createdAt).toLocaleString()}
										</small>
									</div>
									<BookOpen size={16} />
								</button>
							))}
						</>
					)}
				</DialogContent>
			</Dialog>
			<div role="status" id="toast" className={toast ? "show" : ""}>
				{toast}
			</div>
		</>
	);
}
installScrollThumb();
createRoot(document.getElementById("root")).render(<App />);
