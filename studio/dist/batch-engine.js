/**
 * Offline review of a proposed analytical worklist.
 *
 * CSV headers name and smiles are required. The optional assay (method ID
 * including revision), condition (parameters/units), and batch (sample lot)
 * must all have matching, nonempty values before a row can be confirmed.
 * Context matching is case-sensitive after trimming outside whitespace.
 * Extra CSV columns are retained as additional context. Use an explicit
 * N/A only for a genuinely inapplicable condition or lot.
 *
 * purpose defaults to review. review, request, routine and sample are
 * requests. historical denotes a completed run; reference is its traceable
 * result ID. Every other explicit purpose is protected, including controls,
 * technical replicates, standards and blanks. Protected and incomplete
 * historical records never provide evidence for redundant requests.
 *
 * screen() returns one record per input row. rowNumber counts logical CSV
 * records including the header, starting at 2. index is zero-based. id is
 * stable within one import. Unconfirmed candidate rows have eligible=true.
 * Pass IDs explicitly selected by a reviewer to summarize() or exportCSV().
 * Discard prior confirmations when the batch changes. The unit cost is the
 * avoidable cost of one measurement in the caller's chosen currency.
 * Alerts and invalid inputs never contribute automatically to cost figures.
 */
(() => {
  "use strict";
  const columns = Object.freeze(["name", "smiles", "assay", "condition", "batch", "purpose", "reference"]);
  const maxRows = 500;
  const maxBytes = 2 * 1024 * 1024;
  const ordinaryPurposes = new Set(["", "review", "request", "routine", "sample"]);
  const demoCSV = `name,smiles,assay,condition,batch,purpose,reference
Paracetamol lot 17,CC(=O)Nc1ccc(O)cc1,HPLC-UV v3,pH 7.4 at 25 C,P17,review,
Acetaminophen alias,Oc1ccc(NC(C)=O)cc1,HPLC-UV v3,pH 7.4 at 25 C,P17,review,
Paracetamol precision repeat,CC(=O)Nc1ccc(O)cc1,HPLC-UV v3,pH 7.4 at 25 C,P17,replicate,
Paracetamol reference control,CC(=O)Nc1ccc(O)cc1,HPLC-UV v3,pH 7.4 at 25 C,P17,control,
Paracetamol pH series,CC(=O)Nc1ccc(O)cc1,HPLC-UV v3,pH 6.8 at 25 C,P17,review,
Aspirin lot 04,CC(=O)Oc1ccccc1C(=O)O,HPLC-UV v3,pH 7.4 at 25 C,A04,review,
Aspirin completed run,O=C(O)c1ccccc1OC(C)=O,HPLC-UV v3,pH 7.4 at 25 C,A04,historical,DEMO-RUN-041
Catechol sample,Oc1ccccc1O,UV scan v2,water at 25 C,C11,review,
Caffeine survey,Cn1c(=O)c2c(ncn2C)n(C)c1=O,UV scan v2,water at 25 C,C32,review,
Drawing to check,C1CC,UV scan v2,water at 25 C,D12,review,
Paracetamol lot 19,CC(=O)Nc1ccc(O)cc1,HPLC-UV v3,pH 7.4 at 25 C,P19,review,
Lactic acid incoming,CC(O)C(=O)O,Identity v1,water at 20 C,L08,review,`;

  function parseCSV(text) {
    if (typeof text !== "string" || !text.trim()) throw new Error("Enter CSV with name and smiles headers.");
    if (text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) throw new Error("CSV exceeds 2 MiB.");
    text = text.replace(/^\uFEFF/, "");
    const grid = [];
    let row = [], field = "", quoted = false, closed = false;
    function finishField() { row.push(field); field = ""; closed = false; }
    function finishRow() {
      finishField();
      if (row.some(s => s.trim())) grid.push(row);
      if (grid.length > maxRows + 1) throw new Error("Import up to 500 rows at a time.");
      row = [];
    }
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') { field += c; continue; }
        if (text[i+1] === '"') { field += '"'; i++; continue; }
        quoted = false; closed = true; continue;
      }
      if (c === ",") { finishField(); continue; }
      if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i+1] === "\n") i++;
        finishRow(); continue;
      }
      if (closed && /[ \t]/.test(c)) continue;
      if (closed || (c === '"' && field.length)) throw new Error("Malformed CSV quoting near record " + (grid.length+1) + ".");
      if (c === '"') { quoted = true; continue; }
      field += c;
    }
    if (quoted) throw new Error("CSV contains an unterminated quoted field.");
    finishRow();
    const headers = (grid.shift() || []).map(header => header.trim().toLowerCase());
    if (!headers.includes("name") || !headers.includes("smiles")) throw new Error("CSV requires name and smiles headers.");
    if (headers.length > 40 || headers.includes("") || new Set(headers).size !== headers.length) throw new Error("Use up to 40 distinct, nonempty headers.");
    return grid.map((cells, index) => {
      if (cells.length > headers.length) throw new Error("Too many fields in record " + (index+2) + ". Quote values that contain commas.");
      return cleanRow(Object.fromEntries(headers.map((header, i) => [header, cells[i] ?? ""])));
    });
  }

  function cleanRow(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Each submitted row must be an object.");
    const row = Object.fromEntries(columns.map(k => [k, String(input[k] ?? "").trim()]));
    row.purpose ||= "review";
    const extra = new Map();
    const extraField = (key, value) => {
      const name = key.trim().toLowerCase();
      if (name && !columns.includes(name)) extra.set(name, String(value ?? "").trim());
    };
    if (input.metadata && typeof input.metadata === "object") {
      Object.entries(input.metadata).forEach(([k,v]) => extraField(k,v));
    } else if (input.metadata !== undefined) {
      extraField("metadata",input.metadata);
    }
    for (const [key, value] of Object.entries(input)) if (key !== "metadata" && !columns.includes(key)) extraField(key,value);
    row.metadata = Object.fromEntries([...extra].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0));
    return row;
  }

  function ambiguousStereo(mol, graph) {
    const tags = JSON.parse(mol.get_stereo_tags());
    if (tags.CIP_atoms?.some(([,tag]) => tag.includes("?"))) return true;
    // MinimalLib does not list unassigned E/Z bonds. Compare substituent
    // symmetry ranks at each end of non-aromatic, potentially stereogenic bonds.
    const info = graph.extensions?.find(ext => ext.name === "rdkitRepresentation") || {};
    const aromatic = new Set(info.aromaticBonds || []);
    const neighbors = graph.atoms.map(() => []);
    graph.bonds.forEach(({atoms:[a,b]}) => { neighbors[a].push(b); neighbors[b].push(a); });
    function differentSubstituents(index, excluded) {
      const atom = graph.atoms[index], z = atom.z ?? 6;
      if (z !== 6 && z !== 7) return false;
      const groups = neighbors[index].filter(n => n !== excluded).map(n => {
        const a = graph.atoms[n];
        return a.z === 1 && !a.isotope ? "H" : String(info.cipRanks?.[n] ?? n);
      });
      for (let n = 0; n < (atom.impHs || 0); n++) groups.push("H");
      if (z === 7 && !atom.chg && groups.length === 1) groups.push("lone pair");
      return groups.length === 2 && groups[0] !== groups[1];
    }
    return graph.bonds.some((bond, i) => {
      if (bond.bo !== 2 || aromatic.has(i) || (bond.stereo && bond.stereo !== "unspecified" && bond.stereo !== "either")) return false;
      const [a,b] = bond.atoms;
      if ((info.atomRings || []).some(ring => ring.length < 8 && ring.includes(a) && ring.includes(b))) return false;
      return differentSubstituents(a,b) && differentSubstituents(b,a);
    });
  }

  function analyze(smiles, rd, cache) {
    if (!smiles || smiles.length > 1600) throw new Error("Enter a SMILES string of 1–1600 characters.");
    if (/\s|[|><*~]/.test(smiles)) throw new Error("Use plain molecular SMILES with specified elements. Annotations, queries and reactions need manual review.");
    const mol = rd.get_mol(smiles);
    if (!mol) throw new Error("RDKit could not parse this structure or validate its valence.");
    try {
      if (!mol.is_valid() || !mol.get_num_atoms() || mol.get_num_atoms() > 160) throw new Error("Use a valid structure with up to 160 specified atoms.");
      const canonicalSmiles = mol.get_smiles();
      if (cache.has(canonicalSmiles)) return cache.get(canonicalSmiles);
      const graph = JSON.parse(mol.get_json()).molecules[0];
      if (graph.atoms.some(a => a.z === 0)) throw new Error("Unspecified elements need manual review.");
      const unknownStereo = ambiguousStereo(mol, graph);
      const info = window.PharmaEditor.recordFromMol(rd, mol, null);
      const result = {canonicalSmiles, formula:info.formula, mw:info.mw, logp:info.logp, tpsa:info.tpsa,
        pains:info.pains, fp:info.fp, svg:info.svg, ambiguousStereo:unknownStereo, multiComponent:canonicalSmiles.includes("."),
        rdkitVersion:rd.version()};
      cache.set(canonicalSmiles,result);
      return result;
    } finally { mol.delete(); }
  }

  const purposeType = purpose => {
    const text = purpose.toLowerCase().trim();
    if (text === "historical") return "historical";
    return ordinaryPurposes.has(text) ? "request" : "protected";
  };
  function keyFor(r) {
    return JSON.stringify([r.canonicalSmiles,r.assay,r.condition,r.batch,Object.entries(r.metadata)]);
  }
  function classify(records) {
    const anchors = new Map(), archived = new Map(), structures = new Map();
    for (const r of records) {
      if (!r.valid) continue;
      const prior = structures.get(r.canonicalSmiles) || [];
      prior.push(r); structures.set(r.canonicalSmiles,prior);
      if (r.matchable && r.purposeType === "historical" && r.reference && !archived.has(keyFor(r))) archived.set(keyFor(r),r);
    }
    for (const r of records) {
      if (!r.valid) continue;
      if (r.purposeType === "historical") {
        r.status="historical";
        r.reason=r.reference ? "Completed reference record; excluded from the requested run count." : "Completed record is missing a reference ID and cannot support reuse.";
        if (!r.reference) r.flags.push("Missing historical reference");
        continue;
      }
      if (r.purposeType === "protected") {
        r.status="protected";r.reason="Declared purpose is retained, including planned replicates and controls.";continue;
      }
      if (!r.matchable) { r.status="review";r.reason="Resolve missing identity, assay context or stereochemistry before considering reuse.";continue; }
      const key=keyFor(r), history=archived.get(key), match=history || anchors.get(key);
      if (match) {
        r.status="duplicate";r.eligible=true;r.matchId=match.id;r.matchRowNumber=match.rowNumber;
        r.matchType=history?"historical":"request";r.matchReference=match.reference;
        r.reason=history ? "Check the referenced result, sample identity, method and acceptance criteria before confirming reuse." :
          "Check that both requests concern the same sample, protocol and intended measurement before confirming redundancy.";
        continue;
      }
      anchors.set(key,r);
      const elsewhere=structures.get(r.canonicalSmiles).some(other => other.valid && keyFor(other)!==key);
      if (elsewhere) r.flags.push("Same structure in a different or incomplete context");
      r.status=r.flags.length?"review":"unique";
      r.reason=elsewhere?"Keep this request. The same structure appears under a different or incomplete assay context." :
        (r.pains.length?"Inspect the structural alert alongside the assay method.":"Retained request; no prior reusable record or redundant request confirmed.");
    }
    return records;
  }

  async function screen(input, options={}) {
    const rows = typeof input === "string" ? parseCSV(input) : input;
    if (!Array.isArray(rows) || rows.length > maxRows) throw new Error("Import up to 500 rows at a time.");
    if (!rows.length) return [];
    if (!window.PharmaEditor?.loadEngine) throw new Error("The offline chemistry engine is unavailable.");
    const rd=await window.PharmaEditor.loadEngine(), records=[], cache=new Map();
    for (let index=0; index<rows.length; index++) {
      if (options.signal?.aborted) throw new Error("Batch review cancelled.");
      const row=cleanRow(rows[index]), flags=[];
      const record={...row,index,id:"row-"+(index+1),rowNumber:index+2,purposeType:purposeType(row.purpose),flags,valid:false,
        canonicalSmiles:"",formula:"",mw:null,logp:null,tpsa:null,pains:[],svg:"",matchable:false,eligible:false,
        matchId:null,matchRowNumber:null,matchReference:"",matchType:null,status:"invalid",reason:"",error:""};
      try {
        Object.assign(record,analyze(row.smiles,rd,cache)); record.valid=true;
        if (!row.name) flags.push("Missing sample name");
        if (!row.assay || !row.condition || !row.batch) flags.push("Incomplete assay, condition or batch");
        if (record.ambiguousStereo) flags.push("Unspecified stereochemistry");
        if (record.multiComponent) flags.push("Multicomponent structure retained as supplied");
        if (record.pains.length) flags.push("PAINS structural alert");
        record.matchable=Boolean(row.name && row.assay && row.condition && row.batch && !record.ambiguousStereo);
      } catch (error) {
        record.error=error.message || "Structure requires manual review."; record.reason=record.error;
        flags.push("Invalid or unsupported input");
      }
      records.push(record);
      options.onProgress?.(index+1,rows.length);
      if ((index+1)%12===0) await new Promise(done => setTimeout(done,0));
    }
    return classify(records);
  }

  function confirmation(records, ids) {
    const selected = new Set(ids || []);
    return records.filter(r=>r.eligible && (selected.has(r.id) || selected.has(r.index)));
  }
  function summarize(records, confirmedIds=[], unitCost=0) {
    const selected = confirmation(records,confirmedIds);
    const numericCost = Number(unitCost), costValid = Number.isFinite(numericCost) && numericCost >= 0 && numericCost <= 1e12;
    const cost = costValid ? numericCost : 0;
    const money=n=>Math.round((n+Number.EPSILON)*100)/100;
    const historicalCount=records.filter(r=>r.purposeType==="historical").length;
    const requestedCount=records.length-historicalCount;
    return {total:records.length,valid:records.filter(r=>r.valid).length,invalid:records.filter(r=>!r.valid).length,
      eligible:records.filter(r=>r.eligible).length,protected:records.filter(r=>r.purposeType==="protected").length,
      flagged:records.filter(r=>r.flags.length).length,painsCount:records.filter(r=>r.pains.length).length,
      review:records.filter(r=>r.status==="review").length,requestedCount,historicalCount,confirmed:selected.length,
      confirmedHistorical:selected.filter(r=>r.matchType==="historical").length,retainedCount:requestedCount-selected.length,
      costValid,unitCost:cost,potentialSavings:money(selected.length*cost),
      estimatedRequestedCost:money(requestedCount*cost),costAfterConfirmed:money((requestedCount-selected.length)*cost)};
  }
  function exportCSV(records,confirmedIds=[],unitCost=0) {
    const selected=new Set(confirmation(records,confirmedIds).map(r=>r.id)), summary=summarize(records,confirmedIds,unitCost);
    const extras=[...new Set(records.flatMap(r=>Object.keys(r.metadata || {})))].sort();
    const headers=[...columns,...extras.map(k=>"metadata."+k),"record_number","status","canonical_isomeric_smiles","formula","mw_g_mol","crippen_logp","tpsa_A2",
      "pains_alerts","review_flags","candidate_for_confirmation","matched_record","match_type","historical_reference","review_reason",
      "confirmed_redundant","cost_per_run","potential_avoided_cost"];
    const encode=value=>{
      if (value == null) return "";
      let s=String(value);
      if(typeof value==="string" && /^\s*[=+\-@\t\r]/.test(s)) s="'"+s;
      return '"'+s.replaceAll('"','""')+'"';
    };
    const lines=records.map(r=>[...columns.map(k=>r[k]),...extras.map(k=>r.metadata?.[k]||""),r.rowNumber,r.status,r.canonicalSmiles,r.formula,r.mw,r.logp,r.tpsa,
      r.pains.join(" | "),r.flags.join(" | "),r.eligible,r.matchRowNumber,r.matchType,r.matchReference,r.reason,selected.has(r.id),summary.unitCost,
      selected.has(r.id)?summary.unitCost:0]);
    return [headers,...lines].map(row=>row.map(encode).join(",")).join("\r\n");
  }

  window.BatchLab = Object.freeze({columns,maxRows,demoCSV,parseCSV,screen,summarize,exportCSV});
})();
