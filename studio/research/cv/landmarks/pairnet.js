// Enabled only by the local CPU server. The standalone file has no network dependency.
;(() => {
 if(document.body.dataset.pairnet!=='live')return;
 const hasMulti=!!document.body.dataset.multiview;
 const panel=document.createElement('section');
 panel.className='card';panel.id='pairPanel';
 panel.innerHTML=`
 <style>
 #pairPanel{margin-top:20px;padding:23px 24px}
 #pairPanel h2{font:normal 27px Georgia,serif}
 #pairPanel .row{flex-wrap:wrap}
 #rankNow{background:var(--ink);color:white}
 #pairPanel ol{margin:12px 0 0;padding:0;list-style:none}
 #pairPanel li{display:grid;grid-template-columns:minmax(110px,1fr) minmax(110px,3fr) 62px;align-items:center;gap:12px;border-top:1px solid var(--line);padding:10px 0;font-size:13px;overflow-wrap:anywhere}
 #pairPanel code{font-size:12px;color:var(--muted)}
 #pairPanel strong{text-align:right;color:var(--green);font:600 14px var(--mono)}
 #pairStatus{margin:12px 0 6px;font-weight:600}
 #pairElements{display:flex;flex-wrap:wrap;gap:7px;margin:12px 0}
 #pairElements span{font:13px var(--mono);padding:7px 10px;border-radius:7px;background:var(--paper)}
 #pairElements .found{background:#d9f592}
 #pairPanel .group{flex-wrap:wrap}
 #pairPanel .mvScores{display:flex;flex-wrap:wrap;gap:8px 18px;grid-column:1/-1;color:var(--muted);font:12px var(--mono)}
 #pairPanel .mvScores b{color:var(--ink)}
 #pairPanel li:first-child .mvScores b{color:var(--green)}
 #pairPanel li:first-child{border-top:2px solid var(--green)}
 @media(max-width:580px){#pairPanel{padding:15px}#pairPanel li{grid-template-columns:minmax(0,1fr) 62px}#pairPanel li code{grid-column:1/-1;grid-row:2}#pairPanel li strong{grid-column:2;grid-row:1}}
 </style>
 <div class="row"><h2>Does the drawing fit the SMILES?</h2><div class="group"><select id="pairVariant" aria-label="Select ranking model" hidden><option value="mixed">Mixed styles</option><option value="control">Standard only</option></select><button id="rankNow">Run PairNet on CPU</button></div></div>
 <p id="pairIntro" class="fine">Our 8.33M parameter model ranks the catalogue and your optional SMILES above. The formula field narrows the pool. Higher cosine means a closer match.</p>
 <div id="pairStatus" role="status"></div>
 <div id="pairElements"></div>
 <p id="pairHelp" class="fine" hidden>Green marks predicted elements. Scores are uncalibrated. Iodine and phosphorus are rare. The match threshold was set on 4,096 synthetic drawings. Check the drawing before accepting a candidate.</p>
 <ol id="pairList"></ol>`;
 $('candidateCheck').after(panel);
 const variant=$('pairVariant'), intro=$('pairIntro').textContent, help=$('pairHelp').textContent;
 if(hasMulti){
   variant.options[0].textContent=document.body.dataset.control?'PairNet · mixed':'PairNet';
   if(!document.body.dataset.control)variant.options[1].remove();
   else variant.options[1].textContent='PairNet · standard';
   variant.prepend(new Option('MultiView · 28M','multiview'));
   variant.value='multiview';
 }
 variant.hidden=!hasMulti&&!document.body.dataset.control;
 function describe(){
   const multi=variant.value==='multiview';
   $('rankNow').textContent=multi?'Run MultiView':'Run PairNet on CPU';
   $('pairIntro').textContent=multi?'Compare the drawing with each candidate’s SMILES and molecular graph. The combined score ranks the shortlist. Add a candidate or narrow it by formula above.':intro;
   $('pairHelp').textContent=multi?'Cosine similarity is a ranking score. The correct structure may be missing. Stereochemistry is ignored. Use one molecule with 7–55 heavy atoms.':help;
 }
 describe();
 variant.onchange=()=>{reset();describe();$('rankNow').click()};
 let generation=0;
 function reset(){
   generation++;$('rankNow').disabled=false;$('pairHelp').hidden=true;
   $('pairList').replaceChildren();$('pairElements').replaceChildren();$('pairStatus').textContent='';
 }
 window.addEventListener('predictionready',reset);
 $('candidateCheck').addEventListener('input',reset);
 $('candidateCheck').addEventListener('click',e=>{if(e.target.closest('button'))reset()});
 $('rankNow').onclick=async()=>{
  reset();const seq=generation;
  if(!data?.image)return;
  $('rankNow').disabled=true;$('pairStatus').textContent='Comparing structures…';
  try{
   const body={variant:$('pairVariant').value,png:data.image.split(',')[1],smiles:$('vcSmiles').value,formula:$('vcFormula').value.replace(/\s/g,'').replace(/[₀-₉]/g,c=>String(c.charCodeAt(0)-8320))};
   const response=await fetch('/rank',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   const r=await response.json();if(seq!==generation)return;
   if(!response.ok)throw Error(r.error);
   const verdict=!r.count?'No candidates match this filter':r.variant==='MultiView'?(r.preview?'Training preview':'Ranked candidates'):r.above_threshold?'Above the match threshold':'Uncertain · check the drawing';
   $('pairStatus').textContent=verdict+' · '+r.count+' candidates · '+r.variant+' · epoch '+r.epoch;
   $('pairHelp').hidden=false;
   for(const [symbol,e] of Object.entries(r.elements)){
    const node=document.createElement('span');node.textContent=symbol+' '+e.score.toFixed(2);
    if(e.detected)node.className='found';
    node.title='Positive validation examples: '+e.validation_support;$('pairElements').append(node)
   }
   for(const row of r.top5){
    const item=document.createElement('li');
    for(const [tag,text] of [['b',row.name],['code',row.smiles],['strong',row.cosine.toFixed(3)]]){
     const node=document.createElement(tag);node.textContent=text;item.append(node)
    }
    if(r.variant==='MultiView'){
     const info=document.createElement('div');info.className='mvScores';
     for(const [title,score] of [['Drawing ↔ SMILES',row.text],['Drawing ↔ graph',row.graph]]){
      const section=document.createElement('span'),value=document.createElement('b');
      value.textContent=score.toFixed(3);section.append(title+' ',value);info.append(section);
     }
     item.append(info);
    }
    $('pairList').append(item)
   }
  }catch(e){if(seq===generation)$('pairStatus').textContent=e.message}
  finally{if(seq===generation)$('rankNow').disabled=false}
 }
})();
