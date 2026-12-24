// Run only in the explicitly dispatched bootstrap workflow, never on a push.
import {readFileSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
let account=process.env.CLOUDFLARE_ACCOUNT_ID;
const token=process.env.CLOUDFLARE_API_TOKEN;
const admin=process.env.NOTES_ADMIN_TOKEN;
const verifier=process.env.NOTES_ADMIN_TOKEN_SHA256;
const webhook=process.env.DISCORD_WEBHOOK_URL;
const database='university-notes-pages-db-20261224';
const worker='university-notes-pages-api-20261224';
const cfg='.wrangler.production.json';
const secretFile='.wrangler.production-secrets.json';
const dry=process.argv.includes('--check-only');
const invariant=(ok,msg)=>{if(!ok)throw Error(msg);};
invariant(!account||/^[a-f0-9]{32}$/i.test(account),'Invalid CLOUDFLARE_ACCOUNT_ID');
invariant(token,'Missing CLOUDFLARE_API_TOKEN');
invariant((verifier&&/^[0-9a-f]{64}$/i.test(verifier))||(admin&&admin.length>=32&&admin.length<=512),'Missing admin verifier or NOTES_ADMIN_TOKEN');
let hook;
try{hook=new URL(webhook);}catch{}
invariant(hook&&hook.protocol==='https:'&&hook.hostname==='discord.com'&&!hook.username&&!hook.password&&!hook.search&&!hook.hash&&/^\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(hook.pathname),'DISCORD_WEBHOOK_URL missing or invalid; keep existing notification secret');
if(!account){
 const r=await fetch('https://api.cloudflare.com/client/v4/accounts?per_page=100',{headers:{Authorization:'Bearer '+token},redirect:'error'});
 const a=await r.json();
 invariant(r.ok&&a.success===true&&Array.isArray(a.result)&&a.result.length===1&&(a.result_info?.total_count??1)===1,'Cannot identify a single account with this token; set CLOUDFLARE_ACCOUNT_ID in GitHub Secrets');
 account=a.result[0].id;invariant(/^[a-f0-9]{32}$/i.test(account),'Invalid account ID');
 console.log('Identified exactly one Cloudflare account via scoped token.');
}
process.env.CLOUDFLARE_ACCOUNT_ID=account;
function run(args){
 const r=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js',...args],{stdio:'inherit',env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true'}});
 invariant(r.status===0,'Wrangler command failed: '+args.slice(0,2).join(' '));
}
async function cf(path,method='GET',body){
 const r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,redirect:'error'});
 let data;try{data=await r.json();}catch{}
 invariant(r.ok&&data?.success===true,'Cloudflare API '+method+' '+path.split('?')[0]+' failed: '+r.status+' (check token scopes; no secrets logged)');
 return data.result;
}
const canonical=note=>JSON.stringify(Object.fromEntries(Object.entries(note).sort(([a],[b])=>a.localeCompare(b))));
const raw=JSON.parse(readFileSync('notes.json','utf8'));
invariant(Array.isArray(raw)&&raw.length>0,'Catalog snapshot missing');
const sub=await cf('/workers/subdomain');
invariant(typeof sub?.subdomain==='string'&&/^[a-z0-9-]+$/.test(sub.subdomain),'Existing workers.dev subdomain required; do not change account settings');
const databases=await cf('/d1/database?per_page=100');
invariant(Array.isArray(databases),'Unexpected D1 list');
const scripts=await cf('/workers/scripts');
invariant(Array.isArray(scripts),'Unexpected Workers list');
const matches=databases.filter(d=>d.name===database);
invariant(matches.length===0,'Database already exists; inspect previous attempt before reusing, no automatic overwrite');
invariant(!scripts.some(s=>s.id===worker||s.name===worker),'Worker already exists; inspect previous attempt before overwriting');
invariant(databases.length<10,'Free D1 database count limit reached');
invariant(scripts.length<100,'Free Worker count limit reached');
console.log('Read-only Cloudflare preflight OK (named resources do not exist). Catalog snapshot size:',raw.length);
if(dry)process.exit(0);
invariant(process.env.BOOTSTRAP_APPROVED==='true'&&process.env.GITHUB_ACTIONS==='true','Production bootstrap restricted to an approved manual Actions run');
const created=await cf('/d1/database','POST',{name:database});
const id=created.uuid??created.id;
invariant(typeof id==='string'&&/^[0-9a-f-]{36}$/i.test(id)&&created.name===database,'Unexpected database response; verify manually');
const config={name:worker,main:'worker/index.mjs',compatibility_date:'2026-12-01',workers_dev:true,preview_urls:false,d1_databases:[{binding:'NOTES_DB',database_name:database,database_id:id,migrations_dir:'migrations'}],vars:{PUBLIC_SITE_URL:'https://nine9-japan.github.io/university-notes-pages/',ADMIN_ORIGINS:'https://nine9-japan.github.io'}};
writeFileSync(cfg,JSON.stringify(config,null,2),{mode:0o600});
writeFileSync(secretFile,JSON.stringify({...((verifier)?{ADMIN_TOKEN_SHA256:verifier}:{ADMIN_TOKEN:admin}),DISCORD_WEBHOOK_URL:webhook}),{mode:0o600});
try{
 run(['d1','migrations','apply','NOTES_DB','--remote','--config',cfg]);
 run(['d1','execute','NOTES_DB','--remote','--file','.local/seed.sql','--yes','--config',cfg]);
 run(['deploy','--no-autoconfig','--config',cfg,'--secrets-file',secretFile]);
 const api='https://'+worker+'.'+sub.subdomain+'.workers.dev';
 let list;
 for(let attempt=0;attempt<6;attempt++){
   try {const r=await fetch(api+'/api/notes',{headers:{Origin:'https://nine9-japan.github.io'},cache:'no-store',redirect:'error'});if(r.ok&&r.headers.get('access-control-allow-origin')==='*'){list=await r.json();break;}}catch{}
   await new Promise(r=>setTimeout(r,5000));
 }
 invariant(Array.isArray(list)&&list.length===raw.length,'Remote catalog count/CORS mismatch; do not cut over Pages');
 const map=new Map(list.map(n=>[n.id,n]));
 for(const note of raw)assert.equal(canonical(map.get(note.id)??{}),canonical(note),'Remote catalog mismatch '+note.id);
 if(!verifier){
  const a=await fetch(api+'/api/admin/notes',{headers:{Authorization:'Bearer '+admin},redirect:'error'});
  invariant(a.ok&&(await a.json()).length===raw.length,'Authenticated list failed');
 }else{
  const wrong=await fetch(api+'/api/admin/notes',{headers:{Authorization:'Bearer invalid-test-credential'},redirect:'error'});
  invariant(wrong.status===401,'Verifier auth test failed');
 }
 const b=await fetch(api+'/api/admin/notes',{redirect:'error'});
 invariant(b.status===401,'Unauthenticated admin check failed');
 console.log('Remote count and every note match, unauthorized requests rejected. No new note published.');
 console.log('API_URL='+api);
 if(process.env.GITHUB_STEP_SUMMARY)writeFileSync(process.env.GITHUB_STEP_SUMMARY,'# D1 backend verified\n\nAPI URL: '+api+'\n\nImported '+raw.length+' notes. Pages not changed.\n',{flag:'a'});
}finally{
 rmSync(secretFile,{force:true});rmSync(cfg,{force:true});
}
