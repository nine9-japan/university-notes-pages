import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
const fixture=JSON.parse(readFileSync('notes.json','utf8'));
const tick=async()=>{for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));};
function page(file,fetcher,path=''){
 const dom=new JSDOM(readFileSync(file,'utf8'),{url:'http://127.0.0.1:8000/university-notes-pages/'+path,runScripts:'outside-only'});
 const w=dom.window;w.fetch=fetcher;w.scrollTo=()=>{};w.confirm=()=>true;
 w.eval(readFileSync('catalog-config.js','utf8'));
 return dom;
}
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
test('public catalog renders 73, search/detail, refreshed list, empty/error fail closed',async()=>{
 let data=fixture,fail=false;
 const dom=page('index.html',async(url,opts)=>{assert.equal(String(url),'http://127.0.0.1:8787/api/notes');assert.equal(opts.cache,'no-store');return fail?response({},503):response(data);});
 const w=dom.window,d=w.document;w.console.error=()=>{};
 w.eval(readFileSync('library.js','utf8')+'\nwindow.testReloadCatalog = loadCatalog;');await tick();
 assert.equal(d.getElementById('result-count').textContent,'全 '+fixture.length+' 件');
 assert.equal(d.querySelectorAll('#note-list li').length,5);
 const target=fixture[0];d.getElementById('note-search').value=target.title;
 d.getElementById('search-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
 assert.match(d.querySelector('#note-list').textContent,new RegExp(target.title.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')));
 const entry=[...d.querySelectorAll('#note-list a')].find(a=>a.textContent.includes(target.title));
 entry.dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true}));assert.equal(d.querySelector('#reader h1').textContent,target.title);
 assert.ok(d.querySelector('#reader iframe').src.includes(target.driveFileId));
 data=data.filter(x=>x.id!==target.id);await w.testReloadCatalog();assert.match(d.querySelector('#reader').textContent,/公開されていません/);
 fail=true;await w.testReloadCatalog();assert.equal(d.getElementById('reader').hidden,true);assert.match(d.getElementById('loading').textContent,/読み込めません/);
 dom.window.close();
});
test('management UI token in memory, create draft, publish confirmation, edit, delete',async()=>{
 let note=null,requests=[];const dom=page('admin.html',async(url,opts)=>{
  const path=new URL(url).pathname;requests.push({path,opts});
  assert.equal(opts.headers.Authorization,'Bearer fake-test-token');
  if(opts.method==='GET')return response(note?[note]:[]);
  const b=JSON.parse(opts.body);
  if(path.endsWith('/publish')){assert.equal(b.confirmPublish,true);assert.equal(b.confirmDrivePublic,true);assert.equal(b.expectedVersion,1);note={...note,visibility:'published',version:2};return response({note,notification:'pending'});}
  if(opts.method==='POST'){assert.equal(b.title,'テスト');note={...b,id:'test',visibility:'draft',version:1};return response({note},201);}
  if(opts.method==='PATCH'){assert.equal(b.expectedVersion,2);note={...note,...b.note,version:3};return response({note});}
  if(opts.method==='DELETE'){assert.equal(b.confirmDelete,true);note=null;return response({ok:true});}
  throw Error('unexpected request');
 },'admin.html');
 const w=dom.window,d=w.document;
 w.eval(readFileSync('admin.js','utf8'));
 const submit=id=>d.getElementById(id).dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
 d.getElementById('token').value='fake-test-token';submit('connect');await tick();
 assert.equal(d.getElementById('token').value,'');assert.equal(w.localStorage.length,0);assert.equal(w.sessionStorage.length,0);
 const form=d.getElementById('edit');form.elements.title.value='テスト';form.elements.subject.value='科目';form.elements.driveFileId.value='fakeDrive_123456789';
 submit('edit');await tick();assert.equal(note.visibility,'draft');assert.equal(d.getElementById('notes').value,'test');
 d.getElementById('publish').click();await tick();assert.equal(note.visibility,'published');
 form.elements.title.value='更新';submit('edit');await tick();assert.equal(note.title,'更新');
 d.getElementById('delete').click();await tick();assert.equal(note,null);assert.equal(d.getElementById('notes').value,'');
 assert.equal(requests.length,9);dom.window.close();
});
