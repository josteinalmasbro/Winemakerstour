import { createHash } from 'node:crypto';
import { get, list, put, del } from '@vercel/blob';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { isAdmin, json, readJsonBlob, writeJsonBlob } from './_lib/common.js';

const PREFIX='artist-signing/';
const DOC_PREFIX='artist-agreements/';
const ROLES=['Arrangor','Artist'];
const MAX=4*1024*1024, MAX_ARCHIVE=16*1024*1024;
const CACHE={'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-robots-tag':'noindex, nofollow'};
const response=(o,status=200)=>json(o,{status,headers:CACHE});
const error=(message,status=400)=>Object.assign(new Error(message),{status});
const digest=b=>createHash('sha256').update(b).digest('hex');
const validId=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const pathRx=/^artist-agreements\/(arne|ulf|petter|magne)\/(intensjon|kontrakt)\/([a-f0-9]{64})\/([A-Za-z0-9_-]{1,500})\.(pdf|docx)$/;
const signerNames={'arne':'Arne Hurlen','ulf':'Ulf Risnes','petter':'Petter Øien','magne':'Magne Almås'};
const normEmail=v=>typeof v==='string'?v.trim().toLowerCase():'';
const validEmail=v=>v.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
const liveKey=()=>process.env.VERCEL_ENV==='production'?process.env.DOCUSEAL_API_KEY:'';
const configured=()=>!!liveKey();
const terminal=new Set(['completed','declined','expired','cancelled']);
const pathJob=id=>PREFIX+'jobs/'+id+'.json';
const pathFinal=id=>PREFIX+'final/'+id+'.json';
const pathArchive=(id,kind)=>PREFIX+'archive/'+id+'/'+kind+'.pdf';
const putNew=(path,obj)=>put(path,JSON.stringify(obj),{access:'private',addRandomSuffix:false,allowOverwrite:false,contentType:'application/json'});
const validProviderId=id=>Number.isSafeInteger(Number(id))&&Number(id)>0;
const cleanName=v=>typeof v==='string'?v.trim().slice(0,120):'';
function parsePath(path){
 const m=typeof path==='string'&&path.match(pathRx);if(!m)return null;
 try{const stem=Buffer.from(m[4],'base64url').toString('utf8');if(!stem||Buffer.from(stem).toString('base64url')!==m[4]||stem.length>150||/[\u0000-\u001f\u007f/\\]/.test(stem))return null;return {artist:m[1],kind:m[2],hash:m[3],name:stem+'.'+m[5],ext:m[5],id:path};}catch{return null;}
}
function sameOrigin(r){const origin=r.headers.get('origin');return !origin||origin===new URL(r.url).origin||['https://winemakerstour.no','https://www.winemakerstour.no'].includes(origin);}
function link(s){
 try{const u=new URL(s?.embed_src||'https://docuseal.eu/s/'+s?.slug);if(u.protocol==='https:'&&(u.hostname==='docuseal.eu'||u.hostname.endsWith('.docuseal.eu'))&&(!u.port||u.port==='443')&&!u.username&&!u.password&&/^\/s\/[A-Za-z0-9_-]+$/.test(u.pathname))return u.origin+u.pathname;}catch{}return '';
}
function readSigners(body,id){
 if(!Array.isArray(body.signers)||body.signers.length!==2)throw error('Oppgi begge signatarene.');
 const signers=body.signers.map((s,i)=>({name:cleanName(s?.name),email:normEmail(s?.email),role:ROLES[i],external_id:'wmt-'+id+'-'+i,status:'pending'}));
 if(signers.some(s=>!s.name||/[\u0000-\u001f\u007f]/.test(s.name)||!validEmail(s.email))||signers[0].email===signers[1].email)throw error('Begge må ha navn og hver sin gyldige e-postadresse.');
 return signers;
}
async function ds(path,method='GET',payload){
 if(!configured())throw error('DocuSeal EU er ikke aktivert i dette miljøet.',503);
 let r;try{r=await fetch('https://api.docuseal.eu'+path,{method,headers:{'X-Auth-Token':liveKey(),'Accept':'application/json','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(22000)});}catch{throw error('Kunne ikke nå DocuSeal EU.',502);}
 if(!r.ok)throw Object.assign(error('DocuSeal svarte med kode '+r.status+'.',502),{providerStatus:r.status});
 return r.json();
}
async function readJob(id){
 if(!validId(id))return null;
 const j=await readJsonBlob(pathJob(id));if(!j||j.id!==id||!parsePath(j.documentId))return null;
 const f=await readJsonBlob(pathFinal(id));return f?{...j,...f}:j;
}
async function jobs(){
 const out=[];let cursor;
 do{const page=await list({prefix:PREFIX+'jobs/',cursor,limit:1000});for(const b of page.blobs){const id=b.pathname.split('/').at(-1).replace(/\.json$/,'');if(validId(id)){const j=await readJob(id);if(j)out.push(j);}}cursor=page.hasMore?page.cursor:undefined;}while(cursor);
 return out.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
}
function summary(j){
 return {id:j.id,documentId:j.documentId,artist:j.artist,kind:j.kind,name:j.name,phase:j.phase,createdAt:j.createdAt,updatedAt:j.updatedAt,expireAt:j.expireAt,completedAt:j.completedAt||null,providerId:j.providerId||null,archived:j.phase==='completed',message:j.message||'',signers:j.signers.map(s=>({name:s.name,email:s.email,role:s.role,status:s.status,completedAt:s.completedAt||null,sentAt:s.sentAt||null,link:s.link||'',lastReminder:s.lastReminder||null}))};
}
async function latest(meta){
 const docs=[];let cursor;
 do{const page=await list({prefix:DOC_PREFIX+meta.artist+'/'+meta.kind+'/',cursor,limit:1000});for(const b of page.blobs){if(parsePath(b.pathname))docs.push(b);}cursor=page.hasMore?page.cursor:undefined;}while(cursor);
 return docs.sort((a,b)=>new Date(b.uploadedAt)-new Date(a.uploadedAt))[0]?.pathname;
}
async function readSource(meta){
 const r=await get(meta.id,{access:'private',useCache:false});
 if(r?.statusCode!==200||!r.stream)throw error('Fant ikke den valgte dokumentversjonen.',404);
 const b=Buffer.from(await new Response(r.stream).arrayBuffer());
 if(b.length>MAX||b.subarray(0,5).toString()!=='%PDF-'||digest(b)!==meta.hash)throw error('Dokumentet kunne ikke kontrolleres. Last opp en ny PDF.',422);
 return b;
}
// Preserve the original pages and add a dedicated signature page, so fields cannot cover contract text.
export async function signingPdf(bytes,meta){
 let pdf;try{pdf=await PDFDocument.load(bytes,{updateMetadata:false});}catch{throw error('PDF kan ikke leses eller er passordbeskyttet.',422);}
 if(pdf.getPageCount()<1||pdf.getPageCount()>80)throw error('PDF må ha mellom 1 og 80 sider.',422);
 const w=595,h=842,p=pdf.addPage([w,h]),font=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
 const black=rgb(0.14,0.11,0.08),gold=rgb(0.57,0.45,0.25),gray=rgb(0.42,0.39,0.34);
 const t=(s,x,y,size=11,f=font,color=black)=>p.drawText(s,{x,y,size,font:f,color});
 t('WINEMAKERS TOUR AS',48,782,14,bold,gold);
 t('Elektronisk signering',48,739,25,bold);
 t('Avtale: '+signerNames[meta.artist]+' · '+(meta.kind==='intensjon'?'Intensjonsavtale':'Kontrakt'),48,701,13,bold);
 t('Signatursiden tilhører dokumentet på de foregående sidene.',48,669);
 t('Hver signatar bekrefter at vedkommende har fullmakt til å signere',48,652);
 t('på vegne av sin part. Signeringsbeviset dokumenterer signeringstidspunktet.',48,635);
 t('Dokumentets SHA-256:',48,593,9,bold,gray);
 t(meta.hash,48,579,8,font,gray);
 const fields=[];
 for(const [i,role] of ROLES.entries()){
   const top=330+i*170;
   const y=h-top-70;
   t(i===0?'For Winemakers Tour AS':'For artisten / artistens representant',48,h-top+20,14,bold);
   p.drawRectangle({x:48,y,width:w-96,height:70,borderColor:gold,borderWidth:1});
   fields.push({name:i===0?'Arrangørens signatur':'Artistens signatur',role,type:'signature',required:true,areas:[{x:48/w,y:top/h,w:(w-96)/w,h:70/h,page:pdf.getPageCount()}]});
 }
 t('Elektronisk signering via DocuSeal EU · Winemakers Tour AS 839 026 102',48,44,9,font,gray);
 const prepared=Buffer.from(await pdf.save({useObjectStreams:false}));
 if(prepared.length>MAX_ARCHIVE)throw error('Signeringsdokumentet er for stort.',413);
 return {prepared,fields};
}
function match(j,raw){
 const arr=Array.isArray(raw)?raw:raw?.submitters;
 if(!Array.isArray(arr)||arr.length!==2)return null;
 const matched=j.signers.map(s=>arr.find(x=>x.external_id===s.external_id&&x.role===s.role&&normEmail(x.email)===s.email&&validProviderId(x.id)));
 if(!matched.every(Boolean)||matched[0].id===matched[1].id)return null;
 return matched;
}
function updateSigners(j,matched){
 return j.signers.map((s,i)=>({...s,providerSignerId:Number(matched[i].id),status:String(matched[i].status||'pending'),completedAt:matched[i].completed_at||null,sentAt:matched[i].sent_at||s.sentAt||null,link:link(matched[i])||s.link||''}));
}
async function create(body){
 if(!configured())throw error('DocuSeal EU mangler API-nøkkel i Winemakers Tour. Utsending er sperret.',503);
 const meta=parsePath(body.documentId);
 if(!meta||meta.ext!=='pdf')throw error('Velg siste PDF-versjon av en artistavtale.');
 if(body.confirmed!==true)throw error('Gjennomgå dokumentet og bekreft utsending til begge adressene.');
 if(await latest(meta)!==meta.id)throw error('Det finnes en nyere dokumentversjon. Åpne den nyeste avtalen på nytt.',409);
 const id=digest(meta.id),signers=readSigners(body,id);
 const slotLock=PREFIX+'sending-locks/'+meta.artist+'-'+meta.kind+'.json';
 try{await putNew(slotLock,{id,at:new Date().toISOString()});}catch{throw error('En utsending for denne avtalen er allerede under behandling. Oppdater status.',409);}
 try{return await createLocked(meta,body,id,signers);}finally{try{await del(slotLock);}catch{}}
}
async function createLocked(meta,body,id,signers){
 const prev=await readJob(id);if(prev)throw error('Denne versjonen har allerede en signeringssak. Sjekk status.',409);
 const other=(await jobs()).find(j=>j.artist===meta.artist&&j.kind===meta.kind&&!terminal.has(j.phase));
 if(other)throw error('Det finnes allerede en aktiv signeringssak for denne avtaletypen. Avslutt den først.',409);
 const src=await readSource(meta),{prepared,fields}=await signingPdf(src,meta);
 const title='Winemakers Tour AS – '+(meta.kind==='intensjon'?'Intensjonsavtale':'Kontrakt')+' – '+signerNames[meta.artist];
 const now=new Date().toISOString();
 let j={id,documentId:meta.id,documentHash:meta.hash,preparedHash:digest(prepared),artist:meta.artist,kind:meta.kind,name:meta.name,title,phase:'creating',createdAt:now,updatedAt:now,expireAt:new Date(Date.now()+30*864e5).toISOString(),signers};
 try{await putNew(pathJob(id),j);}catch{throw error('Signeringssaken er allerede opprettet eller arkivet er utilgjengelig. Oppdater status før du prøver igjen.',409);}
 if(await latest(meta)!==meta.id){await del(pathJob(id));throw error('En nyere versjon ble lastet opp. Åpne den på nytt.',409);}
 try{
   const result=await ds('/submissions/pdf','POST',{name:title,send_email:true,send_sms:false,order:'random',expire_at:j.expireAt,documents:[{name:meta.name,file:prepared.toString('base64'),fields}],submitters:signers.map(s=>({name:s.name,email:s.email,role:s.role,external_id:s.external_id,send_email:true,send_sms:false,require_email_2fa:true})),message:{subject:'Avtale til signering: '+title,body:'Hei! Winemakers Tour AS har sendt deg en avtale til elektronisk signering. Gjennomgå dokumentet, kontroller vilkårene og signer med den personlige lenken: {{submitter.link}}. Du mottar en kopi når begge parter har signert.'}});
   const matched=match(j,result),providerId=Number(Array.isArray(result)?result[0]?.submission_id:result.id);
   if(!matched||!validProviderId(providerId)||matched.some(s=>s.submission_id&&Number(s.submission_id)!==providerId))throw new Error('Uventet svar');
   j={...j,providerId,phase:'pending',signers:updateSigners(j,matched),updatedAt:new Date().toISOString(),message:'DocuSeal har opprettet signeringssaken. Se status for utsending.'};
 }catch(e){
   if([400,401,403,404,422].includes(e.providerStatus)){await del(pathJob(id));throw error('DocuSeal avviste utsendingen ('+e.providerStatus+'). Sjekk abonnement, API-nøkkel og dokument.',502);}
   j={...j,phase:'unconfirmed',updatedAt:new Date().toISOString(),message:'DocuSeal-svaret kunne ikke bekreftes. Oppdater status. Ikke send en ny avtale før dette er avklart.'};
 }
 await writeJsonBlob(pathJob(id),j);return j;
}
function allowedDownload(u){
 return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&(u.hostname==='docuseal.eu'||u.hostname.endsWith('.docuseal.eu')||u.hostname==='docuseal.com'||u.hostname.endsWith('.docuseal.com')||/^(?:[a-z0-9.-]+\.)?s3[.-]eu-[a-z0-9-]+\.amazonaws\.com$/.test(u.hostname));
}
async function fetchPdf(url){
 let u=new URL(url);
 for(let i=0;i<4;i++){
  if(!allowedDownload(u))throw Error('Uventet dokumentadresse');
  const r=await fetch(u,{redirect:'manual',signal:AbortSignal.timeout(16000)});
  if(r.status>=300&&r.status<400&&r.headers.get('location')){u=new URL(r.headers.get('location'),u);continue;}
  if(!r.ok||Number(r.headers.get('content-length'))>MAX_ARCHIVE)throw Error('PDF kan ikke hentes');
  const reader=r.body.getReader(),chunks=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_ARCHIVE){await reader.cancel();throw Error('PDF for stor');}chunks.push(Buffer.from(value));}
  const b=Buffer.concat(chunks,size);if(b.subarray(0,5).toString()!=='%PDF-')throw Error('Ugyldig PDF');return b;
 }
 throw Error('For mange videresendinger');
}
async function archive(id,kind,url){
 const path=pathArchive(id,kind);let f=await get(path,{access:'private',useCache:false});
 if(f?.statusCode!==200){if(!url)throw Error('PDF ikke tilgjengelig');const b=await fetchPdf(url);try{await put(path,b,{access:'private',addRandomSuffix:false,allowOverwrite:false,contentType:'application/pdf'});}catch{}f=await get(path,{access:'private',useCache:false});}
 if(f?.statusCode!==200||!f.stream)throw Error('Arkivfil ikke lagret');
 const buf=Buffer.from(await new Response(f.stream).arrayBuffer());if(buf.length>MAX_ARCHIVE||buf.subarray(0,5).toString()!=='%PDF-')throw Error('Ugyldig arkivfil');return digest(buf);
}
async function refresh(j){
 if(terminal.has(j.phase))return j;
 if(!j.providerId){
   const result=await Promise.all(j.signers.map(s=>ds('/submitters?external_id='+encodeURIComponent(s.external_id))));
   const hits=result.map((r,i)=>(r.data||[]).filter(s=>s.external_id===j.signers[i].external_id&&normEmail(s.email)===j.signers[i].email&&s.role===j.signers[i].role));
   if(hits.some(x=>x.length!==1)||!validProviderId(hits[0][0].submission_id)||hits[0][0].submission_id!==hits[1][0].submission_id)return j;
   j.providerId=Number(hits[0][0].submission_id);
 }
 const d=await ds('/submissions/'+j.providerId),matched=match(j,d);
 if(!matched||Number(d.id)!==j.providerId||matched.some(s=>s.submission_id&&Number(s.submission_id)!==j.providerId))throw error('DocuSeal returnerte ikke den ventede saken.',502);
 j.signers=updateSigners(j,matched);j.updatedAt=new Date().toISOString();j.message='';
 if(d.status==='completed'&&j.signers.every(s=>s.status==='completed'&&s.completedAt)){
   j.phase='archiving';j.message='Begge har signert. Henter signert PDF og signeringsbevis.';
   try{
    let signed=d.combined_document_url||(d.documents||[])[0]?.url;
    if(!signed){const r=await ds('/submissions/'+j.providerId+'/documents?merge=true');signed=r.combined_document_url||(r.documents||[])[0]?.url;}
    const [signedHash,auditHash]=await Promise.all([archive(j.id,'signed',signed),archive(j.id,'audit',d.audit_log_url)]);
    const final={phase:'completed',completedAt:d.completed_at||j.updatedAt,updatedAt:j.updatedAt,providerId:j.providerId,signers:j.signers,signedHash,auditHash,message:''};
    try{await putNew(pathFinal(j.id),final);}catch{if(!await readJsonBlob(pathFinal(j.id)))throw Error('Arkivstatus ikke lagret');}
    return await readJob(j.id);
   }catch{j.message='Begge har signert hos DocuSeal, men PDF og signeringsbevis er ikke begge arkivert. Oppdater status igjen.';}
 }else if(d.status==='declined'||j.signers.some(s=>s.status==='declined'))j.phase='declined';
 else if(d.status==='expired')j.phase='expired';
 else if(d.archived_at)j.phase='cancelled';
 else j.phase='pending';
 // A successful finalization is immutable and overrides mutable pending records.
 await writeJsonBlob(pathJob(j.id),j);
 return await readJob(j.id);
}
async function remind(j,i){
 if(![0,1].includes(i))throw error('Velg signatar.');
 j=await refresh(j);const s=j.signers[i];
 if(j.phase!=='pending'||s.completedAt||!validProviderId(s.providerSignerId))throw error('Denne signataren trenger ingen ny e-post.',409);
 if(Date.now()-Date.parse(s.lastReminder||s.sentAt||j.createdAt)<60000)throw error('Vent ett minutt før en ny e-post.',429);
 const lock=PREFIX+'reminders/'+j.id+'-'+i+'-'+Math.floor(Date.now()/60000)+'.json';
 try{await putNew(lock,{at:new Date().toISOString()});}catch{throw error('Påminnelsen er allerede under behandling.',429);}
 const result=await ds('/submitters/'+s.providerSignerId,'PUT',{send_email:true});
 if(Number(result.id)!==s.providerSignerId||normEmail(result.email)!==s.email)throw error('Påminnelsen kunne ikke bekreftes hos DocuSeal. Oppdater status før du prøver igjen.',502);
 s.lastReminder=new Date().toISOString();j.updatedAt=s.lastReminder;await writeJsonBlob(pathJob(j.id),j);return await readJob(j.id);
}
async function cancel(j){
 j=await refresh(j);
 if(j.phase!=='pending'||j.signers.some(s=>s.completedAt)||!validProviderId(j.providerId))throw error('Bare en aktiv avtale der ingen har signert, kan avsluttes her.',409);
 const result=await ds('/submissions/'+j.providerId,'PUT',{archived:true});
 const matched=match(j,result);
 if(Number(result.id)!==j.providerId||!matched||!result.archived_at)throw error('Avslutning kunne ikke bekreftes hos DocuSeal. Oppdater status.',502);
 // If a party finished signing during the operation, retain the provider status and do not claim an unsigned cancellation.
 if(matched.some(s=>s.completed_at))throw error('En signatur ble registrert under avslutningen. Kontroller saken hos DocuSeal.',409);
 j={...j,phase:'cancelled',signers:updateSigners(j,matched),updatedAt:new Date().toISOString(),message:'Signeringssaken er arkivert hos DocuSeal. Originaldokumentet er beholdt.'};
 await writeJsonBlob(pathJob(j.id),j);return await readJob(j.id);
}
// Only called by the separately authenticated scheduled route. Never create invitations or send email.
export async function syncSigningJobs(checkOnly=false){
 if(!configured())return {ok:false,configured:false,providerConnected:false};
 if(checkOnly){
   try{await ds('/templates?limit=1');return {ok:true,configured:true,providerConnected:true};}
   catch(e){return {ok:false,configured:true,providerConnected:false,providerStatus:e.providerStatus||null};}
 }
 const active=(await jobs()).filter(j=>!terminal.has(j.phase));
 if(!active.length)return {ok:true,configured:true,checked:0,failed:0,completed:0};
 let failed=0,completed=0;
 // Each job already has an immutable final marker; retries never create a new submission.
 for(let i=0;i<active.length;i+=3){
   const results=await Promise.allSettled(active.slice(i,i+3).map(refresh));
   for(const r of results)if(r.status==='rejected')failed++;else if(r.value?.phase==='completed')completed++;
 }
 return {ok:failed===0,configured:true,checked:active.length,failed,completed};
}
export async function GET(request){
 if(!isAdmin(request))return response({error:'Ikke innlogget som administrator'},401);
 const q=new URL(request.url).searchParams,action=q.get('action')||'list';
 try{
   if(action==='list')return response({configured:configured(),region:'EU',jobs:(await jobs()).map(summary)});
   if(action==='check'){
     if(!configured())return response({configured:false,connected:false,message:'DOCUSEAL_API_KEY mangler i produksjon.'});
     try{await ds('/templates?limit=1');return response({configured:true,connected:true,message:'Tilkobling til DocuSeal EU bekreftet.'});}catch(e){return response({configured:true,connected:false,message:e.message});}
   }
   if(action==='download'){
     const j=await readJob(q.get('id')),kind=q.get('kind');
     if(!j||j.phase!=='completed'||!['signed','audit'].includes(kind))throw error('Signert dokument er ikke ferdig arkivert.',404);
     const r=await get(pathArchive(j.id,kind),{access:'private',useCache:false});if(r?.statusCode!==200||!r.stream)throw error('Fant ikke dokumentet.',404);
     const buf=Buffer.from(await new Response(r.stream).arrayBuffer());if(digest(buf)!==(kind==='audit'?j.auditHash:j.signedHash))throw error('Dokumentet kunne ikke kontrolleres.',500);
     const name=(kind==='audit'?'signeringsbevis':'signert-avtale')+'-'+j.artist+'-'+j.kind+'.pdf';
     return new Response(buf,{headers:{...CACHE,'content-type':'application/pdf','content-disposition':'attachment; filename="'+name+'"','content-security-policy':"default-src 'none'; sandbox",'x-frame-options':'DENY'}});
   }
   throw error('Ugyldig handling.',400);
 }catch(e){return response({error:e.status?e.message:'Signeringsoversikten er utilgjengelig.'},e.status||503);}
}
export async function POST(request){
 if(!isAdmin(request))return response({error:'Ikke innlogget som administrator'},401);
 if(!sameOrigin(request)||request.headers.get('x-wmt-signing')!=='1')return response({error:'Ugyldig forespørsel'},403);
 if(Number(request.headers.get('content-length'))>12000)return response({error:'Forespørselen er for stor.'},413);
 try{
   const raw=await request.text();if(raw.length>12000)throw error('Forespørselen er for stor.',413);
   let b;try{b=JSON.parse(raw);}catch{throw error('Ugyldig forespørsel.');}
   if(b?.action==='send')return response({job:summary(await create(b))});
   const j=await readJob(b?.id);if(!j)throw error('Fant ikke signeringssaken.',404);
   if(b.action==='refresh')return response({job:summary(await refresh(j))});
   if(b.action==='remind'&&b.confirmed===true)return response({job:summary(await remind(j,b.index))});
   if(b.action==='cancel'&&b.confirmed===true)return response({job:summary(await cancel(j))});
   throw error('Ugyldig handling.');
 }catch(e){return response({error:e.status?e.message:'Signeringshandlingen kunne ikke fullføres. Oppdater status før du prøver igjen.'},e.status||503);}
}
