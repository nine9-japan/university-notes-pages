import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
const token='local-fixture-token-1234567890-abcd';
test('Actual workerd + local D1: import, API, draft, publish, update, delete',async()=>{
 const mf=new Miniflare(convertV4MiniflareOptions({
   modules:['worker/index.mjs','worker/catalog.mjs'].map(path=>({type:'ESModule',path,contents:readFileSync(path,'utf8')})),
   compatibilityDate:'2026-12-01',d1Databases:{NOTES_DB:'test-db'},cf:false,host:'127.0.0.1',
   bindings:{ADMIN_TOKEN:token,ADMIN_ORIGINS:'http://127.0.0.1:8000',PUBLIC_SITE_URL:'https://nine9-japan.github.io/university-notes-pages/'}
 }));
 try{
   const db=await mf.getD1Database('NOTES_DB');
   const schema=readFileSync('migrations/0001_catalog.sql','utf8').split('\n').filter(l=>!l.trimStart().startsWith('--')).join('\n').trim().split(/\n(?=CREATE )/);
   for(const statement of schema)await db.prepare(statement.trim()).run();
   const seed=readFileSync('.local/seed.sql','utf8').trim().split('\n');
   for(let i=0;i<seed.length;i+=20)await db.batch(seed.slice(i,i+20).map(s=>db.prepare(s)));
   const request=async(path,method='GET',body,auth=false)=>{
     const headers={Origin:'http://127.0.0.1:8000'};if(auth)headers.Authorization='Bearer '+token;
     if(body)headers['Content-Type']='application/json';
     const r=await mf.dispatchFetch('http://localhost'+path,{method,headers,body:body?JSON.stringify(body):undefined});
     return {status:r.status,data:await r.json(),cors:r.headers.get('access-control-allow-origin')};
   };
   const catalog=JSON.parse(readFileSync('notes.json','utf8'));
   const first=await request('/api/notes');assert.equal(first.status,200);assert.equal(first.data.length,catalog.length);assert.equal(first.cors,'*');
   const map=new Map(first.data.map(n=>[n.id,n]));for(const n of catalog)assert.deepEqual(map.get(n.id),n);
   const base='/api/admin/notes';assert.equal((await request(base)).status,401);
   const draft={id:'real-workerd-fixture',driveFileId:'localFixtureDriveId_1234',title:'動的公開テスト',subject:'動作確認'};
   let r=await request(base,'POST',draft,true);assert.equal(r.status,201);
   let n=r.data.note;assert.equal((await request('/api/notes/'+n.id)).status,404);
   r=await request(base+'/'+n.id+'/publish','POST',{expectedVersion:n.version,expectedTitle:n.title,confirmPublish:true,confirmDrivePublic:true},true);
   assert.equal(r.status,200);assert.equal(r.data.notification,'pending');n=r.data.note;
   assert.equal((await request('/api/notes')).data.length,catalog.length+1);
   r=await request(base+'/'+n.id,'PATCH',{expectedVersion:n.version,note:{title:'更新後'}},true);assert.equal(r.status,200);n=r.data.note;
   assert.equal((await request('/api/notes/'+n.id)).data.title,'更新後');
   r=await request(base+'/'+n.id,'DELETE',{expectedVersion:n.version,expectedTitle:n.title,confirmDelete:true},true);
   assert.equal(r.status,200);assert.equal((await request('/api/notes/'+n.id)).status,404);
   assert.equal((await request('/api/notes')).data.length,catalog.length);
 }finally{await mf.dispose();}
});
