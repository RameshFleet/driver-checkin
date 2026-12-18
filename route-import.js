/* V18 — local-only CSV/Excel parser. No network, CDN, macros, or full file upload. */
"use strict";
const FO_ROUTES=(()=>{
 const MAX_FILE=8*1024*1024, MAX_ROWS=10001, MAX_COLS=256, MAX_XML=12*1024*1024;
 const norm=x=>String(x??"").trim().replace(/\s+/g," ");
 const header=x=>norm(x).toLowerCase().replace(/[^a-z0-9]/g,"");
 const code=x=>norm(x).toUpperCase();
 const validId=x=>/^[A-Z0-9][A-Z0-9_-]{0,59}$/.test(x);
 const validRoute=x=>/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(x);
 function assignedId(x){
  const s=String(x??"").trim();
  if(!s)return "";
  // Portal CSV: "DR6913 - Name"; extension exports: DR6913-SC-V.
  const first=s.split(/\s+-\s+|[\r\n]/)[0].trim().toUpperCase();
  const m=first.match(/^([A-Z]{1,8}\d{1,20}|\d{1,20})(?:-SC-V)?(?:\s|$)/i);
  return m?m[1]:"";
 }
 function findHeader(rows){
  const routeNames=new Set(["routeid","routecode","route","rcode"]);
  const driverNames=new Set(["driverid","drivercode","driveridentifier"]);
  for(let i=0;i<Math.min(30,rows.length);i++){
   const h=rows[i].map(header);
   const route=h.findIndex(x=>routeNames.has(x)), id=h.findIndex(x=>driverNames.has(x)), assigned=h.indexOf("assigned");
   if(route>=0)return {index:i,route,id,assigned,zone:h.indexOf("fsazone")};
  }
  return null;
 }
 function summarize(rows){
  const h=findHeader(rows);if(!h)throw Error("Could not find a Route ID column.");
  const pairs=[],badRows=[],unassignedRows=[],formulaRows=[],routeFormulaRows=[],routeIds=new Set();let routeRows=0,empty=0;
  const excluded=new Set();
  if(h.zone>=0)for(const row of rows.slice(h.index+1)){
   const r=code(row[h.route]);
   if(validRoute(r)&&/^LOGI[ _-]*WAVE[ _-]*0?[56](?:[^0-9A-Z]|$)/i.test(norm(row[h.zone])))excluded.add(r);
  }
  const driverCol=h.id>=0?h.id:h.assigned;
  for(let i=h.index+1;i<rows.length;i++){
   const row=rows[i],route=code(row[h.route]),rowNumber=row.excelRow??i+1;
   if(excluded.has(route))continue;
   const raw=String(row[driverCol]??"").trim();
   if(row.formulas?.includes(h.route)||/^=/.test(route)){routeFormulaRows.push(rowNumber);badRows.push(rowNumber);continue}
   if(row.formulas?.includes(driverCol)||/^=/.test(raw)){formulaRows.push(rowNumber);if(validRoute(route)){routeRows++;routeIds.add(route);unassignedRows.push(rowNumber)}else badRows.push(rowNumber);continue}
   if(!route&&!raw){empty++;continue}
   if(!validRoute(route)){badRows.push(rowNumber);continue}
   routeRows++;routeIds.add(route);
   if(!raw){unassignedRows.push(rowNumber);continue}
   let id=h.id>=0?code(raw).replace(/-SC-V$/i,""):assignedId(raw);
   if(!validId(id)){badRows.push(rowNumber);continue}
   pairs.push({driverId:id,routeId:route});
  }
  if(!routeRows&&excluded.size)throw Error("All valid routes are in Logiwave zones 5 or 6. No changes made.");
  if(!routeRows)throw Error("No route rows found in the file.");
  if(pairs.length>10000)throw Error("The file contains too many assignments (maximum 10000).");
  return {excluded:[...excluded],hasZone:h.zone>=0,pairs,routeIds:[...routeIds],routeRows,unassigned:unassignedRows.length,badRows,emptyRows:empty,hasDriverColumn:driverCol>=0,formulaRows,routeFormulaRows};
 }
 function parseDelimited(text,delim){
  const rows=[];let row=[],field="",quoted=false,afterQuote=false;
  function push(){if(field.length>100000)throw Error("A cell is too large.");row.push(field);field="";afterQuote=false;if(row.length>MAX_COLS)throw Error("Too many columns.")}
  function end(){push();rows.push(row);row=[];if(rows.length>MAX_ROWS)throw Error("Too many rows (maximum 10000 data rows).")}
  text=text.replace(/^\ufeff/,"");
  for(let i=0;i<text.length;i++){
   const c=text[i];
   if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++}else{quoted=false;afterQuote=true}}else field+=c;continue}
   if(c===delim){push();continue}
   if(c==="\r"||c==="\n"){if(c==="\r"&&text[i+1]==="\n")i++;end();continue}
   if(c==='"'&&!field&&!afterQuote){quoted=true;continue}
   if(afterQuote){if(c===" "||c==="\t")continue;throw Error("Invalid quoted field.")}
   if(c==='"')throw Error("Invalid CSV quoting.");
   field+=c;
  }
  if(quoted)throw Error("Incomplete quoted field.");
  if(field||row.length||afterQuote)end();
  return rows;
 }
 function parseCSV(text){
  let last;
  for(const d of [",",";","\t"]){try{const rows=parseDelimited(text,d);if(findHeader(rows))return summarize(rows)}catch(e){if(e.message.startsWith("All valid routes"))throw e;last=e}}
  throw Error(last?.message||"File must contain a Route ID column.");
 }
 function decodeText(buf){
  const a=new Uint8Array(buf);
  if(a[0]===255&&a[1]===254)return new TextDecoder("utf-16le").decode(a);
  if(a[0]===254&&a[1]===255)return new TextDecoder("utf-16be").decode(a);
  try{return new TextDecoder("utf-8",{fatal:true}).decode(a)}catch{return new TextDecoder("windows-1252").decode(a)}
 }
 // ZIP central directory and bounded native deflate; never execute workbook content.
 async function zipReader(buffer){
  const b=new Uint8Array(buffer),v=new DataView(buffer),len=b.length;
  let end=-1;for(let i=len-22;i>=Math.max(0,len-65557);i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===len){end=i;break}
  if(end<0)throw Error("Invalid Excel ZIP file.");
  const count=v.getUint16(end+10,true),off=v.getUint32(end+16,true),sz=v.getUint32(end+12,true);
  if(count>500||off+sz>end||v.getUint16(end+4,true)!==0||v.getUint16(end+6,true)!==0)throw Error("Unsupported Excel archive.");
  const entries=new Map();let pos=off;
  for(let i=0;i<count;i++){
   if(pos+46>end||v.getUint32(pos,true)!==0x02014b50)throw Error("Invalid Excel archive directory.");
   const flags=v.getUint16(pos+8,true),method=v.getUint16(pos+10,true),compressed=v.getUint32(pos+20,true),size=v.getUint32(pos+24,true);
   const n=v.getUint16(pos+28,true),extra=v.getUint16(pos+30,true),comment=v.getUint16(pos+32,true),start=v.getUint32(pos+42,true);
   if(pos+46+n+extra+comment>end)throw Error("Invalid Excel archive entry.");
   const name=new TextDecoder().decode(b.subarray(pos+46,pos+46+n));
   if(entries.has(name)||name.includes("..")||name.startsWith("/")||name.includes("\\"))throw Error("Invalid Excel archive path.");
   entries.set(name,{flags,method,compressed,size,start});pos+=46+n+extra+comment;
  }
  let consumed=0;
  return async name=>{
   const e=entries.get(name);if(!e)return null;
   if((e.flags&1)||e.size>MAX_XML||consumed+e.size>MAX_XML*2||e.start+30>len||v.getUint32(e.start,true)!==0x04034b50)throw Error("Excel sheet is too large, protected or invalid.");
   const start=e.start+30+v.getUint16(e.start+26,true)+v.getUint16(e.start+28,true),stop=start+e.compressed;
   if(stop>len||stop>off)throw Error("Invalid Excel entry length.");
   let data=b.subarray(start,stop);
   if(e.method===8){
    if(typeof DecompressionStream!=="function")throw Error("This browser cannot read XLSX. Save the sheet as CSV (UTF-8) and upload it.");
    let ds;try{ds=new DecompressionStream("deflate-raw")}catch{throw Error("This browser cannot read XLSX. Save as CSV (UTF-8).")}
    const reader=new Blob([data]).stream().pipeThrough(ds).getReader();const chunks=[];let size=0;
    try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>e.size||size>MAX_XML){await reader.cancel();throw Error("Excel sheet exceeds the allowed size.")}chunks.push(r.value)}}finally{reader.releaseLock()}
    data=new Uint8Array(size);let n=0;for(const c of chunks){data.set(c,n);n+=c.length}
   }else if(e.method!==0)throw Error("Unsupported Excel compression. Use CSV.");
   if(data.length!==e.size)throw Error("Excel entry size mismatch.");
   consumed+=data.length;return new TextDecoder().decode(data);
  };
 }
 function xml(text){
  if(!text||/<!DOCTYPE|<!ENTITY/i.test(text))throw Error("Unsupported workbook XML.");
  const d=new DOMParser().parseFromString(text,"application/xml");
  if(d.getElementsByTagName("parsererror").length)throw Error("Invalid workbook XML.");
  return d;
 }
 const tags=(node,tag)=>Array.from(node.getElementsByTagNameNS("*",tag));
 function cellCol(ref){
  let n=0;const m=String(ref||"").match(/^([A-Z]+)\d+$/i);
  if(!m)return -1;for(const c of m[1].toUpperCase())n=n*26+c.charCodeAt(0)-64;return n-1;
 }
 async function parseXLSX(buffer){
  const read=await zipReader(buffer);
  const wb=xml(await read("xl/workbook.xml")),rels=xml(await read("xl/_rels/workbook.xml.rels"));
  const targets=new Map(tags(rels,"Relationship").filter(x=>x.getAttribute("TargetMode")!=="External").map(x=>[x.getAttribute("Id"),x.getAttribute("Target")]));
  const sharedText=await read("xl/sharedStrings.xml"),shared=sharedText?tags(xml(sharedText),"si").map(x=>tags(x,"t").map(t=>t.textContent).join("")):[];
  const matches=[];
  for(const sh of tags(wb,"sheet")){
   if(sh.getAttribute("state")==="hidden"||sh.getAttribute("state")==="veryHidden")continue;
   const rid=sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships","id")||sh.getAttribute("r:id");
   const target=targets.get(rid);if(!target)continue;
   const path=target.startsWith("/")?target.slice(1):"xl/"+target;
   if(!/^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(path))continue;
   const doc=xml(await read(path));const rows=[];
   for(const r of tags(doc,"row")){
    if(rows.length>=MAX_ROWS)throw Error("Too many Excel rows.");
    const row=[],formulas=[];
    for(const c of tags(r,"c")){
     const col=cellCol(c.getAttribute("r"));if(col<0||col>=MAX_COLS)continue;
     const type=c.getAttribute("t"),value=tags(c,"v")[0]?.textContent??"";
     if(tags(c,"f").length){row[col]="";formulas.push(col);continue} // never evaluate formulas or trust cached assignment formulas
     row[col]=type==="s"?shared[Number(value)]??"":type==="inlineStr"?tags(c,"t").map(x=>x.textContent).join(""):value;
    }
    const normalized=Array.from({length:row.length},(_,i)=>row[i]??"");
    normalized.excelRow=Number(r.getAttribute("r"))||rows.length+1;normalized.formulas=formulas;rows.push(normalized);
   }
   if(findHeader(rows))matches.push(summarize(rows));
   if(matches.length>1)throw Error("More than one worksheet has route headers. Save the desired worksheet as CSV.");
  }
  if(!matches.length)throw Error("No visible worksheet contains Route ID and Driver ID or Assigned headers.");
  return matches[0];
 }
 async function readFile(file){
  if(!file||file.size>MAX_FILE)throw Error("Choose a file under 8 MB.");
  const data=await file.arrayBuffer();
  if(/\.xlsx$/i.test(file.name))return parseXLSX(data);
  if(!/\.(csv|tsv|txt)$/i.test(file.name))throw Error("Use XLSX or CSV (UTF-8) exported from Excel; old XLS files are not supported.");
  return parseCSV(decodeText(data));
 }
 return {parseCSV,summarize,readFile,parseXLSX,zipReader,assignedId,validRoute,validId};
})();
