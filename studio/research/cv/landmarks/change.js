// Compare two explicit structures with bundled RDKit, independent of recognition.
;(() => {
 const block=document.createElement('section');
 block.className='card'; block.id='edits';
 block.innerHTML=`
  <style>
   #edits{margin-top:20px;padding:23px 24px}
   #edits h2{font:normal 27px Georgia,serif;margin-bottom:7px}
   #edits form{display:flex;flex-wrap:wrap;align-items:end;gap:10px;margin:14px 0}
   #edits label{display:grid;gap:5px;flex:1 1 280px;min-width:0;font-size:13px}
   #edits input{font:14px var(--mono);width:100%;min-width:0;border:1px solid #bbcfc3;padding:10px;border-radius:8px}
   #edits button{font-size:13px}
   #edits button[type=submit]{background:var(--ink);color:white}
   #editStats{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px}
   #editStats div{padding:14px;background:#f4f7ef;border-radius:10px;overflow-wrap:anywhere}
   #editStats b{display:block;font:600 14px/1.6 var(--mono);margin:5px 0}
   #editStats span{font-size:13px;color:var(--green)}
   #editStats small{color:var(--muted)}
   #editError{color:var(--amber)}
   @media(max-width:820px){#edits{padding:16px}}
  </style>
  <h2>What changes if we swap an atom?</h2>
  <p class="fine">Try replacing the oxygen in a hydroxyl group with sulfur, or edit either structure. RDKit calculates these properties locally. They cannot establish biological effects or safety.</p>
  <form id="editForm">
   <label>Original SMILES<input id="editBefore" required maxlength="1024" value="CC(=O)Nc1ccc(O)cc1" spellcheck="false"></label>
   <label>Modified SMILES<input id="editAfter" required maxlength="1024" value="CC(=O)Nc1ccc(S)cc1" spellcheck="false"></label>
   <button type="button" id="copyCandidate">Use selected candidate</button>
   <button type="submit">Recalculate</button>
  </form>
  <p id="editError" role="alert"></p><div id="editStats" aria-live="polite"></div>`;
 document.getElementById('report').before(block);
 const start=$('editBefore'),end=$('editAfter'),out=$('editStats');
 let ticket=0;
 async function describe(s){
  const graph=await parseSmilesWithRDKit(s);
  const toolkit=await window.PharmaRDKitLoad();
  const mol=toolkit.get_mol(graph.canonical);
  try{return {...JSON.parse(mol.get_descriptors()),formula:graph.formula}}
  finally{mol.delete()}
 }
 function clear(){ticket++;out.replaceChildren();$('editError').textContent=''}
 async function render(){
  clear();const id=ticket;
  try{
   const [a,b]=await Promise.all([describe(start.value),describe(end.value)]);
   if(id!==ticket)return;
   for(const [key,label,precision] of [['formula','Formula'],['amw','Mass · g/mol',2],['CrippenClogP','cLogP',2],['tpsa','TPSA · Å²',2],['NumHBD','H donors',0],['NumHBA','H acceptors',0]]){
    const x=a[key],y=b[key];
    if(x===undefined||y===undefined)continue;
    const cell=document.createElement('div'),name=document.createElement('small'),pair=document.createElement('b'),delta=document.createElement('span');
    name.textContent=label;
    if(key==='formula'){pair.textContent=x+' → '+y;delta.textContent=x===y?'Same composition':'Composition changed'}
    else{pair.textContent=x.toFixed(precision)+' → '+y.toFixed(precision);
      const diff=Number((y-x).toFixed(precision));delta.textContent=diff===0?'No change':'Δ '+(diff>0?'+':'')+diff}
    cell.append(name,pair,delta);out.append(cell);
   }
  }catch(e){if(id===ticket)$('editError').textContent=e.message}
 }
 $('editForm').oninput=clear;
 $('editForm').onsubmit=e=>{e.preventDefault();render()};
 $('copyCandidate').onclick=()=>{
   clear();const chosen=$('vcChosen').textContent;
   if(!chosen){$('editError').textContent='Select a candidate above first.';return}
   start.value=end.value=chosen;end.focus();render()
 };
 render();
})();
