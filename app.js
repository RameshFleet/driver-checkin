const $=id=>document.getElementById(id);
const API=(window.FO_CONFIG?.SUPABASE_URL||"").replace(/\/$/,"");
const PUBLIC_KEY=window.FO_CONFIG?.SUPABASE_PUBLISHABLE_KEY||"";
const ready=/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(API)&&PUBLIC_KEY.startsWith("sb_publishable_");
const zone=window.FO_CONFIG?.WAREHOUSE_TIME_ZONE||"America/Toronto";
const sessions={sorter:null,admin:null};
const key="fo_sorter_session_v3";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function localDate(){const p=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());return ["year","month","day"].map(k=>p.find(x=>x.type===k).value).join("-")}
function clock(t){const d=new Date(t);return Number.isNaN(+d)?"—":new Intl.DateTimeFormat("en-CA",{timeZone:zone,hour:"numeric",minute:"2-digit",second:"2-digit"}).format(d)}
function message(id,text,type="error"){$(id).textContent=text;$(id).className="message "+type;$(id).hidden=false}
function clearSession(role){sessions[role]=null;if(role==="sorter"){try{localStorage.removeItem(key)}catch{}$("sorterLogin").hidden=false;$("sorterWorkspace").hidden=true;$("receipt").hidden=true;$("queueRefresh").disabled=true;$("queueDate").textContent="Sign in to view today's list.";$("queueCount").textContent=$("latestNumber").textContent="—";$("queueBody").innerHTML='<tr><td colspan="3">Sign in to load arrivals.</td></tr>'}else{$("adminLogin").hidden=false;$("adminWorkspace").hidden=true;drivers=[];$("driversBody").textContent="";$("arrivalsBody").textContent="";$("arrivalCount").textContent=$("driverCount").textContent="—"}}
async function request(path,body,token){
 if(!ready)throw Error("Backend not configured. Check config.js.");
 const r=await fetch(API+path,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json",apikey:PUBLIC_KEY,...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body||{})});
 let d;try{d=await r.json()}catch{d={}}
 if(!r.ok){const e=Error(d.message||d.msg||d.error_description||"Request failed.");e.status=r.status;throw e}return d;
}
function persist(role){if(role==="sorter"){try{localStorage.setItem(key,JSON.stringify(sessions.sorter))}catch{}}}
function sessionData(d){if(!d.access_token||!d.refresh_token)throw Error("Invalid authentication response.");return {token:d.access_token,refreshToken:d.refresh_token,expiresAt:Date.now()+Number(d.expires_in||3600)*1000}}
const refreshing={};
async function refresh(role){
 if(refreshing[role])return refreshing[role];const s=sessions[role];if(!s?.refreshToken)throw Error("Please sign in again.");
 refreshing[role]=(async()=>{try{const d=await request("/auth/v1/token?grant_type=refresh_token",{refresh_token:s.refreshToken});if(sessions[role]!==s)throw Error("Session changed.");Object.assign(s,sessionData(d));persist(role);return s.token}catch(e){if(sessions[role]===s)clearSession(role);throw e}finally{delete refreshing[role]}})();return refreshing[role]
}
async function rpc(name,args,role){const s=sessions[role];if(!s)throw Error("Please sign in.");if(Date.now()+60000>=s.expiresAt)await refresh(role);try{return await request("/rest/v1/rpc/"+name,args,s.token)}catch(e){if(e.status===401){await refresh(role);return request("/rest/v1/rpc/"+name,args,s.token)}if(/unauthorized (account|sorter)|supervisor access required/i.test(e.message))clearSession(role);throw e}}
async function api(path,opt={},role){
 const body=opt.body?JSON.parse(opt.body):{};
 if(path==="/api/auth/session")return rpc("fo_profile",{},role);
 if(path==="/api/auth/logout"){if(sessions[role])await request("/auth/v1/logout?scope=local",{},sessions[role].token);return {}}
 if(path==="/api/checkins"){const d=await rpc("register_driver",{p_driver_id:body.driverId},role);if(d.success===false)throw Error(d.message||"Check-in rejected.");return d;}
 if(path==="/api/checkins/today")return rpc("fo_today",{},role);
 if(path==="/api/admin/summary")return rpc("fo_summary",{},role);
 if(path==="/api/admin/drivers"&&opt.method==="POST")return rpc("fo_save_driver",{p_driver_id:body.driverId,p_name:body.name},role);
 if(path==="/api/admin/drivers")return rpc("fo_drivers",{},role);
 if(path.startsWith("/api/admin/drivers/")&&opt.method==="DELETE")return rpc("fo_remove_driver",{p_driver_id:decodeURIComponent(path.split("/").at(-1))},role);
 if(path.startsWith("/api/admin/arrivals?"))return rpc("fo_arrivals",{p_date:new URLSearchParams(path.split("?")[1]).get("date")},role);
 throw Error("Unknown API operation.");
}
function showSession(role){const s=sessions[role];if(role==="sorter"){$("sorterLogin").hidden=true;$("sorterWorkspace").hidden=false;$("signedInName").textContent=s.displayName;$("queueRefresh").disabled=false;loadQueue()}else{$("adminLogin").hidden=true;$("adminWorkspace").hidden=false;$("adminIdentity").textContent=s.displayName;loadAdmin()}}
async function login(role,user,password){
 const d=await request("/auth/v1/token?grant_type=password",{email:user,password});
 const session=sessionData(d);sessions[role]=session;
 try{const p=await rpc("fo_profile",{},role);if(p.role!==role||!p.displayName)throw Error("This account does not have the selected role.");Object.assign(session,p);persist(role);showSession(role)}
 catch(e){try{await request("/auth/v1/logout?scope=local",{},session.token)}catch{}clearSession(role);throw e}
}
async function logout(role){try{await api("/api/auth/logout",{method:"POST"},role)}catch(e){message(role==="sorter"?"checkinMessage":"adminMessage","Local sign-out completed; server revocation could not be confirmed.")}finally{clearSession(role)}}
async function signin(e,role,user,pw,msg){e.preventDefault();const btn=e.target.querySelector("button");btn.disabled=true;try{await login(role,$(user).value.trim(),$(pw).value);$(msg).hidden=true}catch(x){message(msg,x.message)}finally{$(pw).value="";btn.disabled=false}}
$("sorterLogin").onsubmit=e=>signin(e,"sorter","sorterName","sorterPassword","checkinMessage");
$("adminLogin").onsubmit=e=>signin(e,"admin","adminUser","adminPassword","adminMessage");
$("sorterLogout").onclick=()=>logout("sorter");$("adminLogout").onclick=()=>logout("admin");
document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>{document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x===b));$("checkinView").hidden=b.dataset.view!=="checkin";$("supervisorView").hidden=b.dataset.view!=="supervisor";if(b.dataset.view==="supervisor"&&sessions.admin)loadAdmin();if(b.dataset.view==="checkin"&&sessions.sorter)loadQueue()});
let queueRequest=0;
async function loadQueue(){const n=++queueRequest,s=sessions.sorter;if(!s)return;try{const d=await api("/api/checkins/today",{},"sorter");if(n!==queueRequest||sessions.sorter!==s)return;if(!Array.isArray(d.arrivals)||!d.date)throw Error("Invalid arrival list response.");const rows=d.arrivals.slice().sort((a,b)=>a.entryNumber-b.entryNumber);$("queueDate").textContent=d.date+" · Warehouse local time";$("queueCount").textContent=rows.length;$("latestNumber").textContent=rows.length?rows.at(-1).entryNumber:"—";$("queueBody").innerHTML=rows.map(x=>`<tr><td>${esc(x.entryNumber)}</td><td>${esc(x.maskedDriverId)}</td><td>${esc(clock(x.arrivalTime))}</td></tr>`).join("")||'<tr><td colspan="3">No arrivals yet today.</td></tr>'}catch(e){if(n===queueRequest&&sessions.sorter===s){$("queueDate").textContent="Unable to refresh: "+e.message;$("queueCount").textContent=$("latestNumber").textContent="—";$("queueBody").innerHTML='<tr><td colspan="3">Arrival list unavailable.</td></tr>'}}}
$("queueRefresh").onclick=loadQueue;
$("checkinForm").onsubmit=async e=>{e.preventDefault();const s=sessions.sorter;if(!s)return;$("submitBtn").disabled=true;$("receipt").hidden=true;try{const d=await api("/api/checkins",{method:"POST",body:JSON.stringify({driverId:$("driverId").value.trim()})},"sorter");if(sessions.sorter!==s)return;if(!Number.isSafeInteger(d.entryNumber)||d.entryNumber<1||!d.arrivalTime)throw Error("Could not confirm arrival number. Refresh the list before retrying.");$("receiptNumber").textContent="#"+d.entryNumber;$("receiptDetails").textContent="Driver "+$("driverId").value.trim()+" · "+clock(d.arrivalTime);$("receipt").hidden=false;message("checkinMessage","Arrival confirmed.","success");$("driverId").value="";$("driverId").focus()}catch(x){message("checkinMessage",x.message)}finally{$("submitBtn").disabled=false;loadQueue()}};
let drivers=[];
async function loadAdmin(){const s=sessions.admin;if(!s)return;try{const [a,d]=await Promise.all([api("/api/admin/summary",{},"admin"),api("/api/admin/drivers",{},"admin")]);if(sessions.admin!==s)return;$("arrivalCount").textContent=a.todayArrivals??"—";$("driverCount").textContent=a.activeDrivers??"—";drivers=d.drivers||[];render();await loadArrivals()}catch(e){message("adminMessage",e.message)}}
function render(){const q=$("driverSearch").value.toLowerCase();$("driversBody").innerHTML=drivers.filter(x=>x.active!==false&&(x.driverId+" "+x.name).toLowerCase().includes(q)).map(x=>`<tr><td>${esc(x.driverId)}</td><td>${esc(x.name)}</td><td>${x.active===false?"Inactive":"Active"}</td><td><button data-edit="${esc(x.driverId)}">Edit</button> <button data-remove="${esc(x.driverId)}">Remove</button></td></tr>`).join("")||'<tr><td colspan="4">No drivers found.</td></tr>'}
$("driverSearch").oninput=render;$("refreshBtn").onclick=loadAdmin;
$("driverForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/admin/drivers",{method:"POST",body:JSON.stringify({driverId:$("editDriverId").value.trim(),name:$("editDriverName").value.trim()})},"admin");e.target.reset();loadAdmin()}catch(x){message("adminMessage",x.message)}};
$("driversBody").onclick=async e=>{const edit=e.target.dataset.edit,remove=e.target.dataset.remove;if(remove){if(!confirm("Remove "+remove+" from the driver list? Historical arrivals will be retained."))return;e.target.disabled=true;try{await api("/api/admin/drivers/"+encodeURIComponent(remove),{method:"DELETE"},"admin");$("adminMessage").hidden=true;await loadAdmin()}catch(x){message("adminMessage",x.message);e.target.disabled=false}return}if(!edit)return;const d=drivers.find(x=>x.driverId===edit);if(d){$("editDriverId").value=d.driverId;$("editDriverName").value=d.name;$("editDriverName").focus()}};
$("arrivalDate").value=localDate();
async function loadArrivals(){const s=sessions.admin,date=$("arrivalDate").value;if(!s||!date)return;try{const d=await api("/api/admin/arrivals?date="+encodeURIComponent(date),{},"admin");if(sessions.admin!==s||$("arrivalDate").value!==date)return;$("arrivalsBody").innerHTML=(d.arrivals||[]).map(x=>`<tr><td>${esc(x.entryNumber)}</td><td>${esc(x.driverId)}</td><td>${esc(x.driverName)}</td><td>${esc(x.sorterName)}</td><td>${esc(clock(x.arrivalTime))}</td></tr>`).join("")||'<tr><td colspan="5">No arrivals.</td></tr>'}catch(e){message("adminMessage",e.message)}}
$("arrivalDate").onchange=loadArrivals;
function csvCell(v){let s=String(v??"");if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
$("exportBtn").onclick=async()=>{const date=$("arrivalDate").value;try{const d=await api("/api/admin/arrivals?date="+encodeURIComponent(date),{},"admin");const rows=[["Arrival No.","Date","Driver ID","Driver Name","Sorter Name","Arrival Time"],...(d.arrivals||[]).map(x=>[x.entryNumber,date,x.driverId,x.driverName,x.sorterName,x.arrivalTime])];const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["\ufeff"+rows.map(r=>r.map(csvCell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));a.download="FO_Arrivals_"+date+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}catch(x){message("adminMessage",x.message)}};
async function restore(){try{const stored=JSON.parse(localStorage.getItem(key)||"null");if(!stored?.token||!stored.refreshToken)return;sessions.sorter=stored;const d=await rpc("fo_profile",{},"sorter");if(d.role!=="sorter"||!d.displayName)throw Error("Invalid session");Object.assign(stored,d);persist("sorter");showSession("sorter")}catch{clearSession("sorter")}}
$("connection").textContent=ready?"Supabase configured · test mode":"Backend not connected";if(ready)restore();setInterval(()=>{if(sessions.sorter&&!document.hidden&&!$("checkinView").hidden)loadQueue()},15000);
