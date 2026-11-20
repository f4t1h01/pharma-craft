// Run from any directory with Node 20+. The embedded RDKit is loaded without network.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

const dist = new URL("../dist/", import.meta.url);
const uri = new URL("editor.js", dist).href;
const sandbox = {
	document: { currentScript: { src: uri } }, location: { href: uri },
	URL, console, atob, btoa, Blob, Response, DecompressionStream, WebAssembly,
	TextEncoder, TextDecoder, performance, setTimeout, clearTimeout, crypto: webcrypto,
	fetch: () => { throw new Error("Unexpected network request in offline test"); },
};
sandbox.window = sandbox;
createContext(sandbox);
for (const file of ["data/drugs.js", "vendor/rdkit-browser.js", "editor.js"])
	runInContext(await readFile(new URL(file, dist), "utf8"), sandbox, { filename: file });
globalThis.window = sandbox;
const { identifyCompound, lookupPubChem } = await import("../apps/web/src/compound-identity.js");
const key = "QERKIPHHPNUKGG-UHFFFAOYSA-N";
const published = { CID: 11788703, InChIKey: key, Title: "S-4-Chlorophenylthioacetate" };

test("catalog reference keys resolve and both edited structures have the expected IDs", async () => {
	for (const record of sandbox.PHARMA_DATA.drugs) {
		const identity = await identifyCompound(record.smiles);
		assert.equal(identity.inchiKey, record.reference.InChIKey, record.name);
		assert.equal(identity.cid, record.cid, record.name);
		assert.equal(identity.pubchemUrl, record.sourceUrl, record.name);
	}
	const result = await identifyCompound("CC(=O)Sc1ccc(Cl)cc1");
	assert.equal(result.referenceCount, 42);
	assert.equal(result.inchiKey, key);
	assert.equal(result.cid, published.CID);
	assert.match(result.evidenceUrl, /PMC6255024/);
	assert.deepEqual(await identifyCompound("Clc1ccc(SC(C)=O)cc1"), result);
	assert.equal((await identifyCompound("CC(=O)Nc1ccc(Cl)cc1")).cid, 10871);
});

test("a positional isomer and a stereoisomer get distinct full keys", async () => {
	const meta = await identifyCompound("CC(=O)Sc1cc(Cl)ccc1");
	assert.equal(meta.status, "unlisted");
	assert.notEqual(meta.inchiKey, key);
	assert.ok(meta.pubchemUrl.endsWith(meta.inchiKey));
	const left = await identifyCompound("C[C@H](F)Br");
	const right = await identifyCompound("C[C@@H](F)Br");
	assert.notEqual(left.inchiKey, right.inchiKey);
	assert.equal(left.inchiKey.slice(0, 14), right.inchiKey.slice(0, 14));
	assert.equal((await identifyCompound("not smiles")).status, "unavailable");
	assert.equal((await identifyCompound("")).pubchemUrl, null);
});

test("online operation uses only the key, validates exact results, and treats failure separately from absence", async (t) => {
	const response = (rows) => Response.json({ PropertyTable: { Properties: rows } });
	const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
		assert.equal(url, "https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/inchikey/" + key + "/property/InChIKey,Title/JSON");
		assert.equal(options.credentials, "omit");
		assert.equal(options.referrerPolicy, "no-referrer");
		return response([published]);
	});
	const known = await lookupPubChem(key);
	assert.equal(known.status, "matched");
	assert.equal(known.cid, published.CID);
	assert.match(known.evidenceUrl, /PMC6255024/);
	const wrong = { ...published, InChIKey: key.slice(0,-1) + "X" };
	for (const rows of [[wrong], [published,published], [], [{}]]) {
		mock.mock.mockImplementation(async () => response(rows));
		assert.equal((await lookupPubChem(key)).status, "unavailable");
	}
	mock.mock.mockImplementation(async () => Response.json({ Fault: { Code: "PUGREST.NotFound" } }, { status: 404 }));
	assert.equal((await lookupPubChem(key)).status, "not-found");
	mock.mock.mockImplementation(async () => new Response("Proxy not found", { status: 404 }));
	assert.equal((await lookupPubChem(key)).status, "unavailable");
	mock.mock.mockImplementation(async () => new Response("Busy", { status: 503 }));
	assert.equal((await lookupPubChem(key)).status, "unavailable");
	mock.mock.mockImplementation(async () => { throw new Error("DNS"); });
	assert.equal((await lookupPubChem(key)).status, "unavailable");
	const attempts = mock.mock.callCount();
	assert.equal((await lookupPubChem("INVALID")).status, "unavailable");
	assert.equal((await lookupPubChem(key, { signal: AbortSignal.abort() })).status, "unavailable");
	assert.equal(mock.mock.callCount(), attempts);
});
