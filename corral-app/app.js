'use strict';
/* Corral - recolector de datos. Todo vive en el celular (IndexedDB). */
const VERSION = '6.7.0';
const BACKUP_SHEET = '_respaldo';
const CFG = {
  hlMin: 80, hlMax: 350, mlMin: 80, mlMax: 500, entoreMin: 295, destMin: 80, destMax: 190,
  gmdMin: -200, gmdMax: 900, gestRevisar: 300, recordarCada: 25,
  loteDestete: 'DESTETE', loteSecado: 'SECADO', loteVenta: 'VENTA', loteEntore: 'ENTORE'
};
const OVARIOS = ['OE','FOD','FOI','CLD','CLI','QUISTE OD','QUISTE OI','ENDOMETRITIS','PIOMETRA','CELO','PP','RP','DESCARTE'];
const DIAS = [28,30,35,40,45,50,55,60,65,70,75,80,85,90];
const PESABLES = ['HL','ML'];   // categorías que se pesan
const rangoPeso = a => a.ea==='ML' ? [CFG.mlMin,CFG.mlMax] : [CFG.hlMin,CFG.hlMax];
const EA_TXT = {VP:'Vaca Parida',VS:'Vaca Seca',NV:'Novilla Vientre',HL:'Hembra Levante',CH:'Cría Hembra',CM:'Cría Macho',TR:'Toro',ML:'Macho Levante'};
const TABS = [
  ['inv','Inventario','<path d="M9 5h11M9 12h11M9 19h11"/><path d="M3 5l1.5 1.5L7 4M3 12l1.5 1.5L7 11M3 19l1.5 1.5L7 18"/>'],
  ['palp','Palpar','<path d="M7 11V5a2 2 0 014 0v5M11 10V4a2 2 0 014 0v7M15 10V6a2 2 0 014 0v8a7 7 0 01-7 7h-1a7 7 0 01-6-3l-3-5a2 2 0 013-2l2 2"/>'],
  ['peso','Pesar','<path d="M4 8h16l-2 12H6L4 8z"/><path d="M8 8a4 4 0 018 0M12 13l2-2"/>'],
  ['dest','Destete','<circle cx="8" cy="7" r="3"/><circle cx="17" cy="11" r="2"/><path d="M3 20c0-4 2-7 5-7s5 3 5 7M14 20c0-3 1-5 3-5s3 2 3 5"/>'],
  ['list','Movimientos','<path d="M4 8h14M15 5l3 3-3 3M20 16H6M9 13l-3 3 3 3"/>'],
  ['file','Archivo','<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>']
];

/* ---------- estado ---------- */
let meta = null, animals = new Map(), order = [], crias = new Map();
let tab = 'inv', F = {inv:{}, palp:{}, peso:{}, dest:{}};
let L = {q:'',sexo:'',lote:'',ea:'',repro:'',inv:'',reg:'',vista:'mov'};
/* Filtros del reloj de inventario: usan los datos con que se cargó el Excel */
let TL = 'actual';  // tabla por lote: 'inicial' | 'actual'
let P = {lote:'',ea:'',sexo:'',repro:''}, pSeg = 'faltan', progOpen = false, movRows = [];
let db, installEvt = null, persisted = null;

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const pad = n => String(n).padStart(2,'0');
const today = () => { const d=new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; };
const stamp = () => { const d=new Date(); return `${today()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const dayN = iso => Date.UTC(+iso.slice(0,4), +iso.slice(5,7)-1, +iso.slice(8,10))/864e5;
const daysBetween = (a,b) => dayN(b)-dayN(a);
const sinceBase = () => Math.max(0, daysBetween(meta.baseDate, today()));
const fmtD = iso => iso ? `${iso.slice(8,10)}/${iso.slice(5,7)}/${iso.slice(0,4)}` : '—';
const num = (v,d=1) => Number(v).toLocaleString('es-CO',{maximumFractionDigits:d,minimumFractionDigits:0});

/* ---------- datos derivados ---------- */
const ieTxt = a => { const p=[]; if(a.ie) p.push(a.ie.slice(-5)); if(a.az) p.push('AZ '+a.az); return p.join(' · ') || 'Sin chapeta'; };
const colorTxt = a => a.color || 'Sin registro';
const eaNow = a => a.w.entore ? 'NV' : a.ea;
const loteNow = a => a.w.mov ? a.w.mov.a : a.lote;
const estadoNow = a => a.w.palp ? (a.w.palp.res==='V' ? 'Vacía' : 'Preñada') : a.estado;
const gestBaseNow = a => a.estado==='Preñada' ? a.gest + sinceBase() : 0;
const gestNow = a => {
  const p=a.w.palp;
  if(p) return p.res==='V' ? 0 : p.dias + Math.max(0,daysBetween(p.ts.slice(0,10),today()));
  return gestBaseNow(a);
};
const dabNow = a => a.estado==='Vacía' && a.dab>0 ? a.dab + sinceBase() : a.dab;
const mesesNow = a => a.emes + sinceBase()/30.4375;
const anosNow = a => mesesNow(a)/12;
const detNow = a => a.w.palp ? (a.w.palp.res==='V' ? a.w.palp.det : '') : a.dtacto;
const puedePalpar = a => ['VP','VS','NV'].includes(eaNow(a));
const esCria = a => ['CH','CM'].includes(a.ea);
const gmdLabel = a => a.gmd ? `${num(a.gmd,0)} g/día` : '—';

function indexar(){
  crias = new Map();
  for(const id of order){ const a=animals.get(id);
    if(esCria(a) && a.madre){ if(!crias.has(a.madre)) crias.set(a.madre,[]); crias.get(a.madre).push(id); } }
}
const stripZ = s => s.replace(/^0+(?=[0-9A-Z])/,'');
const norm = s => stripZ(String(s).toUpperCase().replace(/^TORO\s*/,'').replace(/\s+/g,''));
function buscar(qRaw){
  const q=qRaw.trim().toUpperCase().replace(/\s+/g,''); if(!q) return {items:[],exact:0};
  const nq=norm(q), ex=[], eq=[], pre=[];
  for(const id of order){ const a=animals.get(id), n=norm(id), up=id.toUpperCase();
    const ie5=a.ie?a.ie.slice(-5):'', az=a.az?stripZ(a.az):'';
    if(up===q) ex.push(a);
    else if(n===nq || (ie5 && stripZ(ie5)===nq) || (az && az===nq)) eq.push(a);
    else if(n.startsWith(nq) || ie5.startsWith(q)) pre.push(a);
  }
  pre.sort((x,y)=>norm(x.id).length-norm(y.id).length);
  return {items:[...ex,...eq,...pre].slice(0,7), exact:ex.length+eq.length};
}

/* ---------- IndexedDB ---------- */
function openDB(){ return new Promise((ok,no)=>{
  const r=indexedDB.open('corral',2);
  r.onupgradeneeded=()=>{ const d=r.result, has=n=>d.objectStoreNames.contains(n);
    if(!has('meta')) d.createObjectStore('meta'); if(!has('animals')) d.createObjectStore('animals',{keyPath:'id'});
    if(!has('fotos')) d.createObjectStore('fotos',{keyPath:'id'}); };
  r.onsuccess=()=>ok(r.result); r.onerror=()=>no(r.error);
});}
const txDone = t => new Promise((ok,no)=>{ t.oncomplete=ok; t.onerror=()=>no(t.error); t.onabort=()=>no(t.error); });
const tx = () => { try{ return db.transaction(['meta','animals'],'readwrite',{durability:'strict'}); }catch(e){ return db.transaction(['meta','animals'],'readwrite'); } };
async function loadDB(){
  const t=db.transaction(['meta','animals']);
  const get=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
  const m=await get(t.objectStore('meta').get('m'));
  const all=await get(t.objectStore('animals').getAll());
  if(!m) return;
  meta=m; animals=new Map(all.map(a=>[a.id,a])); order=m.order; indexar();
}
async function replaceAll(m,list){
  const t=tx(); t.objectStore('animals').clear(); for(const a of list) t.objectStore('animals').put(a);
  m.order=list.map(a=>a.id); t.objectStore('meta').put(m,'m'); await txDone(t);
  meta=m; animals=new Map(list.map(a=>[a.id,a])); order=m.order; indexar();
}
/* Guarda cambios y solo actualiza la pantalla cuando el celular confirma la escritura */
async function commit(changes, delta=1){
  const nextMeta={...meta, cambios:Math.max(0,(meta.cambios||0)+delta)};
  try{
    const t=tx();
    for(const [a,w] of changes) t.objectStore('animals').put({...a,w});
    t.objectStore('meta').put(nextMeta,'m'); await txDone(t);
  }catch(e){ await alertBox('No se pudo guardar','El celular no permitió guardar este dato. Descargue el avance ahora y revise el espacio disponible.'); throw e; }
  for(const [a,w] of changes) a.w=w;
  meta=nextMeta;
}
async function saveMeta(){ const t=tx(); t.objectStore('meta').put(meta,'m'); await txDone(t); }
async function pedirPersistencia(){
  try{ if(navigator.storage&&navigator.storage.persist){ persisted=await navigator.storage.persisted()||await navigator.storage.persist(); } }catch(e){}
}

/* ---------- modales y avisos ---------- */
let toastT;
function toast(msg, undo){
  const el=$('#toast'); el.innerHTML=`<span>${esc(msg)}</span>`+(undo?'<button id="undoBtn">Deshacer</button>':'');
  el.classList.add('show'); clearTimeout(toastT);
  toastT=setTimeout(()=>el.classList.remove('show'), undo?7000:3500);
  if(undo) $('#undoBtn').onclick=async()=>{ el.classList.remove('show'); await undo(); toast('Registro deshecho'); render(); };
}
function modal(html){ const m=$('#modal'); m.innerHTML=`<div class="sheet">${html}</div>`; m.classList.add('show'); return m; }
function closeModal(){ progOpen=false; const m=$('#modal'); m.classList.remove('show'); m.innerHTML=''; }
function confirmBox(title,msg,ok='Confirmar',danger=false,cancel='Volver'){
  return new Promise(res=>{
    const m=modal(`<h2>${esc(title)}</h2><p>${esc(msg)}</p><button class="big ${danger?'danger':''}" id="mOk">${esc(ok)}</button><button class="big sec" id="mNo">${esc(cancel)}</button>`);
    m.querySelector('#mOk').onclick=()=>{closeModal();res(true);}; m.querySelector('#mNo').onclick=()=>{closeModal();res(false);};
  });
}
function alertBox(title,msg){ return new Promise(res=>{
  const m=modal(`<h2>${esc(title)}</h2><p>${esc(msg)}</p><button class="big" id="mOk">Entendido</button>`);
  m.querySelector('#mOk').onclick=()=>{closeModal();res();};
});}
function recordatorio(){
  const c=meta?.cambios||0;
  if(c>0 && c%CFG.recordarCada===0) toastBackup(c);
}
function toastBackup(c){
  const el=$('#toast'); el.innerHTML=`<span>Lleva ${c} cambios sin descargar.</span><button id="bk">Descargar</button>`;
  el.classList.add('show'); clearTimeout(toastT); toastT=setTimeout(()=>el.classList.remove('show'),8000);
  $('#bk').onclick=()=>{ el.classList.remove('show'); descargar(); };
}

/* ---------- pantalla ---------- */
function render(){ renderTop(); renderNav(); renderMain(); }
function renderTop(){
  const c=meta?.cambios||0;
  $('#top').innerHTML=`<div class="brand"><b>${esc(meta?meta.finca:'Corral')}</b><small>${meta?`${order.length} animales`:'Pastos & Datos'}</small></div>`+
    (meta?`<button class="pill ${c?'warn':''}" data-a="goFile">${c?`${c} sin descargar`:'Respaldado ✓'}</button>`:'');
}
function renderNav(){
  $('#nav').innerHTML=TABS.map(([k,t,ic])=>`<button data-tab="${k}" class="${k===tab?'on':''}"><svg viewBox="0 0 24 24" aria-hidden="true">${ic}</svg>${t}</button>`).join('');
}
function renderMain(){ renderMain0(); pintarFotos(); }
function renderMain0(){
  const m=$('#main');
  if(!meta && tab!=='file') tab='file';
  if(tab==='file'){ m.className='narrow'; m.innerHTML=viewFile(); }
  else if(tab==='list'){ m.className='wide'; m.innerHTML=viewList(); }
  else {
    const f=F[tab]; const a=f.id?animals.get(f.id):null;
    m.className='split';
    if(!a) { m.innerHTML=viewSearch(); pintarResultados(); }
    else m.innerHTML = paneles(tab==='inv'?viewInv(a):tab==='palp'?viewPalp(a):tab==='peso'?viewPeso(a):viewDest(a));
  }
  if(!meta) renderNavLock();
}
/* En tablet horizontal: ficha del animal a la izquierda, formulario a la derecha */
function paneles(h){ const i=h.indexOf('<!--R-->'); return i<0?`<div class="pane pr">${h}</div>`:`<div class="pane pl">${h.slice(0,i)}</div><div class="pane pr">${h.slice(i+8)}</div>`; }
/* ---------- fotos (opcionales): una por animal, comprimidas y guardadas solo en este equipo ---------- */
const FOTO_MAX=1280, FOTO_Q=0.72;
let fotos=new Map(), fotoUrl=new Map(), fotoDest=null;
const fotoNombre = id => { const f=fotos.get(id); return f?`${(meta.finca||'finca').replace(/[^\w-]+/g,'_')}_${String(id).replace(/[^\w-]+/g,'_')}_${f.ts.slice(0,10)}.jpg`:''; };
const pesoMB = n => num(n/1048576,1)+' MB';
async function cargarFotos(){
  fotos=new Map(); if(!db.objectStoreNames.contains('fotos')) return;
  await new Promise((ok,no)=>{ const c=db.transaction('fotos').objectStore('fotos').openCursor();
    c.onsuccess=()=>{ const r=c.result; if(!r) return ok(); fotos.set(r.value.id,{ts:r.value.ts,size:r.value.blob.size}); r.continue(); }; c.onerror=()=>no(c.error); });
}
const fotoStore = (mode='readonly') => db.transaction('fotos',mode).objectStore('fotos');
const reqP = r => new Promise((ok,no)=>{ r.onsuccess=()=>ok(r.result); r.onerror=()=>no(r.error); });
function fotoHTML(id,esCriaDest){
  const f=fotos.get(id), quien=esCriaDest?` de la cría ${esc(id)}`:'';
  return `<details ${f?'open':''}><summary>Foto${f?quien:` (opcional)`}</summary><div class="inner">${f?
    `<div class="foto"><button class="thumb" data-fver="${esc(id)}" aria-label="Ver foto"><img data-foto="${esc(id)}" alt=""></button>
    <div class="fi"><small>Tomada ${fmtTs(f.ts)} ${f.ts.slice(11,16)}</small><button class="opt" data-a="foto" data-fid="${esc(id)}">📷 Cambiar foto</button></div></div>`:
    `<button class="opt fbtn" data-a="foto" data-fid="${esc(id)}">📷 Tomar foto${quien}</button>`}</div></details>`;
}
async function urlFoto(id){
  if(fotoUrl.has(id)) return fotoUrl.get(id);
  const r=await reqP(fotoStore().get(id)); if(!r) return '';
  const u=URL.createObjectURL(r.blob); fotoUrl.set(id,u); return u;
}
function pintarFotos(){ document.querySelectorAll('img[data-foto]:not([src])').forEach(async im=>{ const u=await urlFoto(im.dataset.foto); if(u) im.src=u; }); }
function pedirFoto(id){
  fotoDest=id; let inp=$('#fotoIn');
  if(!inp){ inp=document.createElement('input'); inp.type='file'; inp.accept='image/*'; inp.setAttribute('capture','environment'); inp.id='fotoIn'; inp.hidden=true;
    inp.addEventListener('change',()=>{ const f=inp.files[0]; inp.value=''; if(f&&fotoDest) guardarFoto(fotoDest,f); }); document.body.appendChild(inp); }
  inp.click();
}
async function comprimir(file){
  const url=URL.createObjectURL(file);
  try{
    const img=await new Promise((ok,no)=>{ const i=new Image(); i.onload=()=>ok(i); i.onerror=()=>no(new Error('img')); i.src=url; });
    const k=Math.min(1,FOTO_MAX/Math.max(img.naturalWidth,img.naturalHeight)), c=document.createElement('canvas');
    c.width=Math.round(img.naturalWidth*k); c.height=Math.round(img.naturalHeight*k);
    c.getContext('2d').drawImage(img,0,0,c.width,c.height);
    return await new Promise(ok=>c.toBlob(ok,'image/jpeg',FOTO_Q));
  } finally { URL.revokeObjectURL(url); }
}
async function guardarFoto(id,file){
  let blob; try{ blob=await comprimir(file); }catch(e){ return alertBox('No se pudo leer la foto','Intente tomarla de nuevo.'); }
  const ts=stamp();
  try{ const t=db.transaction('fotos','readwrite'); t.objectStore('fotos').put({id,blob,ts}); await txDone(t); }
  catch(e){ return alertBox('No se pudo guardar la foto','El equipo no tiene espacio suficiente. Descargue las fotos y libere espacio.'); }
  const viejo=fotoUrl.get(id); if(viejo){ URL.revokeObjectURL(viejo); fotoUrl.delete(id); }
  const cambio=fotos.has(id); fotos.set(id,{ts,size:blob.size});
  if($('#modal.show .bigfoto')) closeModal();
  renderMain(); toast(`${cambio?'Foto cambiada':'Foto guardada'} ✓ ${id} (${num(blob.size/1024,0)} KB)`);
}
async function verFoto(id){
  const u=await urlFoto(id), f=fotos.get(id); if(!u) return;
  modal(`<div class="chead"><div class="num">📷 ${esc(id)}</div><button class="close" data-a="closeM">Cerrar</button></div>
  <img class="bigfoto" src="${u}" alt="Foto de ${esc(id)}"><p class="hint">Tomada ${fmtTs(f.ts)} ${f.ts.slice(11,16)} · ${num(f.size/1024,0)} KB</p>
  <button class="big" data-a="foto" data-fid="${esc(id)}">📷 Cambiar foto</button><button class="big danger" data-fdel="${esc(id)}">Borrar foto</button>`);
}
async function borrarFoto(id){
  if(!await confirmBox('Borrar foto',`Se borrará la foto de ${id}.`,'Borrar',true)) return verFoto(id);
  const t=db.transaction('fotos','readwrite'); t.objectStore('fotos').delete(id); await txDone(t);
  const u=fotoUrl.get(id); if(u){ URL.revokeObjectURL(u); fotoUrl.delete(id); } fotos.delete(id);
  closeModal(); renderMain(); toast('Foto borrada');
}
async function borrarTodasFotos(){
  if(!db.objectStoreNames.contains('fotos')) return;
  const t=db.transaction('fotos','readwrite'); t.objectStore('fotos').clear(); await txDone(t);
  for(const u of fotoUrl.values()) URL.revokeObjectURL(u); fotoUrl.clear(); fotos.clear();
}
/* ZIP sin compresión (las JPG ya vienen comprimidas) */
const CRC_T=(()=>{ const t=new Uint32Array(256); for(let n=0;n<256;n++){ let c=n; for(let k=0;k<8;k++) c=c&1?0xEDB88320^(c>>>1):c>>>1; t[n]=c>>>0; } return t; })();
function crc32(u){ let c=0xFFFFFFFF; for(let i=0;i<u.length;i++) c=CRC_T[(c^u[i])&255]^(c>>>8); return (c^0xFFFFFFFF)>>>0; }
function zipBlob(files){
  const enc=new TextEncoder(), parts=[], cen=[]; let off=0;
  for(const f of files){
    const nm=enc.encode(f.name), d=f.data, crc=crc32(d), dt=new Date(f.ts.replace(' ','T'));
    const tm=(dt.getHours()<<11)|(dt.getMinutes()<<5)|(dt.getSeconds()>>1), dd=((dt.getFullYear()-1980)<<9)|((dt.getMonth()+1)<<5)|dt.getDate();
    const h=new DataView(new ArrayBuffer(30));
    [[0,0x04034b50,4],[4,20,2],[6,0x0800,2],[8,0,2],[10,tm,2],[12,dd,2],[14,crc,4],[18,d.length,4],[22,d.length,4],[26,nm.length,2],[28,0,2]].forEach(([o,v,n])=>n===4?h.setUint32(o,v,true):h.setUint16(o,v,true));
    const c=new DataView(new ArrayBuffer(46));
    [[0,0x02014b50,4],[4,20,2],[6,20,2],[8,0x0800,2],[10,0,2],[12,tm,2],[14,dd,2],[16,crc,4],[20,d.length,4],[24,d.length,4],[28,nm.length,2],[30,0,2],[32,0,2],[34,0,2],[36,0,2],[38,0,4],[42,off,4]].forEach(([o,v,n])=>n===4?c.setUint32(o,v,true):c.setUint16(o,v,true));
    parts.push(h,nm,d); cen.push(c,nm); off+=30+nm.length+d.length;
  }
  const cs=cen.reduce((s,x)=>s+x.byteLength,0), e=new DataView(new ArrayBuffer(22));
  [[0,0x06054b50,4],[4,0,2],[6,0,2],[8,files.length,2],[10,files.length,2],[12,cs,4],[16,off,4],[20,0,2]].forEach(([o,v,n])=>n===4?e.setUint32(o,v,true):e.setUint16(o,v,true));
  return new Blob([...parts,...cen,e],{type:'application/zip'});
}
async function descargarFotos(){
  if(!fotos.size) return alertBox('Sin fotos','Aún no se ha tomado ninguna foto.');
  toast('Preparando fotos…');
  const todas=await reqP(fotoStore().getAll()), files=[];
  for(const r of todas){ if(!fotos.has(r.id)) continue; files.push({name:fotoNombre(r.id),data:new Uint8Array(await r.blob.arrayBuffer()),ts:r.ts}); }
  const blob=zipBlob(files), name=`${(meta.finca||'finca').replace(/[^\w-]+/g,'_')}_fotos_${today()}.zip`;
  const ios=/iPhone|iPad|iPod/.test(navigator.userAgent), standalone=navigator.standalone||matchMedia('(display-mode: standalone)').matches;
  const file=new File([blob],name,{type:'application/zip'});
  if(ios&&standalone&&navigator.canShare&&navigator.canShare({files:[file]})){ try{ await navigator.share({files:[file],title:name}); }catch(e){} return; }
  const url=URL.createObjectURL(blob), a=document.createElement('a'); a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000); toast(`Fotos descargadas: ${files.length} (${pesoMB(blob.size)})`);
}
/* ======================= INFORMES ======================= */
const INF_TXT = {palp:'Informe de palpación', peso:'Informe de pesaje', dest:'Informe de destete'};
let INF = {lote:''}, V = {sexo:'', pH:'', pM:'', pT:''}, infListas = {};
const pct = (a,b) => b ? Math.round(a/b*1000)/10 : 0;
/* lote donde estaba el animal cuando se registró (antes de moverlo en ese momento) */
const loteReg = (a,r) => r.lote || (a.w.mov && a.w.mov.ts < r.ts ? a.w.mov.a : a.lote);
/* barras horizontales simples: [{lab, val, txt, cls}] */
function barras(rows,max){
  max = max || Math.max(1,...rows.map(r=>Math.abs(r.val)));
  return `<div class="bars">${rows.map(r=>{ const tag=r.list?'button':'div'; return `<${tag} class="bar ${r.cls||''} ${r.list?'tap':''}" ${r.list?`data-ilist="${esc(r.list)}"`:''}><span class="bl">${esc(r.lab)}</span><span class="bt"><i style="width:${Math.max(r.val?2:0,Math.abs(r.val)/max*100)}%"></i></span><b class="bv">${r.txt}</b></${tag}>`; }).join('')}</div>`;
}
function selLote(lotes){
  return `<div class="chips">${['',...lotes].map(l=>`<button class="opt ${INF.lote===l?'on':''}" data-ilote="${esc(l)}">${l?esc(l):'Todos los lotes'}</button>`).join('')}</div>`;
}
function kpis(items){ return `<div class="kpis">${items.map(([v,t,c])=>`<div class="${c||''}"><b>${v}</b><small>${t}</small></div>`).join('')}</div>`; }
function verListaInf(k){
  const l=infListas[k]; if(!l) return;
  modal(`<div class="chead"><div class="num" style="font-size:calc(22px*var(--k))">${esc(l.t)}</div><button class="close" data-a="closeM">Cerrar</button></div>
  <button class="big sec" data-a="infVolver">‹ Volver al informe</button><p class="hint">${l.ids.length} animales</p>
  <div class="plist">${l.ids.map(id=>{const a=animals.get(id);return `<button class="res" data-det="${esc(id)}" data-open="1"><b>${esc(id)}</b><span>${esc(l.f(a))}</span></button>`;}).join('')}</div>`);
}
function abrirInforme(){
  const h = tab==='palp'?infPalp():tab==='peso'?infPeso():infDest();
  modal(`<div class="chead"><div class="num" style="font-size:calc(24px*var(--k))">📊 ${INF_TXT[tab]}</div><button class="close" data-a="closeM">Cerrar</button></div><div class="inf">${h}</div>`);
}

/* ---------- Palpación ---------- */
const GRUPOS_V = [['OE',['OE']],['PP',['PP']],['CL',['CLD','CLI']],['FO',['FOD','FOI']],['Quistes',['QUISTE','QUISTE OD','QUISTE OI']],['Endometritis',['ENDOMETRITIS']],['Piometra',['PIOMETRA']],['Celo',['CELO']],['RP',['RP']],['Descarte',['DESCARTE']]];
function infPalp(){
  const todas=order.map(i=>animals.get(i)).filter(a=>a.w.palp);
  if(!todas.length) return '<p class="hint">Aún no hay palpaciones registradas.</p>';
  const lotes=[...new Set(todas.map(a=>loteReg(a,a.w.palp)))].sort((x,y)=>x.localeCompare(y,'es'));
  const sel=todas.filter(a=>!INF.lote||loteReg(a,a.w.palp)===INF.lote);
  const pren=sel.filter(a=>a.w.palp.res!=='V'), vac=sel.filter(a=>a.w.palp.res==='V');
  infListas={};
  const lista=(k,t,ids,f)=>{ infListas[k]={t,ids,f}; return k; };
  // por lote
  const porLote=lotes.filter(l=>!INF.lote||l===INF.lote).map(l=>{ const x=todas.filter(a=>loteReg(a,a.w.palp)===l), p=x.filter(a=>a.w.palp.res!=='V').length; return {l,n:x.length,p,v:x.length-p}; });
  // vacías por resultado
  const gv=GRUPOS_V.map(([g,ks])=>({lab:g,ids:vac.filter(a=>ks.includes(a.w.palp.det)).map(a=>a.id)}));
  const otros=vac.filter(a=>!GRUPOS_V.some(([,ks])=>ks.includes(a.w.palp.det))); if(otros.length) gv.push({lab:'Otros',ids:otros.map(a=>a.id)});
  // tercios
  const T=[['< 90 días',d=>d<90],['90-180 días',d=>d>=90&&d<=180],['> 180 días',d=>d>180]].map(([t,f])=>({lab:t,ids:pren.filter(a=>f(a.w.palp.dias)).map(a=>a.id)}));
  // cambios frente a la palpación anterior (estado del Excel)
  const C=[['Preñez confirmada',a=>a.w.palp.prev==='Preñada'&&a.w.palp.res!=='V','g'],['Preñadas nuevas',a=>a.w.palp.prev!=='Preñada'&&a.w.palp.res!=='V','g'],
    ['Posibles abortos',a=>a.w.palp.prev==='Preñada'&&a.w.palp.res==='V','r'],['Siguen vacías',a=>a.w.palp.prev!=='Preñada'&&a.w.palp.res==='V','a']].map(([t,f,c])=>({lab:t,cls:c,ids:sel.filter(f).map(a=>a.id)}));
  const fPal=a=>`${loteReg(a,a.w.palp)} · ${a.w.palp.res==='V'?'Vacía '+a.w.palp.det:'Preñada '+a.w.palp.dias+' d'} · antes: ${a.w.palp.prev||'sin dato'}`;
  return `${selLote(lotes)}
  ${kpis([[sel.length,'Palpadas'],[`${pct(pren.length,sel.length)}%`,`Preñez (${pren.length})`,'g'],[vac.length,'Vacías','a']])}
  <h3>Preñez por lote</h3>
  <table class="mtab rep"><thead><tr><th>Lote</th><th class="n">Palp.</th><th class="n">Preñ.</th><th class="n">Vacías</th><th>% preñez</th></tr></thead><tbody>
  ${porLote.map(r=>`<tr><td><b>${esc(r.l)}</b></td><td class="n">${r.n}</td><td class="n">${r.p}</td><td class="n">${r.v}</td><td class="pc"><span class="mini"><i style="width:${pct(r.p,r.n)}%"></i></span><b>${num(pct(r.p,r.n))}%</b></td></tr>`).join('')}
  </tbody></table>
  <h3>Vacías por resultado${vac.length?` (${vac.length})`:''}</h3>
  ${vac.length?barras(gv.filter(g=>g.ids.length).map(g=>({lab:g.lab,val:g.ids.length,txt:`${g.ids.length} · ${num(pct(g.ids.length,vac.length))}%`,list:lista('v'+g.lab,'Vacías: '+g.lab,g.ids,fPal)}))):'<p class="hint">No hay vacías.</p>'}
  <p class="hint tlnote">CL = CLD + CLI · FO = FOD + FOI · Quistes = OD + OI. Toque una barra para ver los animales.</p>
  <h3>Preñadas por tercio de gestación</h3>
  ${pren.length?barras(T.map(t=>({lab:t.lab,val:t.ids.length,txt:`${t.ids.length} · ${num(pct(t.ids.length,pren.length))}%`,list:lista('t'+t.lab,t.lab,t.ids,fPal)}))):'<p class="hint">No hay preñadas.</p>'}
  <h3>Cambios frente a la palpación anterior</h3>
  ${barras(C.map(c=>({lab:c.lab,cls:c.cls,val:c.ids.length,txt:`${c.ids.length}`,list:lista('c'+c.lab,c.lab,c.ids,fPal)})))}
  <p class="hint tlnote">"Antes" es el estado reproductivo que traía el Excel de SG.</p>`;
}

/* ---------- Pesaje ---------- */
function infPeso(){
  const todos=order.map(i=>animals.get(i)).filter(a=>a.w.peso);
  if(!todos.length) return '<p class="hint">Aún no hay pesajes registrados.</p>';
  const lotes=[...new Set(todos.map(a=>loteReg(a,a.w.peso)))].sort((x,y)=>x.localeCompare(y,'es'));
  const sel=todos.filter(a=>!INF.lote||loteReg(a,a.w.peso)===INF.lote);
  infListas={};
  const prom=(l,f)=>{ const v=l.map(f).filter(x=>Number.isFinite(x)); return v.length?v.reduce((s,x)=>s+x,0)/v.length:null; };
  const resumen=l=>{ const conAnt=l.filter(a=>a.w.peso.pesoAnt>0); return {n:l.length, pAct:prom(l,a=>a.w.peso.peso), pAntC:prom(conAnt,a=>a.w.peso.pesoAnt), pActC:prom(conAnt,a=>a.w.peso.peso), gmd:prom(l,a=>a.w.peso.gmd??NaN), kgm:prom(l,a=>a.w.peso.kgmes??NaN), nAnt:conAnt.length}; };
  const r=resumen(sel), gan=r.pAntC!=null?r.pActC-r.pAntC:null;
  const porLote=lotes.filter(l=>!INF.lote||l===INF.lote).map(l=>({l,...resumen(todos.filter(a=>loteReg(a,a.w.peso)===l))}));
  const gm=sel.filter(a=>a.w.peso.gmd!=null).sort((x,y)=>y.w.peso.gmd-x.w.peso.gmd);
  const flecha=g=>g==null?'—':g>0?`<span class="up">▲ ${num(g)} kg</span>`:g<0?`<span class="dn">▼ ${num(-g)} kg</span>`:'= 0 kg';
  const MAXB=40, mxG=Math.max(1,...gm.map(a=>Math.abs(a.w.peso.gmd)));
  const filaG=a=>({lab:a.id,val:a.w.peso.gmd,cls:a.w.peso.gmd<0?'r':a.w.peso.gmd<(r.gmd||0)?'a':'',txt:`${num(a.w.peso.gmd,0)}`});
  return `${selLote(lotes)}
  ${kpis([[r.n,'Pesados'],[r.pAct!=null?num(r.pAct,0)+' kg':'—','Peso promedio'],[r.gmd!=null?num(r.gmd,0):'—','GMD prom. g/día',r.gmd!=null&&r.gmd<0?'r':'g'],[gan!=null?(gan>=0?'+':'−')+num(Math.abs(gan),1)+' kg':'—','vs pesaje anterior',gan!=null&&gan<0?'r':'g']])}
  <div class="alert ${gan==null?'b':gan>0?'g':'r'}">${gan==null?'No hay peso anterior para comparar.':gan>0?`El ${INF.lote?'lote':'grupo'} <b>ganó peso</b>: de ${num(r.pAntC,0)} a ${num(r.pActC,0)} kg en promedio (${r.nAnt} animales con peso anterior).`:`El ${INF.lote?'lote':'grupo'} <b>perdió peso</b>: de ${num(r.pAntC,0)} a ${num(r.pActC,0)} kg en promedio (${r.nAnt} animales con peso anterior).`}</div>
  <h3>Por lote</h3>
  <table class="mtab rep"><thead><tr><th>Lote</th><th class="n">N</th><th class="n">Anterior</th><th class="n">Actual</th><th class="n">Ganancia</th><th class="n">GMD</th></tr></thead><tbody>
  ${porLote.map(x=>`<tr><td><b>${esc(x.l)}</b></td><td class="n">${x.n}</td><td class="n">${x.pAntC!=null?num(x.pAntC,0):'—'}</td><td class="n">${x.pAct!=null?num(x.pAct,0):'—'}</td><td class="n">${flecha(x.pAntC!=null?x.pActC-x.pAntC:null)}</td><td class="n">${x.gmd!=null?num(x.gmd,0):'—'}<small>${x.kgm!=null?num(x.kgm)+' kg/mes':''}</small></td></tr>`).join('')}
  </tbody></table>
  <p class="hint tlnote">Pesos en kg. Anterior y Actual se comparan solo con los animales que tenían peso anterior. GMD en g/día.</p>
  <h3>GMD por animal (g/día)${gm.length>MAXB?` · los ${MAXB/2} mejores y los ${MAXB/2} más bajos`:''}</h3>
  ${gm.length?`<div class="compact">${gm.length>MAXB?barras(gm.slice(0,MAXB/2).map(filaG),mxG)+`<p class="sep">· · · ${gm.length-MAXB} animales más · · ·</p>`+barras(gm.slice(-MAXB/2).map(filaG),mxG):barras(gm.map(filaG),mxG)}</div>`:'<p class="hint">Sin peso anterior para calcular GMD.</p>'}
  ${gm.length?`<p class="hint tlnote">Verde: sobre el promedio (${num(r.gmd,0)} g/día) · Naranja: bajo el promedio · Rojo: perdió peso.</p>`:''}`;
}

/* ---------- Destete ---------- */
const edadDest = c => c.emes + Math.max(0,daysBetween(meta.baseDate,(c.w.dest?c.w.dest.ts:(c.w.peso||c.w.mov||{}).ts||meta.baseDate+' ').slice(0,10)))/30.4375;
/* Huérfanos: animales de levante (no crías) movidos a un lote de venta, normalmente desde Pesar */
const esLoteVenta = l => l===CFG.loteVenta || /venta/i.test(l||'');
const esHuerfano = a => !esCria(a) && !a.w.dest && esLoteVenta(loteNow(a)) && !esLoteVenta(a.lote);
const pesoV = c => c.w.dest ? (c.w.dest.peso||0) : (c.w.peso&&c.w.peso.peso)||0;
const madreV = c => c.w.dest ? (c.w.dest.madre||'') : (c.madre||'');
function histo(vals,bins){ return bins.map(([t,f])=>({lab:t,val:vals.filter(f).length})); }
function infDest(){
  const dec=order.map(i=>animals.get(i)).filter(c=>c.w.dest);
  if(!dec.length&&!order.some(i=>esHuerfano(animals.get(i)))) return '<p class="hint">Aún no hay destetes registrados.</p>';
  const des=dec.filter(c=>c.w.dest.dec==='si'), no=dec.length-des.length;
  const hue=order.map(i=>animals.get(i)).filter(esHuerfano);
  const lotes=[...new Set([...des.map(c=>c.lote),...hue.map(c=>c.lote)])].sort((x,y)=>x.localeCompare(y,'es'));
  const sel=des.filter(c=>!INF.lote||c.lote===INF.lote);
  const venta=sel.filter(c=>c.w.dest.dst==='venta'), finca=sel.filter(c=>c.w.dest.dst==='finca');
  const conP=sel.filter(c=>c.w.dest.peso>0), pesos=conP.map(c=>c.w.dest.peso), edades=sel.map(edadDest);
  const avg=v=>v.length?v.reduce((s,x)=>s+x,0)/v.length:null;
  const pS=sx=>avg(conP.filter(c=>c.sexo===sx).map(c=>c.w.dest.peso));
  const hp=histo(pesos,[['Menos de 120',p=>p<120],['120 a 139',p=>p>=120&&p<140],['140 a 159',p=>p>=140&&p<160],['160 a 179',p=>p>=160&&p<180],['180 o más',p=>p>=180]]);
  const he=histo(edades,[['Menos de 6 m',e=>e<6],['6 a 7 m',e=>e>=6&&e<7],['7 a 8 m',e=>e>=7&&e<8],['8 a 9 m',e=>e>=8&&e<9],['9 a 10 m',e=>e>=9&&e<10],['10 m o más',e=>e>=10]]);
  infListas={};
  return `${selLote(lotes)}<p class="hint tlnote" style="text-align:left;margin:0">Lote de la madre al cargar el Excel.${no?` ${no} crías quedaron como "no destetar".`:''}</p>
  ${kpis([[sel.length,'Destetados'],[venta.length,'Para venta','a'],[finca.length,'Quedan en finca','g'],[avg(pesos)!=null?num(avg(pesos),0)+' kg':'—','Peso promedio']])}
  <h3>Destino</h3>
  ${barras([{lab:'Venta',val:venta.length,cls:'a',txt:`${venta.length} · ${num(pct(venta.length,sel.length))}%`},{lab:'Finca',val:finca.length,txt:`${finca.length} · ${num(pct(finca.length,sel.length))}%`},
    {lab:'Venta hembras',val:venta.filter(c=>c.sexo==='H').length,cls:'a',txt:`${venta.filter(c=>c.sexo==='H').length}`},{lab:'Venta machos',val:venta.filter(c=>c.sexo!=='H').length,cls:'a',txt:`${venta.filter(c=>c.sexo!=='H').length}`},
    {lab:'Finca hembras',val:finca.filter(c=>c.sexo==='H').length,txt:`${finca.filter(c=>c.sexo==='H').length}`},{lab:'Finca machos',val:finca.filter(c=>c.sexo!=='H').length,txt:`${finca.filter(c=>c.sexo!=='H').length}`}])}
  <h3>Peso al destete (kg)</h3>
  ${kpis([[pS('H')!=null?num(pS('H'),0)+' kg':'—','Prom. hembras'],[pS('M')!=null?num(pS('M'),0)+' kg':'—','Prom. machos'],[sel.length-conP.length,'Sin peso aún','a']])}
  ${conP.length?barras(hp.map(b=>({lab:b.lab,val:b.val,txt:`${b.val}`}))):'<p class="hint">Aún no se ha registrado ningún peso al destete.</p>'}
  <h3>Edad al destete</h3>
  ${kpis([[avg(edades)!=null?num(avg(edades),1)+' m':'—','Edad promedio'],[edades.length?num(Math.min(...edades),1)+' m':'—','Menor'],[edades.length?num(Math.max(...edades),1)+' m':'—','Mayor']])}
  ${barras(he.map(b=>({lab:b.lab,val:b.val,txt:`${b.val}`})))}
  <h3>Animales para venta</h3>
  <div class="chips">${[['','Todos'],['H','Hembras'],['M','Machos']].map(([v,t])=>`<button class="opt ${V.sexo===v?'on':''}" data-vsx="${v}">${t}</button>`).join('')}</div>
  <div class="gr2">${V.sexo!=='M'?`<div class="field"><label>Precio por hembra ($)</label><input data-v="pH" inputmode="numeric" placeholder="Ej. 1.800.000" value="${V.pH?Number(V.pH).toLocaleString('es-CO'):''}"></div>`:''}
  ${V.sexo!=='H'?`<div class="field"><label>Precio por macho ($)</label><input data-v="pM" inputmode="numeric" placeholder="Ej. 2.000.000" value="${V.pM?Number(V.pM).toLocaleString('es-CO'):''}"></div>`:''}
  ${V.sexo!=='H'?`<div class="field"><label>Precio por torete ($) · ${ventaLista().filter(esTorete).length} con "torete" en observación</label><input data-v="pT" inputmode="numeric" placeholder="Ej. 2.600.000" value="${V.pT?Number(V.pT).toLocaleString('es-CO'):''}"></div>`:''}</div>
  ${(()=>{ const h=hue.filter(c=>!INF.lote||c.lote===INF.lote); return h.length?`<div class="alert b">Incluye <b>${h.length} huérfano${h.length>1?'s':''}</b> (levante movidos a ${esc(CFG.loteVenta)}): ${h.map(c=>esc(c.id)+' '+(c.sexo==='H'?'H':'M')+(pesoV(c)?' '+num(pesoV(c),0)+' kg':'')).join(', ')}.</div>`:''; })()}
  <div id="ventaRes">${ventaResumenHTML()}</div>
  ${(()=>{ const h=fincaHembras(), cp=h.filter(c=>c.w.dest.peso>0), kg=cp.reduce((s,c)=>s+c.w.dest.peso,0);
    return h.length?`<div class="alert g">Hembras que quedan en finca: <b>${h.length}</b> · peso promedio <b>${cp.length?num(kg/cp.length,1)+' kg':'—'}</b>${h.length-cp.length?` · ${h.length-cp.length} sin peso`:''}. Van en el PDF en una sección aparte${V.sexo==='M'?' (elija Todos o Hembras)':''}.</div>`:''; })()}
  <button class="big" data-a="pdfVenta">📄 Generar PDF de venta</button>`;
}
function fincaHembras(){ return order.map(i=>animals.get(i)).filter(c=>c.w.dest&&c.w.dest.dec==='si'&&c.w.dest.dst==='finca'&&c.sexo==='H'&&(!INF.lote||c.lote===INF.lote)); }
function ventaLista(){ return order.map(i=>animals.get(i)).filter(c=>(c.w.dest&&c.w.dest.dec==='si'&&c.w.dest.dst==='venta'||esHuerfano(c))&&(!INF.lote||c.lote===INF.lote)&&(!V.sexo||(V.sexo==='H'?c.sexo==='H':c.sexo!=='H'))); }
/* Torete: macho para venta con "torete" en la observación (de la cría, o de la madre en Destete) */
function esTorete(c){
  if(c.sexo==='H') return false;
  const m=madreV(c)&&animals.get(madreV(c));
  return /torete/i.test(c.w.obs||'')||!!(m&&m.w.destMadre===c.id&&/torete/i.test(m.w.obs||''));
}
const tipoVenta = c => (c.sexo==='H'?'Hembra':esTorete(c)?'Torete':'Macho')+(esHuerfano(c)?' (huérfano)':'');
const gruposVenta = l => [['Hembras',l.filter(c=>c.sexo==='H')],['Machos',l.filter(c=>c.sexo!=='H'&&!esTorete(c))],['Toretes',l.filter(esTorete)]].filter(([,x])=>x.length);
const precioDe = c => Number(c.sexo==='H'?V.pH:esTorete(c)?V.pT:V.pM)||0;
/* Propietario (columna "Nombre" de SG): animales a utilidades. Si la cría no tiene, se toma el de la madre */
function propietario(c){ if(c.nombre) return c.nombre; const m=madreV(c)&&animals.get(madreV(c)); return m&&m.nombre||''; }
const UTIL = 0.5;
const utilDe = c => propietario(c) ? precioDe(c)*UTIL : 0;
function ventaCalc(l){
  const cp=l.filter(c=>pesoV(c)>0), kg=cp.reduce((s,c)=>s+pesoV(c),0), pr=l.reduce((s,c)=>s+precioDe(c),0), prP=cp.reduce((s,c)=>s+precioDe(c),0);
  return {n:l.length, nP:cp.length, kg, util:l.reduce((s,c)=>s+utilDe(c),0), nProp:l.filter(propietario).length, prom:cp.length?kg/cp.length:null, edad:l.length?l.reduce((s,c)=>s+edadDest(c),0)/l.length:null, precio:pr, pkg:kg&&prP?prP/kg:null};
}
const pesos$ = v => '$' + Math.round(v).toLocaleString('es-CO');
function ventaResumenHTML(){
  const l=ventaLista(); if(!l.length) return '<p class="hint">No hay animales para venta con este filtro.</p>';
  const g=gruposVenta(l); if(g.length>1) g.push(['Total',l]);
  return `<table class="mtab rep"><thead><tr><th></th><th class="n">N</th><th class="n">Peso prom.</th><th class="n">Kg total</th><th class="n">Precio total</th><th class="n">$/kg</th></tr></thead><tbody>
  ${g.map(([t,x])=>{const c=ventaCalc(x);return `<tr class="${t==='Total'?'tot':''}"><td><b>${t}</b></td><td class="n">${c.n}${c.nP<c.n?`<small>${c.n-c.nP} sin peso</small>`:''}</td><td class="n">${c.prom!=null?num(c.prom,1):'—'}</td><td class="n">${num(c.kg,0)}</td><td class="n">${c.precio?pesos$(c.precio):'—'}</td><td class="n">${c.pkg?pesos$(c.pkg):'—'}</td></tr>`;}).join('')}
  </tbody></table>${(()=>{ const c=ventaCalc(l); return c.nProp?`<div class="alert a">${c.nProp} animal${c.nProp>1?'es':''} a nombre de propietario (utilidades): ${[...new Set(l.filter(propietario).map(propietario))].map(esc).join(', ')}. Utilidad 50%: <b>${c.util?pesos$(c.util):'ingrese los precios'}</b>.</div>`:''; })()}<p class="hint tlnote">$/kg = precio de los animales con peso ÷ sus kilos. Los animales sin peso no entran en promedios ni en $/kg.</p>`;
}
async function cargarJsPDF(){
  if(window.jspdf&&window.jspdf.jsPDF.API.autoTable) return;
  for(const src of ['vendor/jspdf.umd.min.js','vendor/jspdf.plugin.autotable.min.js'])
    await new Promise((ok,no)=>{ const s=document.createElement('script'); s.src=src; s.onload=ok; s.onerror=()=>no(new Error(src)); document.head.appendChild(s); });
}
async function pdfVenta(){
  const l=ventaLista(), hf=V.sexo!=='M'?fincaHembras():[];
  if(!l.length&&!hf.length) return alertBox('Sin animales','No hay animales para venta ni hembras para finca con este filtro.');
  try{ await cargarJsPDF(); }catch(e){ return alertBox('No se pudo crear el PDF','Abra la app una vez con internet para que descargue el generador de PDF.'); }
  const {jsPDF}=window.jspdf, doc=new jsPDF({unit:'mm',format:'letter'}), W=doc.internal.pageSize.getWidth();
  const filtro=[V.sexo==='H'?'Hembras':V.sexo==='M'?'Machos':'Hembras y machos', INF.lote?'Lote '+INF.lote:'Todos los lotes'].join(' · ');
  doc.setFont('helvetica','bold'); doc.setFontSize(16); doc.text(l.length?(hf.length?'Destete: venta y hembras para finca':'Animales para venta'):'Hembras que quedan en finca',14,18);
  doc.setFont('helvetica','normal'); doc.setFontSize(10.5); doc.text(`${meta.finca} · ${fmtD(today())} · ${filtro}`,14,25);
  let y=31;
  const grupos=gruposVenta(l);
  const hayProp=l.some(propietario);
  const fila=(c,i)=>{ const r=[i+1,c.id,tipoVenta(c),num(edadDest(c),1),madreV(c)||'—',pesoV(c)?num(pesoV(c),1):'—',precioDe(c)?pesos$(precioDe(c)):'—',precioDe(c)&&pesoV(c)?pesos$(precioDe(c)/pesoV(c)):'—'];
    if(hayProp){ r.splice(2,0,propietario(c)||''); r.push(propietario(c)?(precioDe(c)?pesos$(utilDe(c)):'50%'):''); } return r; };
  const HEAD=hayProp?['#','Número','Nombre','Sexo','Edad (m)','Madre','Peso (kg)','Precio','$/kg','Utilidad 50%']:['#','Número','Sexo','Edad (m)','Madre','Peso (kg)','Precio','$/kg'];
  const NUMC=hayProp?[0,4,6,7,8,9]:[0,3,5,6,7];
  const AMB=[255,233,194];
  for(const [t,x] of grupos){
    const c=ventaCalc(x.sort((a,b)=>a.id.localeCompare(b.id,'es',{numeric:true})));
    doc.setFont('helvetica','bold'); doc.setFontSize(12.5); doc.text(`${t} (${c.n})`,14,y); y+=2;
    const foot=['','Promedio / total','',c.edad!=null?num(c.edad,1):'','',`${c.prom!=null?num(c.prom,1):'—'} prom. · ${num(c.kg,0)} total`,c.precio?pesos$(c.precio):'—',c.pkg?pesos$(c.pkg):'—'];
    if(hayProp){ foot.splice(2,0,''); foot.push(c.util?pesos$(c.util):''); }
    doc.autoTable({startY:y,head:[HEAD],body:x.map(fila),foot:[foot],
      theme:'grid',styles:{fontSize:hayProp?8:9,cellPadding:1.5},headStyles:{fillColor:[23,71,45]},footStyles:{fillColor:[221,239,224],textColor:[23,35,27],fontStyle:'bold'},
      columnStyles:Object.fromEntries(NUMC.map(k=>[k,k===0?{halign:'right',cellWidth:8}:{halign:'right'}])),margin:{left:14,right:14},showFoot:'lastPage',
      didParseCell:d=>{ if(d.section!=='body'&&NUMC.includes(d.column.index)) d.cell.styles.halign='right';
        if(d.section==='body'&&propietario(x[d.row.index])){ d.cell.styles.fillColor=AMB; if(d.column.index===2||d.column.index===9) d.cell.styles.fontStyle='bold'; } }});
    y=doc.lastAutoTable.finalY+9;
  }
  if(grupos.length>1){
    const c=ventaCalc(l); if(y>240){ doc.addPage(); y=20; }
    doc.setFont('helvetica','bold'); doc.setFontSize(12.5); doc.text('Resumen',14,y); y+=2;
    const ex=k=>hayProp?[k.util?pesos$(k.util):'—']:[];
    doc.autoTable({startY:y,head:[['','Animales','Peso prom. (kg)','Kg total','Precio total','$/kg',...(hayProp?['Utilidad 50%']:[])]],
      body:[...grupos.map(([t,x])=>{const k=ventaCalc(x);return [t,k.n,k.prom!=null?num(k.prom,1):'—',num(k.kg,0),k.precio?pesos$(k.precio):'—',k.pkg?pesos$(k.pkg):'—',...ex(k)];}),['Total',c.n,c.prom!=null?num(c.prom,1):'—',num(c.kg,0),c.precio?pesos$(c.precio):'—',c.pkg?pesos$(c.pkg):'—',...ex(c)]],
      theme:'grid',styles:{fontSize:10,cellPadding:2},headStyles:{fillColor:[23,71,45]},columnStyles:{1:{halign:'right'},2:{halign:'right'},3:{halign:'right'},4:{halign:'right'},5:{halign:'right'},6:{halign:'right'}},margin:{left:14,right:14},
      didParseCell:d=>{ if(d.section==='head'&&d.column.index>0) d.cell.styles.halign='right'; if(d.section==='body'&&d.row.index===grupos.length){ d.cell.styles.fontStyle='bold'; d.cell.styles.fillColor=[221,239,224]; } }});
    y=doc.lastAutoTable.finalY+8;
  }
  if(hayProp){
    const P={}; for(const c of l.filter(propietario)){ const p=propietario(c); (P[p]=P[p]||{n:0,v:0,u:0}); P[p].n++; P[p].v+=precioDe(c); P[p].u+=utilDe(c); }
    if(y>235){ doc.addPage(); y=20; }
    doc.setFont('helvetica','bold'); doc.setFontSize(12.5); doc.setTextColor(0); doc.text('Utilidades por propietario',14,y); y+=2;
    const tot=Object.values(P).reduce((s,p)=>({n:s.n+p.n,v:s.v+p.v,u:s.u+p.u}),{n:0,v:0,u:0});
    doc.autoTable({startY:y,head:[['Propietario (Nombre)','Animales','Valor venta','Utilidad 50%']],
      body:[...Object.entries(P).sort((a,b)=>a[0].localeCompare(b[0],'es')).map(([p,k])=>[p,k.n,k.v?pesos$(k.v):'—',k.u?pesos$(k.u):'—']),['Total',tot.n,tot.v?pesos$(tot.v):'—',tot.u?pesos$(tot.u):'—']],
      theme:'grid',styles:{fontSize:10,cellPadding:2},headStyles:{fillColor:[138,75,0]},columnStyles:{1:{halign:'right'},2:{halign:'right'},3:{halign:'right'}},margin:{left:14,right:14},
      didParseCell:d=>{ if(d.section==='head'&&d.column.index>0) d.cell.styles.halign='right'; if(d.section==='body'){ d.cell.styles.fillColor=d.row.index===Object.keys(P).length?[221,239,224]:AMB; if(d.row.index===Object.keys(P).length) d.cell.styles.fontStyle='bold'; } }});
    y=doc.lastAutoTable.finalY+8;
  }
  doc.setFont('helvetica','normal'); doc.setFontSize(8.5); doc.setTextColor(90);
  const sinP=l.filter(c=>!(pesoV(c)>0)).length;
  if(l.length) doc.text(doc.splitTextToSize(`Precio por animal: ${V.pH?'hembra '+pesos$(V.pH):''}${V.pH&&V.pM?' · ':''}${V.pM?'macho '+pesos$(V.pM):''}${V.pT?' · torete '+pesos$(V.pT):''}${!V.pH&&!V.pM&&!V.pT?'no ingresado':''}. Toretes: machos con "torete" en la observación.${hayProp?' Filas resaltadas: animales a nombre de un propietario (columna Nombre de SG; si la cría no tiene, el de la madre); utilidad = 50% del precio.':''} $/kg = precio de los animales con peso ÷ sus kilos.${sinP?` ${sinP} animales sin peso al destete no entran en promedios ni en $/kg.`:''} Edad en meses al momento del destete${l.some(esHuerfano)?'; huérfanos: peso y edad del pesaje':''}. Generado con Corral ${VERSION}.`,W-28),14,Math.min(y,270));
  if(hf.length){
    const x=hf.sort((a,b)=>a.id.localeCompare(b.id,'es',{numeric:true})), cp=x.filter(c=>c.w.dest.peso>0), kg=cp.reduce((s,c)=>s+c.w.dest.peso,0);
    const ed=x.reduce((s,c)=>s+edadDest(c),0)/x.length;
    if(l.length){ doc.addPage(); y=20; }
    doc.setFont('helvetica','bold'); doc.setFontSize(12.5); doc.setTextColor(0); doc.text(`Hembras que quedan en finca (${x.length})`,14,y); y+=2;
    doc.autoTable({startY:y,head:[['#','Número','Nombre','Número nuevo','Edad (m)','Madre','Peso (kg)']],
      body:x.map((c,i)=>[i+1,c.id,propietario(c)||'',c.w.dest.nuevo||'—',num(edadDest(c),1),c.w.dest.madre||'—',c.w.dest.peso?num(c.w.dest.peso,1):'—']),
      foot:[['','Promedio / total','','',num(ed,1),'',`${cp.length?num(kg/cp.length,1):'—'} prom. · ${num(kg,0)} total`]],
      theme:'grid',styles:{fontSize:9,cellPadding:1.6},headStyles:{fillColor:[44,122,75]},footStyles:{fillColor:[221,239,224],textColor:[23,35,27],fontStyle:'bold'},
      columnStyles:{0:{halign:'right',cellWidth:9},4:{halign:'right'},6:{halign:'right'}},margin:{left:14,right:14},showFoot:'lastPage',
      didParseCell:d=>{ if(d.section!=='body'&&[0,4,6].includes(d.column.index)) d.cell.styles.halign='right'; if(d.section==='body'&&propietario(x[d.row.index])) d.cell.styles.fontStyle='bold'; },
      didDrawCell:d=>{ if(d.section!=='body'||!propietario(x[d.row.index])) return; const t=d.cell.text.join(' '); if(!t) return;
        const w=doc.getTextWidth(t), p=d.cell.padding('left'), yy=d.cell.y+d.cell.height-1.3, x0=d.cell.styles.halign==='right'?d.cell.x+d.cell.width-p-w:d.cell.x+p;
        doc.setDrawColor(138,75,0); doc.setLineWidth(0.35); doc.line(x0,yy,x0+w,yy); }});
    y=doc.lastAutoTable.finalY+8;
    const np=x.filter(propietario).length;
    if(np){ doc.setFont('helvetica','normal'); doc.setFontSize(8.5); doc.setTextColor(138,75,0); doc.text(`Subrayada${np>1?'s':''}: ${np} hembra${np>1?'s':''} a nombre de un propietario (${[...new Set(x.filter(propietario).map(propietario))].join(', ')}). Negociar la compra con el propietario.`,14,Math.min(y,270)); y+=5; }
    if(x.length-cp.length){ doc.setFont('helvetica','normal'); doc.setFontSize(8.5); doc.setTextColor(90); doc.text(`${x.length-cp.length} hembras sin peso al destete no entran en el promedio.`,14,Math.min(y,270)); y+=6; }
  }
  if(!l.length){ doc.setFont('helvetica','normal'); doc.setFontSize(8.5); doc.setTextColor(90); doc.text(`Edad en meses al momento del destete. Generado con Corral ${VERSION}.`,14,Math.min(y,270)); }
  const name=`${l.length?'Venta':'Finca_hembras'}_${(meta.finca||'finca').replace(/[^\w-]+/g,'_')}_${V.sexo==='H'?'hembras_':V.sexo==='M'?'machos_':''}${today()}.pdf`;
  const blob=doc.output('blob'), file=new File([blob],name,{type:'application/pdf'});
  if(navigator.canShare&&navigator.canShare({files:[file]})){ try{ await navigator.share({files:[file],title:name}); return; }catch(e){ if(e.name==='AbortError') return; } }
  const url=URL.createObjectURL(blob), a=document.createElement('a'); a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000); toast('PDF guardado en Descargas: '+name);
}
function renderNavLock(){ document.querySelectorAll('#nav button').forEach(b=>{ if(b.dataset.tab!=='file') b.style.opacity=.35; }); }

const AYUDA={inv:'Número o chapeta del animal',palp:'Número o chapeta de la vaca',peso:'Número o chapeta del animal',dest:'Número de la vaca o de la cría'};
/* ---- lote de trabajo (Inventario, Palpar, Pesar): avisa si el animal no es de ese lote ---- */
const TRAB_TABS = ['inv','palp','peso'];
const loteTrab = () => meta && meta.loteTrab || '';
const fueraDeLote = a => { const L=loteTrab(); return !!L && TRAB_TABS.includes(tab) && a.lote!==L && loteNow(a)!==L; };
function selLoteTrab(){
  if(!TRAB_TABS.includes(tab)) return '';
  const lotes=[...new Set(order.map(i=>animals.get(i).lote).filter(Boolean))].sort((x,y)=>x.localeCompare(y,'es'));
  const L=loteTrab(), n=L?order.filter(i=>animals.get(i).lote===L).length:0;
  return `<div class="ltrab ${L?'set':''}"><label for="lTrab">Lote que se trabaja</label><select id="lTrab" data-ltrab="1"><option value="">Sin lote (no avisar)</option>${lotes.map(l=>`<option ${l===L?'selected':''}>${esc(l)}</option>`).join('')}</select>${L?`<small>${n} animales en el Excel. Avisa si pasa uno de otro lote.</small>`:''}</div>`;
}
function alertaLote(a){
  if(!fueraDeLote(a)) return '';
  return `<div class="alert r big"><b>⚠ NO ES DEL LOTE ${esc(loteTrab())}</b><br>Este animal está en <b>${esc(loteNow(a))}</b>${a.lote!==loteNow(a)?` (en el Excel venía de ${esc(a.lote)})`:''}. Revise el número antes de guardar.</div>`;
}
function viewSearch(){
  const f=F[tab]; const mode=f.abc?'':'readonly inputmode="none"';
  return `<div class="pane pl">${selLoteTrab()}<div class="searchbox"><input id="q" ${mode} autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="${AYUDA[tab]}" value="${esc(f.q||'')}"></div>
  <div class="keys">${[1,2,3,4,5,6,7,8,9].map(n=>`<button data-k="${n}">${n}</button>`).join('')}
    <button data-k="-">-</button><button data-k="0">0</button><button class="k2" data-k="del" aria-label="Borrar">⌫</button>
    <button class="k2" data-k="abc">${f.abc?'123':'ABC'}</button><button class="go" data-k="ok">Buscar</button></div></div>
  <div class="pane pr"><div class="results" id="res"></div>${INF_TXT[tab]?`<button class="infbtn" data-a="informe">📊 ${INF_TXT[tab]}</button>`:''}${tab==='dest'?pendDestHTML():''}${tab==='inv'?progHTML()+`<button class="tlbtn" data-a="tlotes">Inventario por lote y estado</button><div class="tlwrap">${tablaLotesHTML()}</div>`:''}</div>`;
}

/* ---------- reloj de progreso del inventario ---------- */
const P_LBL = {lote:'Lote',ea:'Categoría',sexo:'Sexo',repro:'Estado reprod.'};
function progBase(){
  return order.map(i=>animals.get(i)).filter(a=>
    (!P.lote||a.lote===P.lote)&&(!P.ea||a.ea===P.ea)&&(!P.sexo||a.sexo===P.sexo)&&(!P.repro||(a.estado||'Sin dato')===P.repro));
}
function ringSVG(ok,tot){
  const C=2*Math.PI*50, pct=tot?ok/tot:0, len=Math.max(0,Math.min(C,pct*C));
  return `<svg class="ring" viewBox="0 0 120 120" role="img" aria-label="${Math.round(pct*100)}% inventariado"><circle class="bg" cx="60" cy="60" r="50"/>
  <circle class="fg" cx="60" cy="60" r="50" stroke-dasharray="${len} ${C}" stroke-linecap="${len>0&&len<C?'round':'butt'}" transform="rotate(-90 60 60)"/>
  <text x="60" y="60" text-anchor="middle" dominant-baseline="central">${Math.round(pct*100)}%</text></svg>`;
}
function filtSelects(){
  const opt=(v,t,c)=>`<option value="${esc(v)}" ${c===v?'selected':''}>${esc(t)}</option>`;
  const all=order.map(i=>animals.get(i));
  const lotes=[...new Set(all.map(a=>a.lote).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
  const eas=[...new Set(all.map(a=>a.ea).filter(Boolean))].sort();
  const rep=[...new Set(all.map(a=>a.estado||'Sin dato'))].sort();
  const sel=(k,html)=>`<select data-p="${k}" class="${P[k]?'set':''}" aria-label="${P_LBL[k]}">${html}</select>`;
  return sel('lote',opt('','Lote: todos',P.lote)+lotes.map(l=>opt(l,l,P.lote)).join(''))+
    sel('ea',opt('','Categoría: todas',P.ea)+eas.map(e=>opt(e,`${e} ${EA_TXT[e]||''}`,P.ea)).join(''))+
    sel('sexo',opt('','Sexo: todos',P.sexo)+opt('H','Hembras',P.sexo)+opt('M','Machos',P.sexo))+
    sel('repro',opt('','Reprod.: todos',P.repro)+rep.map(r=>opt(r,r,P.repro)).join(''));
}
function filtroTxt(){ const t=Object.keys(P).filter(k=>P[k]).map(k=>k==='sexo'?(P.sexo==='H'?'Hembras':'Machos'):P[k]); return t.length?t.join(' · '):'Todos los animales'; }
function progHTML(){
  const b=progBase(), ok=b.filter(a=>a.w.inv).length, f=b.length-ok;
  return `<div class="prog full"><button class="ringbtn" data-a="prog">${ringSVG(ok,b.length)}<div class="ptxt"><b>${ok} de ${b.length} inventariados</b>
  <small><span class="ok">${ok} pasaron</span> · <span class="no">${f} faltan</span></small><small>${esc(filtroTxt())}</small></div><span class="pgo">${f?'Ver faltan':'Ver lista'}</span></button>
  <div class="pfilt">${filtSelects()}</div></div>`;
}
/* ---- tabla de inventario por lote x estado animal (EA) ---- */
const EA_ORD = ['VP','VS','NV','HL','CH','CM','ML','TR'];
function tablaLotes(modo){
  const t={}, eas=new Set(), ini={};
  for(const id of order){ const a=animals.get(id);
    const l=modo==='inicial'?a.lote:loteNow(a), e=modo==='inicial'?a.ea:eaNow(a);
    eas.add(e); (t[l]=t[l]||{})[e]=(t[l][e]||0)+1;
    ini[a.lote]=(ini[a.lote]||0)+1;
  }
  const cols=[...eas].sort((x,y)=>(EA_ORD.indexOf(x)+1||99)-(EA_ORD.indexOf(y)+1||99)||x.localeCompare(y));
  const lotes=Object.keys(t).sort((x,y)=>x.localeCompare(y,'es'));
  return {t,cols,lotes,ini};
}
function tablaLotesHTML(){
  const {t,cols,lotes,ini}=tablaLotes(TL), base=TL==='actual'?tablaLotes('inicial').t:null;
  const tot=l=>cols.reduce((s,c)=>s+(t[l][c]||0),0);
  const colTot=c=>lotes.reduce((s,l)=>s+(t[l][c]||0),0);
  const celda=(l,c)=>{ const v=t[l][c]||0, b=base?((base[l]||{})[c]||0):v;
    return `<td class="${v!==b?'chg':''} ${v?'':'z'}" ${v?`data-tlea="${esc(c)}"`:''}>${v||'·'}</td>`; };
  const dif=l=>{ if(!base) return ''; const d=tot(l)-(ini[l]||0); return d?`<small class="${d>0?'up':'dn'}">${d>0?'+':'−'}${Math.abs(d)}</small>`:''; };
  const N=order.length;
  return `<div class="tlhead"><b>Inventario por lote</b><div class="seg sm"><button data-tl="inicial" class="${TL==='inicial'?'on':''}">Inicial</button><button data-tl="actual" class="${TL==='actual'?'on':''}">Actual</button></div></div>
  <p class="hint tlnote">${TL==='inicial'?'Como se cargó el Excel, antes de cualquier cambio.':'Con los movimientos, entores y destetes registrados. En azul lo que cambió; ± frente al inicial.'}</p>
  <div class="tlscroll"><table class="tlot"><thead><tr><th class="lt">Lote</th>${cols.map(c=>`<th title="${esc(EA_TXT[c]||c)}">${esc(c)}</th>`).join('')}<th class="tt">Total</th></tr></thead>
  <tbody>${lotes.map(l=>`<tr data-tlot="${esc(l)}"><td class="lt">${esc(l)} <i class="go">›</i></td>${cols.map(c=>celda(l,c)).join('')}<td class="tt">${tot(l)}${dif(l)}</td></tr>`).join('')}</tbody>
  <tfoot><tr><td class="lt">Total</td>${cols.map(c=>`<td>${colTot(c)}</td>`).join('')}<td class="tt">${N}</td></tr></tfoot></table></div>
  <p class="hint tlnote"><b>Toque un lote para ver la lista de sus animales</b> (o un número para ver solo esa categoría). ${cols.map(c=>`${c}: ${EA_TXT[c]||c}`).join(' · ')}</p>`;
}
/* ---- lista de animales de un lote (según la tabla Inicial o Actual) ---- */
let LT = {lote:'', ea:'', back:false};
function abrirLote(){
  const ini=TL==='inicial', todos=order.map(i=>animals.get(i)).filter(a=>(ini?a.lote:loteNow(a))===LT.lote);
  const eaDe=a=>ini?a.ea:eaNow(a);
  const cnt={}; for(const a of todos) cnt[eaDe(a)]=(cnt[eaDe(a)]||0)+1;
  const eas=Object.keys(cnt).sort((x,y)=>(EA_ORD.indexOf(x)+1||99)-(EA_ORD.indexOf(y)+1||99));
  const list=todos.filter(a=>!LT.ea||eaDe(a)===LT.ea).sort((x,y)=>(EA_ORD.indexOf(eaDe(x))+1||99)-(EA_ORD.indexOf(eaDe(y))+1||99)||x.id.localeCompare(y.id,'es',{numeric:true}));
  const hechos=list.filter(a=>a.w.inv).length;
  const extra=a=>{ const t=[]; const e=estadoNow(a); if(e==='Preñada') t.push(`Preñada ${gestNow(a)} d`); else if(e) t.push(e);
    if(!ini&&loteNow(a)!==a.lote) t.push(`venía de ${a.lote}`); if(ini&&loteNow(a)!==a.lote) t.push(`ahora en ${loteNow(a)}`); return t; };
  const fila=a=>`<button class="res ${a.w.inv?'done':''}" data-pinv="${esc(a.id)}"><b>${esc(a.id)}</b><span>${esc(eaDe(a))} · ${esc(colorTxt(a))} · ${esc(ieTxt(a))}${extra(a).map(x=>' · '+esc(x)).join('')}${a.w.inv?' · <em class="ok">inventariado</em>':''}</span></button>`;
  modal(`<div class="chead"><div class="num" style="font-size:calc(22px*var(--k))">${esc(LT.lote)}</div><button class="close" data-a="closeM">Cerrar</button></div>
  ${LT.back?'<button class="big sec" data-a="tlotes">‹ Volver a la tabla</button>':''}
  <p class="hint" style="text-align:left;margin:0">Inventario ${ini?'inicial':'actual'} · ${list.length} animales · <span class="okt">${hechos} inventariados</span> · <span class="not">${list.length-hechos} faltan</span></p>
  <div class="chips"><button class="opt ${LT.ea?'':'on'}" data-tlf="">Todos (${todos.length})</button>${eas.map(e=>`<button class="opt ${LT.ea===e?'on':''}" data-tlf="${esc(e)}">${esc(e)} (${cnt[e]})</button>`).join('')}</div>
  <p class="hint" style="margin:0">Toque un animal para abrirlo en Inventario.</p>
  <div class="plist">${list.map(fila).join('')}</div>`);
}
function abrirTabla(){
  modal(`<div class="chead"><div class="num" style="font-size:calc(24px*var(--k))">Inventario por lote</div><button class="close" data-a="closeM">Cerrar</button></div>
  <div class="tlwrap open">${tablaLotesHTML()}</div>`);
}
function abrirProg(){
  const b=progBase(), hechos=b.filter(a=>a.w.inv), faltan=b.filter(a=>!a.w.inv);
  const lista=pSeg==='faltan'?faltan:hechos;
  const fila=a=>`<button class="res ${a.w.inv?'done':''}" data-pinv="${esc(a.id)}"><b>${esc(a.id)}</b><span>${esc(a.ea)} · ${esc(colorTxt(a))} · ${esc(ieTxt(a))} · ${esc(a.lote)}</span></button>`;
  const m=modal(`<div class="chead"><div class="num">Inventario</div><button class="close" data-a="closeM">Cerrar</button></div>
  <div class="prog pbig"><div class="ringbtn">${ringSVG(hechos.length,b.length)}<div class="ptxt"><b>${hechos.length} de ${b.length}</b><small><span class="ok">${hechos.length} pasaron</span> · <span class="no">${faltan.length} faltan</span></small><small>${esc(filtroTxt())}</small></div></div>
  <div class="pfilt">${filtSelects()}</div></div>
  <div class="seg"><button data-pseg="faltan" class="${pSeg==='faltan'?'on':''}">Faltan (${faltan.length})</button><button data-pseg="hechos" class="${pSeg==='hechos'?'on':''}">Ya pasaron (${hechos.length})</button></div>
  <p class="hint">${lista.length?'Toque un animal para abrirlo en Inventario.':pSeg==='faltan'?'No falta ningún animal con este filtro.':'Aún no ha pasado ningún animal con este filtro.'}</p>
  <div class="plist">${lista.map(fila).join('')}</div>`);
  progOpen=true;
  return m;
}
function pintarResultados(){
  const f=F[tab], el=$('#res'); if(!el) return;
  const q=(f.q||'').trim();
  $('#main').classList.toggle('buscando',!!q);   // al buscar, el reloj se oculta para dar espacio a la lista (celular y tablet vertical)
  if(!q){ el.innerHTML=''; return; }
  const {items,exact}=buscar(q);
  if(!items.length){ el.innerHTML=`<div class="alert a">El ${esc(q)} no está en el inventario. Anótelo en papel para verificarlo después.</div>`; return; }
  const many=exact>1?`<div class="alert b">Hay ${exact} coincidencias. Elija el animal correcto.</div>`:'';
  el.innerHTML=many+items.slice(0,exact>1?7:4).map((a,i)=>`<button class="res ${i<exact?'first':''}" data-pick="${esc(a.id)}"><b>${esc(a.id)}</b><span>${esc(eaNow(a))} · ${esc(colorTxt(a))} · ${esc(ieTxt(a))} · ${fueraDeLote(a)?`<em class="otro">${esc(loteNow(a))} · otro lote</em>`:esc(loteNow(a))}</span></button>`).join('');
}
function pick(id){
  const a=animals.get(id); if(!a) return;
  if(tab==='dest'){
    let mid=id; if(esCria(a)&&a.madre&&animals.has(a.madre)) mid=a.madre;
    const m=animals.get(mid), cs=esCria(m)?[m.id]:(crias.get(mid)||[]);
    /* si buscó la cría, abre esa cría; si buscó la vaca, la primera cría sin decisión */
    const cid=cs.includes(id)?id:(cs.find(i=>!animals.get(i).w.dest)||cs[0]||null);
    F.dest={id:mid, criaId:cid, inv:true};
    if(cid) cargarDest(cid);
  } else if(tab==='palp'){
    const p=a.w.palp;
    const pg=progPend(a);
    F.palp={id, inv:a.w.inv!==false, modo:p?p.res:'', dias:p&&p.res==='P'?p.dias:null, det:p?p.det:'', manual:'', obs:a.w.obs||'', mov:pg?pg.a:''};
  } else if(tab==='peso'){
    const p=a.w.peso;
    const pgp=progPend(a);
    F.peso={id, inv:a.w.inv!==false, valor:p?String(p.peso):'', entore:!!a.w.entore, loteEnt:a.w.entore?a.w.entore.lote:CFG.loteEntore, obs:a.w.obs||'', mov:pgp?pgp.a:''};
  } else F.inv={id, inv:a.w.inv!==false, obs:a.w.obs||'', mov:''};
  F[tab]._ini=snap(F[tab]);
  $('#main').scrollTop=0; renderMain();
}
/* ---- aviso de datos sin guardar ---- */
const TAB_TXT = {inv:'Inventario',palp:'Palpar',peso:'Pesar',dest:'Destete'};
function snap(f){ const o={}; for(const k of Object.keys(f).sort()) if(!['q','abc','_ini'].includes(k)) o[k]=f[k]; return JSON.stringify(o); }
function sinGuardar(){
  const f=F[tab]; if(!f||!f.id||!TAB_TXT[tab]) return false;
  if(snap(f)!==f._ini) return true;
  const a=animals.get(f.id);   // en Inventario: abrió el animal pero aún no queda inventariado
  return tab==='inv'&&a&&f.inv&&!a.w.inv;
}
const SAVE = {inv:()=>saveInv(),palp:()=>savePalp(),peso:()=>savePeso(),dest:()=>saveDest()};
/* Devuelve true si se puede salir de la pantalla actual */
function salir(){
  if(!sinGuardar()) return Promise.resolve(true);
  const t=tab, id=F[t].id;
  return new Promise(res=>{
    const m=modal(`<h2>No ha guardado</h2><p>El animal <b>${esc(id)}</b> tiene datos sin guardar en ${TAB_TXT[t]}.</p>
    <button class="big" id="gSave">Guardar ahora</button><button class="big sec" id="gBack">Volver</button><button class="big danger" id="gOut">Salir sin guardar</button>`);
    m.querySelector('#gBack').onclick=()=>{ closeModal(); res(false); };
    m.querySelector('#gOut').onclick=()=>{ closeModal(); F[t]={}; res(true); };
    m.querySelector('#gSave').onclick=async()=>{ closeModal(); await SAVE[t](); res(!F[t].id); };
  });
}
function cargarDest(cid){
  const c=animals.get(cid), d=c.w.dest, f=F.dest;
  f.criaId=cid; f.inv=c.w.inv!==false; f.dec=d?d.dec:''; f.peso=d&&d.peso?String(d.peso):''; f.dst=d?d.dst:''; f.nuevo=d?d.nuevo:'';
  const m=animals.get(f.id); f.obs=m.w.obs||''; f.mov='';
  f._ini=snap(f);
}
function kv(items){ return `<div class="kv">${items.filter(Boolean).map(([k,v,w])=>`<div class="${w?'wide':''}"><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join('')}</div>`; }
function head(a){
  const tags=[`<span class="tag">${esc(eaNow(a))} · ${esc(EA_TXT[eaNow(a)]||'')}</span>`];
  if(a.w.inv) tags.push('<span class="tag g">Inventariado</span>');
  if(a.nombre) tags.push(`<span class="tag">${esc(a.nombre)}</span>`);
  if(a.w.mov) tags.push(`<span class="tag b">Movido a ${esc(a.w.mov.a)}</span>`);
  return `<div class="chead"><div class="num">${esc(a.id)}</div><button class="close" data-a="clear">Otro animal</button></div><div class="tags">${tags.join('')}</div>${alertaLote(a)}`;
}
const comentLine = a => a.coment ? ['Comentario',a.coment,true] : null;
function comunes(a,f,opts={}){
  const lotes=meta.lotes.filter(l=>l!==loteNow(a));
  const sel=lotes.map(l=>`<option ${f.mov===l?'selected':''}>${esc(l)}</option>`).join('');
  const q=opts.noMov?[]:rapidos(a);
  const quick=q.length?`<div class="quick"><small>Mover rápido (últimos destinos)</small><div class="opts">${q.map(l=>`<button class="opt ${f.mov===l?'on':''}" data-qmov="${esc(l)}">→ ${esc(l)}</button>`).join('')}</div></div>`:'';
  return `<button class="switch ${f.inv?'on':''}" data-a="toggleInv"><span>${esc(opts.invTxt||'Inventariado')}</span><i></i></button>
  ${quick}${opts.noMov?'':`<details ${f.mov?'open':''}><summary>Mover de lote${f.mov?`: ${esc(f.mov)}`:''}</summary><div class="inner"><div class="field"><label for="fMov">Lote actual: ${esc(loteNow(a))}</label>
  <select id="fMov" data-f="mov"><option value="">Sin mover</option>${sel}<option value="__otro">Otro lote…</option></select></div></div></details>`}
  ${!opts.noMov&&!opts.fotoId&&f.mov?avisoFamilia(a,f.mov):''}
  ${fotoHTML(opts.fotoId||a.id,!!opts.fotoId)}
  <details ${f.obs?'open':''}><summary>Observación</summary><div class="inner"><div class="field"><textarea data-f="obs" aria-label="Observación" placeholder="Opcional">${esc(f.obs||'')}</textarea></div></div></details>`;
}

/* ---- inventario ---- */
function viewInv(a){
  const f=F.inv;
  return `<div class="card">${head(a)}${kv([['Color',colorTxt(a)],['I.E.',ieTxt(a)],['Lote',loteNow(a)],[a.ea==='TR'||!esCria(a)&&a.emes>=24?'Edad':'Edad',a.emes>=24?`${num(anosNow(a))} años`:`${num(mesesNow(a))} meses`],['Sexo',a.sexo==='H'?'Hembra':'Macho'],a.madre?['Madre',a.madre]:null,comentLine(a)])}</div><!--R-->
  ${comunes(a,f)}
  <div class="savebar"><button class="big" data-a="saveInv">Guardar</button></div>`;
}
async function saveInv(){
  const a=animals.get(F.inv.id), f=F.inv, w=clone(a.w), ts=stamp();
  aplicarComunes(a,w,f,ts);
  const pairs=[[a,w]], cs=moverFamilia(a,w,ts,pairs);
  await guardar(pairs, `${a.id}: ${f.inv?'inventariado':'guardado'}${conFam(cs)}`); F.inv={}; render();
}
/* Últimos destinos usados: primero los que salieron del mismo lote */
function recordarMov(de,a){ const r=(meta.recMov||[]).filter(x=>!(x.de===de&&x.a===a)); r.unshift({de,a}); meta.recMov=r.slice(0,15); }
function rapidos(a){
  const cur=loteNow(a), r=meta.recMov||[], out=[];
  for(const x of [...r.filter(x=>x.de===cur),...r]) if(x.a!==cur&&!out.includes(x.a)) out.push(x.a);
  return out.slice(0,3);
}
/* Las crías sin destetar acompañan a la madre cuando ella se mueve de lote */
const criasSinDestetar = (m,pairs=[]) => (crias.get(m.id)||[]).filter(i=>i!==m.id).map(i=>animals.get(i)).filter(c=>{
  const p=pairs.find(([x])=>x===c), w=p?p[1]:c.w; return !(w.dest&&w.dest.dec==='si'); });
function seguirMadre(m,w,ts,pairs){
  if(!w.mov||w.mov.ts!==ts||w.mov.motivo==='Destete') return [];
  const ids=[];
  for(const c of criasSinDestetar(m,pairs)){
    let p=pairs.find(([x])=>x===c); if(!p){ p=[c,clone(c.w)]; pairs.push(p); }
    const cw=p[1]; if((cw.mov?cw.mov.a:c.lote)===w.mov.a) continue;
    cw.mov={de:c.lote,a:w.mov.a,motivo:w.mov.motivo,ts,conMadre:m.id}; cw.ts=ts; ids.push(c.id);
  }
  return ids;
}
/* Si se mueve una cría sin destetar, se mueven su madre y sus hermanos sin destetar */
function madreDe(c){ return esCria(c)&&c.madre&&animals.has(c.madre)?animals.get(c.madre):null; }
function seguirCria(c,w,ts,pairs){
  if(!w.mov||w.mov.ts!==ts||w.mov.motivo==='Destete'||(w.dest&&w.dest.dec==='si')) return [];
  const m=madreDe(c); if(!m) return [];
  let p=pairs.find(([x])=>x===m); if(!p){ p=[m,clone(m.w)]; pairs.push(p); }
  const mw=p[1], ids=[];
  if((mw.mov?mw.mov.a:m.lote)!==w.mov.a){ mw.mov={de:m.lote,a:w.mov.a,motivo:w.mov.motivo,ts,conCria:c.id}; mw.ts=ts; ids.push('vaca '+m.id); }
  for(const h of criasSinDestetar(m,pairs)){ if(h===c) continue;
    let q=pairs.find(([x])=>x===h); if(!q){ q=[h,clone(h.w)]; pairs.push(q); }
    if((q[1].mov?q[1].mov.a:h.lote)!==w.mov.a){ q[1].mov={de:h.lote,a:w.mov.a,motivo:w.mov.motivo,ts,conMadre:m.id}; q[1].ts=ts; ids.push('cría '+h.id); } }
  return ids;
}
const moverFamilia = (a,w,ts,pairs) => esCria(a) ? seguirCria(a,w,ts,pairs) : seguirMadre(a,w,ts,pairs).map(i=>'cría '+i);
const conFam = ids => ids.length?' + '+ids.join(', '):'';
const conCria = ids => ids.length?` + cría${ids.length>1?'s':''} ${ids.join(', ')}`:'';
function avisoFamilia(a,dest){
  let t='';
  if(esCria(a)){ const m=madreDe(a); if(m&&!(a.w.dest&&a.w.dest.dec==='si')){ const hs=criasSinDestetar(m).filter(h=>h!==a);
    t=`La madre ${esc(m.id)}${hs.length?` y la cría ${hs.map(h=>esc(h.id)).join(', ')}`:''} también se mueve${hs.length?'n':''} a ${esc(dest)}.`; } }
  else { const cs=criasSinDestetar(a); if(cs.length) t=`La cría ${cs.map(c=>esc(c.id)).join(', ')} también se mueve a ${esc(dest)}.`; }
  return t?`<div class="alert b">${t}</div>`:'';
}
function aplicarComunes(a,w,f,ts,sinMov){
  if(f.inv!==!!w.inv||(f.inv&&!w.invTs)){ w.inv=f.inv; w.invTs=ts; }
  if(!sinMov && f.mov){ recordarMov(loteNow(a),f.mov); w.mov={de:a.lote,a:f.mov,motivo:'Movimiento',ts}; }
  const o=(f.obs||'').trim();
  if(o!==(w.obs||'')){ if(o){ w.obs=o; w.obsTs=ts; } else { delete w.obs; delete w.obsTs; } }
  w.ts=ts;
}
async function guardar(changes,msg){
  const prev=changes.map(([a])=>[a,clone(a.w)]);
  await commit(changes,1); renderTop();
  toast('Guardado ✓ '+msg, async()=>{ await commit(prev,-1); });
  recordatorio();
}

/* ---- palpación ---- */
/* Avisos de movimiento al palpar: madre destetada que va para SECADO y movimiento programado */
function alertasMov(a){
  let h='';
  if(a.w.destMadre&&a.w.mov&&a.w.mov.motivo==='Destete')
    h+=`<div class="alert r big"><b>SEPARAR → ${esc(a.w.mov.a)}</b><br>Se movió a ${esc(a.w.mov.a)} por destete de la cría ${esc(a.w.destMadre)} (${fmtTs(a.w.mov.ts)}).</div>`;
  const pg=meta.prog&&meta.prog[a.id], e=pg&&progEstado(a);
  if(pg&&e.k==='pend') h+=pg.tipo==='peso'
    ? `<div class="alert a big"><b>MOVER A ${esc(pg.a)}</b><br>Movimiento programado el ${fmtTs(pg.ts)} con último peso de ${num(pg.peso)} kg. Ya está seleccionado abajo; si con el peso de hoy no corresponde, cámbielo o quítelo antes de guardar.</div>`
    : `<div class="alert a big"><b>MOVER A ${esc(pg.a)}</b><br>Movimiento programado el ${fmtTs(pg.ts)}${pg.gest?` con ${pg.gest} días de gestación`:' (estaba vacía)'}. Ya está seleccionado abajo; si la palpación cambia el destino (vacía, descarte), cámbielo antes de guardar.</div>`;
  else if(pg) h+=`<div class="alert b">Movimiento programado a ${esc(pg.a)}: ${esc(e.t)}.</div>`;
  return h;
}
const fmtTs = ts => ts ? fmtD(ts.slice(0,10)) : '';
function viewPalp(a){
  const f=F.palp;
  if(!puedePalpar(a)) return `<div class="card">${head(a)}${kv([['Color',colorTxt(a)],['Lote',loteNow(a)]])}</div><div class="alert a">Esta categoría no se palpa.</div><button class="big sec" data-a="toInv">Ir a inventario manual</button>`;
  const pren=a.estado==='Preñada', g=gestNow(a), ya=a.w.palp;
  const items=[['Estado reprod.',estadoNow(a)],['Color',colorTxt(a)],['I.E.',ieTxt(a)],['Lote',loteNow(a)],['Edad',`${num(anosNow(a))} años`],['EA',eaNow(a)],['#P',a.np],
    estadoNow(a)==='Preñada'?['Gest.',`${g} días`]:null,['D.Ab',dabNow(a)],['UIEP',a.uiep],estadoNow(a)==='Vacía'?['Det. Ult. Tacto',detNow(a)||'Sin dato']:null,comentLine(a)];
  const bt=(k,t,c='')=>`<button class="opt ${c} ${f.modo===k?'on':''}" data-modo="${k}">${t}</button>`;
  let out=`<div class="card">${head(a)}${kv(items)}</div><!--R-->`;
  out+=alertasMov(a);
  if(ya) out+=`<div class="alert b">Ya tiene palpación registrada. Puede corregirla aquí.</div>`;
  if(pren&&gestBaseNow(a)>=CFG.gestRevisar) out+=`<div class="alert a">Revisar: registra ${gestBaseNow(a)} días de gestación.</div>`;
  out+=`<div class="opts ${pren?'c3':''}">${pren?bt('C','Confirmar preñez')+bt('P','Cambiar días')+bt('V','Vacía','bad'):bt('P','Preñada')+bt('V','Vacía','bad')}</div>`;
  if(f.modo==='C') out+=`<div class="alert g">Se confirma la preñez con ${gestBaseNow(a)} días.</div>`;
  if(f.modo==='P'){
    const m=String(f.manual||'');
    out+=`<div><h3>Días de gestación</h3><div class="opts c4">${DIAS.map(d=>`<button class="opt ${f.dias===d&&!m?'on':''}" data-dias="${d}">${d}</button>`).join('')}</div></div>
    <div class="field"><label for="fManual">Otro valor</label><input id="fManual" data-f="manual" inputmode="numeric" pattern="[0-9]*" value="${esc(m)}" placeholder="Días"></div><div id="live">${alertasGest(a,f)}</div>`;
  }
  if(f.modo==='V'){
    if(pren) out+=`<div class="alert r">Estaba preñada con ${gestBaseNow(a)} días: posible aborto.</div>`;
    out+=`<div><h3>Estado de ovarios / detalle</h3><div class="opts c3">${OVARIOS.map(o=>`<button class="opt ${f.det===o?'on':''}" data-det="${o}">${o}</button>`).join('')}</div></div>`;
  }
  out+=comunes(a,f);
  out+=`<div class="savebar"><button class="big" data-a="savePalp">${ya?'Guardar corrección':'Guardar'}</button></div>`;
  return out;
}
const diasForm = f => { const m=parseInt(f.manual,10); return Number.isFinite(m)?m:f.dias; };
function alertasGest(a,f){
  const d=diasForm(f); if(!d) return ''; const r=[];
  if(d>=CFG.gestRevisar) r.push(`Revisar: ${d} días de gestación.`);
  if(a.estado==='Vacía'&&dabNow(a)>0&&d>dabNow(a)) r.push(`Los días de gestación (${d}) superan los días abiertos (${dabNow(a)}).`);
  return r.map(t=>`<div class="alert a">${esc(t)}</div>`).join('');
}
async function savePalp(){
  const f=F.palp, a=animals.get(f.id);
  if(!f.modo) return alertBox('Falta el resultado','Seleccione un resultado de palpación.');
  const w=clone(a.w), ts=stamp(), alertas=[]; let p;
  const pren=a.estado==='Preñada';
  if(f.modo==='C') p={res:'C',dias:gestBaseNow(a),det:''};
  else if(f.modo==='P'){
    const d=diasForm(f);
    if(!d||d<1||d>400) return alertBox('Faltan los días','Seleccione o escriba los días de gestación.');
    if(d>=CFG.gestRevisar) alertas.push('Gestación para revisar');
    if(a.estado==='Vacía'&&dabNow(a)>0&&d>dabNow(a)) alertas.push('Gestación mayor que días abiertos');
    if(alertas.length&&!await confirmBox('Revise el dato',`${d} días: ${alertas.join('. ')}.`,'Guardar igual')) return;
    p={res:'P',dias:d,det:''};
  } else {
    if(!f.det) return alertBox('Falta el detalle','Seleccione el estado de ovarios o el detalle.');
    if(pren){ if(!await confirmBox('Posible aborto',`${a.id} estaba preñada con ${gestBaseNow(a)} días y ahora sale vacía.`,'Sí, quedó vacía',true)) return; alertas.push('Posible aborto'); }
    p={res:'V',dias:0,det:f.det};
  }
  w.palp={...p,prev:a.estado,prevGest:gestBaseNow(a),alerta:alertas.join('; '),lote:loteNow(a),ts};
  const pg=progPend(a);
  aplicarComunes(a,w,f,ts);
  if(pg&&w.mov&&w.mov.ts===ts&&w.mov.a===pg.a) w.mov.motivo='Programado';
  const pairs=[[a,w]], cs=moverFamilia(a,w,ts,pairs);
  await guardar(pairs,`${a.id}: ${p.res==='V'?'Vacía '+p.det:`Preñada ${p.dias} d`}${conFam(cs)}`); F.palp={}; render();
}

/* ---- pesaje ---- */
function calcPeso(a,val){
  const r={alertas:[]}; const p=parseFloat(String(val).replace(',','.')); if(!Number.isFinite(p)||p<=0) return r;
  r.peso=p;
  const [mn,mx]=rangoPeso(a);
  if(p<mn||p>mx) r.alertas.push({n:'r',t:`Peso fuera del rango (${mn} a ${mx} kg): posible error de digitación.`});
  if(a.upeso>0&&a.fupeso){
    r.dias=daysBetween(a.fupeso,today());
    if(r.dias>0){
      r.gmd=(p-a.upeso)/r.dias*1000; r.kgmes=r.gmd*30/1000;
      if(r.gmd<CFG.gmdMin||r.gmd>CFG.gmdMax) r.alertas.push({n:'r',t:`GMD de ${num(r.gmd,0)} g/día: posible error.`});
      else if(r.gmd<0) r.alertas.push({n:'a',t:`Alerta de pérdida de peso: ${num(r.gmd,0)} g/día.`});
    }
  }
  return r;
}
function livePeso(a,f){
  const c=calcPeso(a,f.valor); let h='';
  if(c.peso){
    h+=c.gmd!==undefined?`<div class="calc"><div><b>${num(c.gmd,0)}</b><small>g/día en ${c.dias} días</small></div><div><b>${num(c.kgmes)}</b><small>kg/mes</small></div></div>`:`<div class="alert b">Sin peso anterior para calcular GMD.</div>`;
    h+=c.alertas.map(x=>`<div class="alert ${x.n}">${esc(x.t)}</div>`).join('');
    if(a.ea==='HL'&&c.peso>CFG.entoreMin){
      const ls=meta.lotes.map(l=>`<option ${f.loteEnt===l?'selected':''}>${esc(l)}</option>`).join('');
      h+=`<button class="switch ${f.entore?'on':''}" data-a="toggleEntore"><span>ENTORE: pasa a toro</span><i></i></button>`;
      if(f.entore) h+=`<div class="field"><label for="fEnt">Lote destino</label><select id="fEnt" data-f="loteEnt">${ls}<option value="__otro">Otro lote…</option></select></div>`;
    }
  }
  return h;
}
function viewPeso(a){
  const f=F.peso;
  if(esCria(a)) return `<div class="card">${head(a)}${kv([['Color',colorTxt(a)],['Lote',loteNow(a)]])}</div><div class="alert b">El peso de las crías se registra como peso al destete.</div><button class="big" data-go="dest" data-id="${esc(a.id)}">Ir a Destete con ${esc(a.id)}</button>`;
  if(!PESABLES.includes(a.ea)) return `<div class="card">${head(a)}${kv([['Color',colorTxt(a)],['Lote',loteNow(a)]])}</div><div class="alert a">Solo se pesan hembras de levante (HL) y machos de levante (ML).</div><button class="big sec" data-a="toInv">Ir a inventario manual</button>`;
  return `<div class="card">${head(a)}${kv([['Color',colorTxt(a)],['Lote',loteNow(a)],['Edad',`${num(mesesNow(a))} meses`],['Fecha último peso',fmtD(a.fupeso)],['Último peso',a.upeso?`${num(a.upeso)} kg`:'—'],['GMD anterior',gmdLabel(a)],['I.E.',ieTxt(a),true],comentLine(a)])}</div><!--R-->
  ${alertasMov(a)}${a.w.peso?'<div class="alert b">Ya tiene peso registrado. Puede corregirlo aquí.</div>':''}
  <div class="field"><label for="fPeso">Peso nuevo (kg)</label><input class="huge" id="fPeso" data-f="valor" inputmode="decimal" value="${esc(f.valor)}" placeholder="kg"></div>
  <div id="live" style="display:flex;flex-direction:column;gap:10px">${livePeso(a,f)}</div>
  ${comunes(a,f,{noMov:f.entore})}
  <div class="savebar"><button class="big" data-a="savePeso">${a.w.peso?'Guardar corrección':'Guardar'}</button></div>`;
}
async function savePeso(){
  const f=F.peso, a=animals.get(f.id), c=calcPeso(a,f.valor);
  if(!c.peso) return alertBox('Falta el peso','Digite el peso del animal.');
  if(c.alertas.some(x=>x.n==='r')&&!await confirmBox('Posible error de digitación',`${f.valor} kg. ${c.alertas.map(x=>x.t).join(' ')}`,'Guardar igual',false,'Corregir')) return;
  const w=clone(a.w), ts=stamp(), ent=a.ea==='HL'&&f.entore&&c.peso>CFG.entoreMin;
  w.peso={peso:c.peso,pesoAnt:a.upeso,fechaAnt:a.fupeso,dias:c.dias??null,gmd:c.gmd??null,kgmes:c.kgmes??null,alerta:c.alertas.map(x=>x.t).join(' '),lote:loteNow(a),ts};
  if(ent){ w.entore={lote:f.loteEnt,peso:c.peso,ts}; w.mov={de:a.lote,a:f.loteEnt,motivo:'Entore',ts}; }
  else if(w.entore){ delete w.entore; if(w.mov&&w.mov.motivo==='Entore') delete w.mov; }
  const pgp=progPend(a);
  aplicarComunes(a,w,f,ts,ent);
  if(pgp&&w.mov&&w.mov.ts===ts&&w.mov.a===pgp.a) w.mov.motivo='Programado';
  await guardar([[a,w]],`${a.id}: ${num(c.peso)} kg${ent?' · ENTORE':''}`); F.peso={}; render();
}

/* ---- destete ---- */
function viewDest(a){
  const f=F.dest, list=esCria(a)?[a.id]:(crias.get(a.id)||[]);
  if(!list.length) return `<div class="card">${head(a)}${kv([['Color',colorTxt(a)],['Lote',loteNow(a)]])}</div><div class="alert a">Esta vaca no tiene cría registrada.</div><button class="big sec" data-a="toInv">Ir a inventario manual</button>`;
  const c=animals.get(f.criaId);
  const multi=list.length>1?`<div class="opts">${list.map(i=>`<button class="opt ${i===f.criaId?'on':''}" data-cria="${esc(i)}">${esc(i)}</button>`).join('')}</div>`:'';
  let h=`<div class="card">${head(a)}${esCria(a)?'':kv([['Color',colorTxt(a)],['Lote',loteNow(a)]])}</div>${multi}
  <div class="card"><h3>Cría</h3>${kv([['# de la cría',c.id],['Sexo cría',c.sexo==='H'?'Hembra':'Macho'],['Edad',`${num(mesesNow(c))} meses`],['Color',colorTxt(c)],c.az?['Chapeta','AZ '+c.az,true]:null,comentLine(c)])}</div><!--R-->
  ${c.w.dest?`<div class="alert b">Ya tiene decisión de destete registrada.${faltaDest(c).length?` <b>Falta: ${faltaDest(c).join(' y ')}.</b>`:''} Puede completarla o corregirla aquí.</div>`:''}
  <div class="opts"><button class="opt ${f.dec==='si'?'on':''}" data-dec="si">Destetar</button><button class="opt bad ${f.dec==='no'?'on':''}" data-dec="no">No destetar</button></div>`;
  if(f.dec==='si'){
    h+=`<div class="field"><label for="fDP">Peso al destete (kg) · opcional, se puede poner después</label><input class="huge" id="fDP" data-f="peso" inputmode="decimal" value="${esc(f.peso||'')}" placeholder="kg"></div><div id="live">${alertaDP(f)}</div>
    <div class="opts"><button class="opt ${f.dst==='finca'?'on':''}" data-dst="finca">Queda en finca</button><button class="opt ${f.dst==='venta'?'on':''}" data-dst="venta">Venta</button></div>`;
    if(f.dst==='finca') h+=`<div class="field"><label for="fNew">Número nuevo de la cría · opcional, se pone al herrar</label><input class="huge" id="fNew" data-f="nuevo" autocapitalize="characters" autocomplete="off" value="${esc(f.nuevo||'')}" placeholder="Número"></div><div class="alert g">La cría pasa al lote ${CFG.loteDestete} y la madre al lote ${CFG.loteSecado}.</div>`;
    if(f.dst==='venta') h+=`<div class="alert g">La cría pasa al lote ${CFG.loteVenta} y la madre al lote ${CFG.loteSecado}.</div>`;
  }
  h+=comunes(a,f,{noMov:f.dec==='si',invTxt:`Cría ${c.id} inventariada`,fotoId:c.id});
  if(!esCria(a)) h+=`<p class="hint" style="text-align:left;margin:0">La vaca ${esc(a.id)} no queda inventariada aquí: se inventaría al palparla.</p>`;
  h+=`<div class="savebar"><button class="big" data-a="saveDest">${c.w.dest?'Guardar corrección':'Guardar'}</button></div>`;
  return h;
}
/* Lo que le falta a una cría destetada: peso y, si queda en finca, número nuevo */
function faltaDest(c){ const d=c.w.dest; if(!d||d.dec!=='si') return []; const r=[]; if(!d.peso) r.push('peso al destete'); if(d.dst==='finca'&&!d.nuevo) r.push('número nuevo'); return r; }
const pendDest = k => order.map(i=>animals.get(i)).filter(c=>{ const d=c.w.dest; return d&&d.dec==='si'&&(k==='peso'?!d.peso:d.dst==='finca'&&!d.nuevo); });
function pendDestHTML(){
  const sp=pendDest('peso').length, sn=pendDest('num').length;
  if(!sp&&!sn) return '';
  return `<div class="pendd"><b>Destetes pendientes</b><div class="opts"><button class="opt" data-pd="peso" ${sp?'':'disabled'}>Sin peso: ${sp}</button><button class="opt" data-pd="num" ${sn?'':'disabled'}>Sin número nuevo: ${sn}</button></div></div>`;
}
function verPendDest(k){
  const l=pendDest(k);
  modal(`<div class="chead"><div class="num" style="font-size:calc(24px*var(--k))">${k==='peso'?'Destetes sin peso':'Sin número nuevo'}</div><button class="close" data-a="closeM">Cerrar</button></div>
  <p class="hint">${l.length} crías. Toque una para completarla.</p>
  <div class="plist">${l.map(c=>`<button class="res" data-go="dest" data-id="${esc(c.id)}"><b>${esc(c.id)}</b><span>Madre ${esc(c.w.dest.madre||'—')} · ${c.sexo==='H'?'Hembra':'Macho'} · ${esc(colorTxt(c))} · ${c.w.dest.dst==='venta'?'Venta':'Queda en finca'}${c.w.dest.peso?` · ${num(c.w.dest.peso)} kg`:''}</span></button>`).join('')}</div>`);
}
const alertaDP = f => { const p=parseFloat(String(f.peso||'').replace(',','.')); return Number.isFinite(p)&&(p<CFG.destMin||p>CFG.destMax)?`<div class="alert r">Peso fuera del rango (${CFG.destMin} a ${CFG.destMax} kg): posible error de digitación.</div>`:''; };
async function saveDest(){
  const f=F.dest, m=animals.get(f.id), c=animals.get(f.criaId);
  if(!f.dec) return alertBox('Falta la decisión','Seleccione Destetar o No destetar.');
  const ts=stamp(), wc=clone(c.w), same=m.id===c.id, wm=same?wc:clone(m.w);
  if(wc.dest&&wc.mov&&wc.mov.motivo==='Destete') delete wc.mov;
  const madreMovidaDespues=!same&&wm.destMadre===c.id&&wm.mov&&wm.mov.motivo!=='Destete';
  if(!same&&wm.mov&&wm.mov.motivo==='Destete'&&wm.destMadre===c.id) delete wm.mov;
  if(f.dec==='si'){
    const p=parseFloat(String(f.peso||'').replace(',','.'));
    if(Number.isFinite(p)&&p>0&&(p<CFG.destMin||p>CFG.destMax)){ if(!await confirmBox('Posible error de digitación',`${f.peso} kg está fuera del rango de ${CFG.destMin} a ${CFG.destMax} kg.`,'Guardar igual',false,'Corregir')) return; }
    if(!f.dst) return alertBox('Falta el destino','Seleccione Queda en finca o Venta.');
    const nuevo=(f.nuevo||'').trim().toUpperCase();
    if(f.dst==='finca'&&nuevo){
      const usado=animals.has(nuevo)&&nuevo!==c.id||order.some(i=>i!==c.id&&animals.get(i).w.dest&&animals.get(i).w.dest.nuevo===nuevo);
      if(usado&&!await confirmBox('Número repetido',`El número ${nuevo} ya existe en esta finca.`,'Guardar igual',false,'Corregir')) return;
    }
    const lc=f.dst==='venta'?CFG.loteVenta:CFG.loteDestete;
    wc.dest={dec:'si',peso:Number.isFinite(p)&&p>0?p:null,dst:f.dst,nuevo:f.dst==='finca'?nuevo:'',lote:lc,madre:same?'':m.id,ts};
    wc.mov={de:c.lote,a:lc,motivo:'Destete',ts};
    if(!same){ wm.destMadre=c.id; if(!madreMovidaDespues) wm.mov={de:m.lote,a:CFG.loteSecado,motivo:'Destete',ts}; }
  } else {
    wc.dest={dec:'no',peso:null,dst:'',nuevo:'',lote:'',madre:same?'':m.id,ts};
    if(!same) delete wm.destMadre;
  }
  if(f.inv!==!!wc.inv){ wc.inv=f.inv; wc.invTs=ts; }
  wc.ts=ts;
  aplicarComunes(m,wm,{...f,inv:!!wm.inv},ts,f.dec==='si');   // la vaca se inventaría al palparla, no en destete
  const falta=faltaDest({w:wc}), pairs=same?[[c,wc]]:[[c,wc],[m,wm]];
  await guardar(pairs,`${c.id}: ${f.dec==='si'?(f.dst==='venta'?'destete, venta':'destete, queda en finca')+(falta.length?` (falta ${falta.join(' y ')})`:''):'no se desteta'}`);
  F.dest={}; render();
}

/* ---- listado ---- */
function filtrar(){
  const q=L.q.trim();
  return order.map(i=>animals.get(i)).filter(a=>{
    if(L.sexo&&a.sexo!==L.sexo) return false;
    if(L.lote&&loteNow(a)!==L.lote) return false;
    if(L.ea&&eaNow(a)!==L.ea) return false;
    if(L.repro&&estadoNow(a)!==L.repro) return false;
    if(L.inv==='si'&&!a.w.inv) return false;
    if(L.inv==='no'&&a.w.inv) return false;
    if(L.reg==='palp'&&!a.w.palp) return false;
    if(L.reg==='pren'&&!(a.w.palp&&a.w.palp.res!=='V')) return false;
    if(L.reg==='peso'&&!a.w.peso) return false;
    if(L.reg==='entore'&&!a.w.entore) return false;
    if(L.reg==='dest'&&!(a.w.dest&&a.w.dest.dec==='si')) return false;
    if(L.reg==='mov'&&!a.w.mov) return false;
    if(L.reg==='dsp'&&!(a.w.dest&&a.w.dest.dec==='si'&&!a.w.dest.peso)) return false;
    if(L.reg==='dsn'&&!(a.w.dest&&a.w.dest.dec==='si'&&a.w.dest.dst==='finca'&&!a.w.dest.nuevo)) return false;
    if(L.reg==='prog'&&!(meta.prog&&meta.prog[a.id])) return false;
    if(L.reg==='alerta'&&!((a.w.palp&&a.w.palp.alerta)||(a.w.peso&&a.w.peso.alerta))) return false;
    if(q){ const n=norm(q); if(!(norm(a.id).startsWith(n)||(a.ie&&a.ie.slice(-5).startsWith(q))||(a.az&&stripZ(a.az)===n))) return false; }
    return true;
  });
}
function rowHTML(a){
  const w=a.w, t=[];
  if(w.inv) t.push('<span class="tag g">Inventariado</span>');
  if(w.palp) t.push(w.palp.res==='V'?`<span class="tag ${w.palp.alerta?'r':''}">Vacía ${esc(w.palp.det)}</span>`:`<span class="tag g">Preñada ${gestNow(a)} d</span>`);
  if(w.peso) t.push(`<span class="tag ${w.peso.alerta?'a':''}">${num(w.peso.peso)} kg</span>`);
  if(w.entore) t.push('<span class="tag b">Entore</span>');
  if(w.dest) t.push(w.dest.dec==='si'?`<span class="tag b">Destete ${w.dest.dst==='venta'?'venta':'finca'}${w.dest.nuevo?' · '+esc(w.dest.nuevo):''}</span>`+(faltaDest(a).length?`<span class="tag a">Falta ${faltaDest(a).join(' y ')}</span>`:''):'<span class="tag">No destetado</span>');
  if(w.destMadre) t.push(`<span class="tag b">Destetó ${esc(w.destMadre)}</span>`);
  if(w.mov) t.push(`<span class="tag b">→ ${esc(w.mov.a)}</span>`);
  const pg=meta.prog&&meta.prog[a.id]; if(pg) t.push(`<span class="tag ${progEstado(a).k==='pend'?'a':'b'}">Prog. → ${esc(pg.a)}: ${esc(progEstado(a).t)}</span>`);
  if(w.obs) t.push('<span class="tag">Obs.</span>');
  if(fotos.has(a.id)) t.push('<span class="tag">📷 Foto</span>');
  return `<button class="row ${w.inv?'done':''}" data-det="${esc(a.id)}" data-open="1"><div class="l1"><b>${esc(a.id)}</b><span>${esc(eaNow(a))} · ${esc(colorTxt(a))} · ${esc(loteNow(a))} · ${esc(estadoNow(a)||'')}</span></div>${t.length?`<div class="tags">${t.join('')}</div>`:''}</button>`;
}
function statsList(){
  const all=order.map(i=>animals.get(i)), inv=all.filter(a=>a.w.inv).length;
  return `<div class="stats"><div><b>${order.length}</b><small>Total</small></div><div><b>${inv}</b><small>Inventariados</small></div><div><b>${order.length-inv}</b><small>Faltan</small></div><div><b>${all.filter(a=>a.w.palp&&a.w.palp.res!=='V').length}</b><small>Preñadas hoy</small></div></div>`;
}
function viewList(){
  const opt=(v,t,c)=>`<option value="${esc(v)}" ${c===v?'selected':''}>${esc(t)}</option>`;
  const lotes=[...new Set(order.map(i=>loteNow(animals.get(i))))].sort();
  const eas=[...new Set(order.map(i=>eaNow(animals.get(i))))].sort();
  const seg=`<div class="seg c3"><button data-lv="mov" class="${L.vista==='mov'?'on':''}">Resumen</button><button data-lv="prog" class="${L.vista==='prog'?'on':''}">Programar movimientos</button><button data-lv="anim" class="${L.vista==='anim'?'on':''}">Animales</button></div>`;
  if(L.vista==='mov') return seg+viewMov();
  if(L.vista==='prog') return seg+viewProgramar();
  return `${seg}${statsList()}<div class="filters">
  <input data-l="q" placeholder="Buscar número o chapeta" value="${esc(L.q)}" autocomplete="off">
  <select data-l="sexo" aria-label="Sexo">${opt('','Sexo: todos',L.sexo)+opt('H','Hembras',L.sexo)+opt('M','Machos',L.sexo)}</select>
  <select data-l="lote" aria-label="Lote">${opt('','Lote: todos',L.lote)+lotes.map(l=>opt(l,l,L.lote)).join('')}</select>
  <select data-l="ea" aria-label="Estado del animal">${opt('','Estado: todos',L.ea)+eas.map(e=>opt(e,`${e} ${EA_TXT[e]||''}`,L.ea)).join('')}</select>
  <select data-l="inv" aria-label="Inventario">${opt('','Inventario: todos',L.inv)+opt('si','Inventariados',L.inv)+opt('no','Sin inventariar',L.inv)}</select>
  <select data-l="repro" aria-label="Reproductivo">${opt('','Reprod.: todos',L.repro)+opt('Preñada','Preñadas',L.repro)+opt('Vacía','Vacías',L.repro)}</select>
  <select data-l="reg" aria-label="Registros">${opt('','Registros: todos',L.reg)+opt('palp','Palpadas',L.reg)+opt('pren','Pasaron preñadas',L.reg)+opt('peso','Pesados',L.reg)+opt('entore','Entoradas',L.reg)+opt('dest','Destetados',L.reg)+opt('dsp','Destete sin peso',L.reg)+opt('dsn','Destete sin número nuevo',L.reg)+opt('prog','Movimiento programado',L.reg)+opt('mov','Movidos',L.reg)+opt('alerta','Con alerta',L.reg)}</select>
  </div><div id="listBody">${listBody()}</div>`;
}
function listBody(){ const r=filtrar(); return `<p class="hint">${r.length} animales</p><div class="list grid">${r.map(rowHTML).join('')}</div>`; }
/* ---- resumen de movimientos: lote de origen -> lote de destino ---- */
const MOTIVOS = ['Movimiento','Programado','Entore','Destete'];
function movResumen(){
  const g=new Map();
  for(const id of order){ const a=animals.get(id), m=a.w.mov; if(!m) continue;
    const k=m.de+'\u0001'+m.a;
    if(!g.has(k)) g.set(k,{de:m.de||'Sin lote',a:m.a,n:0,mot:{},ids:[]});
    const r=g.get(k); r.n++; r.mot[m.motivo]=(r.mot[m.motivo]||0)+1; r.ids.push(id);
  }
  return [...g.values()].sort((x,y)=>x.de.localeCompare(y.de,'es')||y.n-x.n||x.a.localeCompare(y.a,'es'));
}
const motTxt = r => MOTIVOS.filter(m=>r.mot[m]).map(m=>`${m==='Movimiento'?'Manual':m} ${r.mot[m]}`).join(' · ');
/* Cuántos había en cada lote al cargar el Excel y cuántos hay ahora */
function conteoLotes(){
  const ini={}, hoy={};
  for(const id of order){ const a=animals.get(id); ini[a.lote]=(ini[a.lote]||0)+1; const l=loteNow(a); hoy[l]=(hoy[l]||0)+1; }
  return {ini,hoy};
}
function viewMov(){
  movRows=movResumen(); const {ini,hoy}=conteoLotes(); const tot=movRows.reduce((s,r)=>s+r.n,0);
  if(!movRows.length) return '<p class="hint">Aún no se ha movido ningún animal de lote.</p>';
  const lotesO=new Set(movRows.map(r=>r.de)).size, lotesD=new Set(movRows.map(r=>r.a)).size;
  return `<div class="stats" style="grid-template-columns:repeat(3,1fr)"><div><b>${tot}</b><small>Animales movidos</small></div><div><b>${lotesO}</b><small>Lotes de origen</small></div><div><b>${lotesD}</b><small>Lotes de destino</small></div></div>
  <table class="mtab"><thead><tr><th>Lote origen</th><th></th><th>Lote destino</th><th class="n">Movidos</th><th class="n">Quedan en origen</th></tr></thead><tbody>
  ${movRows.map((r,i)=>`<tr data-mv="${i}"><td><b>${esc(r.de)}</b></td><td class="ar">→</td><td><b>${esc(r.a)}</b><small>${esc(motTxt(r))}</small></td><td class="n">${r.n}</td><td class="n">${hoy[r.de]||0}<small>de ${ini[r.de]||0}</small></td></tr>`).join('')}
  </tbody><tfoot><tr><td colspan="3">Total</td><td class="n">${tot}</td><td></td></tr></tfoot></table>
  <p class="hint">Toque una fila para ver los animales. Cuenta el último movimiento de cada animal, desde el lote con que se cargó el Excel. "Quedan en origen" son los animales que hay hoy en ese lote, de los que tenía al cargar.</p>`;
}
/* ---- programar movimientos por días de gestación ----
   Se guardan en meta.prog = {número: {a: lote destino, de: lote origen, gest: días al programar, ts}}.
   En Palpar la vaca muestra la alerta y trae el movimiento preseleccionado; solo se mueve al guardar. */
let G = {conInv:false, tipo:'vacas', de:'', min:'', max:'', pmin:'', pmax:'', cat:'', a:'', est:'Preñada', det:'', excl:{}};
function progEstado(a){
  const p=meta.prog&&meta.prog[a.id]; if(!p) return null;
  if(loteNow(a)===p.a) return {k:'ok',t:'movida'};
  if(p.tipo==='peso'){ if(a.w.peso&&a.w.peso.ts>=p.ts) return {k:'no',t:`pesada, quedó en ${loteNow(a)}`}; }
  else if(a.w.palp&&a.w.palp.ts>=p.ts) return {k:'no',t:`palpada, quedó en ${loteNow(a)}`};
  return {k:'pend',t:'pendiente'};
}
const progPend = a => { const p=meta.prog&&meta.prog[a.id]; return p&&progEstado(a).k==='pend'?p:null; };
const pesoUlt = a => a.w.peso ? a.w.peso.peso : (a.upeso||0);
const fPesoUlt = a => a.w.peso ? a.w.peso.ts.slice(0,10) : a.fupeso;
const esLevante = a => PESABLES.includes(eaNow(a)) && !a.w.entore;
function candLevante(){
  const mn=parseFloat(G.pmin), mx=parseFloat(G.pmax);
  return order.map(i=>animals.get(i)).filter(a=>loteNow(a)===G.de&&esLevante(a)&&(G.conInv||!a.w.inv)&&(!G.cat||eaNow(a)===G.cat)&&
    (!Number.isFinite(mn)||pesoUlt(a)>=mn)&&(!Number.isFinite(mx)||pesoUlt(a)<=mx)).sort((x,y)=>pesoUlt(y)-pesoUlt(x));
}
function candidatos(){
  if(!G.de) return [];
  if(G.tipo==='levante') return candLevante();
  const mn=parseInt(G.min,10), mx=parseInt(G.max,10);
  return order.map(i=>animals.get(i)).filter(a=>{
    if(loteNow(a)!==G.de||!puedePalpar(a)||(!G.conInv&&a.w.inv)) return false;
    const e=estadoNow(a);
    if(e==='Preñada') return G.est!=='Vacía'&&(!Number.isFinite(mn)||gestNow(a)>=mn)&&(!Number.isFinite(mx)||gestNow(a)<=mx);
    return G.est!=='Preñada'&&(!G.det||(detNow(a)||'Sin dato')===G.det);
  }).sort((x,y)=>gestNow(y)-gestNow(x)||x.id.localeCompare(y.id,'es',{numeric:true}));
}
function progListHTML(){
  if(!G.de) return '<p class="hint">Elija el lote que va a programar.</p>';
  const c=candidatos(), sel=c.filter(a=>!G.excl[a.id]);
  const lev=G.tipo==='levante', qn=lev?'animales':'vacas';
  const nInv=order.reduce((n,i)=>{ const a=animals.get(i); return n+(loteNow(a)===G.de&&a.w.inv&&(lev?esLevante(a):puedePalpar(a))?1:0); },0);
  const invTxt=nInv?`<button class="switch ${G.conInv?'on':''}" data-a="progInv"><span>Incluir los ${nInv} ya inventariados de este lote</span><i></i></button>`:'';
  if(!c.length) return `${invTxt}<p class="hint">Ningún animal de ese lote cumple el filtro${nInv&&!G.conInv?' (sin contar los ya inventariados)':''}.</p>`;
  return `${invTxt}<p class="hint">${c.length} ${qn} cumplen el filtro${nInv&&!G.conInv?`, sin los ${nInv} ya inventariados`:''} · ${sel.length} seleccionadas. Toque una para quitarla o volver a incluirla.</p>
  <div class="plist">${c.map(a=>{ const p=meta.prog&&meta.prog[a.id], on=!G.excl[a.id];
    return `<button class="res chk ${on?'':'off'}" data-gx="${esc(a.id)}"><i class="ck">${on?'✓':''}</i><b>${esc(a.id)}</b><span>${lev?`<b class="gd">${pesoUlt(a)?num(pesoUlt(a))+' kg':'sin peso'}</b> ${eaNow(a)}${fPesoUlt(a)?' · '+fmtD(fPesoUlt(a)):''}`:estadoNow(a)==='Preñada'?`<b class="gd">Preñada ${gestNow(a)} d</b>`:`<b class="vd">Vacía${detNow(a)?' '+esc(detNow(a)):''}</b>`} · ${esc(colorTxt(a))} · ${esc(ieTxt(a))}${p&&progEstado(a).k==='pend'?` · <em>ya programada → ${esc(p.a)}</em>`:''}</span></button>`; }).join('')}</div>
  <button class="big" data-a="programar" ${sel.length&&G.a?'':'disabled'}>${G.a?`Programar ${sel.length} ${qn} → ${esc(G.a)}`:'Elija el lote de destino'}</button>`;
}
function viewProgramar(){
  const opt=(v,t,c)=>`<option value="${esc(v)}" ${c===v?'selected':''}>${esc(t)}</option>`;
  const cP={}, cV={}; for(const id of order){ const a=animals.get(id); if(!puedePalpar(a)) continue; const l=loteNow(a); if(estadoNow(a)==='Preñada') cP[l]=(cP[l]||0)+1; else cV[l]=(cV[l]||0)+1; }
  const lotes=[...new Set([...Object.keys(cP),...Object.keys(cV)])].sort((x,y)=>x.localeCompare(y,'es'));
  const dets={}; for(const id of order){ const a=animals.get(id); if(G.de&&loteNow(a)===G.de&&puedePalpar(a)&&estadoNow(a)!=='Preñada'){ const d=detNow(a)||'Sin dato'; dets[d]=(dets[d]||0)+1; } }
  const dest=meta.lotes.filter(l=>l!==G.de);
  const pr=Object.entries(meta.prog||{}).map(([id,p])=>({id,p,a:animals.get(id)})).filter(x=>x.a).sort((x,y)=>x.p.a.localeCompare(y.p.a,'es')||y.p.gest-x.p.gest);
  const nPend=pr.filter(x=>progEstado(x.a).k==='pend').length;
  const tipoSeg=`<div class="seg"><button data-gtipo="vacas" class="${G.tipo!=='levante'?'on':''}">Vacas (al palpar)</button><button data-gtipo="levante" class="${G.tipo==='levante'?'on':''}">Levante (al pesar)</button></div>`;
  const tabla=`<h3 style="margin-top:calc(8px*var(--k))">Movimientos programados${pr.length?` · ${nPend} pendientes de ${pr.length}`:''}</h3>
  ${pr.length?`<table class="mtab"><thead><tr><th>Animal</th><th>Origen → destino</th><th class="n">Dato</th><th>Estado</th><th></th></tr></thead><tbody>
  ${pr.map(({id,p,a})=>{const e=progEstado(a); return `<tr><td><b>${esc(id)}</b></td><td>${esc(p.de)} → <b>${esc(p.a)}</b><small>${fmtTs(p.ts)}</small></td><td class="n">${p.tipo==='peso'?num(p.peso)+' kg':p.gest?p.gest+' d':'Vacía'}</td><td><span class="tag ${e.k==='pend'?'a':e.k==='ok'?'g':''}">${esc(e.t)}</span></td><td>${e.k==='pend'?`<button class="x" data-pcan="${esc(id)}" aria-label="Quitar">✕</button>`:''}</td></tr>`;}).join('')}
  </tbody></table>${nPend?`<button class="big sec" data-a="progCancel">Quitar los ${nPend} pendientes</button>`:''}`:'<p class="hint">Aún no hay movimientos programados.</p>'}`;
  if(G.tipo==='levante'){
    const cL={}, cats={}; for(const id of order){ const a=animals.get(id); if(!esLevante(a)) continue; cL[loteNow(a)]=(cL[loteNow(a)]||0)+1; if(loteNow(a)===G.de) cats[eaNow(a)]=(cats[eaNow(a)]||0)+1; }
    const lotesL=Object.keys(cL).sort((x,y)=>x.localeCompare(y,'es'));
    return `${tipoSeg}<div class="card progf"><h3>Programar movimientos de levante</h3>
    <p class="hint" style="text-align:left;margin:0">Filtre los animales de levante de un lote por su último peso. Cuando pasen por Pesar les aparecerá la alerta con el lote destino ya seleccionado; el movimiento solo se guarda al guardar el pesaje.</p>
    <div class="field"><label>Lote a programar</label><select data-g="de">${opt('','Elija un lote',G.de)+lotesL.map(l=>opt(l,`${l} (${cL[l]} de levante)`,G.de)).join('')}</select></div>
    ${G.de&&Object.keys(cats).length>1?`<div class="chips"><button class="opt ${G.cat?'':'on'}" data-gcat="">Todos</button>${Object.entries(cats).map(([c,n])=>`<button class="opt ${G.cat===c?'on':''}" data-gcat="${esc(c)}">${esc(c)} ${esc(EA_TXT[c]||'')} (${n})</button>`).join('')}</div>`:''}
    <div class="gr2"><div class="field"><label>Peso desde (kg)</label><input data-g="pmin" inputmode="numeric" value="${esc(G.pmin)}" placeholder="Ej. 280"></div>
    <div class="field"><label>Hasta (kg, opcional)</label><input data-g="pmax" inputmode="numeric" value="${esc(G.pmax)}" placeholder="Sin límite"></div></div>
    <div class="field"><label>Mover al lote</label><select data-g="a">${opt('','Elija el lote destino',G.a)+dest.map(l=>opt(l,l,G.a)).join('')}<option value="__otro">Otro lote…</option></select></div>
    <p class="hint" style="text-align:left;margin:0">El peso es el último registrado: el de esta jornada si ya se pesó, o el del Excel de SG con su fecha.</p>
    </div>
    <div id="progList" class="progl">${progListHTML()}</div>${tabla}`;
  }
  return `${tipoSeg}<div class="card progf"><h3>Programar movimientos</h3>
  <p class="hint" style="text-align:left;margin:0">Filtre las vacas de un lote: preñadas por días de gestación, o vacías (por ejemplo, las que van para descarte). Cuando pasen por Palpar les aparecerá la alerta con el lote destino ya seleccionado; el movimiento solo se guarda al guardar la palpación.</p>
  <div class="field"><label>Lote a programar</label><select data-g="de">${opt('','Elija un lote',G.de)+lotes.map(l=>opt(l,`${l} (${cP[l]||0} preñadas · ${cV[l]||0} vacías)`,G.de)).join('')}</select></div>
  <div class="seg c3e">${[['Preñada','Preñadas'],['Vacía','Vacías'],['','Todas']].map(([v,t])=>`<button data-gest="${v}" class="${G.est===v?'on':''}">${t}</button>`).join('')}</div>
  ${G.est!=='Vacía'?`<div class="gr2"><div class="field"><label>Gestación desde (días)</label><input data-g="min" inputmode="numeric" value="${esc(G.min)}" placeholder="Ej. 180"></div>
  <div class="field"><label>Hasta (días, opcional)</label><input data-g="max" inputmode="numeric" value="${esc(G.max)}" placeholder="Sin límite"></div></div>`:''}
  ${G.est!=='Preñada'&&G.de&&Object.keys(dets).length?`<div class="field"><label>Vacías: resultado de la última palpación</label><div class="chips"><button class="opt ${G.det?'':'on'}" data-gdet="">Todas</button>${Object.entries(dets).sort((a,b)=>b[1]-a[1]).map(([d,n])=>`<button class="opt ${G.det===d?'on':''}" data-gdet="${esc(d)}">${esc(d)} (${n})</button>`).join('')}</div></div>`:''}
  <div class="field"><label>Mover al lote</label><select data-g="a">${opt('','Elija el lote destino',G.a)+dest.map(l=>opt(l,l,G.a)).join('')}<option value="__otro">Otro lote…</option></select></div>
  </div>
  <div id="progList" class="progl">${progListHTML()}</div>${tabla}`;
}
async function programar(){
  const sel=candidatos().filter(a=>!G.excl[a.id]); if(!sel.length||!G.a) return;
  const ya=sel.filter(a=>progPend(a)&&meta.prog[a.id].a!==G.a).length;
  const lev=G.tipo==='levante';
  if(!await confirmBox('Programar movimiento',`${sel.length} ${lev?'animales':'vacas'} de ${G.de} pasarán a ${G.a} cuando se ${lev?'pesen':'palpen'}.${ya?` ${ya} ya tenían otro destino programado y se cambiará.`:''}`,'Programar')) return;
  meta.prog=meta.prog||{}; const ts=stamp();
  for(const a of sel) meta.prog[a.id]=lev?{a:G.a,de:G.de,tipo:'peso',peso:pesoUlt(a),ts}:{a:G.a,de:G.de,gest:gestNow(a),ts};
  meta.cambios=(meta.cambios||0)+1; await saveMeta();
  G.excl={}; render(); toast(`Programados ${sel.length} ${lev?'animales':'vacas'} → ${G.a}`); recordatorio();
}
async function quitarProg(ids){
  for(const id of ids) delete meta.prog[id];
  meta.cambios=(meta.cambios||0)+1; await saveMeta(); render();
}
function verMov(i){
  const r=movRows[i]; if(!r) return;
  modal(`<div class="chead"><div class="num" style="font-size:calc(24px*var(--k))">${esc(r.de)} → ${esc(r.a)}</div><button class="close" data-a="closeM">Cerrar</button></div>
  <p class="hint">${r.n} animales · ${esc(motTxt(r))}</p>
  <div class="plist">${r.ids.map(id=>{const a=animals.get(id);return `<button class="res" data-det="${esc(id)}" data-open="1"><b>${esc(id)}</b><span>${esc(eaNow(a))} · ${esc(colorTxt(a))} · ${esc(ieTxt(a))} · ${esc(a.w.mov.motivo)}</span></button>`;}).join('')}</div>`);
}
function detalle(id){
  const a=animals.get(id), w=a.w, recs=[];
  const rec=(k,t)=>recs.push(`<div class="rec"><span>${esc(t)}</span><button data-del="${k}" data-id="${esc(id)}">Borrar</button></div>`);
  if(w.inv) rec('inv','Inventariado');
  if(w.palp) rec('palp',w.palp.res==='V'?`Palpación: Vacía ${w.palp.det}`:`Palpación: Preñada ${w.palp.dias} días`);
  if(w.peso) rec('peso',`Peso: ${num(w.peso.peso)} kg`);
  if(w.entore) rec('entore',`Entore: ${w.entore.lote}`);
  if(w.dest) rec('dest',w.dest.dec==='si'?`Destete: ${w.dest.dst==='venta'?'Venta':'Queda en finca, nuevo '+w.dest.nuevo}${w.dest.peso?`, ${num(w.dest.peso)} kg`:''}`:'No destetado');
  if(w.destMadre) rec('destM',`Destetó la cría ${w.destMadre}`);
  if(w.mov&&w.mov.motivo==='Movimiento') rec('mov',`Movimiento: ${w.mov.a}`);
  if(w.obs) rec('obs',`Observación: ${w.obs}`);
  const links=[`<button class="opt" data-go="inv" data-id="${esc(id)}">Inventario</button>`];
  if(puedePalpar(a)) links.push(`<button class="opt" data-go="palp" data-id="${esc(id)}">Palpar</button>`);
  if(PESABLES.includes(a.ea)) links.push(`<button class="opt" data-go="peso" data-id="${esc(id)}">Pesar</button>`);
  if(crias.has(id)||esCria(a)) links.push(`<button class="opt" data-go="dest" data-id="${esc(id)}">Destete</button>`);
  modal(`<div class="chead"><div class="num">${esc(id)}</div><button class="close" data-a="closeM">Cerrar</button></div>${fotos.has(id)?`<button class="thumb wide" data-fver="${esc(id)}"><img data-foto="${esc(id)}" alt="Foto de ${esc(id)}"></button>`:''}
  ${kv([['EA',eaNow(a)],['Color',colorTxt(a)],['I.E.',ieTxt(a)],['Lote',loteNow(a)],['Estado reprod.',estadoNow(a)||'—'],estadoNow(a)==='Preñada'?['Gest.',`${gestNow(a)} días`]:null])}
  <h3>Registros</h3>${recs.join('')||'<p class="hint">Sin registros.</p>'}<h3>Abrir o corregir en</h3><div class="opts">${links.join('')}</div>`);
}
async function borrar(k,id){
  if(k==='destM'){ id=animals.get(id).w.destMadre; k='dest'; }
  const a=animals.get(id);
  if(!await confirmBox('Borrar registro',`Se borrará este registro de ${id}.`,'Borrar',true)) return detalle(id);
  const w=clone(a.w), ts=stamp(), ch=[[a,w]];
  if(k==='inv'){ w.inv=false; w.invTs=ts; }
  if(k==='palp') delete w.palp;
  if(k==='peso'){ delete w.peso; if(w.entore){ delete w.entore; if(w.mov?.motivo==='Entore') delete w.mov; } }
  if(k==='entore'){ delete w.entore; if(w.mov?.motivo==='Entore') delete w.mov; }
  if(k==='mov') delete w.mov;
  if(k==='obs'){ delete w.obs; delete w.obsTs; }
  if(k==='dest'){
    const m=w.dest.madre&&animals.get(w.dest.madre);
    delete w.dest; if(w.mov?.motivo==='Destete') delete w.mov;
    if(m){ const wm=clone(m.w); delete wm.destMadre; if(wm.mov?.motivo==='Destete') delete wm.mov; wm.ts=ts; ch.push([m,wm]); }
  }
  w.ts=ts; await commit(ch,1); render(); toast('Registro borrado'); detalle(id);
}

/* ---------- archivo ---------- */
function viewFile(){
  const ios=/iPhone|iPad|iPod/.test(navigator.userAgent), standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
  const inst=standalone?'':ios?`<div class="alert a">En iPhone, instale la app para proteger los datos: en Safari toque Compartir y luego "Agregar a inicio". Use siempre el ícono, no el navegador.</div>`:
    installEvt?`<button class="big sec" data-a="install">Instalar la app</button>`:'';
  if(!meta) return `<div class="empty"><h2>Cargue el inventario</h2><p>Suba el Excel del Software Ganadero o un archivo de avance descargado de esta app.</p>${inst}<button class="big" data-a="upload">Subir Excel</button><p class="hint">Versión ${VERSION}. Funciona sin internet.</p></div>`;
  const c=meta.cambios||0;
  return `<h2>${esc(meta.finca)}</h2>${inst}
  ${statsList()}
  <div class="alert ${c?'a':'g'}">${c?`${c} cambios sin descargar.`:'Todo el avance está descargado.'}</div>
  <button class="big" data-a="download">Descargar Excel</button>
  <button class="big sec" data-a="share">Enviar por WhatsApp o Drive</button>
  ${fotos.size?`<button class="big sec" data-a="dlFotos">📷 Descargar fotos (${fotos.size} · ${pesoMB([...fotos.values()].reduce((s,f)=>s+f.size,0))})</button>`:''}
  <button class="big sec" data-a="upload">Subir otro Excel</button>
  <p class="hint">${order.length} animales · Datos del Excel al ${fmtD(meta.baseDate)} <button class="lnk" data-a="cambiarFecha">Corregir fecha</button>${meta.lastExport?` · Última descarga ${fmtD(meta.lastExport.slice(0,10))} ${meta.lastExport.slice(11,16)}`:''}<br>${persisted===false?'El celular no garantiza el almacenamiento: descargue con frecuencia.<br>':''}Versión ${VERSION}</p>`;
}
const serial = iso => dayN(iso)+25569;
const cD = iso => iso?{t:'n',v:serial(iso),z:'dd/mm/yyyy'}:'';
const fecha = ts => ts?cD(ts.slice(0,10)):'';
const hora = ts => ts?ts.slice(11,16):'';
function hoja(wb,name,head,rows){
  const ws=XLSX.utils.aoa_to_sheet([head,...rows]);
  ws['!cols']=head.map(h=>({wch:Math.max(10,String(h).length+2)}));
  if(rows.length) ws['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:rows.length,c:head.length-1}})};
  XLSX.utils.book_append_sheet(wb,ws,name);
}
function construirExcel(){
  const wb=XLSX.utils.book_new(), all=order.map(i=>animals.get(i));
  hoja(wb,'Inventario',['Número','Nuevo número','Sexo','EA','EA actualizado','Color','I.E.','Lote anterior','Lote actual','Estado reprod.','Gest. hoy','Detalle tacto','Peso nuevo','Inventariado','Observación','Foto','Última modificación fecha','Última modificación hora'],
    all.map(a=>{const w=a.w;return [a.id,w.dest?.nuevo||'',a.sexo,a.ea,eaNow(a),a.color,ieTxt(a),a.lote,loteNow(a),estadoNow(a)||'',estadoNow(a)==='Preñada'?gestNow(a):'',detNow(a)||'',w.peso?.peso??w.dest?.peso??'',w.inv?'SI':'NO',w.obs||'',fotoNombre(a.id),fecha(w.ts),hora(w.ts)];}));
  const P=[],W=[],E=[],D=[],M=[],O=[];
  for(const a of all){ const w=a.w;
    if(w.palp){const p=w.palp;P.push([a.id,ieTxt(a),a.ea,loteNow(a),p.prev||'',p.prevGest||'',p.res==='V'?'Vacía':p.res==='C'?'Preñez confirmada':'Preñada',p.res==='V'?'':p.dias,p.det||'',p.alerta||'',fecha(p.ts),hora(p.ts)]);}
    if(w.peso){const p=w.peso;W.push([a.id,ieTxt(a),loteNow(a),cD(p.fechaAnt),p.pesoAnt||'',p.peso,p.dias??'',p.gmd==null?'':Math.round(p.gmd),p.kgmes==null?'':Math.round(p.kgmes*10)/10,p.alerta||'',fecha(p.ts),hora(p.ts)]);}
    if(w.entore){const p=w.entore;E.push([a.id,ieTxt(a),p.peso,a.lote,p.lote,'NV',fecha(p.ts),hora(p.ts)]);}
    if(w.dest){const d=w.dest;D.push([d.madre||'',a.id,a.sexo==='H'?'Hembra':'Macho',Math.round(mesesNow(a)*10)/10,colorTxt(a),d.dec==='si'?'SI':'NO',d.peso??'',d.dst==='venta'?'Venta':d.dst==='finca'?'Queda en finca':'',d.nuevo||'',d.lote||'',d.dec==='si'&&d.madre?(animals.get(d.madre)&&loteNow(animals.get(d.madre)))||CFG.loteSecado:'',fecha(d.ts),hora(d.ts)]);}
    if(w.mov){const m=w.mov;M.push([a.id,m.de,m.a,m.motivo,fecha(m.ts),hora(m.ts)]);}
    if(w.obs) O.push([a.id,loteNow(a),w.obs,fecha(w.obsTs),hora(w.obsTs)]);
  }
  hoja(wb,'Palpaciones',['Número','I.E.','EA','Lote','Estado anterior','Gest. anterior','Resultado','Días gestación','Detalle','Alerta','Fecha','Hora'],P);
  hoja(wb,'Pesajes',['Número','I.E.','Lote','Fecha peso anterior','Peso anterior','Peso','Días','GMD g/día','Kg/mes','Alerta','Fecha','Hora'],W);
  hoja(wb,'Entores',['Número','I.E.','Peso','Lote anterior','Lote destino','EA nuevo','Fecha','Hora'],E);
  hoja(wb,'Destetes',['Madre','Cría','Sexo cría','Edad meses','Color','Destetada','Peso destete','Destino','Número nuevo','Lote cría','Lote madre','Fecha','Hora'],D);
  hoja(wb,'Movimientos',['Número','Lote anterior','Lote nuevo','Motivo','Fecha','Hora'],M);
  const CL=conteoLotes(), RM=movResumen().map(r=>[r.de,r.a,r.mot.Movimiento||0,r.mot.Programado||0,r.mot.Entore||0,r.mot.Destete||0,r.n,CL.ini[r.de]||0,CL.hoy[r.de]||0]);
  if(RM.length) RM.push(['TOTAL','',...[2,3,4,5,6].map(c=>RM.reduce((s,r)=>s+r[c],0)),'','']);
  const PG=Object.entries(meta.prog||{}).filter(([id])=>animals.has(id)).map(([id,p])=>{const a=animals.get(id);return [id,ieTxt(a),p.de,p.tipo==='peso'?`${p.peso} kg`:p.gest?`${p.gest} d gest.`:'Vacía',p.a,fecha(p.ts),progEstado(a).t,loteNow(a)];});
  hoja(wb,'Mov. programados',['Número','I.E.','Lote origen','Dato al programar','Lote programado','Programado el','Estado','Lote actual'],PG);
  for(const [modo,nom] of [['inicial','Inv. lote inicial'],['actual','Inv. lote actual']]){
    const {t,cols,lotes}=tablaLotes(modo);
    const rows=lotes.map(l=>{ const v=cols.map(c=>t[l][c]||0); return [l,...v,v.reduce((a,b)=>a+b,0)]; });
    rows.push(['TOTAL',...cols.map((c,i)=>rows.reduce((s,r)=>s+r[i+1],0)),order.length]);
    hoja(wb,nom,['Lote',...cols,'Total'],rows);
  }
  hoja(wb,'Resumen movimientos',['Lote origen','Lote destino','Movimiento manual','Programado','Entore','Destete','Total animales','Había en origen','Quedan en origen'],RM);
  hoja(wb,'Observaciones',['Número','Lote','Observación','Fecha','Hora'],O);
  const m={...meta,order:undefined,cambios:0};
  const bk=XLSX.utils.aoa_to_sheet([['APP_CORRAL',1,order.length],['META',JSON.stringify(m)],...all.map(a=>[a.id,JSON.stringify(a)])]);
  XLSX.utils.book_append_sheet(wb,bk,BACKUP_SHEET);
  wb.Workbook={Sheets:wb.SheetNames.map(n=>({name:n,Hidden:n===BACKUP_SHEET?1:0}))};
  return wb;
}
function nombreArchivo(){
  const f=meta.finca.normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^A-Za-z0-9]+/g,'_').replace(/^_|_$/g,'');
  const d=new Date(); return `Corral_${f}_${today()}_${pad(d.getHours())}${pad(d.getMinutes())}.xlsx`;
}
function excelFile(){
  const buf=XLSX.write(construirExcel(),{type:'array',bookType:'xlsx',compression:true});
  const name=nombreArchivo();
  return {name,blob:new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})};
}
async function marcarDescargado(){ meta.cambios=0; meta.lastExport=stamp(); await saveMeta(); render(); }
async function descargar(){
  const {name,blob}=excelFile();
  const ios=/iPhone|iPad|iPod/.test(navigator.userAgent), standalone=navigator.standalone||matchMedia('(display-mode: standalone)').matches;
  if(ios&&standalone) return enviar();
  const url=URL.createObjectURL(blob), a=document.createElement('a');
  a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
  await marcarDescargado(); toast('Archivo descargado: '+name);
}
async function enviar(){
  const {name,blob}=excelFile(), file=new File([blob],name,{type:blob.type});
  if(navigator.canShare&&navigator.canShare({files:[file]})){
    try{ await navigator.share({files:[file],title:name}); await marcarDescargado(); toast('Archivo enviado'); }
    catch(e){ if(e.name!=='AbortError') toast('No se pudo enviar. Use Descargar Excel.'); }
  } else return enviarManual(name,blob);
}
/* Android y tablets no permiten compartir archivos .xlsx desde una app web:
   se guarda en Descargas y se abre WhatsApp para adjuntarlo como Documento. */
async function enviarManual(name,blob){
  const url=URL.createObjectURL(blob), a=document.createElement('a');
  a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
  await marcarDescargado();
  const txt=encodeURIComponent(`Avance Corral ${meta.finca} ${fmtD(today())}: ${name}`);
  modal(`<h2>Enviar por WhatsApp</h2>
  <div class="alert g">El archivo quedó guardado en <b>Descargas</b>:<br><b class="fname">${esc(name)}</b></div>
  <ol class="pasos"><li>Toque <b>Abrir WhatsApp</b> y elija el chat.</li><li>Toque el clip <b>📎</b> y luego <b>Documento</b>.</li><li>Elija <b>${esc(name)}</b> (aparece de primero) y envíelo.</li></ol>
  <a class="big wa" href="whatsapp://send?text=${txt}">Abrir WhatsApp</a>
  <p class="hint" style="text-align:left">Para Drive: abra la app Drive, toque <b>+</b> → <b>Subir</b> → Descargas y elija el archivo.</p>
  <button class="big sec" data-a="closeM">Listo</button>`);
}

/* ---- leer Excel ---- */
function parseDate(v){
  if(typeof v==='number'&&v>1000) return new Date(Date.UTC(1899,11,30)+Math.round(v)*864e5).toISOString().slice(0,10);
  if(v instanceof Date) return v.toISOString().slice(0,10);
  const s=String(v||'').trim(); let m=s.match(/^(\d{4})-(\d{2})-(\d{2})/); if(m) return s.slice(0,10);
  m=s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/); return m?`${m[3]}-${pad(m[2])}-${pad(m[1])}`:'';
}
const toNum = v => { const n=typeof v==='number'?v:parseFloat(String(v||'').replace(',','.')); return Number.isFinite(n)?n:0; };
const txt = v => String(v??'').trim();
function leerSG(wb){
  const ws=wb.Sheets[wb.SheetNames[0]];
  const rows=XLSX.utils.sheet_to_json(ws,{header:1,raw:true,defval:''});
  const hi=rows.findIndex(r=>r.map(txt).includes('Número')&&r.map(txt).includes('EA'));
  if(hi<0) throw new Error('El archivo no tiene las columnas esperadas (Número, EA).');
  const H=rows[hi].map(txt), col=n=>H.indexOf(n);
  const need=['Número','Sexo','EA','Color','Nomb. Lote','Estado reprod.','Gest.','U.Peso','F. Ult Peso','I.E.','# Madre','Det. Ult. Tacto','E.Mes','#P','D.Ab','UIEP','gr/día 2 U. P.'];
  const falta=need.filter(n=>col(n)<0);
  if(falta.length) throw new Error('Faltan columnas: '+falta.join(', '));
  const g=(r,n)=>col(n)<0?'':r[col(n)], list=[], seen=new Set(), dups=[]; let total=null;
  for(const r of rows.slice(hi+1)){
    const id=txt(g(r,'Número')), t=id.match(/^Total animales:\s*(\d+)/i);
    if(t){ total=+t[1]; continue; }
    if(!id||!txt(g(r,'Sexo'))) continue;
    if(seen.has(id)){ dups.push(id); continue; } seen.add(id);
    const cr=txt(g(r,'Color')), azm=cr.match(/^\(AZ\)\s*([0-9A-Za-z]+)/i);
    const ie=txt(g(r,'I.E.'));
    list.push({id,nombre:txt(g(r,'Nombre')),sexo:txt(g(r,'Sexo')),emes:toNum(g(r,'E.Mes')),fnto:parseDate(g(r,'F. Nto')),ea:txt(g(r,'EA')),
      madre:txt(g(r,'# Madre')),color:azm?'':cr,colorRaw:cr,az:azm?azm[1]:'',coment:txt(g(r,'Coment')),lote:txt(g(r,'Nomb. Lote')),np:toNum(g(r,'#P')),
      ie:ie.replace(/\.0+$/,''),gest:toNum(g(r,'Gest.')),estado:txt(g(r,'Estado reprod.')),dab:toNum(g(r,'D.Ab')),uiep:toNum(g(r,'UIEP')),
      upeso:toNum(g(r,'U.Peso')),fupeso:parseDate(g(r,'F. Ult Peso')),gmd:toNum(g(r,'gr/día 2 U. P.')),ftacto:parseDate(g(r,'F. Ult. Tacto')),dtacto:txt(g(r,'Det. Ult. Tacto')),w:{}});
  }
  if(!list.length) throw new Error('No se encontraron animales en el archivo.');
  return {list,total,dups};
}
function leerRespaldo(wb){
  const rows=XLSX.utils.sheet_to_json(wb.Sheets[BACKUP_SHEET],{header:1,raw:true,defval:''});
  if(rows[0][0]!=='APP_CORRAL'||rows[1][0]!=='META') throw new Error('El archivo de avance está dañado.');
  const m=JSON.parse(rows[1][1]), list=rows.slice(2).filter(r=>r[1]).map(r=>JSON.parse(r[1]));
  if(list.length!==rows[0][2]) throw new Error('El archivo de avance está incompleto.');
  return {m,list};
}
function lotesDe(list){ return [...new Set([...list.map(a=>a.lote).filter(Boolean),CFG.loteDestete,CFG.loteSecado,CFG.loteVenta,CFG.loteEntore])].sort((a,b)=>a.localeCompare(b,'es')); }
async function alSubir(file){
  let wb; try{ wb=XLSX.read(await file.arrayBuffer(),{type:'array'}); }catch(e){ return alertBox('No se pudo leer','El archivo no es un Excel válido.'); }
  try{
    if(wb.SheetNames.includes(BACKUP_SHEET)){
      const {m,list}=leerRespaldo(wb);
      const hechos=list.filter(a=>a.w.inv).length;
      return pasoReemplazo(`Archivo de avance de ${m.finca}: ${list.length} animales, ${hechos} inventariados.`,null,async()=>{
        await borrarTodasFotos(); await replaceAll({...m,cambios:0},list); F={inv:{},palp:{},peso:{},dest:{}}; tab='list'; render(); toast('Avance restaurado');
      });
    }
    const {list,total,dups}=leerSG(wb);
    const avisos=[]; if(total&&total!==list.length) avisos.push(`El archivo indica ${total} animales y se leyeron ${list.length}.`);
    if(dups.length) avisos.push(`Números repetidos ignorados: ${dups.slice(0,8).join(', ')}.`);
    return pasoReemplazo(`Excel con ${list.length} animales.`+(avisos.length?' '+avisos.join(' '):''),meta?.finca||'',async (finca,fecha)=>{
      await borrarTodasFotos(); await replaceAll({finca,baseDate:fecha,fileName:file.name,lotes:lotesDe(list),cambios:0,lastExport:null},list);
      F={inv:{},palp:{},peso:{},dest:{}}; tab='inv'; render(); toast('Inventario cargado'); pedirPersistencia();
    });
  }catch(e){ return alertBox('Archivo no válido',e.message); }
}
/* Fecha de los datos del Excel (DD/MM/AAAA) -> ISO, o un mensaje de error */
function leerFechaExcel(txt){
  const m=String(txt||'').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if(!m) return {err:'Escriba la fecha completa: DD/MM/AAAA.'};
  const d=+m[1], mo=+m[2], y=+m[3], dt=new Date(y,mo-1,d);
  if(dt.getFullYear()!==y||dt.getMonth()!==mo-1||dt.getDate()!==d) return {err:'Esa fecha no existe.'};
  const iso=`${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  if(iso>today()) return {err:'La fecha no puede ser posterior a hoy.'};
  return {iso, dias:daysBetween(iso,today())};
}
function campoFecha(id,val){ return `<div class="field"><label for="${id}">Fecha en que se generó el Excel en SG</label><input id="${id}" class="fecha" inputmode="numeric" maxlength="10" placeholder="DD/MM/AAAA" value="${esc(val||'')}" autocomplete="off"><small class="ferr" id="${id}E"></small></div>`; }
async function validarFecha(m,id){
  const el=m.querySelector('#'+id), r=leerFechaExcel(el.value), er=m.querySelector('#'+id+'E');
  if(r.err){ er.textContent=r.err; el.focus(); return null; }
  er.textContent='';
  if(r.dias>45&&!await new Promise(ok=>{ er.innerHTML=`Son ${r.dias} días atrás. <button class="opt" type="button">Sí, es correcta</button>`; er.querySelector('button').onclick=()=>ok(true); })) return null;
  return r.iso;
}
function cambiarFecha(){
  const m=modal(`<h2>Fecha del Excel</h2><p>Fecha en que se generó en SG el Excel de ${esc(meta.finca)}. Cambiarla recalcula días de gestación, días abiertos y edades (no cambia lo ya registrado).</p>
  ${campoFecha('cD',fmtD(meta.baseDate))}<button class="big" id="cOk">Guardar fecha</button><button class="big sec" data-a="closeM">Cancelar</button>`);
  m.querySelector('#cOk').onclick=async()=>{ const fe=await validarFecha(m,'cD'); if(!fe) return; meta.baseDate=fe; meta.cambios=(meta.cambios||0)+1; await saveMeta(); closeModal(); render(); toast('Fecha del Excel: '+fmtD(fe)); };
}
function pasoReemplazo(desc,finca,run){
  const c=meta?.cambios||0, hay=!!meta;
  const m=modal(`<h2>Cargar archivo</h2><p>${esc(desc)}</p>
  ${finca!==null?`<div class="field"><label for="mF">Nombre de la finca</label><input id="mF" value="${esc(finca)}" autocomplete="off"></div>${campoFecha('mD','')}<p class="hint" style="text-align:left;margin:0">Con esta fecha se calculan los días de gestación, días abiertos y edades. Use la fecha del Excel, no la de hoy, si se generó antes.</p>`:''}
  ${hay?`<div class="alert r">Esto borra el inventario actual de ${esc(meta.finca)}.${c?` Tiene ${c} cambios sin descargar.`:''}</div>`:''}
  ${hay?'<button class="big sec" id="mDl">Descargar avance actual primero</button>':''}
  ${hay&&fotos.size?`<div class="alert a">También se borrarán las ${fotos.size} fotos de este equipo.</div><button class="big sec" id="mFt">📷 Descargar fotos primero</button>`:''}
  <button class="big ${hay?'danger':''}" id="mGo">${hay?'Borrar y cargar':'Cargar'}</button><button class="big sec" id="mNo">Cancelar</button>`);
  if(hay) m.querySelector('#mDl').onclick=async e=>{ await descargar(); e.target.textContent='Avance descargado ✓'; };
  if(m.querySelector('#mFt')) m.querySelector('#mFt').onclick=async e=>{ await descargarFotos(); e.target.textContent='Fotos descargadas ✓'; };
  m.querySelector('#mNo').onclick=closeModal;
  m.querySelector('#mGo').onclick=async()=>{
    let f=null, fe=null;
    if(finca!==null){ f=m.querySelector('#mF').value.trim(); if(!f){ m.querySelector('#mF').focus(); return; }
      fe=await validarFecha(m,'mD'); if(!fe) return; }
    if(hay&&(meta.cambios||0)>0&&!await segundo()) return;
    closeModal(); await run(f,fe);
  };
  function segundo(){ return new Promise(res=>{ const s=document.createElement('div'); s.className='alert r';
    s.innerHTML='Aún hay cambios sin descargar y se perderán.<br><br><button class="big danger">Perder cambios y cargar</button>';
    m.querySelector('.sheet').prepend(s); s.querySelector('button').onclick=()=>res(true); m.querySelector('.sheet').scrollTop=0; }); }
}

/* ---------- eventos ---------- */
document.addEventListener('click',async e=>{
  if(!e.target.closest('#toast')) $('#toast').classList.remove('show');
  const tl=e.target.closest('[data-tlot]');
  if(tl){ const c=e.target.closest('[data-tlea]'); LT={lote:tl.dataset.tlot, ea:c?c.dataset.tlea:'', back:!!e.target.closest('#modal')}; return abrirLote(); }
  const t=e.target.closest('button,[data-a],[data-mv]'); if(!t) return;
  const d=t.dataset;
  if(d.tab){ if(!meta&&d.tab!=='file') return; if(d.tab!==tab&&!await salir()) return; tab=d.tab; $('#main').scrollTop=0; return render(); }
  if(d.k!==undefined){
    const f=F[tab];
    if(d.k==='del') f.q=(f.q||'').slice(0,-1);
    else if(d.k==='abc'){ f.abc=!f.abc; renderMain(); if(f.abc){ const q=$('#q'); q.focus(); } return; }
    else if(d.k==='ok'){ const r=buscar(f.q||''); if(r.exact===1||r.items.length===1) pick(r.items[0].id); return; }
    else f.q=(f.q||'')+d.k;
    $('#q').value=f.q; return pintarResultados();
  }
  if(d.pick) return pick(d.pick);
  if(d.pinv){ const id=d.pinv; closeModal(); if(!await salir()) return; tab='inv'; F.inv={}; render(); return pick(id); }
  if(d.pseg){ pSeg=d.pseg; return abrirProg(); }
  if(d.lv){ L.vista=d.lv; $('#main').scrollTop=0; return renderMain(); }
  if(d.mv!==undefined) return verMov(+d.mv);
  if(d.open) return detalle(d.det);
  if(d.del) { return borrar(d.del,d.id); }
  if(d.go){ closeModal(); if(!await salir()) return; tab=d.go; F[tab]={}; render(); return pick(d.id); }
  const P=F.palp;
  if(d.modo){ if(P.modo!==d.modo){ P.modo=d.modo; if(d.modo!=='V') P.det=''; if(d.modo!=='P'){P.dias=null;P.manual='';} } return renderMain(); }
  if(d.dias){ P.dias=+d.dias; P.manual=''; return renderMain(); }
  if(d.det&&!d.open){ P.det=d.det; return renderMain(); }
  if(d.dec){ F.dest.dec=d.dec; return renderMain(); }
  if(d.dst){ F.dest.dst=d.dst; return renderMain(); }
  if(d.tl){ TL=d.tl; if($('#modal .tlwrap.open')) abrirTabla(); return renderMain(); }
  if(d.fver) return verFoto(d.fver);
  if(d.fdel) return borrarFoto(d.fdel);
  if(d.tlf!==undefined){ LT.ea=d.tlf; return abrirLote(); }
  if(d.ilote!==undefined){ INF.lote=d.ilote; return abrirInforme(); }
  if(d.vsx!==undefined){ V.sexo=d.vsx; return abrirInforme(); }
  if(d.ilist) return verListaInf(d.ilist);
  if(d.gest!==undefined){ G.est=d.gest; G.excl={}; if(G.est==='Preñada') G.det=''; return renderMain(); }
  if(d.gtipo){ G.tipo=d.gtipo; G.de=''; G.a=''; G.excl={}; return renderMain(); }
  if(d.gcat!==undefined){ G.cat=d.gcat; G.excl={}; return renderMain(); }
  if(d.gdet!==undefined){ G.det=d.gdet; G.excl={}; return renderMain(); }
  if(d.pd) return verPendDest(d.pd);
  if(d.gx){ G.excl[d.gx]=!G.excl[d.gx]; $('#progList').innerHTML=progListHTML(); return; }
  if(d.pcan){ if(await confirmBox('Quitar programación',`La vaca ${d.pcan} ya no tendrá movimiento programado.`,'Quitar',true)) await quitarProg([d.pcan]); return; }
  if(d.qmov){ F[tab].mov=F[tab].mov===d.qmov?'':d.qmov; return renderMain(); }
  if(d.cria){ cargarDest(d.cria); return renderMain(); }
  switch(d.a){
    case 'foto': return pedirFoto(d.fid);
    case 'dlFotos': return descargarFotos();
    case 'goFile': if(!await salir()) return; tab='file'; return render();
    case 'clear': if(!await salir()) return; F[tab]={}; return renderMain();
    case 'toInv': { const id=F[tab].id; F[tab]={}; tab='inv'; render(); return pick(id); }
    case 'toggleInv': F[tab].inv=!F[tab].inv; return renderMain();
    case 'toggleEntore': F.peso.entore=!F.peso.entore; return renderMain();
    case 'saveInv': return saveInv();
    case 'savePalp': return savePalp();
    case 'savePeso': return savePeso();
    case 'saveDest': return saveDest();
    case 'programar': return programar();
    case 'cambiarFecha': return cambiarFecha();
    case 'progInv': G.conInv=!G.conInv; G.excl={}; $('#progList').innerHTML=progListHTML(); return;
    case 'progCancel': { const ids=Object.keys(meta.prog||{}).filter(id=>animals.has(id)&&progPend(animals.get(id)));
      if(await confirmBox('Quitar pendientes',`Se quitará la programación de ${ids.length} vacas que aún no se han palpado.`,'Quitar',true)) await quitarProg(ids); return; }
    case 'closeM': return closeModal();
    case 'prog': return abrirProg();
    case 'tlotes': return abrirTabla();
    case 'informe': INF.lote=''; return abrirInforme();
    case 'infVolver': return abrirInforme();
    case 'pdfVenta': return pdfVenta();
    case 'upload': return $('#file').click();
    case 'download': return descargar();
    case 'share': return enviar();
    case 'install': if(installEvt){ installEvt.prompt(); installEvt=null; renderMain(); } return;
  }
});
function otroLote(f,key){
  const n=(prompt('Nombre del lote nuevo')||'').trim().toUpperCase();
  if(n){ if(!meta.lotes.includes(n)){ meta.lotes.push(n); meta.lotes.sort((a,b)=>a.localeCompare(b,'es')); saveMeta(); } f[key]=n; } else if(key==='mov') f[key]='';
  renderMain();
}
document.addEventListener('input',e=>{
  const el=e.target, k=el.dataset.f;
  if(el.id==='q'){ F[tab].q=el.value.toUpperCase(); return pintarResultados(); }
  if(el.dataset.l==='q'){ L.q=el.value; $('#listBody').innerHTML=listBody(); return; }
  if(el.dataset.v){ const n=el.value.replace(/\D/g,''); V[el.dataset.v]=n; el.value=n?Number(n).toLocaleString('es-CO'):''; meta.venta={pH:V.pH,pM:V.pM,pT:V.pT}; saveMeta(); const r=$('#ventaRes'); if(r) r.innerHTML=ventaResumenHTML(); return; }
  if(el.classList.contains('fecha')){ const n=el.value.replace(/\D/g,'').slice(0,8); el.value=n.length>4?`${n.slice(0,2)}/${n.slice(2,4)}/${n.slice(4)}`:n.length>2?`${n.slice(0,2)}/${n.slice(2)}`:n; const er=document.getElementById(el.id+'E'); if(er) er.textContent=''; return; }
  if(el.dataset.g&&el.tagName==='INPUT'){ G[el.dataset.g]=el.value.replace(/\D/g,''); G.excl={}; $('#progList').innerHTML=progListHTML(); return; }
  if(!k||!F[tab]) return;
  if(el.tagName==='SELECT') return;
  F[tab][k]=el.value;
  const live=$('#live');
  if(k==='valor'&&live){ live.innerHTML=livePeso(animals.get(F.peso.id),F.peso); if(F.peso.entore&&calcPeso(animals.get(F.peso.id),F.peso.valor).peso<=CFG.entoreMin) F.peso.entore=false; }
  if(k==='manual'&&live) live.innerHTML=alertasGest(animals.get(F.palp.id),F.palp);
  if(k==='peso'&&live) live.innerHTML=alertaDP(F.dest);
});
document.addEventListener('change',e=>{
  const el=e.target;
  if(el.dataset.g&&el.tagName==='SELECT'){
    if(el.value==='__otro'){ const n=(prompt('Nombre del lote nuevo')||'').trim().toUpperCase(); if(n){ if(!meta.lotes.includes(n)){ meta.lotes.push(n); meta.lotes.sort((a,b)=>a.localeCompare(b,'es')); saveMeta(); } G.a=n; } return renderMain(); }
    G[el.dataset.g]=el.value; if(el.dataset.g==='de'){ G.excl={}; G.cat=''; if(G.a===G.de) G.a=''; } return renderMain();
  }
  if(el.dataset.ltrab){ meta.loteTrab=el.value; P.lote=el.value; saveMeta(); return renderMain(); }
  if(el.dataset.p){ P[el.dataset.p]=el.value; if(progOpen) abrirProg(); return renderMain(); }
  if(el.dataset.l&&el.dataset.l!=='q'){ L[el.dataset.l]=el.value; return renderMain(); }
  if(el.tagName==='SELECT'&&el.dataset.f){
    const k=el.dataset.f;
    if(el.value==='__otro') return otroLote(F[tab],k);
    F[tab][k]=el.value; renderMain();
  }
});
$('#file').addEventListener('change',e=>{ const f=e.target.files[0]; e.target.value=''; if(f) alSubir(f); });
window.addEventListener('beforeinstallprompt',e=>{ e.preventDefault(); installEvt=e; if(tab==='file') renderMain(); });
window.addEventListener('beforeunload',e=>{ if(meta&&((meta.cambios||0)>0||sinGuardar())){ e.preventDefault(); e.returnValue=''; } });

(async function init(){
  if('serviceWorker' in navigator){
    /* Actualización automática: busca versión nueva al abrir y al volver a la app; cuando la instala, recarga una vez */
    const tenia=!!navigator.serviceWorker.controller; let recargado=false;
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      if(!tenia||recargado) return; recargado=true;
      if(sinGuardar()){ toast('Hay una versión nueva. Guarde y vuelva a abrir la app.'); return; }
      location.reload();
    });
    navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(reg=>{
      const buscar=()=>{ if(navigator.onLine) reg.update().catch(()=>{}); };
      buscar(); document.addEventListener('visibilitychange',()=>{ if(!document.hidden) buscar(); });
    }).catch(()=>{});
  }
  try{ db=await openDB(); await loadDB(); await cargarFotos(); if(meta&&meta.venta) Object.assign(V,meta.venta); }
  catch(e){ await alertBox('Error de almacenamiento','Este navegador no permite guardar datos. Salga del modo privado o use otro navegador.'); }
  if(meta){ let ch=false; for(const l of [CFG.loteSecado,CFG.loteEntore]) if(!meta.lotes.includes(l)){ meta.lotes.push(l); ch=true; } if(ch){ meta.lotes.sort((a,b)=>a.localeCompare(b,'es')); await saveMeta(); } }
  if(meta) await pedirPersistencia();
  render();
  if(meta&&meta.cambios>0) toastBackup(meta.cambios);
})();
