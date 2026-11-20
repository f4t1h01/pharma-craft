import React, {useMemo, useState} from "react";
import {Check, ChevronRight, Layers3} from "lucide-react";
import {Dialog, DialogContent, DialogDescription, DialogTitle} from "./components/ui/dialog";
import {Btn} from "./visual";

const styles = `
.pc-diversity.dialog{width:min(730px,calc(100vw - 28px));max-width:730px}
.pc-diversity h3{margin:15px 0 6px;font-size:15px}
.pc-diversity .dv-form{display:grid;grid-template-columns:minmax(0,1fr) 120px;gap:12px;margin:16px 0}
.pc-diversity label{min-width:0}
.pc-diversity .formfield{display:block;width:100%;margin-top:4px}
.pc-diversity .dv-summary{background:#ecf2e6;border:1px solid #d1ddc7;border-radius:9px;padding:9px 12px;font-size:13px}
.pc-diversity .dv-stats{margin:6px 0;font-size:13px}
.pc-diversity .dv-list{display:grid;gap:4px;margin:6px 0 12px}
.pc-diversity .dv-row{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;text-align:left;border:1px solid #d1d8c9;border-radius:7px;background:#fff;padding:8px 10px;color:inherit;font:inherit;font-size:13px;cursor:pointer}
.pc-diversity .dv-row span:first-child{font-weight:600}.pc-diversity .dv-row span:last-child{font-size:11px;color:#4b5845}
.pc-diversity .dv-row[aria-expanded=true]{border-color:#719355;background:#f1f6ed}
.pc-diversity .dv-detail{display:grid;grid-template-columns:110px 1fr;align-items:center;gap:10px;background:#eaf0e1;border-radius:7px;padding:8px 10px}
.pc-diversity .dv-detail img{display:block;border-radius:5px;background:#14212a;width:110px;height:72px}
.pc-diversity .dv-detail p,.pc-diversity .dv-detail small{margin:0;font-size:12px;line-height:1.4;overflow-wrap:anywhere}
.pc-diversity details{font-size:12px;margin:8px 0}.pc-diversity summary{cursor:pointer}.pc-diversity details ul{margin:6px 0;padding-left:21px;max-height:140px;overflow:auto}
.pc-diversity .dv-actions{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:14px}
.pc-diversity .dv-actions .btn{min-height:36px}
.pc-diversity .dv-confirm{background:#fff4e1;border:1px solid #e6d2a7;padding:10px;border-radius:8px}
.pc-diversity .dv-confirm p{font-size:13px;margin:0 0 9px}
@media(max-width:550px){.pc-diversity .dv-form{grid-template-columns:1fr}.pc-diversity .dv-form label:last-child{max-width:135px}.pc-diversity.dialog{padding:16px}.pc-diversity .dv-detail{grid-template-columns:75px 1fr}.pc-diversity .dv-detail img{width:75px;height:65px}}
`;
const short = n => n.toFixed(3);
function ExplainSelection({pick, index, expanded, inspect}) {
  const {row,role,nearestBefore,seedMean}=pick;
  return <div><button type="button" className="dv-row" aria-expanded={expanded} onClick={inspect}>
    <span>{index+1}. {row.name}</span><span>{nearestBefore==null?"Representative seed":"Nearest "+short(nearestBefore)} <ChevronRight size={12}/></span></button>
    {expanded&&<div className="dv-detail">{row.svg&&<img alt={row.name+" structure"} src={"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(row.svg)}/>}
      <div><p><strong>{role}.</strong> {nearestBefore==null
        ?"Highest mean similarity to eligible candidates ("+short(seedMean)+"). This seeds a plan with no fixed structures."
        :"At selection, the most similar earlier structure had Tanimoto "+short(nearestBefore)+". Its minimum distance to the earlier set was "+short(1-nearestBefore)+"."}</p>
        <small>{row.formula} · CSV row {row.rowNumber} · {row.batch}</small></div></div>}
  </div>;
}
export function DiversityPlanner({rows,decisions={},limits={},onQueue,onLoadExample}) {
  const [open,setOpen]=useState(false),[scopeKey,setScopeKey]=useState(""),[capacity,setCapacity]=useState("6");
  const [expanded,setExpanded]=useState(null),[replace,setReplace]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const lab=window.DiversityLab;
  const scopes=useMemo(()=>lab?.scopes(rows)||[],[rows,lab]);
  const current=scopes.find(s=>s.id===scopeKey) || scopes[0] || null;
  const plan=useMemo(()=>open && lab ? lab.plan(rows,{scope:current?[current.assay,current.condition]:null,capacity,decisions,limits}) : null,
    [open,lab,rows,current,capacity,decisions,limits]);
  function toggle(value) {setOpen(value);setError("");setReplace(false);setExpanded(null);}
  async function submit(){
    if(!plan || plan.error || !plan.suggestions.length || !onQueue || busy)return;
    setBusy(true);setError("");
    try {await onQueue(plan.suggestions.map(s=>s.row.id));toggle(false);}
    catch(e){setError(e.message||"The selections could not be queued.");}
    finally{setBusy(false);}
  }
  async function loadExample() {
    if(!onLoadExample||busy)return;
    setBusy(true);setError("");
    try{await onLoadExample(lab.exampleCSV(),"Structural diversity example");setScopeKey("");setExpanded(null);setReplace(false);}
    catch(e){setError(e.message||"The example could not be loaded.");}
    finally{setBusy(false);}
  }
  return <><Btn onClick={()=>toggle(true)} disabled={!lab}><Layers3/>Design shortlist</Btn>
    <Dialog open={open} onOpenChange={toggle}><DialogContent className="dialog pc-diversity">
      <style>{styles}</style><DialogTitle>Design a structural shortlist</DialogTitle>
      <DialogDescription className="note">Choose how many runs fit one assay. MaxMin selects distinct structures from eligible requests, with required runs reserved first.</DialogDescription>
      <div className="dv-form"><label>Assay and condition<select className="formfield" value={current?.id||""}
        onChange={e=>{setScopeKey(e.target.value);setExpanded(null);}} disabled={!scopes.length||busy}>
        {!scopes.length&&<option value="">No complete assay context</option>}
        {scopes.map(s=><option key={s.id} value={s.id}>{s.assay} · {s.condition}</option>)}</select></label>
        <label>Run capacity<input type="number" className="formfield" min="0" max="500" step="1" value={capacity} disabled={busy}
          onChange={e=>{setCapacity(e.target.value);setExpanded(null);}}/></label></div>
      {plan&&<><div className="dv-summary" aria-live="polite"><strong>{plan.reserved.length} reserved</strong> · {plan.eligible.length} eligible · <strong>{plan.suggestions.length} proposed</strong></div>
        {plan.error&&<p className="error" role="alert">{plan.error}</p>}
        {plan.warnings.map(w=><p key={w} className="note">{w}</p>)}
        {plan.reserved.length>0&&<details><summary>Reserved runs ({plan.reserved.length})</summary><ul>{plan.reserved.map(e=><li key={e.row.id}>{e.row.name} · {e.reason}</li>)}</ul></details>}
        {plan.suggestions.length>0&&<><h3>Proposed additions</h3><div className="dv-list">{plan.suggestions.map((s,i)=><ExplainSelection key={s.row.id} pick={s} index={i}
          expanded={expanded===s.row.id} inspect={()=>setExpanded(expanded===s.row.id?null:s.row.id)}/>)}</div></>}
        {plan.coverage&&<p className="dv-stats">Across {plan.coverage.count} eligible structure{plan.coverage.count===1?"":"s"}, mean similarity to the nearest planned structure is <strong>{short(plan.coverage.mean)}</strong>. The least represented structure scores <strong>{short(plan.coverage.min)}</strong>.</p>}
        {plan.excluded.length>0&&<details><summary>Excluded from suggestions ({plan.excluded.length})</summary><ul>{plan.excluded.map(e=><li key={e.row.id}><strong>{e.row.name||"CSV row "+e.row.rowNumber}</strong> · {e.reason}</li>)}</ul></details>}
        <details><summary>Selection method</summary><p className="note">Binary Morgan fingerprints use radius 2 and 2048 bits. Distance is 1 minus Tanimoto similarity. Each addition maximizes distance from its nearest earlier selection. With no reserved structures, the seed has the highest mean similarity to the eligible pool. Ties use canonical SMILES, sample name and CSV order. Structural coverage describes the selected chemical space. Potency and assay performance require experimental measurements.</p></details></>}
      {error&&<p className="error" role="alert">{error}</p>}
      {replace&&<div className="dv-confirm" role="group" aria-label="Replace batch"><p>Load 18 library compounds into a new example batch? This replaces the current batch and clears its review decisions.</p>
        <div className="buttonrow"><Btn onClick={()=>setReplace(false)} disabled={busy}>Keep current batch</Btn><Btn kind="plain" onClick={loadExample} disabled={busy}>Replace with example</Btn></div></div>}
      <div className="dv-actions">{onLoadExample&&<Btn disabled={busy||replace} onClick={()=>rows.length?setReplace(true):loadExample()}>Load diversity example</Btn>}
        <Btn kind="plain" disabled={busy||replace||!onQueue||!plan?.suggestions.length||Boolean(plan?.error)} onClick={submit}><Check/>Queue {plan?.suggestions.length||0} suggested</Btn></div>
    </DialogContent></Dialog></>;
}
