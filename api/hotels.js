import { json, isAdmin } from './_lib/common.js';

const BASE='https://data.brreg.no/enhetsregisteret/api/underenheter';
const normalize=v=>String(v||'').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/ø/g,'o').replace(/æ/g,'ae').replace(/[^a-z0-9]+/g,' ').trim();
const title=v=>String(v||'').trim().replace(/\s+AS$/i,'').toLocaleLowerCase('nb-NO').replace(/(^|[\s/-])(\p{L})/gu,(_,gap,c)=>gap+c.toLocaleUpperCase('nb-NO')).replace(/\bB&b\b/g,'B&B');
const generic=new Set(['hotel','hotell','hotels','hoteller','as','og','the']);
function words(v){return normalize(v).split(/\s+/).filter(Boolean);}
function result(unit){
  const a=unit.beliggenhetsadresse||{};
  const name=title(unit.navn);
  const city=title(a.poststed||a.kommune);
  return {name,city,municipality:title(a.kommune),address:[...(a.adresse||[]),[a.postnummer,city].filter(Boolean).join(' ')].filter(Boolean).join(', '),id:unit.organisasjonsnummer};
}
async function query(filters){
  const p=new URLSearchParams({naeringskode:'55.100',size:'200',...filters});
  const r=await fetch(BASE+'?'+p,{signal:AbortSignal.timeout(7500),headers:{accept:'application/json'}});
  if(!r.ok)throw new Error('Registeroppslag feilet');
  const d=await r.json();
  return (d._embedded?.underenheter||[]).filter(u=>!u.slettedato&&!u.nedleggelsesdato&&u.beliggenhetsadresse?.landkode==='NO'&&u.naeringskode1?.kode==='55.100').map(result);
}
const cityCache=new Map();
function cityQuery(city){
  const k=city.toLocaleUpperCase('nb-NO');
  const now=Date.now(), cached=cityCache.get(k);
  if(cached&&cached.until>now)return cached.promise;
  if(cityCache.size>=64)cityCache.delete(cityCache.keys().next().value);
  const promise=Promise.allSettled([query({'beliggenhetsadresse.kommune':k}),query({'beliggenhetsadresse.poststed':k})]);
  cityCache.set(k,{until:now+5*60*1000,promise});
  promise.then(r=>{if(r.some(x=>x.status==='rejected')&&cityCache.get(k)?.promise===promise)cityCache.delete(k);});
  return promise;
}
export async function GET(request){
  const params=new URL(request.url).searchParams;
  const publicSearch=params.get('public')==='1';
  if(!publicSearch&&!isAdmin(request))return json({error:'Ikke innlogget'},{status:401});
  const raw=(params.get('q')||'').trim().slice(0,100);
  const city=(params.get('city')||'').trim().slice(0,60);
  const cityKey=normalize(city),cityWords=new Set(words(city));
  // The public form may only look up business names in a chosen city.
  if(publicSearch&&(cityKey.length<2||raw.length<2))return json({hotels:[]},{headers:{'cache-control':'no-store'}});
  const all=words(raw), tokens=all.filter(t=>!generic.has(t)&&(!cityKey||!cityWords.has(t)));
  if(!cityKey&&(raw.length<2||!tokens.length))return json({hotels:[]},{headers:{'cache-control':'no-store'}});
  const originals=raw.split(/\s+/).filter(w=>!generic.has(normalize(w))&&(!cityKey||!cityWords.has(normalize(w))));
  const first=originals[0]||raw, last=originals.at(-1)||first;
  // An entered city is a hard filter, not just a search term. Query both
  // municipality and postal town (e.g. non-municipality venue cities).
  let requests, responses;
  if(cityKey){
    responses=await cityQuery(city);
  }else{
    requests=[query({navn:first}),query({'beliggenhetsadresse.kommune':last.toLocaleUpperCase('nb-NO')})];
    if(tokens.length>1&&normalize(first)!==normalize(last))requests.push(query({navn:last}));
  }
  if(!responses)responses=await Promise.allSettled(requests);
  if(responses.every(r=>r.status==='rejected'))return json({error:'Hotellregisteret er midlertidig utilgjengelig. Du kan fortsatt skrive inn stedet selv.'},{status:503,headers:{'cache-control':'no-store'}});
  const hits=new Map();
  for(const r of responses)if(r.status==='fulfilled')for(const h of r.value){if(h.name)hits.set(h.id,h);}
  const ranked=[...hits.values()].map(h=>{
    if(cityKey&&![h.city,h.municipality].some(v=>normalize(v)===cityKey))return null;
    const hay=normalize([h.name,h.city,h.municipality,h.address].join(' '));
    const name=normalize(h.name);
    if(!tokens.every(t=>hay.includes(t)))return null;
    const score=tokens.reduce((n,t)=>n+(name.startsWith(t)?6:name.includes(t)?4:2),0)+(raw&&name.includes(normalize(raw))?8:0);
    return {h,score};
  }).filter(Boolean).sort((a,b)=>b.score-a.score||a.h.name.localeCompare(b.h.name,'nb-NO'));
  const unique=new Set(),hotels=[];
  for(const {h} of ranked){const k=normalize(h.name+' '+h.address);if(unique.has(k))continue;unique.add(k);hotels.push(h);if(hotels.length===15)break;}
  return json({hotels,source:'Brønnøysundregistrene'},{headers:{'cache-control':'no-store'}});
}
