import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const base='/university-notes-pages/';
const files=new Set(['index.html','404.html','catalog.css','catalog-config.js','library.js','admin.html','admin.css','admin.js']);
const server=createServer(async(req,res)=>{
 const p=new URL(req.url,'http://127.0.0.1:8000').pathname;
 if(req.method!=='GET'||!p.startsWith(base)){res.writeHead(404);return res.end();}
 let file=p.slice(base.length)||'index.html';
 if(file.startsWith('notes/'))file='404.html';
 if(!files.has(file)){res.writeHead(404);return res.end();}
 const type=file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'application/javascript';
 try{const data=await readFile(new URL('../'+file,import.meta.url));res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});res.end(data);}
 catch{res.writeHead(404);res.end();}
});
server.listen(8000,'127.0.0.1',()=>console.log('Local preview: http://127.0.0.1:8000/university-notes-pages/'));
