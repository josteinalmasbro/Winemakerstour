import { createHash } from 'node:crypto';
import { put, list, get } from '@vercel/blob';
import { json, isAdmin } from './_lib/common.js';

const PREFIX='artist-agreements/';
const MAX=4*1024*1024;
const ARTISTS=new Set(['arne','ulf','petter','magne']);
const KINDS=new Set(['intensjon','kontrakt']);
const MIME={pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
const noStore={'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const answer=(v,status=200)=>json(v,{status,headers:noStore});
const allowedPath=/^artist-agreements\/(arne|ulf|petter|magne)\/(intensjon|kontrakt)\/([a-f0-9]{64})\/([A-Za-z0-9_-]{1,500})\.(pdf|docx)$/;
function parsePath(pathname){
 const m=typeof pathname==='string'&&pathname.match(allowedPath);if(!m)return null;
 try{const name=Buffer.from(m[4],'base64url').toString('utf8');if(!name||Buffer.from(name).toString('base64url')!==m[4]||name.length>150||/[\u0000-\u001f\u007f/\\]/.test(name))return null;return {artist:m[1],kind:m[2],name:name+'.'+m[5],ext:m[5]};}catch{return null;}
}
function safeFilename(raw){
 try{const s=decodeURIComponent(raw||'').normalize('NFC').trim();const m=s.match(/^(.+)\.(pdf|docx)$/i);if(!m||m[1].length>150||Buffer.byteLength(m[1])>300||/[\u0000-\u001f\u007f/\\]/.test(m[1]))return null;return {stem:m[1],ext:m[2].toLowerCase()};}catch{return null;}
}
function sameOrigin(request){
 const origin=request.headers.get('origin');return !origin||origin===new URL(request.url).origin||['https://winemakerstour.no','https://www.winemakerstour.no'].includes(origin);
}
export async function GET(request){
 if(!isAdmin(request))return answer({error:'Ikke innlogget som administrator'},401);
 const pathname=new URL(request.url).searchParams.get('file');
 if(pathname){
   const meta=parsePath(pathname);if(!meta)return answer({error:'Ugyldig dokument'},400);
   try{
     const blob=await get(pathname,{access:'private',useCache:false});if(!blob||blob.statusCode!==200||!blob.stream)return answer({error:'Fant ikke dokumentet'},404);
     // Browser never receives a Blob URL or token. Original is streamed through the admin gate.
     return new Response(blob.stream,{headers:{...noStore,'content-type':MIME[meta.ext],'content-disposition':'attachment; filename="artistavtale.'+meta.ext+'"; filename*=UTF-8\'\''+encodeURIComponent(meta.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase()),'content-security-policy':"default-src 'none'; sandbox",'x-frame-options':'DENY'}});
   }catch{return answer({error:'Dokumentet kunne ikke åpnes'},503);}
 }
 try{
   const documents=[];let cursor;
   do{const page=await list({prefix:PREFIX,cursor,limit:1000});for(const b of page.blobs){const meta=parsePath(b.pathname);if(meta)documents.push({id:b.pathname,artist:meta.artist,kind:meta.kind,name:meta.name,uploadedAt:new Date(b.uploadedAt).toISOString(),size:b.size});}cursor=page.hasMore?page.cursor:undefined;}while(cursor);
   documents.sort((a,b)=>String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
   return answer({documents});
 }catch{console.error('artist agreements list failed');return answer({error:'Dokumentoversikten kunne ikke hentes'},503);}
}
export async function POST(request){
 if(!isAdmin(request))return answer({error:'Ikke innlogget som administrator'},401);
 if(!sameOrigin(request))return answer({error:'Ugyldig forespørsel'},403);
 const artist=request.headers.get('x-artist'),kind=request.headers.get('x-agreement-kind'),name=safeFilename(request.headers.get('x-filename'));
 if(!ARTISTS.has(artist)||!KINDS.has(kind)||!name)return answer({error:'Velg artist, avtaletype og PDF eller DOCX.'},400);
 if(Number(request.headers.get('content-length'))>MAX)return answer({error:'Maks 4 MB per dokument.'},413);
 let bytes;try{bytes=Buffer.from(await request.arrayBuffer());}catch{return answer({error:'Ugyldig fil.'},400);}
 if(!bytes.length||bytes.length>MAX)return answer({error:'Dokumentet må være mellom 1 byte og 4 MB.'},413);
 const pdf=bytes.subarray(0,5).toString()==='%PDF-',zip=bytes[0]===0x50&&bytes[1]===0x4b&&bytes[2]===3&&bytes[3]===4;
 if((name.ext==='pdf'&&!pdf)||(name.ext==='docx'&&(!zip||!bytes.includes(Buffer.from('word/document.xml'))||!bytes.includes(Buffer.from('[Content_Types].xml')))))return answer({error:'Filen ser ikke ut til å være PDF eller Word DOCX.'},400);
 const digest=createHash('sha256').update(bytes).digest('hex');
 const path=PREFIX+artist+'/'+kind+'/'+digest+'/'+Buffer.from(name.stem).toString('base64url')+'.'+name.ext;
 try{
   await put(path,bytes,{access:'private',addRandomSuffix:false,allowOverwrite:false,contentType:MIME[name.ext]});
   return answer({ok:true});
 }catch(err){
   if(/already exists|already exist|overwrite/i.test(String(err?.message||''))){
     try{const existing=await get(path,{access:'private',useCache:false});if(existing?.statusCode===200)return answer({ok:true,duplicate:true});}catch{}
   }
   console.error('artist agreement upload failed');return answer({error:'Dokumentet kunne ikke lagres. Prøv igjen.'},503);
 }
}
