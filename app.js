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
const ADMIN_MAX_MS=8*60*60000;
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
function clearSession(role){const dual=sessions[role]?.dual===true;sessions[role]=null;if(dual){const other=role==="sorter"?"admin":"sorter";if(sessions[other]?.dual){sessions[other]=null;clearSession(other)}}if(role==="sorter"){try{localStorage.removeItem(key)}catch{}$("sorterLogin").hidden=false;$("sorterWorkspace").hidden=true;$("receipt").hidden=true;clearReceipt();$("driverId").value=$("guestName").value="";$("checkinMessage").hidden=true;$("queueRefresh").disabled=true;$("queueContent").hidden=true;$("queueDate").textContent="Sign in to view today's list.";$("queueCount").textContent=$("latestNumber").textContent="—";$("queueBody").innerHTML='<tr><td colspan="4">Sign in to load arrivals.</td></tr>'}else{$("adminLogin").hidden=false;$("adminWorkspace").hidden=true;drivers=[];arrivals=[];editTarget=null;visibility=null;$("arrivalEditForm").hidden=true;$("editArrivalDriverId").value=$("editArrivalName").value="";$("auditPanel").hidden=true;$("auditBody").textContent="";$("visibilityBtn").disabled=true;$("driversBody").textContent="";$("arrivalsBody").textContent="";$("arrivalCount").textContent=$("driverCount").textContent="—";clearAdminExtras()}}

/* ---------- Network (with timeout) ---------- */
async function request(path,body,token,method="POST"){
 if(!ready)throw Error("Backend not configured. Check config.js.");
 const isEdge=path.startsWith("/functions/");
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),isEdge?45000:REQUEST_TIMEOUT_MS);
 let r;
 try{r=await fetch(API+path,{method,cache:"no-store",signal:ctl.signal,headers:{"Content-Type":"application/json",apikey:PUBLIC_KEY,...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body||{})})}
 catch(e){clearTimeout(timer);const err=Error(e.name==="AbortError"?(isEdge?"Staff request timed out. It may have completed; check the account status before retrying.":"The request timed out. Check your signal. If you were checking in a driver, refresh the arrival list before retrying, as it may have saved."):"Cannot reach the server. Check your connection and try again.");err.network=true;throw err}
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
async function rpc(name,args,role){
 const s=sessions[role];if(!s)throw Error("Please sign in.");
 try{
  if(Date.now()+60000>=s.expiresAt)await refresh(role);
  if(sessions[role]!==s)throw Error("Session changed.");
  try{return await request("/rest/v1/rpc/"+name,args,s.token)}
  catch(e){if(e.status!==401)throw e;if(sessions[role]!==s)throw Error("Session changed.");await refresh(role);if(sessions[role]!==s)throw Error("Session changed.");return await request("/rest/v1/rpc/"+name,args,s.token)}
 }catch(e){if(sessions[role]===s&&/unauthorized (account|sorter)|supervisor access required|supervisor session expired|session revoked|password change required/i.test(e.message))clearSession(role);throw e}
}
async function edgeCall(body,role){
 const s=sessions[role];if(!s)throw Error("Please sign in.");
 if(Date.now()+60000>=s.expiresAt)await refresh(role);
 if(sessions[role]!==s)throw Error("Session changed.");
 // Mutations are not automatically retried after a network error.
 try{const r=await request("/functions/v1/fo-staff-admin",body,s.token);if(sessions[role]!==s)throw Error("Session changed.");return r}
 catch(e){if(sessions[role]===s&&/unauthorized account|supervisor session expired|session revoked/i.test(e.message))clearSession(role);throw e}
}
async function api(path,opt={},role){
 const body=opt.body?JSON.parse(opt.body):{};
 if(path==="/api/auth/session")return rpc("fo_v13_profile",{},role);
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
function showSession(role){
 const s=sessions[role];
 if(role==="sorter"){$("sorterLogin").hidden=true;$("sorterWorkspace").hidden=false;$("signedInName").textContent=s.displayName;$("queueRefresh").disabled=false;loadQueue()}
 else{$("adminLogin").hidden=true;$("adminWorkspace").hidden=false;$("adminIdentity").textContent=s.displayName;lastActive=Date.now();$("staffNav").hidden=s.canManageStaff!==true;setAdminSection("dashboard");loadAdmin()}
}
async function login(role,user,password,shared){
 if(pendingPassword)throw Error("Finish or cancel password setup first.");
 const d=await request("/auth/v1/token?grant_type=password",{email:user,password});
 const session=sessionData(d);session.shared=!!shared;sessions[role]=session;
 try{
  const p=await rpc("fo_v13_profile",{},role);
  if(!p.displayName||!(role==="sorter"?p.canSort:p.canAdmin))throw Error("This account does not have the selected role.");
  Object.assign(session,p);
  if(p.needsPasswordChange){openPendingPassword(session,role);return}
  if(p.canAdmin){
   if(!p.freshAdmin)throw Error("Supervisor access was updated. Please sign in again.");
   await rpc("fo_v13_begin_admin",{},role);
   if(sessions[role]!==session)throw Error("Session changed.");
   session.adminStartedAt=Date.now();
  }
  session.dual=p.canSort===true&&p.canAdmin===true;
  if(session.dual){
   // Privileged tokens remain in memory. Same Auth session for both views.
   session.shared=true;
   sessions.sorter=sessions.admin=session;persist("sorter");
   showSession("sorter");showSession("admin");
  }else{persist(role);showSession(role)}
 }catch(e){try{await request("/auth/v1/logout?scope=local",{},session.token)}catch{}if(sessions[role]===session)clearSession(role);throw e}
}
async function logout(role){
 const s=sessions[role];if(!s)return;
 clearSession(role);
 try{if(s.canAdmin)await request("/rest/v1/rpc/fo_v13_end_admin",{},s.token)}catch{}
 try{await request("/auth/v1/logout?scope=local",{},s.token)}
 catch(e){message(role==="sorter"?"checkinMessage":"adminMessage","Local sign-out completed; server sign-out could not be confirmed.")}
}
async function signin(e,role,user,pw,msg){e.preventDefault();const btn=e.target.querySelector("button");btn.disabled=true;try{await login(role,$(user).value.trim(),$(pw).value,role==="sorter"&&$("sharedDevice").checked);hide(msg);if(role==="sorter"&&!pendingPassword)$("driverId").focus()}catch(x){message(msg,x.message)}finally{$(pw).value="";btn.disabled=false}}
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
$("recoveryForm").onsubmit=async e=>{e.preventDefault();const p1=$("newPassword").value,p2=$("newPassword2").value;if(p1.length<14||p1.length>128){message("recoveryMessage","Use 14–128 characters.");return}if(p1!==p2){message("recoveryMessage","The two passwords do not match.");return}const btn=e.target.querySelector("button");btn.disabled=true;try{const profile=await request("/rest/v1/rpc/fo_v13_profile",{},recoveryToken);if(profile.needsPasswordChange)await request("/functions/v1/fo-staff-admin",{action:"change_password",password:p1},recoveryToken);else await request("/auth/v1/user",{password:p1},recoveryToken,"PUT");try{await request("/auth/v1/logout?scope=local",{},recoveryToken)}catch{}recoveryToken=null;clearSession("sorter");clearSession("admin");e.target.reset();$("recoveryPanel").hidden=true;message("checkinMessage","Password updated. Please sign in with your new password.","success")}catch(x){message("recoveryMessage",x.message)}finally{btn.disabled=false}};

/* ---------- Tabs ---------- */
document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>{if(pendingPassword)return;document.querySelectorAll(".tab").forEach(x=>{x.classList.toggle("active",x===b);x.setAttribute("aria-selected",String(x===b))});$("checkinView").hidden=b.dataset.view!=="checkin";$("supervisorView").hidden=b.dataset.view!=="supervisor";if(b.dataset.view==="supervisor"&&sessions.admin)loadAdmin();if(b.dataset.view==="checkin"&&sessions.sorter){$("queueContent").hidden=true;loadQueue()}});

/* ---------- Sorter: arrival list and check-in ---------- */
let queueRequest=0;
async function loadQueue(){const n=++queueRequest,s=sessions.sorter;if(!s)return;try{const d=await api("/api/checkins/today",{},"sorter");if(n!==queueRequest||sessions.sorter!==s)return;if(!Array.isArray(d.arrivals)||!d.date)throw Error("Invalid arrival list response.");$("queueContent").hidden=d.visible!==true;if(d.visible!==true){$("queueBody").textContent="";$("queueCount").textContent=$("latestNumber").textContent="—";$("queueDate").textContent="Arrival list restricted by supervisor. You can still check in drivers.";return}const rows=d.arrivals.slice().sort((a,b)=>a.entryNumber-b.entryNumber);$("queueDate").textContent=d.date+" · Warehouse local time";$("queueCount").textContent=rows.length;$("latestNumber").textContent=rows.length?rows.at(-1).entryNumber:"—";$("queueBody").innerHTML=rows.map(x=>`<tr><td>${esc(x.entryNumber)}</td><td>${esc(x.driverId??"Unverified")}</td><td>${esc(x.driverName)}</td><td>${esc(clock(x.arrivalTime))}</td></tr>`).join("")||'<tr><td colspan="4">No arrivals yet today.</td></tr>'}catch(e){if(n===queueRequest&&sessions.sorter===s){$("queueContent").hidden=true;$("queueBody").textContent="";$("queueDate").textContent="Unable to refresh: "+e.message;}}}
$("queueRefresh").onclick=loadQueue;
function toggleGuest(checked,idWrap,idInput,nameWrap,nameInput){$(idWrap).hidden=checked;$(idInput).required=!checked;$(idInput).disabled=checked;$(nameWrap).hidden=!checked;$(nameInput).required=checked;$(nameInput).disabled=!checked}
$("guestCheck").onchange=()=>toggleGuest($("guestCheck").checked,"idField","driverId","guestField","guestName");$("guestCheck").onchange();
$("checkinForm").onsubmit=async e=>{e.preventDefault();const s=sessions.sorter;if(!s)return;const guest=$("guestCheck").checked, value=guest?$("guestName").value.trim():normId($("driverId").value);$("submitBtn").disabled=true;clearReceipt();prepareReceiptSound();try{const d=await api("/api/checkins",{method:"POST",body:JSON.stringify({driverId:guest?null:value,guestName:guest?value:null})},"sorter");if(sessions.sorter!==s)return;if(!Number.isSafeInteger(d.entryNumber)||d.entryNumber<1||!d.arrivalTime)throw Error("Could not confirm arrival number. Refresh before retrying.");showReceipt(d,value,guest,s);message("checkinMessage","Arrival confirmed.","success");if(navigator.vibrate)navigator.vibrate(120);$("driverId").value=$("guestName").value="";$("guestCheck").checked=false;$("guestCheck").onchange();$("driverId").focus()}catch(x){message("checkinMessage",x.message);if(navigator.vibrate)navigator.vibrate([80,60,80])}finally{$("submitBtn").disabled=false;loadQueue()}};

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
function renderArrivals(){
 const q=$("arrivalSearch").value.trim().toLowerCase();
 const list=arrivals.filter(x=>!q||[x.entryNumber,x.driverId,x.driverName,x.sorterName].map(v=>String(v??"")).join(" ").toLowerCase().includes(q));
 $("arrivalResultCount").textContent=list.length+" of "+arrivals.length+" arrivals";
 $("arrivalsBody").innerHTML=list.map(x=>`<tr><td>${esc(x.entryNumber)}</td><td>${esc(x.driverId??"Unverified")}</td><td>${esc(x.driverName)}</td><td>${esc(x.sorterName)}</td><td>${esc(clock(x.arrivalTime))}</td><td><button data-arrival-edit="${esc(x.id)}">Edit</button> <button class="danger-action" data-arrival-remove="${esc(x.id)}">Remove</button></td></tr>`).join("")||'<tr><td colspan="6">No matching arrivals.</td></tr>';
}
async function loadArrivals(){const s=sessions.admin,date=$("arrivalDate").value,n=++arrivalRequest;if(!s||!date)return;try{const d=await api("/api/admin/arrivals?date="+encodeURIComponent(date),{},"admin");if(sessions.admin!==s||$("arrivalDate").value!==date||n!==arrivalRequest)return;arrivals=d.arrivals||[];renderArrivals()}catch(e){if(n===arrivalRequest&&sessions.admin===s){arrivals=[];renderArrivals();message("adminMessage",e.message)}}}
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
async function refreshAudit(){if($("auditPanel").hidden||!sessions.admin)return;const s=sessions.admin,date=$("auditDate").value;try{const d=await rpc("fo_v10_history",{p_date:date},"admin");if(sessions.admin!==s||$("auditDate").value!==date||$("auditPanel").hidden)return;$("auditBody").innerHTML=(d.events||[]).map(x=>`<tr><td>${esc(x.action)}</td><td>${esc(x.actor)}</td><td>${esc(clock(x.eventTime))}</td><td>${esc(auditText(x.before))}</td><td>${esc(auditText(x.after))}</td></tr>`).join("")||'<tr><td colspan="5">No changes recorded.</td></tr>'}catch(e){message("adminMessage",e.message)}}
$("auditBtn").onclick=()=>{$("auditPanel").hidden=!$("auditPanel").hidden;if(!$("auditPanel").hidden)refreshAudit();else $("auditBody").textContent=""};
$("auditExport").onclick=async()=>{const s=sessions.admin,date=$("auditDate").value;try{const d=await rpc("fo_v10_history",{p_date:date},"admin");if(sessions.admin!==s)return;downloadCsv([["Date","Action","Supervisor","Event time","Before record","After record"],...(d.events||[]).map(x=>[date,x.action,x.actor,x.eventTime,JSON.stringify(x.before),JSON.stringify(x.after)])],"FO_Audit_"+date+".csv")}catch(e){message("adminMessage",e.message)}};

/* ---------- V13 confirmation receipt and optional chime ---------- */
let receiptAudio=null;
try{$("receiptSound").checked=localStorage.getItem("fo_receipt_sound")==="on"}catch{}
$("receiptSound").onchange=()=>{try{localStorage.setItem("fo_receipt_sound",$("receiptSound").checked?"on":"off")}catch{}prepareReceiptSound()};
function prepareReceiptSound(){if(!$("receiptSound").checked)return;try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;if(!receiptAudio)receiptAudio=new AC();if(receiptAudio.state==="suspended")receiptAudio.resume().catch(()=>{})}catch{}}
function playReceiptSound(){if(!$("receiptSound").checked||!receiptAudio||receiptAudio.state!=="running")return;try{const o=receiptAudio.createOscillator(),g=receiptAudio.createGain();o.type="sine";o.frequency.value=740;g.gain.setValueAtTime(.07,receiptAudio.currentTime);g.gain.exponentialRampToValueAtTime(.001,receiptAudio.currentTime+.16);o.connect(g);g.connect(receiptAudio.destination);o.start();o.stop(receiptAudio.currentTime+.18)}catch{}}
function clearReceipt(){$("receipt").hidden=true;["receiptNumber","receiptDriverId","receiptDriverName","receiptTime","receiptSorter","receiptDetails"].forEach(id=>$(id).textContent="")}
function showReceipt(d,value,guest,s){
 $("receiptNumber").textContent="#"+d.entryNumber;
 $("receiptDriverId").textContent=guest?"Unverified":d.driverId||value;
 $("receiptDriverName").textContent=d.driverName||(guest?value:"—");
 $("receiptTime").textContent=clock(d.arrivalTime);
 $("receiptSorter").textContent=d.sorterName||s.displayName;
 $("receiptDetails").textContent="Number at check-in · Ready for the next driver";
 $("receipt").hidden=false;playReceiptSound();
}

/* ---------- Temporary password setup: no privileged access before completion ---------- */
let pendingPassword=null;
function openPendingPassword(s,role){
 const prior=[...new Set(Object.values(sessions).filter(x=>x&&x!==s))];
 clearSession("sorter");clearSession("admin");
 prior.forEach(x=>{if(x.canAdmin)request("/rest/v1/rpc/fo_v13_end_admin",{},x.token).catch(()=>{});request("/auth/v1/logout?scope=local",{},x.token).catch(()=>{})});
 pendingPassword={session:s,role};
 $("pendingPasswordName").textContent=s.displayName;
 $("pendingPasswordForm").reset();hide("pendingPasswordMessage");
 $("checkinView").hidden=$("supervisorView").hidden=true;$("pendingPasswordPanel").hidden=false;
 $("permanentPassword").focus();
}
async function closePendingPassword(done){
 const p=pendingPassword;if(!p)return;
 pendingPassword=null;$("pendingPasswordPanel").hidden=true;$("pendingPasswordForm").reset();
 $("pendingPasswordName").textContent="";hide("pendingPasswordMessage");
 const target=p.role==="admin"?"supervisor":"checkin";document.querySelectorAll(".tab").forEach(b=>{if(b.dataset.view===target)b.click()});
 // Remove local state even if the network is unavailable.
 try{await request("/auth/v1/logout?scope=local",{},p.session.token)}catch{}
 if(done)message(p.role==="admin"?"adminMessage":"checkinMessage","Password set. Sign in again with your new password.","success");
}
$("pendingCancel").onclick=()=>closePendingPassword(false);
$("pendingPasswordForm").onsubmit=async e=>{
 e.preventDefault();const pending=pendingPassword;if(!pending)return;
 const p=$("permanentPassword").value,q=$("permanentPassword2").value;
 if(p.length<14||p.length>128||p.trim()!==p||/^Fo9![A-Za-z0-9_-]{24}$/.test(p)){message("pendingPasswordMessage","Use a new unique password of 14–128 characters, different from your temporary password.");return}
 if(p!==q){message("pendingPasswordMessage","The passwords do not match.");return}
 const btn=e.target.querySelector('button[type="submit"]');btn.disabled=true;
 try{await request("/functions/v1/fo-staff-admin",{action:"change_password",password:p},pending.session.token);if(pendingPassword===pending)await closePendingPassword(true)}
 catch(x){if(pendingPassword===pending)message("pendingPasswordMessage",x.message)}
 finally{btn.disabled=false;$("permanentPassword").value=$("permanentPassword2").value=""}
};

/* ---------- Supervisor navigation ---------- */
let adminSection="dashboard",historyDate=localDate();
const sectionIds={dashboard:"adminDashboard",live:"arrivalsScreen",history:"arrivalsScreen",drivers:"driversScreen",staff:"staffScreen",reports:"reportScreen",settings:"settingsScreen"};
function setAdminSection(section){
 if(!sessions.admin||!sectionIds[section]||(section==="staff"&&!sessions.admin.canManageStaff))return;
 if(adminSection==="history")historyDate=$("arrivalDate").value||historyDate;
 adminSection=section;
 document.querySelectorAll(".admin-section").forEach(b=>{const active=b.dataset.section===section;b.classList.toggle("active",active);if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
 for(const id of new Set(Object.values(sectionIds)))$(id).hidden=id!==sectionIds[section];
 if(section==="live"||section==="history"){
  cancelEdit();$("arrivalDate").value=section==="live"?localDate():historyDate;
  $("arrivalDate").disabled=section==="live";$("resetBtn").hidden=section!=="live";
  $("arrivalsHeading").textContent=section==="live"?"Live arrivals":"Arrival history";
  $("arrivalSearch").value="";arrivals=[];renderArrivals();loadArrivals();
 }else if(section==="drivers")render();
 else if(section==="staff"){loadStaff();loadStaffAudit()}
 else if(section==="settings"){loadVisibility();if(!$("auditPanel").hidden)refreshAudit()}
}
document.querySelectorAll(".admin-section").forEach(b=>b.onclick=()=>setAdminSection(b.dataset.section));
document.querySelectorAll("[data-go]").forEach(b=>b.onclick=()=>setAdminSection(b.dataset.go));
$("arrivalSearch").oninput=renderArrivals;$("refreshArrivals").onclick=loadArrivals;
$("auditDate").value=localDate();$("auditDate").onchange=()=>{ $("auditBody").textContent="";if(!$("auditPanel").hidden)refreshAudit()};
async function checkAdminTimeout(){
 const s=sessions.admin;if(!s)return;
 if(Date.now()-lastActive>=ADMIN_IDLE_MS||Date.now()-(s.adminStartedAt||0)>=ADMIN_MAX_MS){
  const reason=Date.now()-(s.adminStartedAt||0)>=ADMIN_MAX_MS?"the maximum session duration":"15 minutes of inactivity";
  await logout("admin");if(!sessions.admin)message("adminMessage","Signed out after "+reason+".");
 }
}

/* ---------- Reports: server-filtered date ranges and complete paginated export ---------- */
const REPORT_PAGE=100, EXPORT_PAGE=500, MAX_EXPORT_ROWS=50000;
let reportQuery=null,reportOffset=0,reportTotal=0,reportRequest=0,reportExportBusy=false;
function dayAdd(s,n){const d=new Date(s+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
function reportDates(preset){
 const d=localDate();
 if(preset==="today")return [d,d];
 if(preset==="yesterday"){const prev=dayAdd(d,-1);return [prev,prev]}
 if(preset==="week"){const w=(new Date(d+"T12:00:00Z").getUTCDay()+6)%7;return [dayAdd(d,-w),d]}
 if(preset==="month")return [d.slice(0,7)+"-01",d];
 return [$("reportStart").value,$("reportEnd").value];
}
function invalidateReport(){
 ++reportRequest;reportQuery=null;reportOffset=reportTotal=0;$("reportResults").hidden=true;$("reportExport").disabled=true;
 $("reportBody").textContent="";$("reportPageLabel").textContent="";["reportTotal","reportVerified","reportUnverified","reportArchived","reportFirst","reportLast","reportPeak"].forEach(x=>$(x).textContent="—");
}
function applyPreset(){const [a,b]=reportDates($("reportPreset").value);$("reportStart").value=a;$("reportEnd").value=b;invalidateReport();hide("reportMessage")}
$("reportPreset").onchange=applyPreset;
["reportStart","reportEnd"].forEach(id=>$(id).oninput=()=>{$("reportPreset").value="custom";invalidateReport()});
["reportDriver","reportSorter","reportIncludeReset"].forEach(id=>$(id).oninput=invalidateReport);
applyPreset();
function readReportQuery(){
 const a=$("reportStart").value,b=$("reportEnd").value;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(a)||!/^\d{4}-\d{2}-\d{2}$/.test(b)||a>b||(Date.parse(b)-Date.parse(a))/86400000>365)throw Error("Choose a valid date range of up to 366 days.");
 return {p_start:a,p_end:b,p_driver:$("reportDriver").value.trim(),p_sorter:$("reportSorter").value.trim(),p_include_reset:$("reportIncludeReset").checked};
}
function dateTime(t){if(!t)return "—";return new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",second:"2-digit"}).format(new Date(t))}
async function reportPage(q,offset,limit){return rpc("fo_v13_report",{...q,p_offset:offset,p_limit:limit},"admin")}
async function loadReportPage(q,offset){
 const s=sessions.admin,n=++reportRequest;if(!s)return;
 $("runReport").disabled=true;$("reportPrev").disabled=$("reportNext").disabled=$("reportExport").disabled=true;hide("reportMessage");
 try{
  const d=await reportPage(q,offset,REPORT_PAGE);
  if(sessions.admin!==s||n!==reportRequest)return;
  if(!Array.isArray(d.rows)||!Number.isSafeInteger(d.total)||d.total<0)throw Error("Invalid report response.");
  reportQuery=q;reportOffset=offset;reportTotal=d.total;
  $("reportTotal").textContent=d.total;$("reportVerified").textContent=d.verified;$("reportUnverified").textContent=d.unverified;$("reportArchived").textContent=d.archived;
  $("reportFirst").textContent=dateTime(d.firstArrival);$("reportLast").textContent=dateTime(d.lastArrival);
  $("reportPeak").textContent=Number.isInteger(d.busiestHour)?String(d.busiestHour).padStart(2,"0")+":00–"+String(d.busiestHour).padStart(2,"0")+":59":"—";
  $("reportBody").innerHTML=d.rows.map(x=>`<tr><td>${esc(x.date)}</td><td>${esc(x.entryNumber)}</td><td>${esc(x.driverId??"Unverified")}</td><td>${esc(x.driverName)}</td><td>${esc(x.sorterName)}</td><td>${esc(clock(x.arrivalTime))}</td><td>${esc(x.source)}</td></tr>`).join("")||'<tr><td colspan="7">No matching records.</td></tr>';
  $("reportPageLabel").textContent=d.rows.length?(offset+1)+"–"+(offset+d.rows.length)+" of "+d.total:"0 records";
  $("reportResults").hidden=false;$("reportExport").disabled=reportExportBusy||!d.total;$("reportPrev").disabled=offset===0;$("reportNext").disabled=offset+d.rows.length>=d.total||!d.rows.length;
 }catch(e){if(sessions.admin===s&&n===reportRequest){invalidateReport();message("reportMessage",e.message)}}
 finally{$("runReport").disabled=false}
}
$("reportForm").onsubmit=e=>{e.preventDefault();try{loadReportPage(readReportQuery(),0)}catch(x){message("reportMessage",x.message)}};
$("reportPrev").onclick=()=>{if(reportQuery)loadReportPage(reportQuery,Math.max(0,reportOffset-REPORT_PAGE))};
$("reportNext").onclick=()=>{if(reportQuery)loadReportPage(reportQuery,reportOffset+REPORT_PAGE)};
$("reportExport").onclick=async()=>{
 const s=sessions.admin,q=reportQuery;if(!s||!q||reportExportBusy)return;
 reportExportBusy=true;$("reportExport").disabled=true;hide("reportMessage");
 try{
  let offset=0,expected=null;const rows=[];
  do{
   const d=await reportPage(q,offset,EXPORT_PAGE);
   if(sessions.admin!==s||reportQuery!==q)throw Error("Report changed. Generate it again before exporting.");
   if(!Array.isArray(d.rows)||!Number.isSafeInteger(d.total)||d.total<0)throw Error("Invalid report response.");
   if(expected===null){expected=d.total;if(expected>MAX_EXPORT_ROWS)throw Error("More than 50,000 records. Export a shorter date range.")}
   if(expected!==d.total||(!d.rows.length&&offset<expected))throw Error("Arrival records changed during export. Please retry.");
   for(const x of d.rows)rows.push([x.date,x.entryNumber,x.driverId,x.driverName,x.sorterName,clock(x.arrivalTime),x.arrivalTime,x.driverId===null?"Unverified":"Verified",x.source]);
   offset+=d.rows.length;
   if(offset>expected)throw Error("Arrival records changed during export. Please retry.");
  }while(offset<expected);
  if(!rows.length)throw Error("No matching records.");
  downloadCsv([["Date","Arrival No.","Driver ID","Driver name","Sorter name","Time (warehouse local)","Timestamp (ISO)","Verification","Record type"],...rows],"FO_Report_"+q.p_start+"_to_"+q.p_end+".csv");
  message("reportMessage",rows.length+" matching arrival records exported.","success");
 }catch(e){if(sessions.admin===s)message("reportMessage",e.message)}
 finally{reportExportBusy=false;$("reportExport").disabled=!reportQuery||!reportTotal}
};

/* ---------- Private owner-only staff management ---------- */
let staffRows=[],staffEditId=null,staffRequest=0,staffAuditRequest=0,staffBusy=false;
const accessLabel=v=>v==="dual"?"Sorter + supervisor":v==="admin"?"Supervisor only":"Sorter only";
function resetStaffForm(){
 staffEditId=null;$("staffForm").reset();$("staffAccess").value="sorter";
 $("staffFormTitle").textContent="Create staff account";$("staffSubmit").textContent="Create account";
 $("staffEmailWrap").hidden=false;$("staffEmail").required=true;$("staffEmail").disabled=false;
 $("staffConfirmWrap").hidden=false;$("staffConfirmed").required=true;$("staffConfirmed").disabled=false;
 $("staffActiveWrap").hidden=true;$("staffActive").checked=true;$("staffCancel").hidden=true;
}
function clearCredential(){
 $("credentialValue").textContent=$("credentialEmail").textContent=$("credentialStatus").textContent="";
 const d=$("credentialDialog");if(d.open){if(typeof d.close==="function")d.close();else d.removeAttribute("open")}
}
function showCredential(d){
 if(typeof d.temporaryPassword!=="string"||!d.temporaryPassword)throw Error("Account changed, but no temporary password was returned. Check the staff list before retrying.");
 $("credentialEmail").textContent=d.email||"";
 $("credentialValue").textContent=d.temporaryPassword;$("credentialStatus").textContent="";
 const dlg=$("credentialDialog");if(typeof dlg.showModal==="function")dlg.showModal();else dlg.setAttribute("open","");
}
$("credentialClose").onclick=clearCredential;
$("credentialDialog").onclose=()=>{$("credentialValue").textContent=$("credentialEmail").textContent=$("credentialStatus").textContent=""};
$("credentialCopy").onclick=async()=>{try{const v=$("credentialValue").textContent;if(!v)return;await navigator.clipboard.writeText(v);$("credentialStatus").textContent="Copied. Clear your clipboard after sharing privately."}catch{$("credentialStatus").textContent="Select and copy the password manually."}};
function renderStaff(){
 $("staffBody").innerHTML=staffRows.map(x=>`<tr><td><strong>${esc(x.name)}</strong>${x.owner?' <span class="status-chip">Owner</span>':""}</td><td>${esc(x.email)}</td><td>${esc(accessLabel(x.access))}</td><td><span class="status-chip ${x.active?"active":"disabled"}">${x.active?"Enabled":"Disabled"}</span>${x.passwordChangeRequired?' <span class="status-chip">Password setup</span>':""}</td><td>${x.owner?"Protected":`<button data-staff-edit="${esc(x.id)}">Edit</button><button data-staff-toggle="${esc(x.id)}">${x.active?"Disable":"Enable"}</button>${x.active?`<button data-staff-reset="${esc(x.id)}">Reset password</button>`:""}`}</td></tr>`).join("")||'<tr><td colspan="5">No staff accounts returned.</td></tr>';
}
async function loadStaff(){
 const s=sessions.admin,n=++staffRequest;if(!s?.canManageStaff)return;
 try{const d=await rpc("fo_v13_staff_list",{},"admin");if(sessions.admin!==s||n!==staffRequest)return;if(!Array.isArray(d.staff))throw Error("Invalid staff list.");staffRows=d.staff;renderStaff()}
 catch(e){if(sessions.admin===s){staffRows=[];renderStaff();message("staffMessage",e.message)}}
}
const staffSnapshot=x=>!x?"—":`${x.name||""} · ${accessLabel(x.access)} · ${x.active?"Enabled":"Disabled"}${x.passwordChangeRequired?" · Password setup":""}`;
async function loadStaffAudit(){
 const s=sessions.admin,n=++staffAuditRequest;if(!s?.canManageStaff)return;
 try{const d=await rpc("fo_v13_staff_audit_log",{},"admin");if(sessions.admin!==s||n!==staffAuditRequest)return;
 $("staffAuditBody").innerHTML=(d.events||[]).map(x=>`<tr><td>${esc(dateTime(x.time))}</td><td>${esc(x.actor)}</td><td>${esc(x.action.replaceAll("_"," "))}</td><td>${esc(staffSnapshot(x.before))}</td><td>${esc(staffSnapshot(x.after))}</td></tr>`).join("")||'<tr><td colspan="5">No staff changes recorded yet.</td></tr>'}
 catch(e){if(sessions.admin===s)message("staffMessage",e.message)}
}
$("staffRefresh").onclick=loadStaff;$("staffAuditRefresh").onclick=loadStaffAudit;$("staffCancel").onclick=resetStaffForm;
$("staffForm").onsubmit=async e=>{
 e.preventDefault();const s=sessions.admin;if(!s?.canManageStaff||staffBusy)return;
 const name=$("staffName").value.trim(),access=$("staffAccess").value,id=staffEditId,active=$("staffActive").checked;
 const email=$("staffEmail").value.trim(),verified=$("staffConfirmed").checked;
 if(!id&&!verified){message("staffMessage","Confirm the staff member's identity and email.");return}
 if(id&&!await confirmBox("Save this staff member's details and permissions? Access changes revoke their earlier website sessions.","Save changes"))return;
 if(sessions.admin!==s||staffBusy)return;staffBusy=true;$("staffSubmit").disabled=true;hide("staffMessage");
 try{
  if(id){await rpc("fo_v13_staff_edit",{p_user_id:id,p_name:name,p_access:access,p_active:active},"admin");if(sessions.admin!==s)return;message("staffMessage","Staff details updated.","success")}
  else{const d=await edgeCall({action:"create",name,email,access,confirmed:verified},"admin");if(sessions.admin!==s)return;showCredential(d);message("staffMessage","Staff account created. Share the temporary password privately.","success")}
  resetStaffForm();await Promise.all([loadStaff(),loadStaffAudit()]);
 }catch(x){if(sessions.admin===s)message("staffMessage",x.message)}
 finally{staffBusy=false;$("staffSubmit").disabled=false}
};
$("staffBody").onclick=async e=>{
 const b=e.target.closest("button");const s=sessions.admin;
 if(!b||!s?.canManageStaff||staffBusy)return;
 const id=b.dataset.staffEdit||b.dataset.staffToggle||b.dataset.staffReset,x=staffRows.find(v=>v.id===id);
 if(!x||x.owner)return;
 if(b.dataset.staffEdit){
  staffEditId=id;$("staffFormTitle").textContent="Edit staff account";$("staffName").value=x.name;$("staffAccess").value=x.access;$("staffActive").checked=x.active;
  $("staffEmailWrap").hidden=true;$("staffEmail").required=false;$("staffEmail").disabled=true;$("staffConfirmWrap").hidden=true;$("staffConfirmed").required=false;$("staffConfirmed").disabled=true;$("staffActiveWrap").hidden=false;$("staffCancel").hidden=false;$("staffSubmit").textContent="Save changes";$("staffName").focus();return
 }
 const reset=!!b.dataset.staffReset;
 if(!await confirmBox(reset?"Reset "+x.name+"'s password? Their earlier website sessions will be blocked, and they must set a new password.":(x.active?"Disable ":"Enable ")+x.name+"? Existing website sessions will be revoked.",reset?"Reset password":x.active?"Disable":"Enable")||sessions.admin!==s||staffBusy)return;
 staffBusy=true;b.disabled=true;hide("staffMessage");
 try{
  if(reset){const d=await edgeCall({action:"reset",userId:id},"admin");if(sessions.admin!==s)return;showCredential(d);message("staffMessage","Password reset. Share the temporary password privately.","success")}
  else{await rpc("fo_v13_staff_edit",{p_user_id:id,p_name:x.name,p_access:x.access,p_active:!x.active},"admin");if(sessions.admin!==s)return;message("staffMessage","Staff account updated.","success")}
  if(staffEditId===id)resetStaffForm();await Promise.all([loadStaff(),loadStaffAudit()]);
 }catch(err){if(sessions.admin===s)message("staffMessage",err.message)}
 finally{staffBusy=false;b.disabled=false}
};
function clearAdminExtras(){
 ++staffRequest;++staffAuditRequest;staffRows=[];staffEditId=null;$("staffNav").hidden=true;
 $("staffBody").textContent=$("staffAuditBody").textContent="";resetStaffForm();clearCredential();hide("staffMessage");hide("reportMessage");invalidateReport();
 $("arrivalSearch").value="";$("arrivalResultCount").textContent="";$("driverSearch").value="";$("editDriverId").value=$("editDriverName").value="";
 $("reportDriver").value=$("reportSorter").value="";$("reportIncludeReset").checked=false;$("reportPreset").value="today";applyPreset();
 $("auditBody").textContent="";$("auditPanel").hidden=true;
 adminSection="dashboard";historyDate=localDate();
}

/* ---------- Restore, connectivity, timers ---------- */
async function restore(){try{const stored=JSON.parse(localStorage.getItem(key)||"null");if(!stored?.token||!stored.refreshToken)return;stored.restoring=true;sessions.sorter=stored;const d=await rpc("fo_v13_profile",{},"sorter");if(d.canAdmin||d.needsPasswordChange){clearSession("sorter");message("checkinMessage","Your account access was updated. Sign in again.");return}if(!d.canSort||!d.displayName)throw Error("Invalid session");Object.assign(stored,d);delete stored.restoring;persist("sorter");showSession("sorter")}catch(e){if(e.network){sessions.sorter=null;message("checkinMessage","Cannot verify your session. Reconnect and try again.");return}clearSession("sorter")}}
function updateConnection(){const off=navigator.onLine===false;$("offlineBanner").hidden=!off;$("connection").textContent=!ready?"Backend not connected":off?"Offline":"Backend configured"}
window.addEventListener("online",()=>{updateConnection();if(sessions.sorter)loadQueue()});window.addEventListener("offline",()=>{updateConnection();$("queueContent").hidden=true;$("queueBody").textContent="";queueRequest++});
updateConnection();if(ready&&!recoveryToken)restore();
document.addEventListener("visibilitychange",()=>{if(!document.hidden){checkAdminTimeout();if(sessions.sorter&&!$("checkinView").hidden){$("queueContent").hidden=true;loadQueue()}}});
setInterval(()=>{if(sessions.sorter&&!document.hidden&&!$("checkinView").hidden)loadQueue()},15000);
/* Supervisor idle sign-out */
let lastActive=Date.now();
["click","keydown","touchstart","input"].forEach(ev=>document.addEventListener(ev,()=>{lastActive=Date.now()},{passive:true}));
setInterval(async()=>{await checkAdminTimeout()},30000);
/* Move the arrival-date field forward after midnight */
setInterval(()=>{const t=localDate();if(t===lastToday)return;const follow=$("arrivalDate").value===lastToday;lastToday=t;if(follow||adminSection==="live"){$("arrivalDate").value=t;if(sessions.admin){cancelEdit();loadArrivals()}}},60000);
