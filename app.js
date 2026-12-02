const $=id=>document.getElementById(id);
const API=(window.FO_CONFIG?.SUPABASE_URL||"").replace(/\/$/,"");
const PUBLIC_KEY=window.FO_CONFIG?.SUPABASE_PUBLISHABLE_KEY||"";
const ready=/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(API)&&PUBLIC_KEY.startsWith("sb_publishable_");
const zone=window.FO_CONFIG?.WAREHOUSE_TIME_ZONE||"America/Toronto";
const sessions={sorter:null,admin:null};
const key="fo_sorter_session_v3";
const themeKey="fo_theme";
const REQUEST_TIMEOUT_MS=12000;
const ADMIN_IDLE_MS=15*60000;
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const normId=v=>String(v??"").trim().toUpperCase();
function localDate(){const p=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());return ["year","month","day"].map(k=>p.find(x=>x.type===k).value).join("-")}
function clock(t){const d=new Date(t);return Number.isNaN(+d)?"—":new Intl.DateTimeFormat("en-CA",{timeZone:zone,hour:"numeric",minute:"2-digit",second:"2-digit"}).format(d)}
function message(id,text,type="error"){const el=$(id);el.textContent=text;el.className="message "+type;el.setAttribute("role",type==="error"?"alert":"status");el.hidden=false}
function hide(id){$(id).hidden=true}

/* ---------- Theme (dark mode) ---------- */
function applyTheme(t){document.documentElement.dataset.theme=t;document.querySelector('meta[name="theme-color"]').content=t==="dark"?"#131b28":"#ffffff";const b=$("themeToggle"),dark=t==="dark";b.textContent=dark?"Light mode":"Dark mode";b.setAttribute("aria-label",dark?"Switch to light theme":"Switch to dark theme");b.setAttribute("aria-pressed",String(dark))}
function initTheme(){let t=null;try{t=localStorage.getItem(themeKey)||localStorage.getItem("fo_theme_v1")}catch{}if(t!=="dark"&&t!=="light")t=window.matchMedia&&matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";applyTheme(t)}
$("themeToggle").onclick=()=>{const t=document.documentElement.dataset.theme==="dark"?"light":"dark";applyTheme(t);try{localStorage.setItem(themeKey,t)}catch{}};
initTheme();

/* ---------- Session state ---------- */
function clearSession(role){const dual=sessions[role]?.dual===true;sessions[role]=null;if(dual){const other=role==="sorter"?"admin":"sorter";if(sessions[other]?.dual){sessions[other]=null;clearSession(other)}}if(role==="sorter"){try{localStorage.removeItem(key)}catch{}$("sorterLogin").hidden=false;$("sorterWorkspace").hidden=true;$("receipt").hidden=true;$("receiptDetails").textContent=$("receiptNumber").textContent="";$("driverId").value=$("guestName").value="";$("checkinMessage").hidden=true;$("queueRefresh").disabled=true;$("queueContent").hidden=true;$("queueDate").textContent="Sign in to view today's list.";$("queueCount").textContent=$("latestNumber").textContent="—";$("queueBody").innerHTML='<tr><td colspan="4">Sign in to load arrivals.</td></tr>'}else{$("adminLogin").hidden=false;$("adminWorkspace").hidden=true;drivers=[];arrivals=[];editTarget=null;visibility=null;$("arrivalEditForm").hidden=true;$("editArrivalDriverId").value=$("editArrivalName").value="";$("auditPanel").hidden=true;$("auditBody").textContent="";$("visibilityBtn").disabled=true;$("driversBody").textContent="";$("arrivalsBody").textContent="";$("arrivalCount").textContent=$("driverCount").textContent="—"}}

/* ---------- Network (with timeout) ---------- */
async function request(path,body,token,method="POST"){
 if(!ready)throw Error("Backend not configured. Check config.js.");
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),REQUEST_TIMEOUT_MS);
 let r;
 try{r=await fetch(API+path,{method,cache:"no-store",signal:ctl.signal,headers:{"Content-Type":"application/json",apikey:PUBLIC_KEY,...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body||{})})}
 catch(e){clearTimeout(timer);const err=Error(e.name==="AbortError"?"The request timed out. Check your signal. If you were checking in a driver, refresh the arrival list before retrying, as it may have saved.":"Cannot reach the server. Check your connection and try again.");err.network=true;throw err}
 clearTimeout(timer);
 let d;try{d=await r.json()}catch{d={}}
 if(!r.ok){const e=Error(d.message||d.msg||d.error_description||"Request failed.");e.status=r.status;throw e}return d;
}
function persist(role){if(role==="sorter"){if(!sessions.sorter||sessions.sorter.shared||sessions.sorter.dual||sessions.sorter.canAdmin){try{localStorage.removeItem(key)}catch{}return}try{localStorage.setItem(key,JSON.stringify(sessions.sorter))}catch{}}}
function sessionData(d){if(!d.access_token||!d.refresh_token)throw Error("Invalid authentication response.");return {token:d.access_token,refreshToken:d.refresh_token,expiresAt:Date.now()+Number(d.expires_in||3600)*1000}}
const refreshing={};
async function refresh(role){
 const s=sessions[role],slot=s?.dual?"dual":role;if(refreshing[slot])return refreshing[slot];if(!s?.refreshToken)throw Error("Please sign in again.");
 refreshing[slot]=(async()=>{try{const d=await request("/auth/v1/token?grant_type=refresh_token",{refresh_token:s.refreshToken});if(sessions[role]!==s)throw Error("Session changed.");Object.assign(s,sessionData(d));if(!s.restoring)persist(role);return s.token}catch(e){if(sessions[role]===s&&!e.network)clearSession(role);throw e}finally{delete refreshing[slot]}})();return refreshing[slot]
}
async function rpc(name,args,role){const s=sessions[role];if(!s)throw Error("Please sign in.");if(Date.now()+60000>=s.expiresAt)await refresh(role);if(sessions[role]!==s)throw Error("Session changed.");try{return await request("/rest/v1/rpc/"+name,args,s.token)}catch(e){if(e.status===401){if(sessions[role]!==s)throw Error("Session changed.");await refresh(role);if(sessions[role]!==s)throw Error("Session changed.");return request("/rest/v1/rpc/"+name,args,s.token)}if(sessions[role]===s&&/unauthorized (account|sorter)|supervisor access required/i.test(e.message))clearSession(role);throw e}}
async function api(path,opt={},role){
 const body=opt.body?JSON.parse(opt.body):{};
 if(path==="/api/auth/session")return rpc("fo_v12_profile",{},role);
 if(path==="/api/auth/logout"){if(sessions[role])await request("/auth/v1/logout?scope=local",{},sessions[role].token);return {}}
 if(path==="/api/checkins"){const d=await rpc("fo_v10_checkin",{p_driver_id:body.driverId,p_guest_name:body.guestName},role);if(d.success===false)throw Error(d.message||"Check-in rejected.");return d;}
 if(path==="/api/checkins/today")return rpc("fo_v10_today",{},role);
 if(path==="/api/admin/summary")return rpc("fo_v12_summary",{},role);
 if(path==="/api/admin/drivers"&&opt.method==="POST"){const d=await rpc("fo_v12_save_driver",{p_driver_id:body.driverId,p_name:body.name},role);if(d&&d.success===false)throw Error(d.message||"Driver could not be saved.");return d}
 if(path==="/api/admin/drivers")return rpc("fo_v12_drivers",{},role);
 if(path.startsWith("/api/admin/drivers/")&&opt.method==="DELETE"){
  const id=decodeURIComponent(path.split("/").at(-1));const d=await rpc("fo_v12_remove_driver",{p_driver_id:id},role)
  if(d&&d.success===false)throw Error(d.message||"Driver could not be removed.");return d}
 if(path.startsWith("/api/admin/arrivals?"))return rpc("fo_v10_arrivals",{p_date:new URLSearchParams(path.split("?")[1]).get("date")},role);
 throw Error("Unknown API operation.");
}
function showSession(role){const s=sessions[role];if(role==="sorter"){$("sorterLogin").hidden=true;$("sorterWorkspace").hidden=false;$("signedInName").textContent=s.displayName;$("queueRefresh").disabled=false;loadQueue()}else{$("adminLogin").hidden=true;$("adminWorkspace").hidden=false;$("adminIdentity").textContent=s.displayName;lastActive=Date.now();loadAdmin()}}
async function login(role,user,password,shared){
 const d=await request("/auth/v1/token?grant_type=password",{email:user,password});
 const session=sessionData(d);session.shared=!!shared;sessions[role]=session;
 try{
  const p=await rpc("fo_v12_profile",{},role);
  if(!p.displayName||!(role==="sorter"?p.canSort:p.canAdmin&&p.freshAdmin))throw Error("This account does not have the selected role.");
  if(p.canAdmin&&!p.freshAdmin)throw Error("Supervisor access was updated. Please sign in again.");
  Object.assign(session,p);session.dual=p.canSort===true&&p.canAdmin===true;
  if(session.dual){
   // The combined credential is privileged: keep it in memory, never in localStorage.
   session.shared=true;
   sessions.sorter=sessions.admin=session;persist("sorter");
   showSession("sorter");showSession("admin");
  }else{persist(role);showSession(role)}
 }catch(e){try{await request("/auth/v1/logout?scope=local",{},session.token)}catch{}if(sessions[role]===session)clearSession(role);throw e}
}
async function logout(role){const s=sessions[role];if(!s)return;clearSession(role);try{await request("/auth/v1/logout?scope=local",{},s.token)}catch(e){message(role==="sorter"?"checkinMessage":"adminMessage","Local sign-out completed; server revocation could not be confirmed.")}}
async function signin(e,role,user,pw,msg){e.preventDefault();const btn=e.target.querySelector("button");btn.disabled=true;try{await login(role,$(user).value.trim(),$(pw).value,role==="sorter"&&$("sharedDevice").checked);hide(msg);if(role==="sorter")$("driverId").focus()}catch(x){message(msg,x.message)}finally{$(pw).value="";btn.disabled=false}}
$("sorterLogin").onsubmit=e=>signin(e,"sorter","sorterName","sorterPassword","checkinMessage");
$("adminLogin").onsubmit=e=>signin(e,"admin","adminUser","adminPassword","adminMessage");
$("sorterLogout").onclick=()=>logout("sorter");$("adminLogout").onclick=()=>logout("admin");

/* ---------- Password reset (Supabase Auth built-in endpoints) ---------- */
async function forgot(userId,msg){const email=$(userId).value.trim();if(!email){message(msg,"Enter your email above first, then tap Forgot password.");return}try{await request("/auth/v1/recover?redirect_to="+encodeURIComponent(location.origin+location.pathname),{email});message(msg,"If that email has an account, a reset link has been sent. Open it on this device.","success")}catch(e){message(msg,e.message)}}
$("sorterForgot").onclick=()=>forgot("sorterName","checkinMessage");
$("adminForgot").onclick=()=>forgot("adminUser","adminMessage");
let recoveryToken=null;
(function handleRecoveryLink(){
 const h=new URLSearchParams(location.hash.replace(/^#/,""));
 if(!h.toString())return;
 if(h.get("error_description")){message("checkinMessage",h.get("error_description").replace(/\+/g," "));history.replaceState(null,"",location.pathname+location.search);return}
 if(h.get("type")==="recovery"&&h.get("access_token")){recoveryToken=h.get("access_token");try{localStorage.removeItem(key)}catch{}history.replaceState(null,"",location.pathname+location.search);$("recoveryPanel").hidden=false}
})();
$("recoveryForm").onsubmit=async e=>{e.preventDefault();const p1=$("newPassword").value,p2=$("newPassword2").value;if(p1.length<8){message("recoveryMessage","Use at least 8 characters.");return}if(p1!==p2){message("recoveryMessage","The two passwords do not match.");return}const btn=e.target.querySelector("button");btn.disabled=true;try{await request("/auth/v1/user",{password:p1},recoveryToken,"PUT");try{await request("/auth/v1/logout?scope=local",{},recoveryToken)}catch{}recoveryToken=null;clearSession("sorter");clearSession("admin");e.target.reset();$("recoveryPanel").hidden=true;message("checkinMessage","Password updated. Please sign in with your new password.","success")}catch(x){message("recoveryMessage",x.message)}finally{btn.disabled=false}};

/* ---------- Tabs ---------- */
document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>{document.querySelectorAll(".tab").forEach(x=>{x.classList.toggle("active",x===b);x.setAttribute("aria-selected",String(x===b))});$("checkinView").hidden=b.dataset.view!=="checkin";$("supervisorView").hidden=b.dataset.view!=="supervisor";if(b.dataset.view==="supervisor"&&sessions.admin)loadAdmin();if(b.dataset.view==="checkin"&&sessions.sorter){$("queueContent").hidden=true;loadQueue()}});

/* ---------- Sorter: arrival list and check-in ---------- */
let queueRequest=0;
async function loadQueue(){const n=++queueRequest,s=sessions.sorter;if(!s)return;try{const d=await api("/api/checkins/today",{},"sorter");if(n!==queueRequest||sessions.sorter!==s)return;if(!Array.isArray(d.arrivals)||!d.date)throw Error("Invalid arrival list response.");$("queueContent").hidden=d.visible!==true;if(d.visible!==true){$("queueBody").textContent="";$("queueCount").textContent=$("latestNumber").textContent="—";$("queueDate").textContent="Arrival list restricted by supervisor. You can still check in drivers.";return}const rows=d.arrivals.slice().sort((a,b)=>a.entryNumber-b.entryNumber);$("queueDate").textContent=d.date+" · Warehouse local time";$("queueCount").textContent=rows.length;$("latestNumber").textContent=rows.length?rows.at(-1).entryNumber:"—";$("queueBody").innerHTML=rows.map(x=>`<tr><td>${esc(x.entryNumber)}</td><td>${esc(x.driverId??"Unverified")}</td><td>${esc(x.driverName)}</td><td>${esc(clock(x.arrivalTime))}</td></tr>`).join("")||'<tr><td colspan="4">No arrivals yet today.</td></tr>'}catch(e){if(n===queueRequest&&sessions.sorter===s){$("queueContent").hidden=true;$("queueBody").textContent="";$("queueDate").textContent="Unable to refresh: "+e.message;}}}
$("queueRefresh").onclick=loadQueue;
function toggleGuest(checked,idWrap,idInput,nameWrap,nameInput){$(idWrap).hidden=checked;$(idInput).required=!checked;$(idInput).disabled=checked;$(nameWrap).hidden=!checked;$(nameInput).required=checked;$(nameInput).disabled=!checked}
$("guestCheck").onchange=()=>toggleGuest($("guestCheck").checked,"idField","driverId","guestField","guestName");$("guestCheck").onchange();
$("checkinForm").onsubmit=async e=>{e.preventDefault();const s=sessions.sorter;if(!s)return;const guest=$("guestCheck").checked, value=guest?$("guestName").value.trim():normId($("driverId").value);$("submitBtn").disabled=true;$("receipt").hidden=true;try{const d=await api("/api/checkins",{method:"POST",body:JSON.stringify({driverId:guest?null:value,guestName:guest?value:null})},"sorter");if(sessions.sorter!==s)return;if(!Number.isSafeInteger(d.entryNumber)||d.entryNumber<1||!d.arrivalTime)throw Error("Could not confirm arrival number. Refresh before retrying.");$("receiptNumber").textContent="#"+d.entryNumber;$("receiptDetails").textContent=value+(guest?" · Unverified":"")+" · "+clock(d.arrivalTime)+" · Number at check-in";$("receipt").hidden=false;message("checkinMessage","Arrival confirmed.","success");if(navigator.vibrate)navigator.vibrate(120);$("driverId").value=$("guestName").value="";$("guestCheck").checked=false;$("guestCheck").onchange();$("driverId").focus()}catch(x){message("checkinMessage",x.message);if(navigator.vibrate)navigator.vibrate([80,60,80])}finally{$("submitBtn").disabled=false;loadQueue()}};

/* ---------- Confirmation dialog (replaces confirm()) ---------- */
function confirmBox(text,okLabel){const d=$("confirmDialog");if(d.open)return Promise.resolve(false);if(typeof d.showModal!=="function")return Promise.resolve(confirm(text));$("confirmText").textContent=text;$("confirmOk").textContent=okLabel||"Confirm";return new Promise(res=>{d.returnValue="";d.onclose=()=>res(d.returnValue==="ok");d.showModal()})}
$("confirmOk").onclick=()=>$("confirmDialog").close("ok");
$("confirmCancel").onclick=()=>$("confirmDialog").close("cancel");

/* ---------- Supervisor: drivers ---------- */
let drivers=[],arrivals=[],visibility=null,arrivalRequest=0,editTarget=null;
async function loadAdmin(){const s=sessions.admin;if(!s)return false;try{const [a,d]=await Promise.all([api("/api/admin/summary",{},"admin"),api("/api/admin/drivers",{},"admin")]);if(sessions.admin!==s)return false;$("arrivalCount").textContent=a.todayArrivals??"—";$("driverCount").textContent=a.activeDrivers??"—";drivers=d.drivers||[];render();await Promise.all([loadArrivals(),loadVisibility()]);return true}catch(e){message("adminMessage",e.message);return false}}
function render(){const q=$("driverSearch").value.toLowerCase(),all=$("showInactive").checked;$("driversBody").innerHTML=drivers.filter(x=>(all||x.active!==false)&&(x.driverId+" "+x.name).toLowerCase().includes(q)).map(x=>x.active===false?`<tr><td>${esc(x.driverId)}</td><td>${esc(x.name)}</td><td>Inactive</td><td><button data-reactivate="${esc(x.driverId)}">Reactivate</button></td></tr>`:`<tr><td>${esc(x.driverId)}</td><td>${esc(x.name)}</td><td>Active</td><td><button data-edit="${esc(x.driverId)}">Edit</button> <button data-remove="${esc(x.driverId)}">Remove</button></td></tr>`).join("")||'<tr><td colspan="4">No drivers found.</td></tr>'}
$("driverSearch").oninput=render;$("showInactive").onchange=render;$("refreshBtn").onclick=()=>{hide("adminMessage");loadAdmin()};
$("driverForm").onsubmit=async e=>{e.preventDefault();hide("adminMessage");const id=normId($("editDriverId").value),name=$("editDriverName").value.trim();try{await api("/api/admin/drivers",{method:"POST",body:JSON.stringify({driverId:id,name})},"admin");e.target.reset();if(await loadAdmin())message("adminMessage","Driver "+id+" saved.","success")}catch(x){message("adminMessage",x.message)}};
$("driversBody").onclick=async e=>{
 const btn=e.target.closest("button");if(!btn)return;
 const edit=btn.dataset.edit,remove=btn.dataset.remove,react=btn.dataset.reactivate;
 if(remove){if(!await confirmBox("Remove "+remove+" from the driver list? Historical arrivals will be retained.","Remove"))return;btn.disabled=true;hide("adminMessage");try{await api("/api/admin/drivers/"+encodeURIComponent(remove),{method:"DELETE"},"admin");if(await loadAdmin())message("adminMessage","Driver "+remove+" removed.","success")}catch(x){message("adminMessage",x.message);btn.disabled=false}return}
 if(react){const d=drivers.find(x=>x.driverId===react);if(!d)return;btn.disabled=true;hide("adminMessage");try{await api("/api/admin/drivers",{method:"POST",body:JSON.stringify({driverId:d.driverId,name:d.name})},"admin");await loadAdmin();const now=drivers.find(x=>x.driverId===react);if(now&&now.active===false)message("adminMessage","The database kept "+react+" inactive. Reactivation needs a database function (see README).");else message("adminMessage","Driver "+react+" reactivated.","success")}catch(x){message("adminMessage",x.message);btn.disabled=false}return}
 if(!edit)return;const d=drivers.find(x=>x.driverId===edit);if(d){$("editDriverId").value=d.driverId;$("editDriverName").value=d.name;$("editDriverName").focus()}};

/* ---------- Supervisor: arrivals and CSV ---------- */
$("arrivalDate").value=localDate();let lastToday=localDate();
async function loadVisibility(){const s=sessions.admin;if(!s)return;$("visibilityBtn").disabled=true;try{const d=await rpc("fo_v10_visibility",{p_visible:null},"admin");if(sessions.admin!==s)return;visibility=d.visible===true;$("visibilityLabel").textContent=visibility?"Authorized — sorters can view full arrivals":"Restricted — sorters cannot view the list";$("visibilityBtn").textContent=visibility?"Disable list":"Enable list";$("visibilityBtn").setAttribute("aria-pressed",String(visibility));$("visibilityBtn").disabled=false}catch(e){$("visibilityLabel").textContent="Could not verify access";message("adminMessage",e.message)}}
$("visibilityBtn").onclick=async()=>{const s=sessions.admin;if(!s||visibility===null)return;if(!await confirmBox(visibility?"Restrict sorter access to arrivals?":"Authorize all signed-in sorters to view the full current arrival list?",visibility?"Disable":"Enable")||sessions.admin!==s)return;$("visibilityBtn").disabled=true;try{await rpc("fo_v10_visibility",{p_visible:!visibility},"admin");await loadVisibility();loadQueue()}catch(e){message("adminMessage",e.message);await loadVisibility()}};
async function loadArrivals(){const s=sessions.admin,date=$("arrivalDate").value,n=++arrivalRequest;if(!s||!date)return;try{const d=await api("/api/admin/arrivals?date="+encodeURIComponent(date),{},"admin");if(sessions.admin!==s||$("arrivalDate").value!==date||n!==arrivalRequest)return;arrivals=d.arrivals||[];$("arrivalsBody").innerHTML=arrivals.map(x=>`<tr><td>${esc(x.entryNumber)}</td><td>${esc(x.driverId??"Unverified")}</td><td>${esc(x.driverName)}</td><td>${esc(x.sorterName)}</td><td>${esc(clock(x.arrivalTime))}</td><td><button data-arrival-edit="${esc(x.id)}">Edit</button> <button class="danger-action" data-arrival-remove="${esc(x.id)}">Remove</button></td></tr>`).join("")||'<tr><td colspan="6">No arrivals.</td></tr>'}catch(e){if(n===arrivalRequest&&sessions.admin===s){arrivals=[];$("arrivalsBody").textContent="";message("adminMessage",e.message)}}}
function cancelEdit(){editTarget=null;$("arrivalEditForm").hidden=true}
$("arrivalDate").onchange=()=>{cancelEdit();$("auditPanel").hidden=true;$("auditBody").textContent="";arrivals=[];$("arrivalsBody").textContent="";loadArrivals()};
$("cancelArrivalEdit").onclick=cancelEdit;
$("editGuestCheck").onchange=()=>toggleGuest($("editGuestCheck").checked,"editArrivalIdField","editArrivalDriverId","editArrivalNameField","editArrivalName");
$("arrivalsBody").onclick=async e=>{const id=e.target.dataset.arrivalEdit||e.target.dataset.arrivalRemove,row=arrivals.find(x=>x.id===id);if(!row||!sessions.admin)return;const date=$("arrivalDate").value,s=sessions.admin;
if(e.target.dataset.arrivalEdit){editTarget={id,date};$("editArrivalNumber").textContent="#"+row.entryNumber;$("editGuestCheck").checked=row.driverId===null;$("editArrivalDriverId").value=row.driverId??"";$("editArrivalName").value=row.driverId===null?row.driverName:"";$("editGuestCheck").onchange();$("arrivalEditForm").hidden=false;$("arrivalEditForm").scrollIntoView({block:"nearest"});return}
if(!await confirmBox("Remove arrival #"+row.entryNumber+"? Remaining arrivals will be renumbered and the removed record retained in audit history.","Remove")||sessions.admin!==s)return;e.target.disabled=true;try{await rpc("fo_v10_remove",{p_id:id,p_date:date},"admin");cancelEdit();message("adminMessage","Arrival removed; remaining numbers updated.","success");await loadAdmin();refreshAudit();loadQueue()}catch(x){message("adminMessage",x.message)}finally{e.target.disabled=false}};
$("arrivalEditForm").onsubmit=async e=>{e.preventDefault();if(!editTarget||!sessions.admin)return;const btn=e.target.querySelector('button[type="submit"]'),guest=$("editGuestCheck").checked,target=editTarget;btn.disabled=true;try{await rpc("fo_v10_edit",{p_id:target.id,p_date:target.date,p_driver_id:guest?null:normId($("editArrivalDriverId").value),p_guest_name:guest?$("editArrivalName").value.trim():null},"admin");cancelEdit();message("adminMessage","Arrival corrected.","success");await loadAdmin();refreshAudit();loadQueue()}catch(x){message("adminMessage",x.message)}finally{btn.disabled=false}};
$("resetBtn").onclick=async()=>{const s=sessions.admin;if(!s)return;if(!await confirmBox("Reset TODAY’s arrivals (warehouse local date)? All current arrivals will be archived. Drivers can check in again from #1. This affects every phone.","Reset arrivals")||sessions.admin!==s)return;$("resetBtn").disabled=true;try{const d=await rpc("fo_v10_reset",{},"admin");cancelEdit();$("arrivalDate").value=d.date;message("adminMessage",d.count+" arrivals archived. Next arrival starts at #1.","success");await loadAdmin();refreshAudit();loadQueue()}catch(e){message("adminMessage",e.message)}finally{$("resetBtn").disabled=false}};
function csvCell(v){let s=String(v??"");if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
function downloadCsv(rows,name){const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["\ufeff"+rows.map(r=>r.map(csvCell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
$("exportBtn").onclick=async()=>{const date=$("arrivalDate").value,s=sessions.admin;try{const d=await api("/api/admin/arrivals?date="+encodeURIComponent(date),{},"admin");if(sessions.admin!==s)return;downloadCsv([["Arrival No.","Date","Driver ID","Driver Name","Sorter Name","Arrival Time (local)","Arrival Time (ISO)","Status"],...(d.arrivals||[]).map(x=>[x.entryNumber,date,x.driverId,x.driverName,x.sorterName,clock(x.arrivalTime),x.arrivalTime,x.driverId===null?"Unverified":"Verified"])],"FO_Arrivals_"+date+".csv")}catch(x){message("adminMessage",x.message)}};
function auditText(x){if(!x)return "—";if("visible" in x)return x.visible?"Visible":"Restricted";return "#"+x.entry_number+" · "+(x.driver_id??"Unverified")+" · "+x.driver_name+" · "+x.sorter_name+" · "+clock(x.checkin_time)}
async function refreshAudit(){if($("auditPanel").hidden||!sessions.admin)return;const s=sessions.admin,date=$("arrivalDate").value;try{const d=await rpc("fo_v10_history",{p_date:date},"admin");if(sessions.admin!==s||$("arrivalDate").value!==date||$("auditPanel").hidden)return;$("auditBody").innerHTML=(d.events||[]).map(x=>`<tr><td>${esc(x.action)}</td><td>${esc(x.actor)}</td><td>${esc(clock(x.eventTime))}</td><td>${esc(auditText(x.before))}</td><td>${esc(auditText(x.after))}</td></tr>`).join("")||'<tr><td colspan="5">No changes recorded.</td></tr>'}catch(e){message("adminMessage",e.message)}}
$("auditBtn").onclick=()=>{$("auditPanel").hidden=!$("auditPanel").hidden;if(!$("auditPanel").hidden)refreshAudit();else $("auditBody").textContent=""};
$("auditExport").onclick=async()=>{const s=sessions.admin,date=$("arrivalDate").value;try{const d=await rpc("fo_v10_history",{p_date:date},"admin");if(sessions.admin!==s)return;downloadCsv([["Date","Action","Supervisor","Event time","Before record","After record"],...(d.events||[]).map(x=>[date,x.action,x.actor,x.eventTime,JSON.stringify(x.before),JSON.stringify(x.after)])],"FO_Audit_"+date+".csv")}catch(e){message("adminMessage",e.message)}};

/* ---------- Restore, connectivity, timers ---------- */
async function restore(){try{const stored=JSON.parse(localStorage.getItem(key)||"null");if(!stored?.token||!stored.refreshToken)return;stored.restoring=true;sessions.sorter=stored;const d=await rpc("fo_v12_profile",{},"sorter");if(d.canAdmin){clearSession("sorter");message("checkinMessage","Your account now has supervisor access. Sign in again; the combined session will not be remembered on this device.");return}if(!d.canSort||!d.displayName)throw Error("Invalid session");Object.assign(stored,d);delete stored.restoring;persist("sorter");showSession("sorter")}catch(e){if(e.network){sessions.sorter=null;message("checkinMessage","Cannot verify your session. Reconnect and try again.");return}clearSession("sorter")}}
function updateConnection(){const off=navigator.onLine===false;$("offlineBanner").hidden=!off;$("connection").textContent=!ready?"Backend not connected":off?"Offline":"Backend configured"}
window.addEventListener("online",()=>{updateConnection();if(sessions.sorter)loadQueue()});window.addEventListener("offline",()=>{updateConnection();$("queueContent").hidden=true;$("queueBody").textContent="";queueRequest++});
updateConnection();if(ready&&!recoveryToken)restore();
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&sessions.sorter&&!$("checkinView").hidden){$("queueContent").hidden=true;loadQueue()}});
setInterval(()=>{if(sessions.sorter&&!document.hidden&&!$("checkinView").hidden)loadQueue()},15000);
/* Supervisor idle sign-out */
let lastActive=Date.now();
["click","keydown","touchstart","input"].forEach(ev=>document.addEventListener(ev,()=>{lastActive=Date.now()},{passive:true}));
setInterval(async()=>{if(sessions.admin&&Date.now()-lastActive>ADMIN_IDLE_MS){await logout("admin");message("adminMessage","Signed out after 15 minutes of inactivity.")}},30000);
/* Move the arrival-date field forward after midnight */
setInterval(()=>{const t=localDate();if(t===lastToday)return;const follow=$("arrivalDate").value===lastToday;lastToday=t;if(follow){$("arrivalDate").value=t;if(sessions.admin){cancelEdit();$("auditPanel").hidden=true;$("auditBody").textContent="";loadAdmin()}}},60000);
