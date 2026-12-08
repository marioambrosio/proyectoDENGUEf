// Compara el gemelo C++ (ESP) con la referencia JS en 7 departamentos x 400 instantes (ancladas y no ancladas)
const {execFileSync}=require('child_process'); const S=require('../../func-radar/src/lib/estacion_sim.js'); const base=require('../../func-radar/src/lib/perfiles.json');
const deps=Object.keys(base); let lines=[], refs=[];
let seed=12345; const rnd=()=> (seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;
for(const d of deps) for(let i=0;i<400;i++){ const ts= i<200 ? Date.UTC(2025,0,5)/1000+Math.floor(rnd()*98*7*86400/900)*900 : Date.UTC(2030,0,1)/1000+Math.floor(rnd()*3*365*96)*900; lines.push(`${d}|${ts}|900`); }
const out=execFileSync('./sim_host',{input:lines.join('\n')+'\n'}).toString().trim().split('\n');
const P={}; deps.forEach(d=>P[d]=S.perfil(base,d)); let max={T:0,H:0,p:0,v:0,g:0,tw:0,rain:0,lectT:0,lectH:0,lectP:0,lectLl:0,lectV:0}; let nL=0, bad=0;
out.forEach((o,i)=>{ const [dep,ts,c,l]=o.split('|'); const [T,H,pr,v,g,tw,bat]=c.split(' ').map(Number), L=l.split(' ').map(Number); const t=+ts;
  const cj=S.clima(P[dep],t), lj=S.lectura(P[dep],t,900);
  max.T=Math.max(max.T,Math.abs(T-cj.temp)); max.H=Math.max(max.H,Math.abs(H-cj.hum)); max.p=Math.max(max.p,Math.abs(pr-cj.pres)); max.v=Math.max(max.v,Math.abs(v-cj.vel)); max.g=Math.max(max.g,Math.abs(g-cj.ghi)); max.tw=Math.max(max.tw,Math.abs(tw-cj.tagua));
  max.lectT=Math.max(max.lectT,Math.abs(L[0]-lj.temp)); max.lectH=Math.max(max.lectH,Math.abs(L[1]-lj.hum)); max.lectP=Math.max(max.lectP,Math.abs(L[2]-lj.pres)); const dl=Math.abs(L[3]-lj.lluvia); max.lectLl=Math.max(max.lectLl,dl); if(dl>0.01) bad++; max.lectV=Math.max(max.lectV,Math.abs(L[4]-lj.viento)); if(lj.lluvia>0) nL++; });
console.log('muestras',out.length,'| con lluvia',nL); console.log('máx. diferencia C++ vs JS (valores físicos):',JSON.stringify(Object.fromEntries(Object.entries(max).slice(0,6).map(([k,v])=>[k,+v.toExponential(2)]))));
console.log('máx. diferencia en la lectura medida: T',max.lectT.toFixed(2),'HR',max.lectH.toFixed(2),'P',max.lectP.toFixed(2),'lluvia',max.lectLl.toFixed(2),'viento',max.lectV.toFixed(2),'| lecturas de lluvia distintas:',bad);
// diagnóstico: peores filas
const rows=out.map((o,i)=>{const [dep,ts,c]=o.split('|'); const T=+c.split(' ')[0]; const cj=S.clima(P[dep],+ts); return {dep,ts:+ts,d:Math.abs(T-cj.temp),T,Tj:cj.temp,anc:!!(P[dep].ancla&&(+ts-Date.parse(P[dep].ancla.desde+'T00:00:00Z')/1000>=0)&&(+ts-Date.parse(P[dep].ancla.desde+'T00:00:00Z')/1000<98*604800))};}).sort((a,b)=>b.d-a.d);
console.log(rows.slice(0,5)); console.log('con dif>0.01:',rows.filter(r=>r.d>0.01).length,'de las cuales ancladas:',rows.filter(r=>r.d>0.01&&r.anc).length,'| no ancladas con dif:',rows.filter(r=>r.d>0.01&&!r.anc).length);
