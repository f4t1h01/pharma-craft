const pubchem = "https://pubchem.ncbi.nlm.nih.gov";
const standardKey = /^[A-Z]{14}-[A-Z]{8}SA-[A-Z]$/;

// The library ships PubChem reference keys alongside its compound structures.
// These additional published structures cover both edits in the paracetamol example.
const publishedEdits = [
	{
		inchiKey: "GGUOCFNAWIODMF-UHFFFAOYSA-N",
		cid: 10871,
		name: "N-(4-chlorophenyl)acetamide",
	},
	{
		inchiKey: "QERKIPHHPNUKGG-UHFFFAOYSA-N",
		cid: 11788703,
		name: "S-(4-chlorophenyl) ethanethioate",
		evidenceLabel: "Experimental characterization · Xi et al., 2009",
		evidenceUrl: "https://pmc.ncbi.nlm.nih.gov/articles/PMC6255024/",
	},
];
const references = new Map();
for (const record of window.PHARMA_DATA.drugs) {
	const inchiKey = record.reference?.InChIKey;
	if (standardKey.test(inchiKey) && Number.isSafeInteger(record.cid) && record.cid > 0)
		references.set(inchiKey, { inchiKey, name: record.name, cid: record.cid });
}
for (const entry of publishedEdits) references.set(entry.inchiKey, entry);

function result(status, inchiKey = null, record) {
	return {
		status,
		inchiKey,
		referenceCount: references.size,
		name: record?.name ?? null,
		cid: record?.cid ?? null,
		pubchemUrl: record
			? pubchem + "/compound/" + record.cid
			: inchiKey ? pubchem + "/#query=" + encodeURIComponent(inchiKey) : null,
		evidenceUrl: record?.evidenceUrl ?? null,
		evidenceLabel: record?.evidenceLabel ?? null,
	};
}

/** Local standard InChI identity. The entered structure is never sent by this function. */
export async function identifyCompound(smiles) {
	if (typeof smiles !== "string" || !smiles.trim()) return result("unavailable");
	let molecule;
	try {
		const rdkit = await window.PharmaEditor.loadEngine();
		molecule = rdkit.get_mol(smiles.trim());
		if (!molecule?.is_valid()) return result("unavailable");
		const inchi = molecule.get_inchi();
		if (!inchi?.startsWith("InChI=1S/")) return result("unavailable");
		const key = rdkit.get_inchikey_for_inchi(inchi);
		if (!standardKey.test(key)) return result("unavailable");
		const entry = references.get(key);
		return result(entry ? "matched" : "unlisted", key, entry);
	} catch {
		return result("unavailable");
	} finally {
		molecule?.delete();
	}
}

/** Query the public service only after a user requests a live registry check. */
export async function lookupPubChem(inchiKey, { signal } = {}) {
	if (!standardKey.test(inchiKey)) return result("unavailable");
	if (signal?.aborted) return result("unavailable", inchiKey);
	const request = new AbortController();
	const abort = () => request.abort();
	const timer = setTimeout(abort, 12000);
	signal?.addEventListener("abort", abort, { once: true });
	try {
		const url = pubchem + "/rest/pug/compound/inchikey/" + inchiKey + "/property/InChIKey,Title/JSON";
		const response = await fetch(url, {
			signal: request.signal,
			credentials: "omit",
			referrerPolicy: "no-referrer",
			headers: { Accept: "application/json" },
		});
		if (!response.ok && response.status !== 404) return result("unavailable", inchiKey);
		const data = await response.json();
		if (response.status === 404 && data?.Fault?.Code === "PUGREST.NotFound")
			return result("not-found", inchiKey);
		const rows = data?.PropertyTable?.Properties;
		if (!response.ok || !Array.isArray(rows) || rows.length !== 1)
			return result("unavailable", inchiKey);
		const row = rows[0];
		if (row?.InChIKey !== inchiKey || !Number.isSafeInteger(row.CID) || row.CID < 1)
			return result("unavailable", inchiKey);
		const local = references.get(inchiKey);
		const name = typeof row.Title === "string" && row.Title.trim() ? row.Title.trim() : "PubChem CID " + row.CID;
		return result("matched", inchiKey, {
			...(local?.cid === row.CID ? local : {}),
			cid: row.CID,
			name,
		});
	} catch {
		return result("unavailable", inchiKey);
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", abort);
	}
}
