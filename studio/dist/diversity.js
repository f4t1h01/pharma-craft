(() => {
  "use strict";
  // Deterministic MaxMin over binary Morgan radius-2, 2048-bit fingerprints.
  // Every occupied run consumes capacity. Repeated structures consume one
  // fingerprint in the coverage calculation, but retain all required run slots.
  function scopes(rows) {
    const groups = new Map();
    for (const r of rows) {
      if (!r.assay || !r.condition || r.purposeType === "historical") continue;
      const id = JSON.stringify([r.assay, r.condition]);
      const group = groups.get(id) || {id,assay:r.assay,condition:r.condition,count:0};
      group.count++;
      groups.set(id,group);
    }
    return [...groups.values()].sort((a,b)=>b.count-a.count || compareText(a.id,b.id));
  }
  const compareText = (a,b) => a<b?-1:a>b?1:0;
  const compareRows = (a,b) => compareText(a.canonicalSmiles,b.canonicalSmiles) ||
    compareText(a.name,b.name) || (a.rowNumber-b.rowNumber) || compareText(a.id,b.id);
  const measures=[["mw","MW"],["logp","Crippen logP"],["tpsa","TPSA"]];
  function fingerprintOK(r) {
    return Array.isArray(r.fp) && r.fp.length>0 &&
      r.fp.every(v=>Number.isInteger(v) && v>=0 && v<2048);
  }
  function exclusion(r,decisions,limits) {
    if (r.purposeType==="historical") return "Historical evidence, outside the run budget";
    if (!r.valid) return "Invalid or unsupported structure";
    const action=decisions[r.id]?.action;
    if (action && action!=="pending") return action==="hold"?"Held for manual review":"Previously reviewed";
    if (r.status==="duplicate" || r.eligible) return "Exact-match candidate awaiting a redundancy decision";
    if (r.purposeType!=="request") return "Protected purpose";
    if (r.ambiguousStereo) return "Unspecified stereochemistry";
    if (!r.matchable || !r.name || !r.batch || !r.assay || !r.condition) return "Missing sample or assay context";
    if (r.pains?.length) return "PAINS alert requires manual review";
    if (!fingerprintOK(r)) return "Molecular fingerprint unavailable";
    for (const [field,label] of measures) {
      const limit=limits[field];
      if (limit==null || String(limit).trim()==="") continue;
      if (!Number.isFinite(r[field])) return label+" unavailable";
      if (r[field]>Number(limit)) return label+" exceeds "+limit;
    }
    return "";
  }
  function bitCount(x) {
    x=x-((x>>>1)&0x55555555);
    x=(x&0x33333333)+((x>>>2)&0x33333333);
    return (((x+(x>>>4))&0x0f0f0f0f)*0x01010101)>>>24;
  }
  function pairwise() {
    const key=new Map(),bits=[],counts=[],cache=[];
    function idFor(r) {
      if (key.has(r.canonicalSmiles)) return key.get(r.canonicalSmiles);
      const index=bits.length, v=new Uint32Array(64);
      for(const bit of r.fp) v[bit>>>5]|=1<<(bit&31);
      bits.push(v);counts.push(v.reduce((s,w)=>s+bitCount(w),0));
      key.set(r.canonicalSmiles,index);cache.push(new Map());return index;
    }
    return function similarity(a,b) {
      const ia=idFor(a), ib=idFor(b);
      if (ia===ib) return 1;
      const i=Math.min(ia,ib),j=Math.max(ia,ib);
      if (cache[i].has(j)) return cache[i].get(j);
      let shared=0;
      for(let n=0;n<64;n++) shared+=bitCount(bits[i][n]&bits[j][n]);
      const value=shared/(counts[i]+counts[j]-shared);
      cache[i].set(j,value);return value;
    };
  }

  function plan(rows,{scope,capacity,decisions={},limits={}}={}) {
    const result={capacity:Number(capacity),reserved:[],eligible:[],suggestions:[],excluded:[],
      available:0,unfilled:0,error:"",warnings:[],coverage:null};
    if (!Array.isArray(scope) || scope.length!==2 || !scope.every(Boolean)) {
      result.error="Select an assay and condition.";return result;
    }
    const scoped=rows.filter(r=>r.assay===scope[0] && r.condition===scope[1]);
    const num=Number(capacity);
    if (capacity==null || String(capacity).trim()==="" || !Number.isInteger(num) || num<0 || num>500) {
      result.error="Run capacity must be a whole number from 0 to 500.";return result;
    }
    if (measures.some(([field])=>limits[field]!=null && String(limits[field]).trim()!=="" && !Number.isFinite(Number(limits[field])))) {
      result.error="One of the review ceilings is invalid. Check Review settings.";return result;
    }
    const pending=[];
    for(const r of scoped) {
      if (r.purposeType!=="historical" && (r.purposeType==="protected" || decisions[r.id]?.action==="queue")) {
        result.reserved.push({row:r,reason:r.purposeType==="protected"?"Protected "+r.purpose:"Already queued"});
        continue;
      }
      const reason=exclusion(r,decisions,limits);
      if(reason) result.excluded.push({row:r,reason});else pending.push(r);
    }
    const fixed=result.reserved.map(e=>e.row).filter(r=>r.valid && fingerprintOK(r));
    if (fixed.length<result.reserved.length) result.warnings.push("Some reserved rows have no usable fingerprint. Their slots remain occupied.");
    const represented=new Set(fixed.map(r=>r.canonicalSmiles));
    for (const r of pending.sort(compareRows)) {
      if (represented.has(r.canonicalSmiles)) result.excluded.push({row:r,reason:"Structure already represented for this diversity plan; keep the lot for manual review"});
      else {represented.add(r.canonicalSmiles);result.eligible.push(r);}
    }
    if (result.reserved.length>num) {
      result.error=result.reserved.length+" required or queued runs exceed capacity. Increase capacity or review the existing queue.";return result;
    }
    result.available=num-result.reserved.length;
    const sim=pairwise(), selected=[...fixed], candidates=[...result.eligible];
    const nearest=new Map(candidates.map(r=>[r,selected.length?Math.max(...selected.map(s=>sim(s,r))):0]));
    while(candidates.length && result.suggestions.length<result.available) {
      let best=candidates[0],bestScore=-Infinity;
      const seed=selected.length===0;
      for (const candidate of candidates) {
        // Seed is the medoid maximizing mean similarity to the eligible pool.
        // Subsequent picks minimize the maximum similarity to all earlier picks.
        const score=seed ? candidates.reduce((sum,other)=>sum+sim(candidate,other),0)/candidates.length : 1-nearest.get(candidate);
        if(score>bestScore+1e-12) {best=candidate;bestScore=score;}
      }
      result.suggestions.push({row:best,role:seed?"Representative seed":"MaxMin selection",nearestBefore:seed?null:nearest.get(best),
        seedMean:seed?bestScore:null});
      selected.push(best);candidates.splice(candidates.indexOf(best),1);
      for(const candidate of candidates) nearest.set(candidate,Math.max(nearest.get(candidate),sim(best,candidate)));
    }
    result.unfilled=result.available-result.suggestions.length;
    if (result.unfilled) result.warnings.push(result.unfilled+" open slot"+(result.unfilled===1?"":"s")+" could not be filled with eligible distinct structures.");
    if (!result.available) result.warnings.push("All available slots are already reserved.");
    if (result.eligible.length && selected.length) {
      const similarities=result.eligible.map(r=>Math.max(...selected.map(s=>sim(r,s))));
      result.coverage={count:similarities.length,mean:similarities.reduce((a,b)=>a+b,0)/similarities.length,min:Math.min(...similarities)};
    }
    return result;
  }
  const sampleIds=["paracetamol","aspirin","nicotinamide","benzoic-acid","methyl-salicylate","lidocaine","benzocaine","theophylline",
    "metronidazole","isoniazid","diclofenac","fluconazole","sulfamethoxazole","dapsone","metformin","fenofibrate","caffeine","salicylic-acid"];
  function exampleCSV(drugs=window.PHARMA_DATA?.drugs || []) {
    const lookup=new Map(drugs.map(d=>[d.id,d]));
    const escape=s=>'"'+String(s).replaceAll('"','""')+'"';
    const rows=sampleIds.map((id,i)=>{
      const d=lookup.get(id);if(!d)return null;
      const purpose=id==="caffeine"?"control":id==="salicylic-acid"?"reference standard":"review";
      return [d.name,d.smiles,"LC-UV survey v1","water at 25 C","Demo lot "+String(i+1).padStart(2,"0"),purpose];
    }).filter(Boolean);
    return [["name","smiles","assay","condition","batch","purpose"],...rows].map(r=>r.map(escape).join(",")).join("\r\n");
  }
  window.DiversityLab=Object.freeze({plan,scopes,exampleCSV});
})();
