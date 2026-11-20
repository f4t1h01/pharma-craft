/* Offline reference checks. Run: node research/test-diversity.cjs (Node 20+). */
"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const {pathToFileURL}=require("node:url");
const dist=path.resolve(__dirname,"../dist"),url=pathToFileURL(path.join(dist,"editor.js")).href;
const sandbox={document:{currentScript:{src:url}},location:{href:url},console,URL,atob,btoa,Blob,Response,DecompressionStream,WebAssembly,
  TextEncoder,TextDecoder,performance,setTimeout,clearTimeout,fetch:()=>{throw Error("Network access is disabled.");}};
sandbox.window=sandbox;vm.createContext(sandbox);
for(const file of ["vendor/rdkit-browser.js","data/drugs.js","editor.js","batch-engine.js","diversity.js"])
  vm.runInContext(fs.readFileSync(path.join(dist,file),"utf8"),sandbox,{filename:file});
const lab=sandbox.DiversityLab;
const params={scope:["Assay","Condition"],capacity:3,decisions:{},limits:{}};
const mock=(id,fp,extras={})=>({id,name:id,rowNumber:id.charCodeAt(0),canonicalSmiles:id,
  assay:"Assay",condition:"Condition",batch:"Lot",purpose:"review",purposeType:"request",matchable:true,
  valid:true,status:"unique",mw:150,tpsa:30,logp:2,pains:[],eligible:false,fp,...extras});
const ids=result=>Array.from(result.suggestions,s=>s.row.id);
const a=mock("A",[0,1]),b=mock("B",[0,1,2]),c=mock("C",[2,3]),d=mock("D",[31,37,2047]);
let p=lab.plan([a,b,c,d],params);
assert.deepEqual(ids(p),["B","D","C"]);assert.equal(p.suggestions[0].role,"Representative seed");
assert.equal(p.suggestions[1].nearestBefore,0);assert.equal(p.suggestions[2].nearestBefore,0.25);
assert(Math.abs(p.coverage.mean-(1+1+1+2/3)/4)<1e-12);
assert.deepEqual(ids(lab.plan([d,c,b,a],params)),ids(p));
const fixed=mock("F",[0,1],{purpose:"control",purposeType:"protected"}),queued=mock("Q",[2,3],{});
const archived=mock("H",[901],{purpose:"historical",purposeType:"historical"});
const hazards=[
 mock("N",[400],{pains:["alert"]}),mock("S",[450],{ambiguousStereo:true}),mock("T",[601],{batch:""}),
 mock("U",[801],{mw:710}),mock("V",[812],{logp:7}),mock("W",[999],{tpsa:190}),
 mock("X",[200],{status:"duplicate",eligible:true}),mock("Y",[201],{valid:false}),mock("Z",[],{}),
 mock("K",[322],{condition:"Other"}),mock("J",[401]),mock("I",[402]),
 mock("Alias",[0,1],{canonicalSmiles:"F",batch:"another lot"})];
const decisions={Q:{action:"queue"},J:{action:"hold"},I:{action:"omit"}};
const fixedPool=[a,b,c,d,fixed,queued,archived,...hazards];
p=lab.plan(fixedPool,{...params,capacity:3,decisions,limits:{mw:500,logp:5,tpsa:140}});
assert.deepEqual(ids(p),["D"]);assert.equal(p.reserved.length,2);assert.equal(p.excluded.length,13);
assert(!p.excluded.some(e=>e.row.id==="K"));assert(!ids(p).includes("H"));
assert(p.excluded.some(e=>e.row.id==="Alias" && e.reason.includes("already represented")));
assert(lab.plan(fixedPool,{...params,capacity:1,decisions}).error.includes("exceed capacity"));
assert(lab.plan([a,fixed],{...params,capacity:1}).suggestions.length===0);
assert(lab.plan([a,c],{...params,capacity:8}).unfilled===6);
assert(lab.plan([a,d],{...params,capacity:1.1}).error);
assert(lab.plan([a,d],{...params,capacity:""}).error);
assert(lab.plan([a,d],{...params,scope:null}).error);
assert(lab.plan([a,d],{...params,limits:{mw:"xx"}}).error);
(async()=>{
 const csv=lab.exampleCSV();assert.equal(csv.trim(),fs.readFileSync(path.join(dist,"data/diversity-example.csv"),"utf8").trim());
 const rows=await sandbox.BatchLab.screen(csv);assert.equal(rows.length,18);assert(rows.every(x=>x.valid&&x.fp.length>0));
 const groups=lab.scopes(rows);assert.equal(groups.length,1);
 const config={scope:[groups[0].assay,groups[0].condition],capacity:6,decisions:{},limits:{}};
 const result=lab.plan(rows,config);assert.equal(result.reserved.length,2);assert.equal(result.suggestions.length,4);
 const anchors=result.reserved.map(e=>e.row),eligible=[...result.eligible];
 const sim=(left,right)=>{const s=new Set(left.fp);const both=right.fp.filter(v=>s.has(v)).length;return both/(left.fp.length+right.fp.length-both);};
 for(const pick of result.suggestions){
   const nearest=r=>Math.max(...anchors.map(a=>sim(a,r)));const best=Math.min(...eligible.map(nearest));
   assert(Math.abs(pick.nearestBefore-best)<1e-12);
   anchors.push(pick.row);eligible.splice(eligible.findIndex(r=>r.id===pick.row.id),1);
 }
 console.log(JSON.stringify({demoRows:rows.length,capacity:6,reserved:result.reserved.length,eligible:result.eligible.length,
   suggested:Array.from(result.suggestions,x=>[x.row.name,x.nearestBefore]),coverage:result.coverage,checks:"MaxMin, medoid, tie order, eligibility, ceilings, protected slots, prior decisions, historical references, oversubscription, exact-structure representation, coverage"},null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
