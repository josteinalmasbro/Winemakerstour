import {createHmac} from 'node:crypto';
import { put, list } from '@vercel/blob';
import {json,isAdmin,readJsonBlob} from './_lib/common.js';
import {msConfig} from './hotell.js';
const noStore={'cache-control':'no-store'};
const res=(v,status=200)=>json(v,{status,headers:noStore});
const clean=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PREFIX='hotel-inquiries/';
const hash=(v)=>createHmac('sha256',process.env.SESSION_SECRET).update(v).digest('hex').slice(0,40);
const already=(e)=>/already exists|already exist|overwrite/i.test(String(e?.message||''));
const rate=new Map();
function rateAllowed(key){
 const now=Date.now(),old=rate.get(key);
 if(rate.size>=2000)rate.delete(rate.keys().next().value);
 const entry=old&&now<old.end?old:{end:now+600000,n:0};entry.n++;rate.set(key,entry);return entry.n<=5;
}
export function validate(body){
 if(!body||typeof body!=='object'||Array.isArray(body))return {error:'Ugyldig skjema.'};
 const data={city:clean(body.city,60),hotel:clean(body.hotel,140),address:clean(body.address,240),hotelId:clean(body.hotelId,16),name:clean(body.name,100),email:clean(body.email,200).toLowerCase(),phone:clean(body.phone,40),message:clean(body.message,2000)};
 const capacity=typeof body.capacity==='number'?body.capacity:(typeof body.capacity==='string'&&/^\d+$/.test(body.capacity)?Number(body.capacity):NaN);
 if(data.city.length<2||data.hotel.length<2||!data.name||!emailPattern.test(data.email)||data.phone.replace(/\D/g,'').length<6)return {error:'Fyll inn by, hotell og gyldige kontaktopplysninger.'};
 if(!Number.isSafeInteger(capacity)||capacity<300||capacity>10000)return {error:'Kapasiteten må være minst 300 personer ved bord.'};
 if(body.consent!==true)return {error:'Godta at kontaktopplysningene brukes til å følge opp henvendelsen.'};
 if(!/^\d{9}$/.test(data.hotelId))data.hotelId='';
 return {data:{...data,capacity,consent:true}};
}
export async function POST(request){
 if(!process.env.SESSION_SECRET)return res({error:'Skjemaet er midlertidig utilgjengelig.'},503);
 const origin=request.headers.get('origin');
 if(origin&&origin!==new URL(request.url).origin&&!['https://winemakerstour.no','https://www.winemakerstour.no'].includes(origin))return res({error:'Ugyldig forespørsel.'},403);
 if(!request.headers.get('content-type')?.startsWith('application/json'))return res({error:'Ugyldig skjema.'},415);
 let body;try{if(Number(request.headers.get('content-length'))>16000)return res({error:'Skjemaet er for stort.'},413);const t=await request.text();if(t.length>16000)return res({error:'Skjemaet er for stort.'},413);body=JSON.parse(t);}catch{return res({error:'Ugyldig skjema.'},400);}
 if(body?.website)return res({ok:true});
 const validated=validate(body);if(validated.error)return res({error:validated.error},400);
 const {data}=validated,now=new Date(), day=now.toISOString().slice(0,10);
 const path=PREFIX+day+'/'+hash(JSON.stringify(data))+'.json';
 try{
  // Duplicate submissions are safe to retry. Contact details are never stored in path names.
  const existing=await readJsonBlob(path);if(existing)return res({ok:true});
  const ip=request.headers.get('x-vercel-forwarded-for')||request.headers.get('x-forwarded-for')||data.email;
  if(!rateAllowed(hash(ip.split(',')[0])))return res({error:'For mange henvendelser. Prøv igjen om litt.'},429);
  try{await put(path,JSON.stringify({...data,createdAt:now.toISOString()}),{access:'private',addRandomSuffix:false,allowOverwrite:false,contentType:'application/json'});}catch(e){if(already(e)){if(await readJsonBlob(path))return res({ok:true});}throw e;}
 }catch{console.error('hotel inquiry storage failed');return res({error:'Henvendelsen kunne ikke lagres. Prøv igjen eller kontakt post@winemakerstour.no.'},503);}
 // Notification is best-effort; the private admin inbox is the source of truth.
 try{const cfg=await msConfig();if(cfg.key){
   const r=await fetch('https://api.mailersend.com/v1/email',{method:'POST',signal:AbortSignal.timeout(5000),headers:{authorization:'Bearer '+cfg.key,'content-type':'application/json'},body:JSON.stringify({from:{email:cfg.from,name:'Winemakers Tour'},to:[{email:'post@winemakerstour.no'}],subject:'Ny hotellhenvendelse på Winemakers Tour',text:'En ny hotellhenvendelse er registrert. Logg inn på https://www.winemakerstour.no/admin/ og velg Hotellhenvendelser.'})});if(!r.ok)console.warn('hotel inquiry notification not sent',r.status);
 }}catch{console.warn('hotel inquiry notification unavailable');}
 return res({ok:true});
}
export async function GET(request){
 if(!isAdmin(request))return res({error:'Ikke innlogget'},401);
 try{
  const cursor=new URL(request.url).searchParams.get('cursor')||undefined;
  const page=await list({prefix:PREFIX,limit:50,cursor});
  const rows=await Promise.all(page.blobs.map(async b=>await readJsonBlob(b.pathname)));
  const inquiries=rows.filter(Boolean).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  return res({inquiries,nextCursor:page.hasMore?page.cursor:null});
 }catch{console.error('hotel inquiry listing failed');return res({error:'Henvendelsene kunne ikke hentes.'},503);}
}
