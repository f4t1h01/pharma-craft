// Dependency-free CPU runtime for this specific PyTorch checkpoint. All activations are HWC.
const payload = /* DATA */ null;
const bondNames=['single','double','triple','aromatic'];
let network,packed,width;
function useNetwork(name){
 network=payload.nets[name];
 width=network.layers[network.layers.length-1][2];
 const bytes=atob(network.weights);
 packed=new Float32Array(Uint8Array.from(bytes,ch=>ch.charCodeAt(0)).buffer);
}
useNetwork('ordered');
function conv(x, layer){
 const [start, cin, cout, k, stride] = network.layers[layer];
 const n=x.n, size=n/stride, z=new Float32Array(size*size*cout);
 const bias=packed.subarray(start,start+cout), a=x.buf, pad=k>>1;
 if(cin!==x.c)throw Error('Wrong channel count');
 let pos=0;
 for(let y=0;y<n;y+=stride)for(let xx=0;xx<n;xx+=stride){
  z.set(bias,pos);
  for(let j=0;j<k;j++)for(let i=0;i<k;i++){
   let v=y+j-pad,u=xx+i-pad;
   if(v<0||v>=n||u<0||u>=n)continue;
   let off=(v*n+u)*cin, p=start+cout+(j*k+i)*cin*cout;
   for(let ch=0;ch<cin;ch++,p+=cout){
    const f=a[off+ch];
    if(f===0)continue;
    for(let out=0;out<cout;out++)z[pos+out]+=f*packed[p+out];
   }
  }
  if(layer!==10)for(let i=0;i<cout;i++)if(z[pos+i]<0)z[pos+i]=0;
  pos+=cout;
 }
 return {n:size,c:cout,buf:z};
}
function skip(x,low){
 const n=x.n,c=x.c+low.c,buf=new Float32Array(n*n*c);
 for(let y=0;y<n;y++)for(let i=0;i<n;i++){
  const a=(y*n+i)*x.c,b=((y>>1)*low.n+(i>>1))*low.c,idx=(y*n+i)*c;
  buf.set(x.buf.subarray(a,a+x.c),idx);
  buf.set(low.buf.subarray(b,b+low.c),idx+x.c);
 }
 return {n,c,buf};
}
function forward(rgba){
 const input={n:192,c:3,buf:new Float32Array(192*192*3)};
 for(let a=0,b=0;a<rgba.length;a+=4)for(let j=2;j>=0;j--)input.buf[b++]=1-rgba[a+j]/255;
 const fine=conv(conv(input,0),1), mid=conv(conv(fine,2),3);
 const core=conv(conv(conv(mid,4),5),6);
 const dec=conv(conv(skip(mid,core),7),8);
 const out=conv(conv(skip(fine,dec),9),10).buf;
 for(let i=0;i<out.length;i+=width)for(let j=0;j<2;j++)out[i+j]=1/(1+Math.exp(-out[i+j]));
 return out;
}
function peaks(z,channel,t){
 const points=[];
 for(let i=0;i<96*96;i++){
  const v=z[i*width+channel];if(v<t)continue;
  let x=i%96,y=i/96|0,max=true;
  for(let b=Math.max(0,y-2);b<=Math.min(95,y+2);b++)
   for(let a=Math.max(0,x-2);a<=Math.min(95,x+2);a++)
    if(z[(b*96+a)*width+channel]>v)max=false;
  if(max){
   let cls=0;
   const start=i*width+(channel===0?2:6);
   // Argmax is unchanged by softmax. Read order logits only at bond peaks.
   if(channel===0||width===10)for(let k=1;k<4;k++)if(z[start+k]>z[start+cls])cls=k;
   points.push([2*x,2*y,channel===0?'CNOX'[cls]:bondNames[cls],v]);
  }
 }
 return points.sort((a,b)=>b[3]-a[3]).slice(0,96).map(p=>p.slice(0,3));
}
function decode(z){
 const atoms=peaks(z,0,network.atom_min), bonds=[], ordered=width===10;
 if(atoms.length<2)return ordered?{atoms,bonds,orders:[]}:{atoms,bonds};
 const distances=atoms.map(([x,y],i)=>Math.min(...atoms.map(([a,b],j)=>i===j?Infinity:Math.hypot(a-x,b-y)))).sort((a,b)=>a-b);
 const m=atoms.length>>1, typical=(distances[m]+distances[(atoms.length-1)>>1])/2;
 const pairs=[];
 atoms.forEach(([x,y],i)=>atoms.forEach(([a,b],j)=>{
  const d=Math.hypot(x-a,y-b);
  if(i<j&&d>typical*.53&&d<typical*1.50)pairs.push([(x+a)/2,(y+b)/2,i,j]);
 }));
 const used=new Map();
 for(const [x,y,order] of peaks(z,1,network.bond_min)){
  let best=null,min=Infinity;
  for(const p of pairs){const d=Math.hypot(x-p[0],y-p[1]);if(d<min){min=d;best=p}}
  if(best&&min<=Math.max(3,typical*.235)&&!used.has(best))used.set(best,order);
 }
 // Pairs already follow increasing endpoint indices. Keep labels aligned.
 const orders=[];
 for(const pair of pairs)if(used.has(pair)){bonds.push(pair.slice(2));orders.push(used.get(pair))}
 return ordered?{atoms,bonds,orders}:{atoms,bonds};
}
function heatURL(z,ch){
 const c=document.createElement('canvas');c.width=c.height=96;
 const ctx=c.getContext('2d'),im=ctx.createImageData(96,96);
 for(let i=0;i<96*96;i++){
  const v=Math.round(255*z[width*i+ch]);
  im.data.set([v,v,v,255],4*i);
 }
 ctx.putImageData(im,0,0);return c.toDataURL();
}
async function localPrediction(sample,file){
 const entry=file?null:payload.cases[sample.id];
 if(file&&file.size>15*1024*1024)throw Error('File too large');
 const img=new Image();
 img.src=file?URL.createObjectURL(file):entry.image;
 try{await img.decode()}finally{if(file)URL.revokeObjectURL(img.src)}
 const c=document.createElement('canvas');c.width=c.height=192;
 const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,192,192);
 const scale=(file?166:192)/Math.max(img.naturalWidth,img.naturalHeight);
 const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
 ctx.drawImage(img,(192-w)/2,(192-h)/2,w,h);
 const adjusted=applyChallenge(c,ctx,file?null:entry.reference);
 const pixels=ctx.getImageData(0,0,192,192).data;
 await new Promise(resolve=>setTimeout(resolve,15));
 const t=performance.now(),z=forward(pixels),prediction=decode(z),ms=performance.now()-t;
 return {prediction,ms,reference:adjusted,image:c.toDataURL(),atom_map:heatURL(z,0),bond_map:heatURL(z,1)};
}
