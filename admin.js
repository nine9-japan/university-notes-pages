"use strict";
const $=id=>document.getElementById(id);
const form=$("edit"), select=$("notes"), status=$("status");
let token="", list=[], current=null, busy=false;
const strings=["title","subject","driveFileId","resourceKey","grade","semester","classSession","classDate"];
const arrays=["keyTerms","tags","claims","evidence"];
function setStatus(msg){status.textContent=msg;}
async function api(path,method="GET",body){
  if(!window.NOTES_API_BASE)throw Error("API未設定");
  const headers={Authorization:"Bearer "+token};
  if(body)headers["Content-Type"]="application/json";
  const r=await fetch(new URL(path,window.NOTES_API_BASE),{method,headers,body:body?JSON.stringify(body):undefined,cache:"no-store",credentials:"omit"});
  const data=await r.json();if(!r.ok)throw Error(data.error||"API error "+r.status);
  return data;
}
function choose(id){
  current=list.find(n=>n.id===id)||null;select.value=current?.id||"";
  for(const k of strings)form.elements[k].value=current?.[k]||"";
  for(const k of arrays)form.elements[k].value=(current?.[k]||[]).join("\n");
  form.elements.driveFileId.readOnly=Boolean(current);
  $("actions").hidden=!current;
  $("editor-heading").textContent=current?"編集中: "+current.visibility+"（v"+current.version+"）":"新規下書き";
  $("save").textContent=current?"編集を保存":"下書きを作成";
  $("publish").disabled=current?.visibility==="published";
  $("unpublish").disabled=current?.visibility==="private";
}
async function refresh(id){
  list=await api("/api/admin/notes");
  select.replaceChildren(new Option("新規下書き",""));
  for(const n of list)select.add(new Option("["+n.visibility+"] "+n.subject+" / "+n.title,n.id));
  $("work").hidden=false;choose(id);
}
async function run(fn){
  if(busy)return;busy=true;
  document.querySelectorAll("button").forEach(b=>b.disabled=true);
  try{await fn();}catch(e){setStatus("失敗: "+e.message+"。競合時は再読込してください。");}
  finally {busy=false;document.querySelectorAll("button").forEach(b=>b.disabled=false);$("publish").disabled=current?.visibility==="published";$("unpublish").disabled=current?.visibility==="private";}
}
$("connect").addEventListener("submit",e=>{e.preventDefault();const input=$("token");if(input.value)token=input.value;input.value="";input.required=false;
 run(async()=>{await refresh(current?.id);setStatus("接続済み（"+list.length+"件）");});
});
select.addEventListener("change",()=>{if(!busy)choose(select.value)});
$("new").addEventListener("click",()=>choose(""));
form.addEventListener("submit",e=>{e.preventDefault();run(async()=>{
 const n={};for(const k of strings){const v=form.elements[k].value.trim();if(k==="resourceKey"&&!v){if(current?.resourceKey)n[k]=null;continue;}n[k]=v;}
 for(const k of arrays)n[k]=form.elements[k].value.split("\n").map(x=>x.trim()).filter(Boolean);
 let r;if(current){delete n.driveFileId;r=await api("/api/admin/notes/"+current.id,"PATCH",{expectedVersion:current.version,note:n});}
 else r=await api("/api/admin/notes","POST",n);
 await refresh(r.note.id);setStatus("保存しました。");
});});
const action=(id,suffix,key,label,method="POST")=>$(id).addEventListener("click",()=>{
 if(!current||busy)return;
 const n=current;
 if(!confirm(label+"\n対象: "+n.title))return;
 run(async()=>{const body={expectedTitle:n.title,expectedVersion:n.version,[key]:true};
 if(id==="publish")body.confirmDrivePublic=true;
 const r=await api("/api/admin/notes/"+n.id+suffix,method,body);
 await refresh(id==="delete"?"":n.id);setStatus("完了"+(r.notification?" / 通知: "+r.notification:""));
 });
});
action("publish","/publish","confirmPublish","このPDFをDriveでリンク共有済みで、一般公開してよいことを確認しましたか？");
action("unpublish","/unpublish","confirmUnpublish","ノート庫で非公開にしますか？");
action("delete","","confirmDelete","一覧から削除しますか？（元PDFは残ります）","DELETE");
action("notify","/notify","confirmRetry","Discordに既に通知されていないことを確認し、再試行しますか？");
