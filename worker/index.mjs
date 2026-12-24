import {ApiError, adminNote, parseNote, validateNote, timestamp} from './catalog.mjs';

const MAX_BODY=256*1024;
const allowed=(origin,env)=> !origin || (env.ADMIN_ORIGINS||'').split(',').map(x=>x.trim()).includes(origin);
function headers(request,env,isPublic=false){
  const h=new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'});
  const origin=request.headers.get('Origin');
  if(isPublic) h.set('Access-Control-Allow-Origin','*');
  else if(origin&&allowed(origin,env)) h.set('Access-Control-Allow-Origin',origin);
  return h;
}
const fail=(status,msg)=>{throw new ApiError(status,msg);};
async function authenticate(request,env) {
  const token=env.ADMIN_TOKEN;
  const verifier=env.ADMIN_TOKEN_SHA256;
  if(verifier!==undefined&&!/^[0-9a-f]{64}$/i.test(verifier)) fail(503,'Admin API not configured');
  if(verifier===undefined&&(typeof token!=='string'||token.length<32)) fail(503,'Admin API not configured');
  const supplied=request.headers.get('Authorization')?.match(/^Bearer (.{1,512})$/)?.[1];
  if(!supplied) fail(401,'Unauthorized');
  const hash=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
  const a=verifier===undefined?await hash(token):Uint8Array.from(verifier.match(/../g),x=>parseInt(x,16));
  const b=await hash(supplied);
  let diff=0; for(let i=0;i<a.length;i++) diff|=a[i]^b[i];
  if(diff) fail(401,'Unauthorized');
}
async function readBody(request) {
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||'')) fail(415,'Expected application/json');
  if(Number(request.headers.get('Content-Length'))>MAX_BODY) fail(413,'Body too large');
  const reader=request.body?.getReader(); if(!reader) fail(400,'Missing body');
  const chunks=[];let size=0;
  while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>MAX_BODY){await reader.cancel();fail(413,'Body too large');}chunks.push(value);}
  const bytes=new Uint8Array(size);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.length;}
  let body;try{body=JSON.parse(new TextDecoder().decode(bytes));}catch{fail(400,'Invalid JSON');}
  if(!body||typeof body!=='object'||Array.isArray(body))fail(400,'Expected object');
  return body;
}
function exact(body,keys){if(Object.keys(body).some(k=>!keys.includes(k)))fail(400,'Unknown request field');}
async function row(db,id){const r=await db.prepare('SELECT * FROM notes WHERE id=?').bind(id).first();if(!r||r.visibility==='deleted')fail(404,'Note not found');return r;}
function checked(r,body,confirm){
  if(body[confirm]!==true||body.expectedTitle!==parseNote(r).title||!Number.isSafeInteger(body.expectedVersion))fail(400,'Explicit confirmation, exact title and version required');
  if(body.expectedVersion!==r.version)fail(409,'Note changed; reload first');
}
// D1 may include trigger side effects in meta.changes; each direct UPDATE targets one primary key.
function changed(result){return (result.meta?.changes||0)>0;}
async function update(db,r,statement,args){
  const result=await db.prepare(statement).bind(...args,r.id,r.version).run();if(!changed(result))fail(409,'Note changed; reload first');
  return db.prepare('SELECT * FROM notes WHERE id=?').bind(r.id).first();
}
async function deliver(db,env,id,send=fetch) {
  const event=await db.prepare('SELECT status FROM publication_events WHERE note_id=?').bind(id).first();
  if(!event || event.status!=='pending')return event?.status||'none';
  if(!env.DISCORD_WEBHOOK_URL)return 'pending';
  let url;try {url=new URL(env.DISCORD_WEBHOOK_URL);}catch{return 'pending';}
  if(url.protocol!=='https:'||url.hostname!=='discord.com'||url.username||url.password||!/^\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(url.pathname)||url.search||url.hash)return 'pending';
  const claim=await db.prepare("UPDATE publication_events SET status='sending',updated_at=? WHERE note_id=? AND status='pending' AND EXISTS(SELECT 1 FROM notes WHERE id=? AND visibility='published')").bind(timestamp(),id,id).run();
  if(!changed(claim))return (await db.prepare('SELECT status FROM publication_events WHERE note_id=?').bind(id).first())?.status||'none';
  const r=await db.prepare("SELECT body FROM notes WHERE id=? AND visibility='published'").bind(id).first();
  let state='cancelled';
  if(r){
    const n=parseNote(r);const publicUrl=new URL('notes/'+encodeURIComponent(id),env.PUBLIC_SITE_URL).href;
    try {
      const result=await send(url.href,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:('📚 新しい講義ノート\n'+n.title+'\n'+[n.subject,n.classSession,n.classDate].filter(Boolean).join(' / ')+'\n'+publicUrl).slice(0,1900),allowed_mentions:{parse:[]}}),redirect:'error'});
      state=result.ok?'sent':'failed';
    } catch {state='failed';}
  }
  await db.prepare("UPDATE publication_events SET status=?,updated_at=? WHERE note_id=? AND status='sending'").bind(state,timestamp(),id).run();
  return state;
}
export function createHandler(send=fetch){
return async (request,env)=>{
  const u=new URL(request.url), path=u.pathname, method=request.method;
  const admin=path.startsWith('/api/admin/');
  const pub=path==='/api/notes'||path.startsWith('/api/notes/');
  const h=headers(request,env,pub);
  const respond=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:h});
  try{
    if(method==='OPTIONS'&&(admin||pub)){
      if(admin&&!allowed(request.headers.get('Origin'),env))return respond({error:'Origin not allowed'},403);
      h.set('Access-Control-Allow-Methods',pub?'GET, OPTIONS':'GET, POST, PATCH, DELETE, OPTIONS');
      h.set('Access-Control-Allow-Headers',pub?'Content-Type':'Authorization, Content-Type');
      h.set('Access-Control-Max-Age','600');
      return new Response(null,{status:204,headers:h});
    }
    const db=env.NOTES_DB;
    if(pub){
      if(method!=='GET')return respond({error:'Method not allowed'},405);
      if(path==='/api/notes'){
        const result=await db.prepare("SELECT body FROM notes WHERE visibility='published' ORDER BY updated_at DESC,id").all();
        return respond(result.results.map(parseNote));
      }
      const id=path.slice('/api/notes/'.length);
      const r=await db.prepare("SELECT body FROM notes WHERE id=? AND visibility='published'").bind(id).first();
      return r?respond(parseNote(r)):respond({error:'Note not found'},404);
    }
    if(!admin)return respond({error:'Not found'},404);
    if(!allowed(request.headers.get('Origin'),env))return respond({error:'Origin not allowed'},403);
    await authenticate(request,env);
    if(path==='/api/admin/notes'&&method==='GET'){
      const result=await db.prepare("SELECT * FROM notes WHERE visibility!='deleted' ORDER BY updated_at DESC,id").all();
      return respond(result.results.map(adminNote));
    }
    if(path==='/api/admin/notes'&&method==='POST'){
      const b=await readBody(request), n=validateNote(b);
      const result=await db.prepare("INSERT INTO notes(id,drive_file_id,body,visibility,updated_at) VALUES(?,?,?,'draft',?) ON CONFLICT DO NOTHING").bind(n.id,n.driveFileId,JSON.stringify(n),timestamp()).run();
      if(!changed(result))fail(409,'Duplicate id or Drive file; list existing notes');
      return respond({ok:true,note:adminNote(await row(db,n.id))},201);
    }
    const match=path.match(/^\/api\/admin\/notes\/([A-Za-z0-9_-]{1,200})(?:\/(publish|unpublish|notify))?$/);
    if(!match)return respond({error:'Not found'},404);
    const [,id,action]=match,r=await row(db,id);
    if(!action&&method==='GET') return respond(adminNote(r));
    if(!action&&method==='PATCH'){
      const b=await readBody(request);exact(b,['expectedVersion','note']);
      if(b.expectedVersion!==r.version)fail(409,'Note changed; reload first');
      if(!b.note||typeof b.note!=='object'||Array.isArray(b.note))fail(400,'Expected note object');
      if('id'in b.note||'driveFileId'in b.note||'createdAt'in b.note)fail(400,'Immutable id, Drive file and createdAt');
      const n=validateNote({...parseNote(r),...b.note},{legacy:true});
      const next=await update(db,r,'UPDATE notes SET body=?,updated_at=?,version=version+1 WHERE id=? AND version=?',[JSON.stringify(n),timestamp()]);
      return respond({ok:true,note:adminNote(next)});
    }
    if(action==='publish'&&method==='POST'){
      const b=await readBody(request);exact(b,['expectedTitle','expectedVersion','confirmPublish','confirmDrivePublic']);
      checked(r,b,'confirmPublish');if(b.confirmDrivePublic!==true)fail(400,'Confirm PDF is intentionally shared on Drive');
      if(r.visibility==='published')return respond({ok:true,note:adminNote(r),notification:'unchanged'});
      const next=await update(db,r,"UPDATE notes SET visibility='published',updated_at=?,version=version+1 WHERE id=? AND version=?",[timestamp()]);
      let notification='pending';try{notification=await deliver(db,env,id,send);}catch{notification='unknown';}
      return respond({ok:true,note:adminNote(next),notification});
    }
    if(action==='unpublish'&&method==='POST'){
      const b=await readBody(request);exact(b,['expectedTitle','expectedVersion','confirmUnpublish']);checked(r,b,'confirmUnpublish');
      if(r.visibility==='private')return respond({ok:true,note:adminNote(r)});
      const next=await update(db,r,"UPDATE notes SET visibility='private',updated_at=?,version=version+1 WHERE id=? AND version=?",[timestamp()]);
      return respond({ok:true,note:adminNote(next)});
    }
    if(!action&&method==='DELETE'){
      const b=await readBody(request);exact(b,['expectedTitle','expectedVersion','confirmDelete']);checked(r,b,'confirmDelete');
      await update(db,r,"UPDATE notes SET visibility='deleted',updated_at=?,version=version+1 WHERE id=? AND version=?",[timestamp()]);
      return respond({ok:true,deleted:true});
    }
    if(action==='notify'&&method==='POST'){
      const b=await readBody(request);exact(b,['expectedTitle','expectedVersion','confirmRetry']);checked(r,b,'confirmRetry');
      if(r.visibility!=='published')fail(409,'Only published notes can notify');
      const event=await db.prepare('SELECT status FROM publication_events WHERE note_id=?').bind(id).first();
      if(!event)fail(409,'Imported note has no new-publication event');
      if(event.status==='sent'||event.status==='sending'||event.status==='cancelled')fail(409,'Event already sent, in progress or cancelled; do not duplicate');
      if(event.status==='failed')await db.prepare("UPDATE publication_events SET status='pending',updated_at=? WHERE note_id=? AND status='failed'").bind(timestamp(),id).run();
      return respond({ok:true,notification:await deliver(db,env,id,send)});
    }
    return respond({error:'Method not allowed'},405);
  }catch(e){
    if(e instanceof ApiError)return respond({error:e.message},e.status);
    console.error('Catalog API failure',e?.name||'Error');
    return respond({error:'Internal error'},500);
  }
};
}
export default {fetch:createHandler()};
