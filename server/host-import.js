import { createHash,randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { personInput,fail } from './domain.js';

export const hostColumns=['Host ID','Name','Designation','Department','Email','WhatsApp','Active','Photo URL','Office locations'];
export const importDigest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function importBaseline(people,ids){
 const wanted=new Set(ids);
 return importDigest(people.filter(p=>wanted.has(p.id)).map(p=>[p.id,p.name,p.designation,p.department,p.email,p.phone,p.photo_url,p.is_poc,p.is_fixed,p.active,p.offices||[]]).sort((a,b)=>a[0].localeCompare(b[0])));
}
export function prepareHostRows(raw,people){
 if(!Array.isArray(raw)||!raw.length||raw.length>500)fail(400,'Upload between 1 and 500 host rows.');
 const byId=new Map(people.map(p=>[p.id,p])),seen=new Set(),rows=[],errors=[];
 for(let index=0;index<raw.length;index++){
  try{
   const r=raw[index],provided=String(r.id||'').trim(),previous=provided?byId.get(provided):null;
   if(provided&&!previous)fail(400,'Host ID was not found. Leave it blank to create a new host.');
   if(provided&&seen.has(provided))fail(400,'The same Host ID appears more than once.');
   if(provided)seen.add(provided);
   const value=personInput({id:provided||randomUUID(),name:r.name,designation:r.designation,department:r.department,email:r.email,phone:r.phone,active:r.active,is_poc:true,is_fixed:previous?.is_fixed||false,photo_url:r.photo_url,offices:r.offices??previous?.offices??[]});
   rows.push({...value,action:previous?'update':'create'});
  }catch(e){errors.push({row:raw[index]?.rowNumber||index+2,message:e.status?e.message:'Invalid row.'});}
 }
 return{rows,errors,creates:rows.filter(p=>p.action==='create').length,updates:rows.filter(p=>p.action==='update').length};
}
export function validatePreparedRows(raw){
 if(!Array.isArray(raw)||!raw.length||raw.length>500)fail(400,'Invalid import preview.');
 return raw.map(r=>({...personInput(r),action:r.action}));
}
export async function parseHostFile(body){
 if(typeof body.base64!=='string'||body.base64.length>2800000||!['xlsx','csv'].includes(String(body.name||'').split('.').pop().toLowerCase()))fail(400,'Choose an Excel (.xlsx) or CSV file up to 2 MB.');
 const bytes=Buffer.from(body.base64,'base64');if(bytes.length>2000000)fail(400,'The file is larger than 2 MB.');
 const ExcelJS=(await import('exceljs')).default,book=new ExcelJS.Workbook();
 try{
  if(body.name.toLowerCase().endsWith('.xlsx'))await book.xlsx.load(bytes);
  else await book.csv.read(Readable.from([bytes]),{parserOptions:{ignoreEmpty:true,maxRows:502}});
 }catch{fail(400,'Could not read the file. Use the downloaded Excel template or a UTF-8 CSV.');}
 const sheet=book.worksheets[0];if(!sheet||sheet.rowCount>501)fail(400,'Use the first worksheet with at most 500 host rows.');
 const scalar=cell=>{
  const value=cell.value;if(value==null)return '';
  if(typeof value==='object')fail(400,'Input cells must contain plain values, not formulas, links or rich text.');
  return String(value).trim();
 };
 const header=hostColumns.map((_,i)=>scalar(sheet.getRow(1).getCell(i+1)));
 const hasOffices=!!header[8];
 if(header.some((h,i)=>i<8?h.toLowerCase()!==hostColumns[i].toLowerCase():h&&h.toLowerCase()!==hostColumns[i].toLowerCase()))fail(400,'The column headings do not match the template. Download a fresh template.');
 const rows=[];
 for(let row=2;row<=sheet.rowCount;row++){
  const cells=hostColumns.map((_,col)=>scalar(sheet.getRow(row).getCell(col+1)));
  if(cells.every(v=>!v))continue;
  let active=true;const flag=cells[6].toLowerCase();
  if(['no','false','0','inactive'].includes(flag))active=false;
  else if(flag&&!['yes','true','1','active'].includes(flag))fail(400,`Row ${row}: Active must be Yes or No.`);
  rows.push({rowNumber:row,id:cells[0],name:cells[1],designation:cells[2],department:cells[3],email:cells[4],phone:cells[5],active,photo_url:cells[7],...(hasOffices?{offices:cells[8].split(/[;,]/).map(s=>s.trim()).filter(Boolean)}:{})});
 }
 return rows;
}
export async function hostWorkbook(people=[]){
 const ExcelJS=(await import('exceljs')).default,book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Hosts');
 sheet.addRow(hostColumns);
 for(const p of people.filter(p=>p.is_poc))sheet.addRow([p.id,p.name,p.designation,p.department,p.email,p.phone,p.active?'Yes':'No',p.photo_url,(p.offices||[]).join('; ')]);
 sheet.getRow(1).font={name:'Verdana',bold:true,color:{argb:'FFFFFFFF'}};
 sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF981922'}};
 sheet.columns.forEach((column,index)=>{column.width=index===0?40:index===7?60:25;column.numFmt='@';});
 sheet.views=[{state:'frozen',ySplit:1}];sheet.autoFilter='A1:I1';
 const notes=book.addWorksheet('Instructions');
 for(const line of ['Office locations: Pune; Kolkata; Delhi. Separate multiple offices with semicolons. Leave empty for all offices.','Name is required. Designation is displayed in brackets; department is optional.','Leave Host ID blank to create a host. Use a downloaded existing Host ID to update that person.','Email and WhatsApp may be blank. WhatsApp numbers include the country code, with or without +.','Active: Yes or No. Photo URL is optional and must be a public Vercel Blob image URL.','Bulk upload creates/updates hosts only; it never adds fixed-recipient permission.','Existing fixed-recipient membership is preserved when updating by Host ID.','Use at most 500 rows. Do not enter formulas. Preview the file before confirming.'])notes.addRow([line]);
 notes.columns=[{width:130}];return book.xlsx.writeBuffer();
}
