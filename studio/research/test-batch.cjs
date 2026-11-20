/* Offline integration test. Run: node research/test-batch.cjs (Node 20+). */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {pathToFileURL} = require("node:url");
const {webcrypto} = require("node:crypto");
const root = path.resolve(__dirname, "../dist");
const url = pathToFileURL(path.join(root, "editor.js")).href;
const sandbox = {
  document:{currentScript:{src:url}}, location:{href:url}, console, URL,
  atob,btoa,Blob,Response,DecompressionStream,WebAssembly,TextEncoder,TextDecoder,
  performance,setTimeout,clearTimeout,crypto:webcrypto,
  fetch:()=>{throw Error("Offline test attempted network access.");}
};
sandbox.window=sandbox;
vm.createContext(sandbox);
for(const file of ["vendor/rdkit-browser.js","editor.js","batch-engine.js"]){
  vm.runInContext(fs.readFileSync(path.join(root,file),"utf8"),sandbox,{filename:file});
}
const lab=sandbox.BatchLab;
const row=(name,smiles,other={})=>({name,smiles,assay:"HPLC method 04",condition:"pH 7.4",batch:"lot-8",...other});
const list=a=>Array.from(a);

(async()=>{
  assert.equal(lab.maxRows,500);
  const quoted=lab.parseCSV('\uFEFFName,SMILES,reference\r\n"one, ""sample""\nA",CCO,L1\r\n');
  assert.equal(quoted.length,1);
  assert.equal(quoted[0].smiles,"CCO");
  assert.throws(()=>lab.parseCSV("name,smiles,smiles\na,C,C"),/distinct/);
  assert.throws(()=>lab.parseCSV("name,smiles\n\"bad"),/unterminated/);
  assert.throws(()=>lab.parseCSV("name,smiles\na,C,C"),/Too many/);
  assert.throws(()=>lab.parseCSV("name,smiles\n"+"a,CCO\n".repeat(501)),/500/);
  const records=await lab.screen(lab.demoCSV);
  const z=lab.summarize(records,[],240);
  assert.equal(z.total,12);assert.equal(z.requestedCount,11);assert.equal(z.historicalCount,1);
  assert.equal(z.eligible,2);assert.equal(z.protected,2);assert.equal(z.invalid,1);assert.equal(z.potentialSavings,0);
  assert(records.every(r=>!r.valid || (r.svg.includes("<svg") && r.formula && Number.isFinite(r.mw))));
  const duplicates=records.filter(r=>r.eligible);assert.equal(duplicates[0].matchId,"row-1");assert.equal(duplicates[1].matchId,"row-7");
  assert.equal(duplicates[1].matchType,"historical");assert.equal(duplicates[1].matchReference,"DEMO-RUN-041");
  assert.equal(records[2].status,"protected");assert.equal(records[3].status,"protected");
  assert(records[7].pains.includes("catechol_A(92)"));assert(!records[7].eligible);
  assert(records[11].ambiguousStereo);assert(!records[11].eligible);
  const budget=lab.summarize(records,records.map(r=>r.id),240.25);
  assert.equal(budget.confirmed,2);assert.equal(budget.retainedCount,9);assert.equal(budget.potentialSavings,480.50);
  assert.equal(budget.confirmedHistorical,1);assert.equal(lab.summarize(records,["row-2"],-2).potentialSavings,0);
  const inputs=[row("R","C[C@H](O)C(=O)O"),row("S","C[C@@H](O)C(=O)O"),row("Unknown A","CC(O)C(=O)O"),row("Unknown B","CC(O)C(=O)O"),
    row("Salt","[Na+].CC(=O)[O-]"),row("Free acid","CC(=O)O"),row("Salt reorder","CC(=O)[O-].[Na+]"),
    row("Labeled ethanol","[13CH3]CO"),row("Ethanol","CCO"),row("Irrelevant archived ethanol","OCC",{purpose:"historical",reference:""}),
    row("E","F/C=C/F"),row("Z","F/C=C\\F"),row("Unknown alkene 1","FC=CF"),row("Unknown alkene 2","FC=CF"),
    row("Missing assay","CCO",{assay:""}),row("Missing conditions","CCO",{condition:""}),row("Missing batch","CCO",{batch:""}),
    row("Different method revision","CCO",{protocol:"v2"}),row("Irrelevant replicate","CCO",{purpose:"technical replicate"}),
    row("Mapped wildcard","[*]CC"),row("Invalid as SMILES","CCO ethanol"),row("Substructure query","C~C"),
    row("Protected old","OCC",{purpose:"historical",assay:"another",reference:"RID3"}),row("Typed unknown purpose","OCC",{purpose:"method development"}),
    row("Simple acid first","C(=O)(O)C"),row("Tetraalkyl double bond","CC(C)=C(C)C")];
  const a=await lab.screen(inputs);
  assert.notEqual(a[0].canonicalSmiles,a[1].canonicalSmiles);assert(!a[0].eligible && !a[1].eligible);
  assert(a[2].ambiguousStereo && a[3].ambiguousStereo && !a[3].eligible);
  assert.notEqual(a[4].canonicalSmiles,a[5].canonicalSmiles);assert(a[6].eligible && a[6].matchId===a[4].id);
  assert.notEqual(a[7].canonicalSmiles,a[8].canonicalSmiles);assert(!a[8].eligible);
  assert(!a[9].eligible && a[9].flags.includes("Missing historical reference"));
  assert.notEqual(a[10].canonicalSmiles,a[11].canonicalSmiles);
  assert(!a[10].ambiguousStereo && !a[11].ambiguousStereo && a[12].ambiguousStereo && a[13].ambiguousStereo && !a[13].eligible);
  assert(a.slice(14,18).every(r=>!r.eligible));assert.equal(a[18].status,"protected");assert(a.slice(19,22).every(r=>!r.valid));
  assert.equal(a[23].status,"protected");assert.equal(a[24].matchId,a[5].id);assert.equal(a[25].ambiguousStereo,false);
  const noAnchor=await lab.screen([row("QC acetone","CC(C)=O",{purpose:"QC"}),row("Standalone request","CC(C)=O")]);
  assert(noAnchor.every(r=>!r.eligible));
  const missing=await lab.screen([row("A","CC",{condition:""}),row("B","CC",{condition:""})]);
  assert(missing.every(r=>r.status==="review" && !r.eligible));
  const exported=lab.exportCSV(records,["row-2","row-6"],240.25);
  assert(exported.includes('"confirmed_redundant"') && exported.includes("DEMO-RUN-041"));
  const unsafe=await lab.screen([row("=A1+B1","C")]);assert(lab.exportCSV(unsafe).includes('"\'=A1+B1"'));
  console.log(JSON.stringify({rdkitVersion:records[0].rdkitVersion,demo:z,afterConfirming:budget.potentialSavings,checks:"CSV, structures, stereo, salts, isotopes, PAINS, context, historical references, protected rows, export, zero automatic savings"},null,2));
})().catch(e=>{console.error(e);process.exitCode=1});
