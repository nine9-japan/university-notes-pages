import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {validateNote} from '../worker/catalog.mjs';
const raw = JSON.parse(readFileSync(process.argv[2]||'notes.json','utf8'));
if (!Array.isArray(raw)) throw Error('Expected array');
const notes = raw.map(x=>validateNote(x,{legacy:true}));
const ids = new Set(), files = new Set();
for(const n of notes) {
 if(ids.has(n.id)||files.has(n.driveFileId)) throw Error('Duplicate ID or Drive file: '+n.id);
 ids.add(n.id); files.add(n.driveFileId);
}
const q=v=>"'"+String(v).replaceAll("'","''")+"'";
const stamp=new Date().toISOString();
const inserts=notes.map(n => 'INSERT INTO notes (id,drive_file_id,body,visibility,updated_at) VALUES ('+[q(n.id),q(n.driveFileId),q(JSON.stringify(n)),q('published'),q(stamp)].join(',')+') ON CONFLICT(id) DO NOTHING;').join('\n');
const historical = notes.map(n=> 'INSERT OR IGNORE INTO publication_events(note_id,status,created_at,updated_at) SELECT id, '+q('cancelled')+', '+q(stamp)+', '+q(stamp)+' FROM notes WHERE id='+q(n.id)+' AND drive_file_id='+q(n.driveFileId)+' AND visibility='+q('published')+';').join('\n');
const sql=inserts+'\n'+historical;
mkdirSync('.local',{recursive:true});
writeFileSync('.local/seed.sql',sql+'\n');
console.log('Validated '+notes.length+' source notes. Seed file generated locally; no network changes.');
