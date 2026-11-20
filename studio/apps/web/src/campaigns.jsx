import React, {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	ArrowRight,
	Check,
	CloudUpload,
	FilePlus2,
	FolderOpen,
	History,
	Layers3,
	Plus,
	RotateCcw,
	Save,
	Search,
	Upload,
} from "lucide-react";
import { Btn } from "./visual";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "./components/ui/dialog";
import {
	campaignAPI,
	checkpoint,
	clone,
	getPreference,
	listLocal,
	makeCampaign,
	makeDraft,
	preference,
	readLocal,
	readLocalRevision,
	serverDraft,
	serverSummary,
	summarize,
	uid,
	writeLocal,
} from "./campaign-store";
import css from "./campaigns.css?inline";

const now = () => new Date().toISOString();
const accountKey = (u) => u?.id || u?.email || null;
const visible = (r, account) => r && (!r.accountId || r.accountId === account);
const updated = (a, b) =>
	String(b.updatedAt).localeCompare(String(a.updatedAt)) ||
	a.name.localeCompare(b.name);
const date = (s) =>
	s
		? new Intl.DateTimeFormat(undefined, {
				month: "short",
				day: "numeric",
				hour: "2-digit",
				minute: "2-digit",
			}).format(new Date(s))
		: "—";
const stripMeta = (m) => ({
	name: m.name,
	owner: m.owner || "",
	study: m.study || "",
	objective: m.objective || "",
});
const actKey = (account) => "active:" + String(account || "device");

export function useCampaigns({ user, connected } = {}) {
	const [active, setActive] = useState(null),
		[locals, setLocals] = useState([]),
		[remote, setRemote] = useState([]);
	const [ready, setReady] = useState(false),
		[viewToken, setToken] = useState(0),
		[error, setError] = useState(""),
		[notice, setNotice] = useState("");
	const [conflict, setConflict] = useState(null),
		[remoteState, setRemoteState] = useState("idle");
	const ref = useRef(null),
		serial = useRef(Promise.resolve()),
		auth = useRef({}),
		channel = useRef(null),
		recovery = useRef(null);
	auth.current = { account: accountKey(user), connected };
	const account = accountKey(user);
	function announce(text) {
		setError("");
		setNotice(text);
	}
	function focus(r, change = false) {
		ref.current = r;
		setActive(r);
		if (change) {
			setToken((n) => n + 1);
			setConflict(null);
			recovery.current = null;
		}
	}
	function run(task) {
		const work = serial.current.then(task);
		serial.current = work.catch(() => {});
		work.catch((e) => {
			setError(e.message || "The campaign action failed.");
			if (e.code === "LOCAL_CONFLICT" || e.status === 409)
				setConflict(e.code || "ACCOUNT_CONFLICT");
		});
		return work;
	}
	async function refreshRemote() {
		const { account: owner, connected: online } = auth.current;
		if (!owner || !online) {
			setRemote([]);
			return [];
		}
		setRemoteState("loading");
		try {
			const json = await campaignAPI();
			const list = (json.campaigns || []).map(serverSummary);
			if (auth.current.account === owner) {
				setRemote(list);
				setRemoteState("ready");
			}
			return list;
		} catch (e) {
			if (auth.current.account === owner) setRemoteState("unavailable");
			return [];
		}
	}
	async function put(record, expected, revisions = [], change = false) {
		const saved = await writeLocal(record, expected, revisions);
		setLocals((old) => [
			summarize(saved),
			...old.filter((r) => r.id !== saved.id),
		]);
		if (change || ref.current?.id === saved.id) focus(saved, change);
		channel.current?.postMessage({ id: saved.id });
		if (change) await preference(actKey(auth.current.account), saved.id);
		return saved;
	}
	useEffect(() => {
		let alive = true;
		setReady(false);
		setRemote([]);
		setError("");
		setNotice("");
		setRemoteState("idle");
		(async () => {
			await serial.current;
			const list = await listLocal();
			const preferred = await getPreference(actKey(account));
			const row =
				list
					.filter((r) => visible(r, account))
					.sort(updated)
					.find((r) => r.id === preferred) ||
				list.filter((r) => visible(r, account)).sort(updated)[0];
			const current = row ? await readLocal(row.id) : null;
			if (alive) {
				setLocals(list);
				focus(current, true);
				setReady(true);
			}
		})().catch((e) => {
			if (alive) {
				setReady(true);
				setError(e.message);
			}
		});
		return () => {
			alive = false;
		};
	}, [account]);
	useEffect(() => {
		refreshRemote();
	}, [account, connected]);
	useEffect(() => {
		if (!window.BroadcastChannel) return;
		const c = new BroadcastChannel("pharmacraft.campaigns.v1");
		channel.current = c;
		c.onmessage = () => {
			listLocal()
				.then(setLocals)
				.catch((e) => setError(e.message));
		};
		return () => {
			c.close();
			channel.current = null;
		};
	}, []);
	const tracks = useMemo(() => {
		const device = locals.filter((r) => visible(r, account));
		const linked = new Map(
			device
				.filter((r) => r.remoteId && r.accountId === account)
				.map((r) => [r.remoteId, r]),
		);
		const merged = device.map((r) => {
			const server = r.remoteId
				? remote.find((s) => s.remoteId === r.remoteId)
				: null;
			return server ? { ...r, accountLatest: server.remoteVersion } : r;
		});
		return [...merged, ...remote.filter((r) => !linked.has(r.remoteId))].sort(
			updated,
		);
	}, [locals, remote, account]);

	function makeNew(options = {}) {
		const {
			draft = {},
			sourceCSV = draft.sourceCSV || "",
			filename = draft.filename || "",
			...meta
		} = options;
		if (!String(meta.name || "").trim())
			throw new Error("Enter a campaign name.");
		if (String(meta.name).length > 120)
			throw new Error("Use up to 120 characters for the campaign name.");
		const estimate =
			sourceCSV && window.BatchLab ? window.BatchLab.parseCSV(sourceCSV) : [];
		const fresh = makeCampaign(meta, {
			...draft,
			sourceCSV,
			filename,
			rowCount: draft.rowCount ?? estimate.length,
		});
		return fresh;
	}
	const create = useCallback(
		(options) =>
			run(async () => {
				const saved = await put(makeNew(options), null, [], true);
				announce("Campaign created on this device.");
				return saved;
			}),
		[],
	);
	const ensureInitial = useCallback(
		(options = {}) =>
			run(async () => {
				if (ref.current) return ref.current;
				const list = (await listLocal())
					.filter((r) => visible(r, auth.current.account))
					.sort(updated);
				if (list.length) {
					const row = await readLocal(list[0].id);
					focus(row, true);
					return row;
				}
				const seeded = makeNew({
					name: "Analytical screening pilot",
					sourceCSV: window.BatchLab.demoCSV,
					filename: "Example batch",
					...options,
				});
				seeded.id = "analytical-pilot-" + (auth.current.account || "device");
				try {
					return await put(seeded, null, [], true);
				} catch (e) {
					if (e.code !== "LOCAL_CONFLICT") throw e;
					const row = await readLocal(seeded.id);
					focus(row, true);
					return row;
				}
			}),
		[],
	);
	const open = useCallback(
		(id) =>
			run(async () => {
				const owner = auth.current.account;
				let r = await readLocal(id);
				if (r && !visible(r, owner))
					throw new Error(
						"Sign in to the owning account to open this campaign.",
					);
				if (!r && String(id).startsWith("account:")) {
					if (!owner) throw new Error("Sign in to open account campaigns.");
					const remoteId = id.slice(8),
						data = await campaignAPI("/" + encodeURIComponent(remoteId));
					if (auth.current.account !== owner)
						throw new Error("The signed-in account changed.");
					const existing = (await listLocal()).find(
						(s) => s.remoteId === remoteId && s.accountId === owner,
					);
					if (existing) r = await readLocal(existing.id);
					else {
						const meta = serverSummary(data.campaign);
						r = makeCampaign(meta, serverDraft(data.revision.snapshot));
						r.remoteId = remoteId;
						r.remoteVersion = data.campaign.version;
						r.accountId = owner;
						const initial = checkpoint(
							r,
							"Account revision " + r.remoteVersion,
						);
						r = { ...initial.record, unpublished: false, dirty: false };
						return put(r, null, [initial.revision], true);
					}
				}
				if (!r) throw new Error("Campaign could not be found on this device.");
				if (
					r.remoteId &&
					owner &&
					r.accountId === owner &&
					auth.current.connected
				) {
					let latest;
					try {
						latest = await campaignAPI("/" + encodeURIComponent(r.remoteId));
					} catch {
						setRemoteState("unavailable");
					}
					if (auth.current.account !== owner)
						throw new Error("The signed-in account changed.");
					if (latest && latest.campaign.version > r.remoteVersion) {
						if (!r.dirty && !r.unpublished && !r.pendingSync) {
							const refreshed = checkpoint(
								{
									...r,
									...stripMeta(serverSummary(latest.campaign)),
									draft: serverDraft(latest.revision.snapshot),
									remoteVersion: latest.campaign.version,
								},
								"Loaded account revision " + latest.campaign.version,
							);
							return put(
								{ ...refreshed.record, unpublished: false },
								r.clock,
								[refreshed.revision],
								true,
							);
						}
						focus(r, true);
						await preference(actKey(owner), r.id);
						setConflict("ACCOUNT_CONFLICT");
						setError(
							"The account has a newer version. The current device draft is preserved.",
						);
						return r;
					}
				}
				focus(r, true);
				await preference(actKey(owner), r.id);
				return r;
			}),
		[],
	);
	const updateDraft = useCallback((patch) => {
		const selected = ref.current?.id;
		if (!selected) return Promise.resolve(null);
		return run(async () => {
			const r =
				ref.current?.id === selected ? ref.current : await readLocal(selected);
			if (!r || !visible(r, auth.current.account)) return null;
			const delta = typeof patch === "function" ? patch(clone(r.draft)) : patch;
			if (
				!delta ||
				Object.keys(delta).every(
					(k) => JSON.stringify(r.draft[k]) === JSON.stringify(delta[k]),
				)
			)
				return r;
			const next = {
				...r,
				draft: { ...r.draft, ...clone(delta) },
				dirty: true,
				unpublished: true,
				updatedAt: now(),
			};
			try {
				return await put(next, r.clock);
			} catch (e) {
				if (e.code === "LOCAL_CONFLICT") recovery.current = next;
				throw e;
			}
		});
	}, []);
	const saveRevision = useCallback(
		(note = "") =>
			run(async () => {
				const r = ref.current;
				if (!r) throw new Error("Open a campaign first.");
				const snap = checkpoint(r, note.trim() || "Review checkpoint");
				const saved = await put(snap.record, r.clock, [snap.revision]);
				announce("Device revision " + saved.version + " saved.");
				return saved;
			}),
		[],
	);
	const syncToAccount = useCallback(
		(note = "") =>
			run(async () => {
				const owner = auth.current.account;
				if (!owner || !auth.current.connected)
					throw new Error("Sign in to the connected account service first.");
				let r = ref.current;
				if (!r || !visible(r, owner)) throw new Error("Open a campaign first.");
				if (!r.unpublished && !r.pendingSync && r.remoteId) {
					announce("This revision is already saved to your account.");
					return r;
				}
				if (!r.pendingSync) {
					let revisions = [];
					if (r.dirty || !r.version) {
						const snap = checkpoint(r, note.trim() || "Account checkpoint");
						r = snap.record;
						revisions = [snap.revision];
					}
					const restored = r.revisions[0]?.restoredFrom;
					const body = {
						name: r.name,
						metadata: stripMeta(r),
						snapshot: clone(r.draft),
						requestId: uid(),
						note: note.trim() || r.revisions[0]?.note || "Account checkpoint",
					};
					if (r.remoteId) {
						body.expectedVersion = r.remoteVersion;
						if (typeof restored === "string" && restored.startsWith("account:"))
							body.restoredFromVersion = Number(restored.slice(8));
					}
					r = await put(
						{
							...r,
							pendingSync: {
								account: owner,
								path: r.remoteId
									? "/" + encodeURIComponent(r.remoteId) + "/revisions"
									: "",
								body,
								deviceVersion: r.version,
							},
						},
						r.clock,
						revisions,
					);
				}
				const pending = r.pendingSync;
				if (pending.account !== owner)
					throw new Error(
						"Sign back in to the original account to finish this save.",
					);
				const response = await campaignAPI(pending.path, pending.body);
				if (auth.current.account !== owner)
					throw new Error(
						"The signed-in account changed; the account save can be checked after signing back in.",
					);
				const next = {
					...r,
					accountId: owner,
					remoteId: response.campaign.id,
					remoteVersion: response.campaign.version,
					pendingSync: null,
					unpublished: r.dirty || r.version !== pending.deviceVersion,
				};
				const saved = await put(next, r.clock);
				setConflict(null);
				await refreshRemote();
				announce("Account revision " + saved.remoteVersion + " saved.");
				return saved;
			}),
		[],
	);
	const history = useCallback(async () => {
		const r = ref.current;
		if (!r) return { local: [], account: [] };
		const result = { local: r.revisions || [], account: [], accountError: "" };
		if (
			r.remoteId &&
			auth.current.account === r.accountId &&
			auth.current.connected
		) {
			try {
				const data = await campaignAPI("/" + encodeURIComponent(r.remoteId));
				result.account = (data.revisions || []).map((h) => ({
					...h,
					id: "account:" + h.version,
					source: "Account",
				}));
			} catch (e) {
				result.accountError = e.message;
			}
		}
		return result;
	}, []);
	const restore = useCallback(
		(entry) =>
			run(async () => {
				const r = ref.current;
				if (!r) throw new Error("Open a campaign first.");
				let snapshot, metadata;
				if (String(entry).startsWith("account:")) {
					if (!r.remoteId || r.accountId !== auth.current.account)
						throw new Error("Sign in to restore an account revision.");
					const data = await campaignAPI(
						"/" +
							encodeURIComponent(r.remoteId) +
							"/revisions/" +
							Number(entry.slice(8)),
					);
					snapshot = serverDraft(data.revision.snapshot);
					metadata = data.revision.metadata;
				} else {
					const rev = await readLocalRevision(
						r.id,
						Number(String(entry).split(":").pop()),
					);
					if (!rev) throw new Error("This revision is unavailable.");
					snapshot = rev.snapshot;
					metadata = rev.metadata;
				}
				let base = r;
				const writes = [];
				if (base.dirty) {
					const kept = checkpoint(base, "Draft before restore");
					base = kept.record;
					writes.push(kept.revision);
				}
				const restored = checkpoint(
					{
						...base,
						...(metadata ? stripMeta(metadata) : {}),
						draft: makeDraft(snapshot),
					},
					"Restored " + String(entry).replace(":", " revision "),
					entry,
				);
				const saved = await put(
					restored.record,
					r.clock,
					[...writes, restored.revision],
					true,
				);
				announce("Restored as device revision " + saved.version + ".");
				return saved;
			}),
		[],
	);
	const keepCopy = useCallback(
		() =>
			run(async () => {
				const original = recovery.current || ref.current;
				if (!original) throw new Error("No draft to copy.");
				const fresh = makeCampaign(
					{
						...stripMeta(original),
						name: original.name.slice(0, 106) + " · local copy",
					},
					original.draft,
				);
				const snap = checkpoint(fresh, "Copy retained during version conflict");
				const saved = await put(snap.record, null, [snap.revision], true);
				announce("Your draft was kept as a separate device campaign.");
				return saved;
			}),
		[],
	);
	const openAccountLatest = useCallback(
		() =>
			run(async () => {
				const r = ref.current,
					owner = auth.current.account;
				if (!r?.remoteId || owner !== r.accountId)
					throw new Error("Sign in to the owning account.");
				const data = await campaignAPI("/" + encodeURIComponent(r.remoteId));
				if (auth.current.account !== owner)
					throw new Error("The signed-in account changed.");
				let base = r;
				const writes = [];
				if (r.dirty || r.unpublished) {
					const safe = checkpoint(
						r,
						"Device draft preserved before loading account revision",
					);
					base = safe.record;
					writes.push(safe.revision);
				}
				const applied = checkpoint(
					{
						...base,
						...stripMeta(serverSummary(data.campaign)),
						draft: serverDraft(data.revision.snapshot),
						remoteVersion: data.campaign.version,
						pendingSync: null,
					},
					"Loaded account revision " + data.campaign.version,
					"account:" + data.campaign.version,
				);
				const saved = await put(
					{ ...applied.record, unpublished: false },
					r.clock,
					[...writes, applied.revision],
					true,
				);
				await refreshRemote();
				announce("Loaded account revision " + saved.remoteVersion + ".");
				return saved;
			}),
		[],
	);
	return {
		ready,
		active: visible(active, account) ? active : null,
		viewToken,
		items: tracks,
		records: tracks,
		campaigns: tracks,
		user,
		connected,
		error,
		notice,
		conflict,
		remoteState,
		create,
		ensureInitial,
		open,
		updateDraft,
		saveRevision,
		syncToAccount,
		history,
		restore,
		keepCopy,
		openAccountLatest,
		clearMessage: () => {
			setError("");
			setNotice("");
		},
	};
}

function Form({ campaigns, finish }) {
	const [name, setName] = useState(""),
		[owner, setOwner] = useState(""),
		[study, setStudy] = useState(""),
		[objective, setObjective] = useState("");
	const [source, setSource] = useState("empty"),
		[file, setFile] = useState(null),
		[busy, setBusy] = useState(false),
		[error, setError] = useState("");
	async function submit(e) {
		e.preventDefault();
		setError("");
		setBusy(true);
		try {
			let sourceCSV = "",
				filename = "";
			if (source === "example") {
				sourceCSV = window.BatchLab.demoCSV;
				filename = "Example batch";
			}
			if (source === "diversity") {
				sourceCSV = window.DiversityLab.exampleCSV();
				filename = "Structural diversity example";
			}
			if (source === "file") {
				if (!file) throw new Error("Choose a CSV file.");
				if (file.size > 2 * 1024 * 1024)
					throw new Error("Import a CSV smaller than 2 MiB.");
				sourceCSV = await file.text();
				filename = file.name;
			}
			const r = await campaigns.create({
				name: name.trim(),
				owner,
				study,
				objective,
				sourceCSV,
				filename,
			});
			finish(r);
		} catch (err) {
			setError(err.message);
		} finally {
			setBusy(false);
		}
	}
	return (
		<form className="cam-form" onSubmit={submit}>
			<label>
				Campaign name
				<input
					className="formfield"
					autoFocus
					required
					maxLength={120}
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder="e.g. Incoming analytical samples"
				/>
			</label>
			<div className="cam-form-pair">
				<label>
					Study <small>(optional)</small>
					<input
						className="formfield"
						maxLength={120}
						value={study}
						onChange={(e) => setStudy(e.target.value)}
					/>
				</label>
				<label>
					Owner <small>(optional)</small>
					<input
						className="formfield"
						maxLength={100}
						value={owner}
						onChange={(e) => setOwner(e.target.value)}
					/>
				</label>
			</div>
			<label>
				Objective <small>(optional)</small>
				<textarea
					className="formfield"
					maxLength={500}
					value={objective}
					onChange={(e) => setObjective(e.target.value)}
					rows={2}
				/>
			</label>
			<label>
				Starting data
				<select
					className="formfield"
					value={source}
					onChange={(e) => setSource(e.target.value)}
				>
					<option value="empty">Empty campaign</option>
					<option value="file">Import a CSV</option>
					<option value="example">Analytical screening example</option>
					{window.DiversityLab && (
						<option value="diversity">Structural diversity example</option>
					)}
				</select>
			</label>
			{source === "file" && (
				<label>
					Source CSV
					<input
						className="formfield"
						type="file"
						accept=".csv,text/csv"
						onChange={(e) => setFile(e.target.files[0])}
					/>
				</label>
			)}
			{error && (
				<p role="alert" className="error">
					{error}
				</p>
			)}
			<Btn kind="plain" type="submit" disabled={busy || !name.trim()}>
				<Plus size={15} />
				{busy ? "Creating…" : "Create campaign"}
			</Btn>
		</form>
	);
}
function HistoryList({ campaigns, close }) {
	const [data, setData] = useState(null),
		[selected, setSelected] = useState(""),
		[busy, setBusy] = useState(false),
		[error, setError] = useState("");
	useEffect(() => {
		let alive = true;
		campaigns
			.history()
			.then((v) => {
				if (alive) setData(v);
			})
			.catch((e) => {
				if (alive) setError(e.message);
			});
		return () => {
			alive = false;
		};
	}, [campaigns.active?.id]);
	const rows = data
		? [...data.local, ...data.account].sort((a, b) =>
				String(b.createdAt).localeCompare(String(a.createdAt)),
			)
		: [];
	return (
		<div className="cam-history">
			{error && (
				<p role="alert" className="error">
					{error}
				</p>
			)}
			{data?.accountError && <p className="note">{data.accountError}</p>}
			{!data ? (
				<p className="note">Reading revisions…</p>
			) : !rows.length ? (
				<p className="note">Save a revision to create the first checkpoint.</p>
			) : (
				<>
					<div className="cam-revisions">
						{rows.map((r) => (
							<button
								key={r.id}
								type="button"
								className={
									"cam-revision " + (r.id === selected ? "chosen" : "")
								}
								aria-pressed={r.id === selected}
								onClick={() => setSelected(r.id)}
							>
								<div>
									<b>
										{r.source} revision {r.version}
									</b>
									<small>{r.note || "Account checkpoint"}</small>
								</div>
								<span>{date(r.createdAt)}</span>
							</button>
						))}
					</div>
					{selected && (
						<p className="note">
							Restoring keeps earlier revisions and creates a new device
							checkpoint. Any current unsaved edits will also be preserved.
						</p>
					)}
					<Btn
						kind="plain"
						disabled={!selected || busy}
						onClick={async () => {
							setBusy(true);
							try {
								await campaigns.restore(selected);
								close();
							} catch (e) {
								setError(e.message);
							} finally {
								setBusy(false);
							}
						}}
					>
						<RotateCcw size={15} />
						Restore as new revision
					</Btn>
				</>
			)}
		</div>
	);
}
export function CampaignControls({ campaigns }) {
	const [dialog, setDialog] = useState(""),
		[note, setNote] = useState(""),
		[busy, setBusy] = useState(false),
		[error, setError] = useState("");
	const active = campaigns.active;
	function show(v) {
		setDialog(v);
		setNote("");
		setError("");
	}
	async function commit() {
		setError("");
		setBusy(true);
		try {
			if (dialog === "account") await campaigns.syncToAccount(note);
			else await campaigns.saveRevision(note);
			show("");
		} catch (e) {
			setError(e.message);
		} finally {
			setBusy(false);
		}
	}
	if (!active) return null;
	return (
		<div className="cam-controls">
			<style>{css}</style>
			<div className="cam-controls-line">
				<span
					className="cam-state"
					title="Current edits are kept on this device"
				>
					<i />
					{active.dirty ? "Device draft" : "Revision " + active.version}
				</span>
				<Btn
					disabled={!active.dirty && active.version > 0}
					onClick={() => show("save")}
				>
					<Save size={15} />
					Save revision
				</Btn>
				<Btn onClick={() => show("history")}>
					<History size={15} />
					Revision history
				</Btn>
				{campaigns.user && campaigns.connected && (
					<Btn
						disabled={
							!active.unpublished &&
							!active.pendingSync &&
							Boolean(active.remoteId)
						}
						onClick={() => show("account")}
					>
						<CloudUpload size={15} />
						Save to account
					</Btn>
				)}
			</div>
			{campaigns.conflict && (
				<div className="cam-conflict" role="alert">
					<p>{campaigns.error}</p>
					<div className="buttonrow">
						<Btn onClick={() => campaigns.keepCopy().catch(() => {})}>
							Keep a local copy
						</Btn>
						{active.remoteId && campaigns.user && (
							<Btn
								onClick={() => campaigns.openAccountLatest().catch(() => {})}
							>
								Load latest account version
							</Btn>
						)}
						{campaigns.conflict === "LOCAL_CONFLICT" && (
							<Btn onClick={() => campaigns.open(active.id).catch(() => {})}>
								Reopen device version
							</Btn>
						)}
					</div>
				</div>
			)}
			<Dialog
				open={Boolean(dialog)}
				onOpenChange={(v) => {
					if (!v) show("");
				}}
			>
				<DialogContent className="dialog cam-dialog">
					<DialogTitle>
						{dialog === "history"
							? "Revision history"
							: dialog === "account"
								? "Save to account"
								: "Save revision"}
					</DialogTitle>
					<DialogDescription className="note">
						{dialog === "history"
							? active.name
							: dialog === "account"
								? "Save the source CSV, methods, measured results and review decisions to your signed-in account."
								: "Create a named checkpoint of the current campaign on this device."}
					</DialogDescription>
					{dialog === "history" ? (
						<HistoryList campaigns={campaigns} close={() => show("")} />
					) : (
						<form
							className="cam-form"
							onSubmit={(e) => {
								e.preventDefault();
								commit();
							}}
						>
							<label>
								Revision note <small>(optional)</small>
								<textarea
									autoFocus
									className="formfield"
									rows={2}
									maxLength={500}
									value={note}
									onChange={(e) => setNote(e.target.value)}
									placeholder="What changed in this revision?"
								/>
							</label>
							{error && (
								<p role="alert" className="error">
									{error}
								</p>
							)}
							<Btn type="submit" kind="plain" disabled={busy}>
								<Check size={15} />
								{busy
									? "Saving…"
									: dialog === "account"
										? "Save account revision"
										: "Save checkpoint"}
							</Btn>
						</form>
					)}
				</DialogContent>
			</Dialog>
		</div>
	);
}
export function CampaignsHub({ campaigns, onOpen }) {
	const [query, setQuery] = useState(""),
		[dialog, setDialog] = useState(false),
		[error, setError] = useState(""),
		[opening, setOpening] = useState("");
	const search = query.trim().toLowerCase();
	const items = campaigns.items.filter((r) =>
		[r.name, r.owner, r.study, r.objective, r.stage]
			.join(" ")
			.toLowerCase()
			.includes(search),
	);
	const total = campaigns.items.length,
		queue = campaigns.items.reduce((s, r) => s + (r.queuedCount || 0), 0);
	async function enter(id) {
		setOpening(id);
		setError("");
		try {
			const row = await campaigns.open(id);
			onOpen?.(row);
		} catch (e) {
			setError(e.message);
		} finally {
			setOpening("");
		}
	}
	return (
		<section className="campaign-hub">
			<style>{css}</style>
			<div className="cam-head">
				<div>
					<div className="cam-kicker">
						<Layers3 size={14} />
						Research operations
					</div>
					<h1>Campaigns</h1>
					<p>Manage studies, review queues and saved revisions.</p>
				</div>
				<Btn kind="plain" onClick={() => setDialog(true)}>
					<Plus size={16} />
					Create campaign
				</Btn>
			</div>
			<div className="cam-register">
				<div className="cam-tools">
					<div>
						<strong>Campaign register</strong>
						<span>
							{total} {total === 1 ? "campaign" : "campaigns"} · {queue} queued{" "}
							{queue === 1 ? "run" : "runs"}
						</span>
					</div>
					<label className="cam-search">
						<Search size={16} />
						<input
							type="search"
							placeholder="Find a campaign…"
							aria-label="Search campaigns"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
						/>
					</label>
				</div>
				{(error || campaigns.error) && (
					<p role="alert" className="error">
						{error || campaigns.error}
					</p>
				)}
				{campaigns.remoteState === "unavailable" && (
					<p className="note">
						Account campaigns could not be retrieved. Device campaigns remain
						available.
					</p>
				)}
				{!campaigns.ready ? (
					<p className="cam-empty">Opening device storage…</p>
				) : items.length ? (
					<div className="cam-tablewrap">
						<table>
							<thead>
								<tr>
									<th>Campaign / study</th>
									<th>Stage</th>
									<th>Owner</th>
									<th>Samples</th>
									<th>Queued</th>
									<th>Updated</th>
									<th>
										<span className="sr">Open campaign</span>
									</th>
								</tr>
							</thead>
							<tbody>
								{items.map((r) => (
									<tr key={r.id}>
										<td>
											<button
												className="cam-name"
												onClick={() => enter(r.id)}
												disabled={Boolean(opening)}
												aria-label={"Open " + r.name}
											>
												{r.name}
											</button>
											<small>
												{r.study ||
													r.objective ||
													(r.remoteId ? "Account campaign" : "Device campaign")}
											</small>
										</td>
										<td>
											<span className="cam-stage">{r.stage || "Intake"}</span>
										</td>
										<td>{r.owner || "Unassigned"}</td>
										<td>{r.rowCount || 0}</td>
										<td>{r.queuedCount || 0}</td>
										<td>{date(r.updatedAt)}</td>
										<td>
											<button
												type="button"
												className="cam-arrow"
												title={"Open " + r.name}
												aria-label={"Enter campaign " + r.name}
												onClick={() => enter(r.id)}
												disabled={Boolean(opening)}
											>
												<ArrowRight size={16} />
											</button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				) : (
					<div className="cam-empty">
						<FolderOpen size={25} />
						<h3>
							{search ? "No matching campaigns" : "Create your first campaign"}
						</h3>
						{search ? (
							<button onClick={() => setQuery("")}>Clear search</button>
						) : (
							<Btn onClick={() => setDialog(true)}>
								<FilePlus2 size={15} />
								Create campaign
							</Btn>
						)}
					</div>
				)}
			</div>
			<Dialog open={dialog} onOpenChange={setDialog}>
				<DialogContent className="dialog cam-dialog">
					<DialogTitle>Create campaign</DialogTitle>
					<DialogDescription className="note">
						Start with a study name. You can import samples now or in the
						screening desk.
					</DialogDescription>
					<Form
						campaigns={campaigns}
						finish={(r) => {
							setDialog(false);
							onOpen?.(r);
						}}
					/>
				</DialogContent>
			</Dialog>
		</section>
	);
}
