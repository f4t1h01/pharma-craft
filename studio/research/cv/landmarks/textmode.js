// The catalogue provides hypotheses only. No sample names or reference labels enter ranking.
;(() => {
  'use strict';
  function describe(g,ordered) {
    const labels=g.atoms.map(a=>a[2]);
    const adj=labels.map(()=>new Map()), types=[];
    g.bonds.forEach(([i,j],k)=>{
      const t=ordered?g.orders[k]:'link';
      adj[i].set(j,t);adj[j].set(i,t);types.push(t);
    });
    // Neighborhood multisets retain multiplicities, independent of input atom numbering.
    const extend=base=>adj.map((edges,i)=>labels[i]+'('+Array.from(edges,([j,t])=>t+':'+base[j]).sort().join(',')+')');
    const first=extend(labels), second=extend(first);
    return {labels,adj,types,first,second,degree:adj.map(neighbors=>neighbors.size)};
  }

  function dice(a,b) {
    if (!a.length&&!b.length) return 1;
    const hist=new Map();
    for (const v of a) hist.set(v,(hist.get(v)||0)+1);
    let shared=0;
    for (const v of b) if (hist.get(v)>0) {
      hist.set(v,hist.get(v)-1);shared++;
    }
    return 2*shared/(a.length+b.length);
  }

  // Equal local signatures alone do not prove a match. Verify an edge-preserving
  // bijection. Exhausting the budget yields an uncertain result, never a positive.
  function sameGraph(a,b) {
    if (a.labels.length!==b.labels.length||a.types.length!==b.types.length) return false;
    const candidates=a.second.map(s=>b.second.flatMap((t,i)=>t===s?[i]:[]));
    if (candidates.some(c=>!c.length)) return false;
    const order=candidates.map((_,i)=>i).sort((i,j)=>candidates[i].length-candidates[j].length||a.degree[j]-a.degree[i]);
    const paired=new Map(),used=new Set();
    let budget=15000;
    function visit(step) {
      if (step===order.length) return true;
      const i=order[step];
      for (const j of candidates[i]) {
        if (--budget<0) return false;
        if (used.has(j)) continue;
        let ok=true;
        for (const [u,v] of paired) if (a.adj[i].get(u)!==b.adj[j].get(v)) {ok=false;break}
        if (!ok) continue;
        paired.set(i,j);used.add(j);
        if (visit(step+1)) return true;
        used.delete(j);paired.delete(i);
      }
      return false;
    }
    return visit(0);
  }

  function compare(a,b) {
    const local=dice(a.second,b.second);
    const exact=local===1&&sameGraph(a,b);
    const similarity=.2*dice(a.labels,b.labels)+.15*dice(a.degree,b.degree)+
      .15*dice(a.types,b.types)+.3*dice(a.first,b.first)+.2*local;
    return {exact,score:exact?100:Math.min(99,Math.round(100*similarity))};
  }

  const root=document.createElement('section');
  root.id='candidateCheck';root.className='card';
  root.innerHTML=`
    <style>
      #candidateCheck{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:19px 30px;padding:23px 24px;margin:20px 0 0}
      #candidateCheck h2{font:normal 27px Georgia,serif;margin-bottom:7px}
      #candidateCheck form{display:flex;gap:8px;margin-top:12px}
      #candidateCheck input{min-width:0;flex:1;width:100%;font:14px var(--mono);border:1px solid #bbcfc3;padding:9px 10px;border-radius:8px}
      #candidateCheck button{font-size:13px}
      #candidateCheck form button{background:var(--ink);color:white;min-width:86px}
      #candidateCheck .vc-row{display:flex;align-items:center;justify-content:space-between;gap:10px}
      #candidateCheck .vc-title{margin-bottom:8px;font-weight:600;font-size:14px}
      #candidateCheck .vc-title button{padding:4px 8px;font-size:12px}
      #candidateCheck .vc-option{display:grid;align-items:center;grid-template-columns:minmax(0,1fr) auto auto;text-align:left;gap:8px;width:100%;padding:8px 10px;margin-bottom:5px;overflow-wrap:anywhere;font-weight:600}
      #candidateCheck .vc-option span:nth-child(2){font:12px var(--mono);color:var(--muted)}
      #candidateCheck .vc-option[aria-pressed=true]{border-color:#42896d;background:#eef7ef}
      #candidateCheck .vc-option b{font:600 14px var(--mono);color:var(--green);text-align:right;min-width:62px}
      #vcVerdict{font-size:14px;color:var(--green);font-weight:600;margin:9px 0 4px}
      #vcVerdict.vc-uncertain,#vcError{color:#a64613}
      #vcChosen{font:12px/1.5 var(--mono);overflow-wrap:anywhere;color:var(--muted)}
      #vcError{margin-top:6px}
      #vcNotes{grid-column:1/-1;border-top:1px solid var(--line);padding-top:11px}
      #vcNotes p{max-width:1000px}
      @media(max-width:820px){#candidateCheck{grid-template-columns:minmax(0,1fr);padding:16px;gap:14px}}
    </style>
    <div>
      <h2>Which structure fits?</h2>
      <p class="fine">Compare the predicted graph with catalogue entries or a SMILES string. Scores measure structural agreement, not probability.</p>
      <form id="vcFilter">
        <input id="vcFormula" aria-label="Filter catalogue by molecular formula" placeholder="Formula, e.g. C8H9NO2" maxlength="80" spellcheck="false" autocomplete="off" autocapitalize="off">
        <button>Filter</button>
      </form>
      <form id="vcCompare">
        <input id="vcSmiles" aria-label="Compare a SMILES string" placeholder="Paste a SMILES string" maxlength="4096" spellcheck="false" autocomplete="off" autocapitalize="off">
        <button>Compare</button>
      </form>
      <p id="vcError" class="fine" role="alert" hidden></p>
    </div>
    <div>
      <div class="vc-row vc-title"><span id="vcTitle">Checking candidates…</span><button id="vcReset" type="button">All entries</button></div>
      <div id="vcList" role="group" aria-label="Candidate structures"></div>
      <p id="vcVerdict" role="status"></p>
      <p id="vcChosen"></p>
    </div>
    <details id="vcNotes" class="fine"><summary>What does the score mean?</summary>
      <p>We compare the counts of atom classes (20%), neighbor counts (15%), bond types or link counts (15%) and neighborhoods one and two bonds away (30% and 20%). Each comparison uses the Dice overlap. A score of 100 requires a one-to-one graph match, including bond types only when the network predicts them.</p>
      <p>Atom classes are C, N, O and other. Hydrogen counts, charge and stereochemistry do not enter the score. Different compounds can share this graph. Formulas and SMILES come from the candidates. A formula filter narrows the list without changing the scores.</p>
    </details>`;
  document.getElementById('report').before(root);
  const byId=id=>root.querySelector('#vc'+id);
  const normalize=s=>s.trim().replace(/\s/g,'').replace(/[₀-₉]/g,c=>String(c.charCodeAt(0)-8320));
  let catalogue,manual=null,filter='',chosen=null,version=0;
  async function candidates() {
    if (!catalogue) catalogue=Promise.all(library.map(async entry=>{
      try {
        const graph=await smilesGraph(entry.smiles);
        return {name:entry.name,formula:entry.formula||graph.formula,graph};
      } catch { return null; }
    })).then(all=>all.filter(Boolean));
    const result=await catalogue;
    if (!result.length) { catalogue=null;throw Error('The offline catalogue could not be read.'); }
    return result;
  }
  function error(msg='') {
    byId('Error').hidden=!msg;byId('Error').textContent=msg;
  }
  function verdict(msg,uncertain=true) {
    byId('Verdict').textContent=msg;
    byId('Verdict').classList.toggle('vc-uncertain',uncertain);
  }
  function present(rows,ordered,ambiguous) {
    const list=byId('List');
    const buttons=[];
    function select(index) {
      const current=rows[index];
      chosen=current.graph.canonical;
      buttons.forEach((b,k)=>b.setAttribute('aria-pressed',String(k===index)));
      let msg='Uncertain · the predicted graph differs from this candidate.';
      if (current.exact) {
        if (ambiguous) msg='Uncertain · several candidates share this graph.';
        else if (!ordered) msg='Connectivity and atom classes match. Bond types are unknown.';
        else msg='Atom classes, links and bond types match. Identity remains unverified.';
      }
      verdict(msg,!current.exact||ambiguous||!ordered);
      byId('Chosen').textContent=current.graph.canonical;
    }
    for (const [i,item] of rows.entries()) {
      const button=document.createElement('button');
      button.className='vc-option';button.type='button';
      for (const [tag,value] of [['span',item.name],['span',item.formula],['b',item.score+' / 100']]) {
        const node=document.createElement(tag);node.textContent=value;button.append(node);
      }
      button.onclick=()=>select(i);
      buttons.push(button);list.append(button);
    }
    const prior=rows.findIndex(r=>r.graph.canonical===chosen);
    select(prior<0?0:prior);
  }
  async function refresh() {
    const ticket=++version;
    const pred=data?.prediction;
    byId('List').replaceChildren();byId('Chosen').textContent='';verdict('');
    byId('Title').textContent='Checking candidates…';
    if (!pred?.atoms?.length) {
      byId('Title').textContent='No graph to compare';
      verdict('Try a clearer drawing with visible atom centers.');return;
    }
    try {
      const all=manual?[manual]:await candidates();
      if (ticket!==version) return;
      const pool=all.filter(item=>!filter||normalize(item.formula)===filter);
      if (!pool.length) {
        byId('Title').textContent='No catalogue results';
        verdict('Check the formula, including capitalization, or compare a SMILES string.');return;
      }
      const ordered=Array.isArray(pred.orders);
      const source=describe(pred,ordered);
      const scores=pool.map(item=>({...item,...compare(source,describe(item.graph,ordered))}))
        .sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name));
      byId('Title').textContent=manual?'Your candidate':filter?'Formula matches · '+pool.length:
        'Top '+Math.min(3,pool.length)+' of '+pool.length+' entries';
      present(scores.slice(0,3),ordered,!!scores[1]?.exact);
    } catch (err) {
      if(ticket===version){byId('Title').textContent='Comparison unavailable';verdict(err.message)}
    }
  }
  let submission=0;
  function showLibrary() {
    submission++;filter=normalize(byId('Formula').value);manual=null;chosen=null;
    byId('Smiles').value='';error();refresh();
  }
  byId('Filter').onsubmit=e=>{e.preventDefault();showLibrary()};
  byId('Reset').onclick=()=>{byId('Formula').value='';showLibrary()};
  byId('Compare').onsubmit=async e=>{
    e.preventDefault();const id=++submission;
    try {
      const graph=await smilesGraph(byId('Smiles').value);
      if(id!==submission)return;
      manual={name:'Input SMILES',graph,formula:graph.formula};
      byId('Formula').value='';filter='';chosen=null;error();refresh();
    } catch (err) {
      if(id===submission)error(err.message||'Unable to read this SMILES.');
    }
  };
  const newPrediction=()=>{chosen=null;refresh()};
  window.addEventListener('predictionready',newPrediction);
  document.addEventListener('predictionready',e=>{if(!e.bubbles)newPrediction()});
  if(data?.prediction)refresh();
})();
