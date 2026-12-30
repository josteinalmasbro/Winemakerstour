import {createHash,timingSafeEqual} from 'node:crypto';
import {syncSigningJobs} from './artist-signing.js';
import {json} from './_lib/common.js';
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','x-robots-tag':'noindex, nofollow'};
const answer=(o,status=200)=>json(o,{status,headers});
const sum=s=>createHash('sha256').update(s).digest();
export async function GET(request){
 const secret=process.env.CRON_SECRET;
 const actual=request.headers.get('authorization')||'';
 if(process.env.VERCEL_ENV!=='production'||!secret||!timingSafeEqual(sum(actual),sum('Bearer '+secret)))return answer({error:'Unauthorized'},401);
 try{
  const check=new URL(request.url).searchParams.get('check')==='1';
  const result=await syncSigningJobs(check);
  // Counts and connection flags only; no artist document, recipient, provider ID or signing link.
  return answer(result,result.ok?200:503);
 }catch{return answer({ok:false,error:'Signeringsstatus kunne ikke oppdateres.'},503);}
}
