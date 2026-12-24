import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHandler} from '../worker/index.mjs';
const source=JSON.parse(readFileSync('notes.json','utf8'));
const token='local-test-token-1234567890-1234567890';
function setup(send,webhook=true){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(readFileSync('migrations/0001_catalog.sql','utf8'));
 const db={prepare(sql){return {bind(...args){const stmt=sqlite.prepare(sql);return {first:async()=>stmt.get(...args)||null,all:async()=>({results:stmt.all(...args)}),run:async()=>({meta:{changes:Number(stmt.run(...args).changes)}})};}, all:async()=>({results:sqlite.prepare(sql).all()})};}};
 const env={NOTES_DB:db,ADMIN_TOKEN:token,ADMIN_ORIGINS:'https://nine9-japan.github.io',PUBLIC_SITE_URL:'https://nine9-japan.github.io/university-notes-pages/'};
 if(webhook)env.DISCORD_WEBHOOK_URL='https://discord.com/api/webhooks/123456/FAKE_TEST_ONLY';
 const fn=createHandler(send||(()=>{throw Error('Unexpected external fetch');}));
 const call=async(path,method='GET',body,auth=true,origin)=>{const headers={};if(auth)headers.Authorization='Bearer '+token;if(body!==undefined)headers['Content-Type']='application/json';if(origin)headers.Origin=origin;const resp=await fn(new Request('https://local.invalid'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),env);return {status:resp.status,data:resp.status===204?null:await resp.json(),headers:resp.headers};};
 const seed=()=>{sqlite.exec(readFileSync('.local/seed.sql','utf8'));};
 return {sqlite,env,call,seed,fn};
}
const draft={id:'local-test',driveFileId:'fakeDriveId_123456789',title:'検証用 @everyone',subject:'テスト',grade:'1年',semester:'後期',classDate:'未確認',classSession:'第1回',keyTerms:['キーワード']};
const admin='/api/admin/notes', detail=admin+'/'+draft.id, pub='/api/notes';
const conf=(note,key)=>({expectedTitle:note.title,expectedVersion:note.version,[key]:true});
async function create(s){const r=await s.call(admin,'POST',draft);assert.equal(r.status,201);return r.data.note;}
async function publish(s,n){return s.call(detail+'/publish','POST',{...conf(n,'confirmPublish'),confirmDrivePublic:true});}
test('73 source records round-trip and repeated seed is idempotent; no historical notification',async()=>{
 const s=setup();s.seed();s.seed();const r=await s.call(pub,'GET',undefined,false);assert.equal(r.status,200);
 assert.equal(r.data.length,source.length);
 const byId=new Map(r.data.map(x=>[x.id,x]));for(const n of source)assert.deepEqual(byId.get(n.id),n);
 assert.equal(s.sqlite.prepare("SELECT COUNT(*) n FROM publication_events WHERE status!='cancelled'").get().n,0);
 const n=(await s.call(admin)).data[0], path=admin+'/'+n.id;
 const p=await s.call(path+'/unpublish','POST',conf(n,'confirmUnpublish'));
 assert.equal(p.status,200);const rep=await s.call(path+'/publish','POST',{...conf(p.data.note,'confirmPublish'),confirmDrivePublic:true});
 assert.equal(rep.data.notification,'cancelled');
});
test('public CORS, admin authentication and origin protection',async()=>{
 const s=setup();
 assert.equal((await s.call(admin,'GET',undefined,false)).status,401);
 assert.equal((await s.call(admin,'POST',draft,false)).status,401);
 assert.equal((await s.call(admin,'GET',undefined,true,'https://evil.invalid')).status,403);
 assert.equal((await s.call(admin,'OPTIONS',undefined,false,'https://evil.invalid')).status,403);
 const pre=await s.call(admin,'OPTIONS',undefined,false,'https://nine9-japan.github.io');
 assert.equal(pre.status,204);assert.equal(pre.headers.get('Access-Control-Allow-Origin'),'https://nine9-japan.github.io');
 const r=await s.call(pub,'GET',undefined,false,'https://any.invalid');assert.equal(r.headers.get('Access-Control-Allow-Origin'),'*');
 assert.equal(r.headers.get('Cache-Control'),'no-store');
 assert.equal((await s.call(pub,'POST',draft)).status,405);
 delete s.env.ADMIN_TOKEN;assert.equal((await s.call(admin)).status,503);
});
test('draft excluded, duplicate Drive ID, validation, explicit publication and no duplicate notification',async()=>{
 let calls=0;const s=setup(async(u,opts)=>{calls++;assert.match(u,/discord.com\/api\/webhooks/);const body=JSON.parse(opts.body);assert.deepEqual(body.allowed_mentions,{parse:[]});assert.match(body.content,/notes\/local-test/);return new Response(null,{status:204});});
 const n=await create(s);
 assert.deepEqual((await s.call(pub,'GET',undefined,false)).data,[]);
 assert.equal((await s.call(pub+'/'+n.id,'GET',undefined,false)).status,404);
 assert.equal((await s.call(admin,'POST',{...draft,id:'other'})).status,409);
 assert.equal((await s.call(admin,'POST',{...draft,id:'bad/thing'})).status,400);
 assert.equal((await s.call(admin,'POST',{...draft,visibility:'published'})).status,400);
 assert.equal((await s.call(detail+'/publish','POST',conf(n,'confirmPublish'))).status,400);
 assert.equal((await s.call(detail+'/publish','POST',{...conf(n,'confirmPublish'),expectedTitle:'wrong',confirmDrivePublic:true})).status,400);
 const p=await publish(s,n);assert.equal(p.status,200);assert.equal(p.data.notification,'sent');assert.equal(calls,1);
 const listed=(await s.call(pub,'GET',undefined,false)).data;
 assert.equal(listed.length,1);assert.equal(listed[0].title,draft.title);assert.ok(!('visibility' in listed[0]));
 assert.equal((await s.call(pub+'/'+n.id,'GET',undefined,false)).status,200);
 const repeated=await publish(s,p.data.note);assert.equal(repeated.data.notification,'unchanged');assert.equal(calls,1);
 assert.equal((await s.call(detail+'/notify','POST',conf(p.data.note,'confirmRetry'))).status,409);
});
test('edit with optimistic version, private/delete removes public visibility, seed cannot resurrect',async()=>{
 const s=setup(undefined,false);const a=await create(s);const p=(await publish(s,a)).data.note;
 const edited=await s.call(detail,'PATCH',{expectedVersion:p.version,note:{title:'編集済み'}});
 assert.equal(edited.status,200);assert.equal((await s.call(pub+'/'+a.id)).data.title,'編集済み');
 assert.equal((await s.call(detail,'PATCH',{expectedVersion:p.version,note:{title:'stale'}})).status,409);
 assert.equal((await s.call(detail,'PATCH',{expectedVersion:edited.data.note.version,note:{driveFileId:'otherFake_12345'}})).status,400);
 const privateResult=await s.call(detail+'/unpublish','POST',conf(edited.data.note,'confirmUnpublish'));
 assert.equal(privateResult.status,200);assert.equal((await s.call(pub+'/'+a.id)).status,404);
 const rep=await publish(s,privateResult.data.note);assert.equal(rep.data.notification,'cancelled'); // prior pending event cancelled
 assert.equal((await s.call(detail,'DELETE',conf(rep.data.note,'confirmDelete'))).status,200);
 assert.equal((await s.call(pub+'/'+a.id)).status,404);
 assert.equal((await s.call(admin,'POST',draft)).status,409);
 s.seed();const n=(await s.call(admin)).data.find(x=>x.id!==a.id);await s.call(admin+'/'+n.id,'DELETE',conf(n,'confirmDelete'));s.seed();assert.equal((await s.call(pub+'/'+n.id)).status,404);
});
test('webhook failure does not roll back publish; explicit retry only',async()=>{
 let attempts=0;const s=setup(async()=>new Response(null,{status:++attempts===1?500:204}));
 const n=await create(s),p=await publish(s,n);
 assert.equal(p.status,200);assert.equal(p.data.notification,'failed');assert.equal((await s.call(pub+'/'+n.id)).status,200);
 assert.equal((await s.call(detail+'/notify','POST',conf(p.data.note,'confirmRetry'))).data.notification,'sent');assert.equal(attempts,2);
 assert.equal((await s.call(detail+'/notify','POST',conf(p.data.note,'confirmRetry'))).status,409);
});
test('in-flight webhook claim and concurrent publish prevents duplicate',async()=>{
 let attempts=0;const s=setup(async()=>{attempts++;return new Response(null,{status:204});});
 const n=await create(s);const p=await Promise.all([publish(s,n),publish(s,n)]);assert.deepEqual(p.map(x=>x.status).sort(),[200,409]);assert.equal(attempts,1);
});
test('oversized and malformed body; reject extra fields, do not change data',async()=>{
 const s=setup();assert.equal((await s.call(admin,'POST',{...draft,title:'x'.repeat(280000)})).status,413);
 assert.equal((await s.call(admin,'POST',{...draft,extra:'x'})).status,400);
 const r=await s.fn(new Request('https://local.invalid'+admin,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{'}),s.env);
 assert.equal(r.status,400);assert.deepEqual((await s.call(admin)).data,[]);
});
test('production SHA256 verifier accepts only the correct high entropy bearer; no plaintext stored',async()=>{
 const s=setup();const {createHash}=await import('node:crypto');
 s.env.ADMIN_TOKEN_SHA256=createHash('sha256').update(token).digest('hex');delete s.env.ADMIN_TOKEN;
 assert.equal((await s.call(admin)).status,200);
 assert.equal((await s.call(admin,'GET',undefined,false)).status,401);
 const wrong=await s.fn(new Request('https://local.invalid'+admin,{headers:{Authorization:'Bearer wrong'}}),s.env);
 assert.equal(wrong.status,401);
 s.env.ADMIN_TOKEN_SHA256='invalid';assert.equal((await s.call(admin)).status,503);
});
