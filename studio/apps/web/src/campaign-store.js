const stores = ["records", "summaries", "revisions", "preferences"];
let opening;
const iso = () => new Date().toISOString();
export function uid() {
	if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 15) | 64;
	bytes[8] = (bytes[8] & 63) | 128;
	const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
		"",
	);
	return [
		hex.slice(0, 8),
		hex.slice(8, 12),
		hex.slice(12, 16),
		hex.slice(16, 20),
		hex.slice(20),
	].join("-");
}
export const clone = (value) => structuredClone(value);
export function makeDraft(input = {}) {
	return {
		sourceCSV: "",
		filename: "",
		decisions: {},
		audit: [],
		limits: { mw: "", logp: "", tpsa: "" },
		price: "",
		currency: "USD",
		stage: "Intake",
		rowCount: 0,
		queuedCount: 0,
		protectedCount: 0,
		measurements: [],
		designs: [],
		...clone(input),
	};
}
function openDB() {
	if (!opening)
		opening = new Promise((resolve, reject) => {
			if (!window.indexedDB) {
				reject(
					new Error(
						"IndexedDB is unavailable in this browser. Campaigns need device storage.",
					),
				);
				return;
			}
			const req = indexedDB.open("pharmacraft.campaigns.v1", 1);
			req.onupgradeneeded = () => {
				const db = req.result;
				for (const name of stores)
					if (!db.objectStoreNames.contains(name))
						db.createObjectStore(name, { keyPath: "id" });
			};
			req.onsuccess = () => {
				req.result.onversionchange = () => {
					req.result.close();
					opening = undefined;
				};
				resolve(req.result);
			};
			req.onerror = () => {
				opening = undefined;
				reject(req.error || new Error("Could not open campaign storage."));
			};
		});
	return opening;
}
async function read(store, id, all = false) {
	const db = await openDB();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(store, "readonly"),
			s = tx.objectStore(store),
			req = all ? s.getAll() : s.get(id);
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}
export const listLocal = () => read("summaries", null, true);
export const readLocal = (id) => read("records", id);
export const readLocalRevision = (id, version) =>
	read("revisions", id + "@" + version);
export const getPreference = async (id) =>
	(await read("preferences", id))?.value || null;
export async function preference(id, value) {
	const db = await openDB();
	return new Promise((resolve, reject) => {
		const tx = db.transaction("preferences", "readwrite");
		tx.objectStore("preferences").put({ id, value });
		tx.oncomplete = resolve;
		tx.onabort = () => reject(tx.error);
	});
}
export function summarize(r) {
	return {
		id: r.id,
		name: r.name,
		owner: r.owner,
		study: r.study,
		objective: r.objective,
		updatedAt: r.updatedAt,
		createdAt: r.createdAt,
		stage: r.draft.stage || "Intake",
		rowCount: r.draft.rowCount || 0,
		queuedCount: r.draft.queuedCount || 0,
		version: r.version,
		remoteVersion: r.remoteVersion || 0,
		remoteId: r.remoteId || null,
		accountId: r.accountId || null,
		clock: r.clock,
		dirty: r.dirty,
		unpublished: r.unpublished,
	};
}
export function makeCampaign(meta = {}, draft = {}, id = uid()) {
	const now = iso();
	return {
		id,
		name: String(meta.name || "Untitled campaign").trim(),
		owner: String(meta.owner || "").trim(),
		study: String(meta.study || "").trim(),
		objective: String(meta.objective || "").trim(),
		createdAt: now,
		updatedAt: now,
		draft: makeDraft(draft),
		clock: 0,
		version: 0,
		dirty: true,
		unpublished: true,
		revisions: [],
		remoteVersion: 0,
		remoteId: null,
		accountId: null,
		pendingSync: null,
	};
}
export function checkpoint(record, note, restoredFrom = null) {
	const version = record.version + 1,
		at = iso();
	const header = {
		id: "local:" + version,
		version,
		source: "Device",
		createdAt: at,
		note: String(note || "Saved revision").slice(0, 500),
		restoredFrom,
	};
	const revision = {
		...header,
		id: record.id + "@" + version,
		entryId: header.id,
		campaignId: record.id,
		snapshot: clone(record.draft),
		metadata: {
			name: record.name,
			owner: record.owner,
			study: record.study,
			objective: record.objective,
		},
	};
	return {
		record: {
			...record,
			version,
			dirty: false,
			unpublished: true,
			updatedAt: at,
			revisions: [header, ...record.revisions],
		},
		revision,
	};
}
export async function writeLocal(record, expectedClock, revisions = []) {
	const db = await openDB();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(
				["records", "summaries", "revisions"],
				"readwrite",
			),
			full = tx.objectStore("records");
		let reason, next;
		const got = full.get(record.id);
		got.onsuccess = () => {
			if ((got.result?.clock ?? null) !== expectedClock) {
				reason = new Error(
					"This campaign was updated in another tab. Keep a copy of this draft or reopen the latest device version.",
				);
				reason.code = "LOCAL_CONFLICT";
				tx.abort();
				return;
			}
			next = { ...record, clock: (expectedClock || 0) + 1 };
			full.put(next);
			tx.objectStore("summaries").put(summarize(next));
			for (const rev of revisions) tx.objectStore("revisions").add(rev);
		};
		tx.oncomplete = () => resolve(next);
		tx.onabort = () =>
			reject(
				reason ||
					tx.error ||
					new Error("Device storage could not save this campaign."),
			);
		tx.onerror = () => {};
	});
}
export async function campaignAPI(path = "", body) {
	const response = await fetch("/api/campaigns" + path, {
		method: body === undefined ? "GET" : "POST",
		credentials: "same-origin",
		headers: {
			Accept: "application/json",
			...(body === undefined ? {} : { "Content-Type": "application/json" }),
		},
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
	if (!response.headers.get("content-type")?.includes("application/json"))
		throw new Error("The campaign account service is unavailable.");
	const data = await response.json();
	if (!response.ok) {
		const error = new Error(
			response.status === 409
				? "The account campaign has a newer revision. Keep a separate draft or reopen the latest account version."
				: Array.isArray(data.message)
					? data.message.join(" ")
					: data.message || "The account request failed.",
		);
		error.status = response.status;
		error.currentVersion = data.currentVersion;
		throw error;
	}
	return data;
}
export function serverDraft(snapshot = {}) {
	return makeDraft({
		...snapshot,
		sourceCSV: snapshot.sourceCSV ?? snapshot.csv ?? "",
		filename: snapshot.filename ?? snapshot.source ?? "",
		price: snapshot.price ?? snapshot.unitCost ?? "",
	});
}
export function serverSummary(r) {
	const meta = r.metadata || {};
	return {
		...r,
		id: "account:" + r.id,
		remoteId: r.id,
		remoteVersion: r.version,
		name: meta.name || r.name,
		owner: meta.owner || r.owner || "",
		study: meta.study || r.study || "",
		objective: meta.objective || r.objective || "",
		stage: r.stage || "Intake",
		rowCount: r.rowCount || 0,
		queuedCount: r.queuedCount || 0,
		remoteOnly: true,
	};
}
