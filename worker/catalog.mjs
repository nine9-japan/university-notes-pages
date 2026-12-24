export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = msg => { throw new ApiError(400,msg); };
const idPattern = /^[A-Za-z0-9_-]{1,200}$/;
const drivePattern = /^[A-Za-z0-9_-]{10,200}$/;
const strings = ['title','subject','grade','semester','classSession','classDate','createdAt','resourceKey'];
const arrays = ['keyTerms','tags','claims','evidence'];
const fields = new Set(['id','driveFileId',...strings,...arrays]);
export function validateNote(raw, {legacy=false}={}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad('note must be an object');
  for (const k of Object.keys(raw)) if (!fields.has(k)) bad('Unknown note field: '+k);
  const id = raw.id ?? (legacy ? raw.driveFileId : crypto.randomUUID());
  if (typeof id !== 'string' || !idPattern.test(id)) bad('Invalid id');
  if (typeof raw.driveFileId !== 'string' || !drivePattern.test(raw.driveFileId)) bad('Invalid driveFileId');
  const note = {id,driveFileId:raw.driveFileId};
  for (const k of strings) {
    const v = raw[k];
    if (v == null) continue;
    if (typeof v !== 'string' || v.length > (k==='title'?300:200) || (k==='resourceKey' && !idPattern.test(v))) bad('Invalid '+k);
    note[k] = v;
  }
  for(const k of ['title','subject']) if(!note[k]?.trim()) bad(k+' is required');
  for (const k of arrays) {
    if (raw[k]===undefined) continue;
    if (!Array.isArray(raw[k]) || raw[k].length>100 || raw[k].some(v=> typeof v!=='string'||v.length>500)) bad('Invalid '+k);
    note[k]=raw[k];
  }
  if (note.createdAt && !Number.isFinite(Date.parse(note.createdAt))) bad('Invalid createdAt');
  if (!legacy && !note.createdAt) note.createdAt=new Date().toISOString();
  return note;
}
export function parseNote(row) {
  return JSON.parse(row.body);
}
export function adminNote(row) {
  return {...parseNote(row),visibility:row.visibility,version:row.version,updatedAt:row.updated_at};
}
export const timestamp = () => new Date().toISOString();
