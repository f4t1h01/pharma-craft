import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {predictSolubility, solubilityModel as model} from '../../apps/web/src/solubility-model.js';

const load = name => JSON.parse(readFileSync(new URL(name, import.meta.url)));
const fixtures = load('./fixtures.json');
const holdout = load('./holdout.json');
for (const {record, expected} of fixtures) {
    const actual = predictSolubility(record);
    assert.equal(actual.status, expected.status);
    assert.equal(actual.datasetSplit, expected.datasetSplit);
    for (const key of ['lower','logS','upper']) {
        if (actual.status === 'estimated') assert.ok(Math.abs(actual[key]-expected[key]) < 1e-10);
        else assert.equal(actual[key], null);
    }
}
const example = fixtures[0].record;
for (const changes of [
    {mw:null}, {fp:[-1]}, {fp:[]}, {smiles:'CC.[Na+]'}, {smiles:'CC[CH2]'},
    {smiles:'[O-][N+](=O)c1ccccc1'}, {smiles:'[13CH4]'}, {formula:'C2Hg'},
]) {
    const answer = predictSolubility({...example,...changes});
    assert.equal(answer.status, 'unsupported');
    assert.equal(answer.logS, null);
}
assert.equal(predictSolubility({...example,mw:100000}).status, 'out-of-domain');
const used = new Set(model.trainingFingerprints.flat());
const missing = Array.from({length:2048}, (_, bit) => bit).find(bit => !used.has(bit));
assert.ok(Number.isInteger(missing));
assert.equal(predictSolubility({...example,fp:[missing]}).status, 'out-of-domain');
assert.equal(new Set(holdout.map(row=>row.id)).size, model.splits.test);
const eligible = holdout.filter(r => r.status === 'estimated');
assert.equal(eligible.length, model.test.count);
assert.equal(holdout.length, model.test.totalCount);
const mae = eligible.reduce((s,r)=>s+Math.abs(r.logS-r.measured),0)/eligible.length;
const baseline = eligible.reduce((s,r)=>s+Math.abs(model.medianBaseline-r.measured),0)/eligible.length;
const coverage = eligible.filter(r=>r.lower<=r.measured && r.measured<=r.upper).length/eligible.length;
for (const [got,want] of [[mae,model.test.mae],[baseline,model.test.baselineMae],[coverage,model.test.coverage]]) {
    assert.ok(Math.abs(got-want)<1e-10);
}
console.log("OK: Python/JavaScript estimates, abstentions, held-out metrics, interval coverage.");

// Re-describe every held-out SMILES using the same bundled WASM and state
// used by the studio. Disable the network throughout this cross-runtime check.
const {default:vm} = await import('node:vm');
const dist = new URL('../../dist/', import.meta.url);
const editorUrl = new URL('editor.js', dist).href;
const scope = {
    document:{currentScript:{src:editorUrl}}, location:{href:editorUrl}, console, URL,
    atob,btoa,Blob,Response,DecompressionStream,WebAssembly,TextEncoder,TextDecoder,
    performance,setTimeout,clearTimeout,crypto:globalThis.crypto,
    fetch() { throw Error('Unexpected network access'); },
};
scope.window=scope;
vm.createContext(scope);
for (const asset of ['vendor/rdkit-browser.js','editor.js'])
    vm.runInContext(readFileSync(new URL(asset,dist),'utf8'),scope,{filename:asset});
const rdkit = await scope.PharmaEditor.loadEngine();
let maxDifference = 0;
for (const row of [...holdout,...fixtures.map(f=>({...f.expected,name:f.name,smiles:f.record.smiles}))]) {
    const mol = rdkit.get_mol(row.smiles);
    try {
        const record = scope.PharmaEditor.recordFromMol(rdkit,mol,null);
        const estimate = predictSolubility(record);
        assert.equal(estimate.status,row.status,row.name);
        assert.equal(estimate.datasetSplit,row.datasetSplit,row.smiles);
        if (row.logS !== null) maxDifference = Math.max(maxDifference, Math.abs(row.logS-estimate.logS));
    } finally { mol.delete(); }
}
assert.ok(maxDifference < 0.005, 'WASM/Python disagreement: '+maxDifference);
console.log('OK: offline chemistry engine on all held-out records and fixtures. Max logS deviation', maxDifference);
