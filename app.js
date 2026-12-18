const $=id=>document.getElementById(id);
const API=(window.FO_CONFIG?.SUPABASE_URL||"").replace(/\/$/,"");
const PUBLIC_KEY=window.FO_CONFIG?.SUPABASE_PUBLISHABLE_KEY||"";
const ready=/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(API)&&PUBLIC_KEY.startsWith("sb_publishable_");
const zone=window.FO_CONFIG?.WAREHOUSE_TIME_ZONE||"America/Toronto";
const sessions={sorter:null,admin:null};
const key="fo_sorter_session_v3";
const TAB_SESSION_KEY="fo_tab_session_v18", TAB_NAV_KEY="fo_tab_nav_v18";
const themeKey="fo_theme";
const REQUEST_TIMEOUT_MS=12000;
const OWNER_IDLE_MS=60*60000;
const STAFF_IDLE_MS=120*60000;
const DEFAULT_WAREHOUSE_MINUTES=40;
let warehouseMinutes=DEFAULT_WAREHOUSE_MINUTES, WAREHOUSE_LIMIT_MS=warehouseMinutes*60000, warehousePolicyVersion=0;
function applyWarehousePolicy(data){
 if(data?.warehouseMinutes===undefined)return; // V21 mock/legacy response
 const m=data.warehouseMinutes;
 if(!Number.isSafeInteger(m)||m<5||m>180)throw Error("Invalid warehouse settings. Refresh.");
 if(data.warehousePolicyVersion!==undefined){
  if(typeof data.warehousePolicyVersion!=="string"||!/^\d+$/.test(data.warehousePolicyVersion))throw Error("Invalid warehouse settings revision.");
  const version=Number(data.warehousePolicyVersion);
  if(!Number.isSafeInteger(version)||version<1)throw Error("Invalid warehouse settings revision.");
  if(version<warehousePolicyVersion)return;
  warehousePolicyVersion=version;
 }else if(warehousePolicyVersion>0)return;
 warehouseMinutes=m;WAREHOUSE_LIMIT_MS=m*60000;
 document.querySelectorAll("[data-warehouse-minutes]").forEach(el=>el.textContent=String(m));
}
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const normId=v=>String(v??"").trim().toUpperCase();
function localDate(){const p=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());return ["year","month","day"].map(k=>p.find(x=>x.type===k).value).join("-")}
function clock(t){const d=new Date(t);return Number.isNaN(+d)?"—":new Intl.DateTimeFormat("en-CA",{timeZone:zone,hour:"numeric",minute:"2-digit",second:"2-digit"}).format(d)}
function roleWording(text){return String(text??"").replace(/\bsorters?\b/gi,m=>m.toLowerCase().endsWith("s")?"Co-ordinators":"Co-ordinator")}
function message(id,text,type="error",toast=true){const el=$(id);el.textContent=roleWording(text);el.className="message "+type;el.setAttribute("role",type==="error"?"alert":"status");el.hidden=false;if(toast)showMessageToast(el,el.textContent,type)}
function hide(id){$(id).hidden=true}
// V23.1: an intentional supervisor restriction is informational, not an error.
const LIST_RESTRICTED_NOTICE="Arrival and Route Lists are restricted by your supervisor. Driver check-in remains available.";
function showListRestriction(id){message(id,LIST_RESTRICTED_NOTICE,"restricted")}


/* ---------- Theme (dark mode) ---------- */
function applyTheme(t){document.documentElement.dataset.theme=t;document.querySelector('meta[name="theme-color"]').content=t==="dark"?"#131b28":"#ffffff";const b=$("themeToggle"),dark=t==="dark";b.textContent=dark?"Light mode":"Dark mode";b.setAttribute("aria-label",dark?"Switch to light theme":"Switch to dark theme");b.setAttribute("aria-pressed",String(dark))}
function initTheme(){let t=null;try{t=localStorage.getItem(themeKey)||localStorage.getItem("fo_theme_v1")}catch{}if(t!=="dark"&&t!=="light")t=window.matchMedia&&matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";applyTheme(t)}
$("themeToggle").onclick=()=>{const t=document.documentElement.dataset.theme==="dark"?"light":"dark";applyTheme(t);try{localStorage.setItem(themeKey,t)}catch{}};
initTheme();
/* V24.2 — display preferences and feedback. No extra backend calls. */
const visualSlots={Queue:"queueRefresh",Route:"routeListRefresh",AdminArrival:"refreshArrivals",AdminRoute:"routeRefresh",Dashboard:null};
const visualRequests=new Map();
const timerObservations=new Map();
let soundContext=null,toastTimer=null,lastToast="",lastToastAt=0,driverCopyDetails=null;
function prefGet(k){try{return localStorage.getItem(k)}catch{return null}}
function prefSet(k,v){try{localStorage.setItem(k,v)}catch{}}
function setDensity(value){
 const v=value==="comfortable"?"comfortable":"compact";
 document.documentElement.dataset.density=v;$("densitySetting").value=v;prefSet("fo_display_density",v);
}
setDensity(prefGet("fo_display_density"));
$("densitySetting").onchange=()=>setDensity($("densitySetting").value);
$("overdueSound").checked=prefGet("fo_overdue_sound")==="on";
function armOverdueAudio(){
 if(!$("overdueSound").checked)return;
 try{
  const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio){$("displayStatus").textContent="Time-up audio is unavailable on this browser.";return}
  if(!soundContext)soundContext=new Audio();
  if(soundContext.state==="suspended")soundContext.resume().catch(()=>{});
 }catch{}
}
$("overdueSound").onchange=()=>{
 prefSet("fo_overdue_sound",$("overdueSound").checked?"on":"off");timerObservations.clear();
 $("displayStatus").textContent=$("overdueSound").checked?"Time-up sound enabled for this device.":"Time-up sound off.";
 armOverdueAudio();
};
for(const ev of ["pointerdown","keydown"])document.addEventListener(ev,armOverdueAudio,{passive:true});
function playOverdueAudio(){
 if(!$("overdueSound").checked||soundContext?.state!=="running"||document.hidden||navigator.onLine===false)return;
 try{
  for(const [i,f] of [620,880].entries()){
   const o=soundContext.createOscillator(),g=soundContext.createGain(),t=soundContext.currentTime+i*.16;
   o.frequency.value=f;g.gain.setValueAtTime(.065,t);g.gain.exponentialRampToValueAtTime(.001,t+.13);
   o.connect(g);g.connect(soundContext.destination);o.start(t);o.stop(t+.14);
  }
 }catch{}
}
function updateOverdueObservation(slot,rows,now,session,date){
 if(!$("overdueSound").checked||!session||document.hidden||navigator.onLine===false||date!==localDate()||!Number.isFinite(now)){
  timerObservations.delete(slot);return false;
 }
 const old=timerObservations.get(slot),current=new Map();
 for(const x of rows){
  const id=x.id||x.checkinId,ms=driverRemaining(x,now);
  if(id&&ms!==null)current.set(JSON.stringify([id,x.admittedAt]),ms);
 }
 const crossed=old?.session===session&&old.date===date&&[...current].some(([key,ms])=>ms<=0&&old.values.has(key)&&old.values.get(key)>0);
 timerObservations.set(slot,{session,date,values:current});
 return !!crossed;
}
function syncOverdueSounds(){
 // Only the visible authorized surface contributes. No initial alarm for
 // drivers already overdue when opening a list. Duplicate routes share an ID.
 let activeSlot=null,crossed=false;
 if(routeListVisible()&&!$("routeListContent").hidden&&routeRosterClock){
  activeSlot="Route";crossed=updateOverdueObservation(activeSlot,routeListRows,routeRosterClock.serverMs+Math.max(0,performance.now()-routeRosterClock.received),sessions[routeListRole],routeListDate);
 }else if(adminRosterVisible()&&!$("adminRouteListContent").hidden&&adminRoster.clock){
  activeSlot="AdminRoute";crossed=updateOverdueObservation(activeSlot,adminRoster.rows,adminRoster.clock.serverMs+Math.max(0,performance.now()-adminRoster.clock.received),sessions.admin,adminRoster.date);
 }else{
  for(const s of Object.values(shareStates))if(timerAvailable(s)){
   activeSlot=s.prefix;crossed=updateOverdueObservation(activeSlot,s.rows,serverNow(s),s.session,s.date);break;
  }
 }
 for(const slot of timerObservations.keys())if(slot!==activeSlot)timerObservations.delete(slot);
 if(crossed){playOverdueAudio();showDeskToast("A driver has reached the warehouse time limit.","warning")}
}
document.addEventListener("visibilitychange",()=>timerObservations.clear());
function styleDeskTimer(el,ms){
 const ratio=ms===null?null:Math.max(0,Math.min(1,ms/WAREHOUSE_LIMIT_MS));
 el.dataset.timerTone=ratio===null?"unknown":ratio===0?"overdue":ratio<=.2?"urgent":ratio<=.5?"soon":"normal";
 el.dataset.timerLevel=ratio===null?"none":String(Math.ceil(ratio*10));
}
function updateFullScreen(){
 const b=$("fullScreenToggle");b.hidden=!(document.fullscreenEnabled&&document.documentElement.requestFullscreen);
 b.textContent=document.fullscreenElement?"Exit full screen":"Full screen";b.setAttribute("aria-pressed",String(!!document.fullscreenElement));
}
$("fullScreenToggle").onclick=async()=>{
 try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();$("displayStatus").textContent=""}
 catch{$("displayStatus").textContent="Full screen is unavailable on this device."}
 updateFullScreen();
};
document.addEventListener("fullscreenchange",updateFullScreen);updateFullScreen();
function clearDeskToast(){clearTimeout(toastTimer);$("deskToast").hidden=true;$("deskToast").textContent="";lastToast="";lastToastAt=0}
function showDeskToast(text,type){
 if(document.hidden||!text)return;
 const value=String(text),now=Date.now();
 if(lastToast===type+value&&now-lastToastAt<10000)return;
 lastToast=type+value;lastToastAt=now;clearTimeout(toastTimer);
 const el=$("deskToast");el.textContent=value;el.dataset.type=type;el.hidden=false;
 toastTimer=setTimeout(()=>{el.hidden=true;el.textContent=""},4200);
}
function showMessageToast(el,text,type){
 if(!["success","error"].includes(type)||/^\s*(loading|refreshing|checking|saving)/i.test(text))return;
 if(el.getClientRects&&!el.getClientRects().length)return;
 // Keep the original accessible inline status. Toasts are a visual duplicate.
 showDeskToast(type==="success"?text:"⚠ "+text,type);
}
function beginVisualRefresh(slot,passive,initial){
 const ticket={};visualRequests.set(slot,ticket);
 const info=$("visual"+slot+"Info"),time=$("visual"+slot+"Time");
 info.hidden=false;info.dataset.refreshing="true";
 if(initial){time.textContent="Loading…";$("visual"+slot+"Skeleton").hidden=false}
 const btn=visualSlots[slot]&&$(visualSlots[slot]);
 if(btn){btn.dataset.refreshing="true";btn.setAttribute("aria-busy","true")}
 return ticket;
}
function markVisualFresh(slot,ticket){
 if(visualRequests.get(slot)!==ticket)return;
 $("visual"+slot+"Time").textContent="Updated "+clock(Date.now());
}
function endVisualRefresh(slot,ticket,success=false){
 if(visualRequests.get(slot)!==ticket)return;
 if(!success)$("visual"+slot+"Time").textContent="Refresh unsuccessful";
 $("visual"+slot+"Info").dataset.refreshing="false";$("visual"+slot+"Skeleton").hidden=true;
 const btn=visualSlots[slot]&&$(visualSlots[slot]);if(btn){btn.dataset.refreshing="false";btn.removeAttribute("aria-busy")}
 visualRequests.delete(slot);
}
function clearVisualRefresh(slot){
 visualRequests.delete(slot);$("visual"+slot+"Info").hidden=true;$("visual"+slot+"Info").dataset.refreshing="false";$("visual"+slot+"Skeleton").hidden=true;$("visual"+slot+"Time").textContent="";
 const btn=visualSlots[slot]&&$(visualSlots[slot]);if(btn){btn.dataset.refreshing="false";btn.removeAttribute("aria-busy")}
}
async function copyDeskText(value,status,current){
 if(!value||!current())return;
 let copied=false;try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(value);copied=true}}catch{}
 if(!current())return;
 $(status).textContent=copied?"Copied to clipboard.":"Clipboard unavailable. Select the displayed value and copy manually.";
 if(copied)showDeskToast("Copied to clipboard.","success");else showDeskToast("Clipboard unavailable. Use the visible route or driver details to copy manually.","warning");
}
function routeQuickFilters(st){
 const el=$(st.prefix+"QuickFilters"),select=$(st.prefix+"Filter"),count={all:st.rows.length,waiting:0,inside:0,left:0,"not-arrived":0,unassigned:0,rogers:0};
 for(const x of st.rows){count[routeRowStatus(x)]++;if(x.rogers===true)count.rogers++}
 const labels=[["all","All"],["waiting","Waiting"],["inside","Inside"],["left","Left"],["not-arrived","Not arrived"],["unassigned","Unassigned"],["rogers","✉ Rogers"]];
 const signature=JSON.stringify(count);
 if(el.dataset.signature!==signature||!el.querySelectorAll("button").length){
  const focused=el.contains?.(document.activeElement)?document.activeElement?.dataset?.routeQuick:null;
  el.innerHTML=labels.map(([key,label])=>'<button type="button" data-route-quick="'+key+'" aria-pressed="false">'+label+' <strong>'+count[key]+'</strong></button>').join("");
  el.dataset.signature=signature;if(focused)el.querySelector('[data-route-quick="'+focused+'"]')?.focus({preventScroll:true});
 }
 el.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.routeQuick===(select.value||"all"))));
}
function dashboardCharts(d){
 const number=x=>Number.isSafeInteger(x)&&x>=0?x:null;
 const expected=number(d.expected),arrived=number(d.expectedArrived)??(expected!==null&&number(d.notArrived)!==null?expected-d.notArrived:null);
 const total=number(d.total),waiting=number(d.waiting),inside=number(d.inside),left=number(d.left);
 const bar=(label,value,max,tone)=>'<div class="desk-chart-item" data-tone="'+tone+'"><div><span>'+label+'</span><strong>'+value+'</strong></div><progress value="'+value+'" max="'+Math.max(max,1)+'" aria-label="'+label+'"></progress></div>';
 let html="";
 if(expected!==null&&arrived!==null&&arrived>=0&&arrived<=expected)html+='<section class="desk-chart"><h4>Expected drivers</h4><p><strong>'+arrived+' / '+expected+'</strong> arrived</p>'+bar("Arrived",arrived,expected,"green")+bar("Not arrived",expected-arrived,expected,"amber")+'</section>';
 if(total!==null&&waiting!==null&&inside!==null&&left!==null&&waiting+inside+left===total)html+='<section class="desk-chart"><h4>Arrival status</h4><p><strong>'+total+'</strong> registered arrivals</p>'+bar("Waiting",waiting,total,"amber")+bar("Inside",inside,total,"green")+bar("Left",left,total,"violet")+'</section>';
 return html?'<div class="desk-charts">'+html+'</div>':"";
}


/* ---------- V21: conditional automatic list refresh ---------- */
// Keep only the last authorized response per visible surface in memory.
// Never put driver data or revision tokens into local/session storage.
const pollSnapshots=new Map();
let conditionalPollAvailable=true;
function clearPollSlot(slot){pollSnapshots.delete(slot)}
function clearPollRole(role){for(const [slot,x] of pollSnapshots)if(x.role===role)pollSnapshots.delete(slot)}
async function readListSnapshot(slot,view,date,role,passive,fullRead){
 if(passive!==true||!conditionalPollAvailable){clearPollSlot(slot);return fullRead()}
 const session=sessions[role];if(!session)throw Error("Please sign in.");
 const scope=JSON.stringify([view,date,role]),previous=pollSnapshots.get(slot);
 const cached=previous?.session===session&&previous.scope===scope&&previous.data?previous:null;
 const ticket={session,scope,role};
 pollSnapshots.set(slot,ticket);
 try{
  let r;
  try{r=await rpc("fo_v21_poll",{p_view:view,p_date:date,p_as_admin:role==="admin",p_revision:cached?.revision??null},role)}
  catch(e){
   // A missing optional migration alone falls back to the original
   // guarded read. Network/auth/server errors must never show cached data.
   if(e.code==="PGRST202"){
    conditionalPollAvailable=false;
    if(pollSnapshots.get(slot)===ticket)clearPollSlot(slot);
    if(sessions[role]!==session)throw Error("Session changed.");
    return fullRead();
   }
   throw e;
  }
  if(sessions[role]!==session)throw Error("Session changed.");
  if(!r||typeof r.revision!=="string"||!/^[0-9a-f]{32}$/.test(r.revision)||typeof r.unchanged!=="boolean")
   throw Error("Invalid list refresh response. Refresh again.");
  let data;
  if(r.unchanged){
   if(pollSnapshots.get(slot)!==ticket||!cached||r.revision!==cached.revision||cached.data.visible===false)
    throw Error("List refresh could not be verified. Refresh again.");
   if(Object.prototype.hasOwnProperty.call(cached.data,"serverTime")){
    if(typeof r.serverTime!=="string"||!Number.isFinite(Date.parse(r.serverTime)))
     throw Error("Invalid server clock. Refresh again.");
    data={...cached.data,serverTime:r.serverTime};
   }else data=cached.data;
  }else{
   if(!r.data||typeof r.data!=="object"||Array.isArray(r.data))
    throw Error("Invalid list refresh response. Refresh again.");
   data=r.data;
  }
  // Do not cache restricted responses or let an older request repopulate
  // a slot cleared by navigation, logout or a newer full refresh.
  if(pollSnapshots.get(slot)===ticket){
   if(data.visible===false)clearPollSlot(slot);
   else pollSnapshots.set(slot,{session,scope,role,revision:r.revision,data});
  }
  return data;
 }catch(e){if(pollSnapshots.get(slot)===ticket)clearPollSlot(slot);throw e}
}

/* ---------- Session state ---------- */
function clearSession(role){clearDeskToast();timerObservations.clear();if(role==="admin"){clearVisualRefresh("AdminArrival");clearVisualRefresh("Dashboard");}if(role==="admin")closeRogers();clearPollRole(role);const wasRouteList=routeListRole===role&&!$("routeListView").hidden;if(wasRouteList||routeListRole===role)clearRouteList();resetArrivalShare(role);const dual=sessions[role]?.dual===true;sessions[role]=null;if(dual){const other=role==="sorter"?"admin":"sorter";if(sessions[other]?.dual){sessions[other]=null;clearSession(other)}}if(role==="sorter"){try{localStorage.removeItem(key)}catch{}$("sorterLogin").hidden=false;$("sorterWorkspace").hidden=true;$("receipt").hidden=true;clearReceipt();$("driverId").value=$("guestName").value="";$("checkinMessage").hidden=true;$("queueRefresh").disabled=true;$("queueIdentity").textContent="";clearQueueDisplay("Sign in to view today's list.");if(!$("arrivalView").hidden)switchWorkspace("checkin",false)}else{$("adminLogin").hidden=false;$("adminWorkspace").hidden=true;drivers=[];arrivals=[];editTarget=null;visibility=null;++visibilityRequest;$("arrivalEditForm").hidden=true;$("editArrivalDriverId").value=$("editArrivalName").value="";$("auditPanel").hidden=true;$("auditBody").textContent="";$("visibilityBtn").disabled=true;$("driversBody").textContent="";$("arrivalsBody").textContent="";$("arrivalCount").textContent=$("driverCount").textContent="—";clearAdminExtras();clearRouteWorkspace();clearV22Admin();$("arrivalSearch").value="";$("adminArrivalFilter").value="all"}persist(role);if(wasRouteList)switchWorkspace(role==="admin"?"supervisor":"checkin",false)}

/* ---------- Network (with timeout) ---------- */
async function request(path,body,token,method="POST"){
 if(!ready)throw Error("Backend not configured. Check config.js.");
 const isEdge=path.startsWith("/functions/");
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),isEdge?45000:REQUEST_TIMEOUT_MS);
 let r;
 try{r=await fetch(API+path,{method,cache:"no-store",signal:ctl.signal,headers:{"Content-Type":"application/json",apikey:PUBLIC_KEY,...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body||{})})}
 catch(e){clearTimeout(timer);serverConnected=false;updateConnection();const err=Error(e.name==="AbortError"?(isEdge?"Staff request timed out. It may have completed; check the account status before retrying.":"The request timed out. Check your signal. If you were checking in a driver, refresh the arrival list before retrying, as it may have saved."):"Cannot reach the server. Check your connection and try again.");err.network=true;throw err}
 clearTimeout(timer);serverConnected=true;updateConnection();
 let d;try{d=await r.json()}catch{d={}}
 if(!r.ok){const e=Error(d.message||d.msg||d.error_description||"Request failed.");e.status=r.status;e.code=d.code;throw e}return d;
}
function persist(role){
 const coordinator=sessions.sorter;
 if(role==="sorter"||coordinator?.canAdmin){try{if(!coordinator||coordinator.shared||coordinator.canAdmin)localStorage.removeItem(key);else if(!coordinator.restoring)localStorage.setItem(key,JSON.stringify(coordinator))}catch{}}
 try{const saved={};for(const r of ["admin","sorter"]){const x=sessions[r];if(x?.canAdmin&&!x.shared&&!x.restoring&&x.token)saved[r]=x;}if(Object.keys(saved).length)sessionStorage.setItem(TAB_SESSION_KEY,JSON.stringify(saved));else sessionStorage.removeItem(TAB_SESSION_KEY)}catch{}
}
function sessionData(d){if(!d.access_token||!d.refresh_token)throw Error("Invalid authentication response.");return {token:d.access_token,refreshToken:d.refresh_token,expiresAt:Date.now()+Number(d.expires_in||3600)*1000}}
const refreshing={};
async function refresh(role){
 const s=sessions[role],slot=s?.dual?"dual":role;if(refreshing[slot])return refreshing[slot];if(!s?.refreshToken)throw Error("Please sign in again.");
 refreshing[slot]=(async()=>{try{const d=await request("/auth/v1/token?grant_type=refresh_token",{refresh_token:s.refreshToken});if(sessions[role]!==s)throw Error("Session changed.");Object.assign(s,sessionData(d));if(!s.restoring)persist(role);return s.token}catch(e){if(sessions[role]===s&&!e.network)clearSession(role);throw e}finally{delete refreshing[slot]}})();return refreshing[slot]
}
function applySessionInfo(s,d){
 if(d?.success!==true||d.idleMinutes!==(s.canManageStaff?OWNER_IDLE_MS:STAFF_IDLE_MS)/60000||!Number.isFinite(d.remainingMs)||d.remainingMs<=0)throw Error("Session expired. Please sign in again.");
 s.idleDeadline=Date.now()+d.remainingMs;s.idleMinutes=d.idleMinutes;
}
async function rpc(name,args,role){
 const s=sessions[role];if(!s)throw Error("Please sign in.");
 if(s.idleDeadline&&Date.now()>=s.idleDeadline){await expireSession(role,s);throw Error("Session expired. Please sign in again.")}

 try{
  if(Date.now()+60000>=s.expiresAt)await refresh(role);
  if(sessions[role]!==s)throw Error("Session changed.");
  try{return await request("/rest/v1/rpc/"+name,args,s.token)}
  catch(e){if(e.status!==401)throw e;if(sessions[role]!==s)throw Error("Session changed.");await refresh(role);if(sessions[role]!==s)throw Error("Session changed.");return await request("/rest/v1/rpc/"+name,args,s.token)}
 }catch(e){if(sessions[role]===s&&/unauthorized (account|sorter)|supervisor access required|session expired|session revoked|password change required/i.test(e.message)){const dual=s.dual;clearSession(role);message(role==="sorter"?"checkinMessage":"adminMessage",e.message);if(dual)message(role==="admin"?"checkinMessage":"adminMessage",e.message)}throw e}
}
async function edgeCall(body,role){
 const s=sessions[role];if(!s)throw Error("Please sign in.");
 if(s.idleDeadline&&Date.now()>=s.idleDeadline){await expireSession(role,s);throw Error("Session expired. Please sign in again.")}
 if(Date.now()+60000>=s.expiresAt)await refresh(role);
 if(sessions[role]!==s)throw Error("Session changed.");
 // Mutations are not automatically retried after a network error.
 try{const r=await request("/functions/v1/fo-staff-admin",body,s.token);if(sessions[role]!==s)throw Error("Session changed.");return r}
 catch(e){if(sessions[role]===s&&/unauthorized account|session expired|session revoked/i.test(e.message))clearSession(role);throw e}
}
async function api(path,opt={},role){
 const body=opt.body?JSON.parse(opt.body):{};
 if(path==="/api/auth/session")return rpc("fo_v13_profile",{},role);
 if(path==="/api/auth/logout"){if(sessions[role])await request("/auth/v1/logout?scope=local",{},sessions[role].token);return {}}
 if(path==="/api/checkins"){const d=await rpc("fo_v18_checkin",{p_driver_id:body.driverId,p_guest_name:body.guestName},role);if(d.success===false)throw Error(d.message||"Check-in rejected.");return d;}
 if(path==="/api/checkins/today")return rpc("fo_v18_today",{},role);
 if(path==="/api/admin/summary")return rpc("fo_v12_summary",{},role);
 if(path==="/api/admin/drivers"&&opt.method==="POST"){const d=await rpc("fo_v12_save_driver",{p_driver_id:body.driverId,p_name:body.name},role);if(d&&d.success===false)throw Error(d.message||"Driver could not be saved.");return d}
 if(path==="/api/admin/drivers")return rpc("fo_v12_drivers",{},role);
 if(path.startsWith("/api/admin/drivers/")&&opt.method==="DELETE"){
  const id=decodeURIComponent(path.split("/").at(-1));const d=await rpc("fo_v12_remove_driver",{p_driver_id:id},role)
  if(d&&d.success===false)throw Error(d.message||"Driver could not be removed.");return d}
 if(path.startsWith("/api/admin/arrivals?"))return rpc("fo_v18_arrivals",{p_date:new URLSearchParams(path.split("?")[1]).get("date")},role);
 throw Error("Unknown API operation.");
}
function showSession(role){
 const s=sessions[role];
 if(role==="sorter"){$("sorterLogin").hidden=true;$("sorterWorkspace").hidden=false;$("signedInName").textContent=s.displayName;$("queueIdentity").textContent="Signed in as "+s.displayName;$("queueRefresh").disabled=false;if(!$("arrivalView").hidden)loadQueue()}
 else{$("adminLogin").hidden=true;$("adminWorkspace").hidden=false;$("adminIdentity").textContent=s.displayName;$("staffNav").hidden=s.canManageStaff!==true;setAdminSection("dashboard");loadAdmin()}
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
  if(p.canAdmin&&!p.freshAdmin)throw Error("Supervisor access was updated. Please sign in again.");
  const info=await rpc("fo_v16_begin_session",{},role);
  if(sessions[role]!==session)throw Error("Session changed.");
  applySessionInfo(session,info);
  session.dual=p.canSort===true&&p.canAdmin===true;
  if(session.dual){
   // One tab-scoped Auth session for both authorized roles.
   session.shared=!!shared;
   sessions.sorter=sessions.admin=session;persist("sorter");
   showSession("sorter");showSession("admin");
  }else{persist(role);showSession(role)}
 }catch(e){try{await request("/auth/v1/logout?scope=local",{},session.token)}catch{}if(sessions[role]===session)clearSession(role);throw e}
}
async function logout(role){
 const s=sessions[role];if(!s)return;
 clearSession(role);
 try{await request("/rest/v1/rpc/fo_v13_end_admin",{},s.token)}catch{}
 try{await request("/auth/v1/logout?scope=local",{},s.token)}
 catch(e){message(role==="sorter"?"checkinMessage":"adminMessage","Local sign-out completed; server sign-out could not be confirmed.")}
}
async function signin(e,role,user,pw,msg){e.preventDefault();const btn=e.target.querySelector("button");btn.disabled=true;try{await login(role,$(user).value.trim(),$(pw).value,$(role==="sorter"?"sharedDevice":"adminSharedDevice").checked);hide(msg);if(role==="sorter"&&!pendingPassword)$("driverId").focus()}catch(x){message(msg,x.message)}finally{$(pw).value="";btn.disabled=false}}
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
 if(h.get("type")==="recovery"&&h.get("access_token")){recoveryToken=h.get("access_token");try{localStorage.removeItem(key);sessionStorage.removeItem(TAB_SESSION_KEY)}catch{}history.replaceState(null,"",location.pathname+location.search);$("recoveryPanel").hidden=false}
})();
$("recoveryForm").onsubmit=async e=>{e.preventDefault();const p1=$("newPassword").value,p2=$("newPassword2").value;if(p1.length<14||p1.length>128){message("recoveryMessage","Use 14–128 characters.");return}if(p1!==p2){message("recoveryMessage","The two passwords do not match.");return}const btn=e.target.querySelector("button");btn.disabled=true;try{const profile=await request("/rest/v1/rpc/fo_v13_profile",{},recoveryToken);if(profile.needsPasswordChange)await request("/functions/v1/fo-staff-admin",{action:"change_password",password:p1},recoveryToken);else await request("/auth/v1/user",{password:p1},recoveryToken,"PUT");try{await request("/auth/v1/logout?scope=local",{},recoveryToken)}catch{}recoveryToken=null;clearSession("sorter");clearSession("admin");e.target.reset();$("recoveryPanel").hidden=true;message("checkinMessage","Password updated. Please sign in with your new password.","success")}catch(x){message("recoveryMessage",x.message)}finally{btn.disabled=false}};

/* ---------- Tabs ---------- */
// The separate arrival screen is a view within the same app: privileged
// sessions remain in memory, so switching screens never requires another login.
function switchWorkspace(view,scroll=true,preferredRouteRole=null){
 clearDeskToast();timerObservations.clear();
 if(pendingPassword)return;
 pollSnapshots.clear();
 if(view==="route-list"){
  if(recoveryToken)return;
  const previousRouteRole=routeListRole;
  const preferred=preferredRouteRole&&sessions[preferredRouteRole]?preferredRouteRole:null;
  const current=!$("routeListView").hidden&&sessions[routeListRole]?routeListRole:null;
  routeListRole=preferred||current||(sessions.admin&&(!$("supervisorView").hidden||!sessions.sorter||sessions.admin===sessions.sorter)?"admin":"sorter");
  if(!sessions[routeListRole]){switchWorkspace(sessions.admin?"supervisor":"checkin",scroll);message(sessions.admin?"adminMessage":"checkinMessage","Sign in to open the Route List.");return}
  clearRouteList(previousRouteRole===routeListRole);
 }else if(!$("routeListView").hidden)clearRouteList(true);
 if(view==="arrivals"&&!sessions.sorter){
  if(sessions.admin){switchWorkspace("supervisor",scroll);setAdminSection("live");return}
  switchWorkspace("checkin",scroll);message("checkinMessage","Sign in to open the arrival list.");return
 }
 if(view!=="arrivals"&&!$("arrivalView").hidden)clearQueueDisplay("Open the arrival list to refresh.",true);
 if(view!=="supervisor"){clearVisualRefresh("AdminArrival");clearVisualRefresh("Dashboard");resetArrivalShare("admin");clearSupervisorRouteList(true);clearRemovedRoutes();++resetRecoveryRequest;resetRecovery=null;$("resetUndoBtn").disabled=true;$("resetRecoveryInfo").textContent="";$("resetRecoveryBadge").textContent=""}
 document.querySelectorAll(".tab").forEach(tab=>{const active=tab.dataset.view===view;tab.classList.toggle("active",active);tab.setAttribute("aria-selected",String(active))});
 $("checkinView").hidden=view!=="checkin";$("arrivalView").hidden=view!=="arrivals";$("supervisorView").hidden=view!=="supervisor";$("routeListView").hidden=view!=="route-list";
 if(view==="arrivals"){clearQueueDisplay("Refreshing today's authorized arrivals…",true);loadQueue()}
 if(view==="supervisor"&&sessions.admin){loadAdmin();if(adminSection==="live")refreshResetRecovery();if(adminSection==="routes"&&$("removedRoutesPanel").open)loadRemovedRoutes()}
 if(view==="route-list"){message("routeListMessage","Loading today’s assignments…","info");loadRouteList()}
 saveTabNav(view);if(scroll)window.scrollTo?.({top:0,behavior:"instant"});
}
document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>switchWorkspace(b.dataset.view));
$("openArrivalList").onclick=()=>switchWorkspace("arrivals");
$("backToCheckin").onclick=()=>switchWorkspace("checkin");
$("queueLogout").onclick=()=>logout("sorter");

/* ---------- V15: bilingual sharing and server-backed warehouse entry status ---------- */
// Selection is in-memory, tied to the exact arrival identity, status version
// and date. The guarded V15 status RPC persists changes across devices.
const shareStates={
 sorter:{role:"sorter",prefix:"queue",body:"queueBody",rows:[],selected:new Set(),date:"",session:null,ready:false,busy:false,operation:null,epoch:0},
 admin:{role:"admin",prefix:"adminArrival",body:"arrivalsBody",rows:[],selected:new Set(),date:"",session:null,ready:false,busy:false,operation:null,epoch:0}
};
const shareEl=(s,suffix)=>$(s.prefix+"Share"+suffix);
function arrivalShareKey(x){return JSON.stringify([x.id??null,x.entryNumber,x.driverId??null,x.driverName,x.arrivalTime,x.admitted,x.admissionVersion,x.departedAt??null])}
const isWaiting=x=>x?.admitted===false;
function validAdmissionRow(x){return typeof x.id==="string"&&!!x.id&&Number.isSafeInteger(x.entryNumber)&&x.entryNumber>0&&typeof x.driverName==="string"&&typeof x.arrivalTime==="string"&&typeof x.admitted==="boolean"&&Number.isSafeInteger(x.admissionVersion)&&x.admissionVersion>=0}
function selectedShareRows(s){return s.rows.filter(x=>isWaiting(x)&&s.selected.has(arrivalShareKey(x))).sort((a,b)=>Number(a.entryNumber)-Number(b.entryNumber))}
function shareAvailable(s){
 if(!s.ready||!s.session||sessions[s.role]!==s.session||navigator.onLine===false)return false;
 if(s.role==="sorter")return !$("arrivalView").hidden&&!$("queueContent").hidden;
 return !$("supervisorView").hidden&&!$("adminWorkspace").hidden&&!$("arrivalsScreen").hidden&&s.date===$("arrivalDate").value;
}
function shareStatus(s,text="",kind=""){
 const el=shareEl(s,"Status");el.textContent=roleWording(text);el.className="share-status"+(kind?" "+kind:"");el.hidden=!text;$(s.prefix+"QuickFeedback").textContent=text?roleWording(text):"";$(s.prefix+"ActivityStatus").textContent=text?roleWording(text):"";if(text&&kind)showMessageToast(el,roleWording(text),kind);
}
// V17.1: remember copied waves by warehouse date, shared by both workspaces
// on this browser. Store dates only, never driver information or tokens.
const announcementKey="fo_entry_announcement_dates_v1";
const copiedWaveDates=new Set();
function storedWaveDates(){
 try{const dates=JSON.parse(localStorage.getItem(announcementKey)||"[]");return Array.isArray(dates)?dates.filter(x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)):[]}catch{return []}
}
function hasCopiedWave(date){return copiedWaveDates.has(date)||storedWaveDates().includes(date)}
function rememberCopiedWave(date){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return;
 copiedWaveDates.add(date);
 try{localStorage.setItem(announcementKey,JSON.stringify([...new Set([...storedWaveDates(),...copiedWaveDates])].sort().slice(-90)))}catch{}
}
function includeArrivalAnnouncement(s){return s.includeAnnouncementOverride??!hasCopiedWave(s.date)}
function arrivalMessage(rows,includeAnnouncement=true){
 if(!rows.length)return "";
 const clean=x=>String(x??"").replace(/[\s\u0000-\u001f\u007f]+/g," ").trim();
 const lines=rows.map(x=>`#${x.entryNumber} — ${clean(x.driverName)}`);
 if(!includeAnnouncement)return lines.join("\n");
 const one=rows.length===1;
 return [one?"The following driver may now enter the warehouse:":"The following drivers may now enter the warehouse:",
 one?"Le chauffeur suivant peut maintenant entrer dans l’entrepôt :":"Les chauffeurs suivants peuvent maintenant entrer dans l’entrepôt :","",
 ...lines].join("\n");
}
function syncArrivalShare(role){
 const s=shareStates[role],available=shareAvailable(s),rows=selectedShareRows(s),disabled=!available||s.busy,n=rows.length,waiting=s.rows.filter(isWaiting).length,inside=s.rows.filter(x=>x.admitted===true&&!x.departedAt).length;
 shareEl(s,"Panel").hidden=!available;
 const quick=$(s.prefix+"QuickActions");quick.hidden=!available||!n;
 $(s.prefix+"QuickCount").textContent=n+" selected";
 $(s.prefix+"QuickCopy").disabled=disabled||!n;
 $(s.prefix+"QuickMark").disabled=disabled||!n;
 shareEl(s,"Count").textContent=n+" selected";
 shareEl(s,"Waiting").textContent=waiting+" waiting";shareEl(s,"Inside").textContent=inside+" inside";
 shareEl(s,"Numbers").disabled=disabled||!waiting;
 shareEl(s,"Apply").disabled=disabled||!waiting;
 shareEl(s,"All").disabled=disabled||!waiting;
 shareEl(s,"Clear").disabled=disabled||!n;
 shareEl(s,"Copy").disabled=disabled||!n;
 shareEl(s,"IncludeAnnouncement").checked=includeArrivalAnnouncement(s);shareEl(s,"IncludeAnnouncement").disabled=disabled;
 shareEl(s,"Mark").disabled=disabled||!n;
 shareEl(s,"Copy").textContent=s.operation==="copy"?"Verifying arrivals…":"Copy WhatsApp message";
 shareEl(s,"Mark").textContent=s.operation==="status"?"Updating status…":"Mark selected inside";
 shareEl(s,"Preview").hidden=!available||!n;
 const previewText=available&&n?arrivalMessage(rows,includeArrivalAnnouncement(s)):"";
 // Preserve the manual-copy text selection when the preview has not changed.
 if(shareEl(s,"Text").value!==previewText)shareEl(s,"Text").value=previewText;
 if(!available||!n)shareEl(s,"Preview").open=false;
 const byNumber=new Map(s.rows.map(x=>[String(x.entryNumber),x]));
 $(s.body).querySelectorAll("[data-share-entry]").forEach(el=>{
  const row=byNumber.get(el.dataset.shareEntry),checked=isWaiting(row)&&s.selected.has(arrivalShareKey(row));
  el.checked=checked;el.disabled=disabled||!isWaiting(row);el.closest("tr")?.classList.toggle("share-selected",checked);
  el.closest("tr")?.classList.toggle("admitted-row",row?.admitted===true);
 });
 $(s.body).querySelectorAll("[data-admission-entry]").forEach(el=>{el.disabled=disabled||!byNumber.has(el.dataset.admissionEntry)});
 $(s.body).querySelectorAll("[data-route-edit],[data-undo-entry]").forEach(el=>{el.disabled=disabled});
 $(s.body).querySelectorAll("[data-left-entry]").forEach(el=>{el.disabled=disabled||!timerAvailable(s)||!byNumber.has(el.dataset.leftEntry)});
 syncWarehouseTimers(s);
}
function resetArrivalShare(role){
 timerObservations.delete(shareStates[role].prefix);
 const s=shareStates[role];s.epoch++;s.rows=[];s.selected.clear();s.date="";s.session=null;s.ready=false;s.busy=false;s.operation=null;s.timerClock=null;s.timerSignature=null;s.includeAnnouncementOverride=null;
 shareEl(s,"Numbers").value="";shareStatus(s);shareEl(s,"Preview").open=false;shareEl(s,"Panel").open=false;timerEl(s,"Panel").open=false;syncArrivalShare(role);
}
function setArrivalShareRows(role,rows,date,admissionEnabled,timerData){
 const s=shareStates[role],session=sessions[role];
 // Old schemas cannot be trusted to exclude admitted drivers. Fail closed for
 // sharing and marking, while leaving ordinary V13 arrivals/check-in usable.
 if(!session||admissionEnabled!==true||!rows.every(validAdmissionRow)){resetArrivalShare(role);return false}
 if(s.date!==date||s.session!==session){resetArrivalShare(role)}
 s.date=date;s.session=session;s.rows=rows.slice();s.ready=true;
 const serverMs=Date.parse(timerData?.serverTime);
 s.timerClock=timerData?.timerEnabled===true&&Number.isFinite(serverMs)?{serverMs,received:performance.now()}:null;
 const valid=new Set(s.rows.filter(isWaiting).map(arrivalShareKey));let lost=0;
 for(const key of s.selected)if(!valid.has(key)){s.selected.delete(key);lost++}
 if(lost){shareEl(s,"Numbers").value="";shareStatus(s,"The arrival list changed. Affected selections were cleared; please review the numbers before copying.","error")}
 syncArrivalShare(role);return true;
}
function shareCell(role,x){
 const s=shareStates[role],checked=isWaiting(x)&&s.selected.has(arrivalShareKey(x)),disabled=!shareAvailable(s)||s.busy||!isWaiting(x);
 return `<td class="share-cell card-select"><label${x.admitted===true?' title="Not waiting — mark waiting to select again"':''}><span class="sr-only">${x.admitted===true?"Not waiting; cannot select":"Select arrival"} ${esc(x.entryNumber)}: ${esc(x.driverName)}</span><input type="checkbox" data-share-entry="${esc(x.entryNumber)}"${checked?" checked":""}${disabled?" disabled":""}><span class="mobile-select-label" aria-hidden="true">Select</span></label></td>`;
}
function arrivalExtraActions(role,x){
 const editable=role==="admin"||!!(sessions.admin&&sessions.admin===sessions.sorter&&sessions.admin.canAdmin);
 const s=shareStates[role],disabled=!shareAvailable(s)||s.busy?" disabled":"";
 return (editable?'<button type="button" class="arrival-mini-action" data-route-edit="'+esc(x.id)+'"'+disabled+' title="Edit route assignment" aria-label="Edit route for '+esc(x.driverName)+'">Route</button>':"")
 +(x.canUndo?'<button type="button" class="arrival-mini-action" data-undo-entry="'+esc(x.id)+'"'+disabled+' title="Undo latest warehouse status" aria-label="Undo status for '+esc(x.driverName)+'">Undo</button>':"")
 +(role==="admin"?'<button type="button" class="arrival-mini-action" data-arrival-edit="'+esc(x.id)+'" title="Edit arrival">Edit</button><button type="button" class="arrival-mini-action danger-action" data-arrival-remove="'+esc(x.id)+'" title="Remove arrival">Remove</button>':"");
}
function admissionDriverCell(role,x){
 const s=shareStates[role],valid=s.ready&&validAdmissionRow(x);
 const identity='<td class="arrival-driver-cell"><div class="v20-arrival-identity"><strong class="arrival-driver-name">'+esc(x.driverName)+'</strong><strong class="route-badge">'+esc(routeLabel(x)==="—"?"No route":routeLabel(x))+'</strong>'+(x.routeConflict?'<span class="route-conflict">Conflict</span>':"")+'</div><div class="v20-mobile-meta">'+esc(x.driverId??"Unverified")+' · '+esc(clock(x.arrivalTime))+(role==="admin"&&x.sorterName?' · '+esc(x.sorterName):"")+'</div></td>';
 if(!valid)return identity+'<td class="card-status"><div class="v20-arrival-actions"><span class="admission-chip">Status unavailable</span>'+arrivalExtraActions(role,x)+'</div></td>';
 const inside=x.admitted===true,left=inside&&!!x.departedAt,live=timerAvailable(s),disabled=!shareAvailable(s)||s.busy?" disabled":"";
 return identity+'<td class="card-status"><div class="v20-arrival-actions">'+
 '<span class="admission-chip'+(left?' departed':inside?' inside':'')+'">'+(left?'Left':inside?'Inside':'Waiting')+'</span>'+
 (inside&&!left&&live?'<span class="warehouse-timer" data-warehouse-clock="'+esc(x.entryNumber)+'"></span>':'')+
 '<button class="admission-toggle'+(inside?'':' mark-inside')+'" type="button" data-admission-entry="'+esc(x.entryNumber)+'" aria-label="'+(inside?'Mark waiting':'Mark inside')+': '+esc(x.driverName)+' (arrival '+esc(x.entryNumber)+')" title="'+(inside?'Mark waiting':'Mark inside')+'"'+disabled+'>'+'<span class="v20-full-label">'+(inside?'Mark waiting':'Mark inside')+'</span><span class="v20-short-label">'+(inside?'Waiting':'Inside')+'</span></button>'+
 (inside&&!left&&live?'<button type="button" class="admission-toggle mark-left" data-left-entry="'+esc(x.entryNumber)+'" aria-label="Mark left: '+esc(x.driverName)+'"'+disabled+'>Leave</button>':'')+
 arrivalExtraActions(role,x)+'</div></td>';
}
// Parse only against numbers actually present, never expand an arbitrary range.
function parseShareNumbers(value,rows){
 const input=value.trim().replace(/[–—]/g,"-").replace(/\s*-\s*/g,"-");
 if(!input)throw Error("Enter arrival numbers, for example 1-20 or 2, 5, 9.");
 const nums=new Set();
 for(const token of input.split(/[\s,]+/)){
  if(!/^\d+(?:-\d+)?$/.test(token))throw Error("Use arrival numbers or ranges, for example 1-20, 23, 25-28.");
  const [a,b=a]=token.split("-").map(Number);
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<1||b<a)throw Error("Enter positive arrival numbers and ascending ranges.");
  const found=rows.filter(x=>Number(x.entryNumber)>=a&&Number(x.entryNumber)<=b);
  if(found.length!==b-a+1)throw Error("Arrival number(s) "+token+" are not all in the current list. Refresh and try again.");
  for(const x of found)nums.add(Number(x.entryNumber));
 }
 const matches=rows.filter(x=>nums.has(Number(x.entryNumber)));
 return {keys:new Set(matches.filter(isWaiting).map(arrivalShareKey)),skipped:matches.filter(x=>x.admitted===true).length};
}
function updateShareSelection(s,keys){s.selected=keys;shareStatus(s);syncArrivalShare(s.role)}
async function copyArrivalMessage(role){
 const s=shareStates[role],chosen=selectedShareRows(s);
 if(!shareAvailable(s)||!chosen.length||s.busy)return;
 const session=s.session,date=s.date,epoch=s.epoch,keys=chosen.map(arrivalShareKey),includeAnnouncement=includeArrivalAnnouncement(s);
 const current=()=>s.epoch===epoch&&s.date===date&&s.session===session&&shareAvailable(s)&&s.selected.size===keys.length&&keys.every(k=>s.selected.has(k));
 s.busy=true;s.operation="copy";shareStatus(s,"Checking the latest arrival list…");syncArrivalShare(role);
 // Re-fetch the server-guarded list BEFORE any clipboard data is produced.
 // A delayed poll, date change, revoked access, correction or renumber aborts.
 const validation=(async()=>{
  const fresh=role==="sorter"?await loadQueue():await loadArrivals();
  if(!fresh||!current())throw Error("Could not verify the selected arrivals. Refresh, review your selection and try again.");
  return arrivalMessage(selectedShareRows(s),includeAnnouncement);
 })();
 let asyncWrite=null;
 // Promise-backed ClipboardItem allows browsers requiring a user gesture to
 // initiate the write now, but supplies data only after server verification.
 if(navigator.clipboard?.write&&typeof ClipboardItem==="function"){
  const blob=validation.then(text=>new Blob([text],{type:"text/plain"}));blob.catch(()=>{});
  try{asyncWrite=navigator.clipboard.write([new ClipboardItem({"text/plain":blob})]);asyncWrite.catch(()=>{})}catch{}
 }
 try{
  const text=await validation;let copied=false;
  if(asyncWrite)try{await asyncWrite;copied=true}catch{}
  if(!current())return;
  if(!copied&&navigator.clipboard?.writeText)try{await navigator.clipboard.writeText(text);copied=true}catch{}
  if(!current())return;
  if(!copied){
   // Older mobile browsers may block async clipboard writes; use a visible,
   // readonly preview as a fallback, then allow manual selection if needed.
   shareEl(s,"Panel").open=true;shareEl(s,"Preview").open=true;const field=shareEl(s,"Text");field.value=text;field.focus();field.select();field.setSelectionRange(0,text.length);
   try{copied=document.execCommand("copy")}catch{}
  }
  if(current()&&copied){rememberCopiedWave(date);s.includeAnnouncementOverride=null;}
  if(current())shareStatus(s,copied?`Copied ${keys.length} ${keys.length===1?"driver":"drivers"}. Paste into your authorized WhatsApp group.`:"Clipboard access is unavailable. The verified message is selected in the preview; copy it manually. If you copied the full announcement, untick Include full announcement before the next copy.",copied?"success":"error");
 }catch(e){if(s.epoch===epoch&&shareAvailable(s))shareStatus(s,e.message,"error")}
 finally{if(s.epoch===epoch){s.busy=false;s.operation=null;syncArrivalShare(role)}}
}
async function changeArrivalAdmission(role,targets,admitted){
 const s=shareStates[role];
 if(!shareAvailable(s)||!targets.length||s.busy||targets.some(x=>!validAdmissionRow(x)||x.admitted===admitted))return;
 if(targets.length>1000){shareStatus(s,"Mark up to 1000 arrivals at a time.","error");return}
 const session=s.session,date=s.date,epoch=s.epoch,keys=targets.map(arrivalShareKey);
 const current=()=>s.epoch===epoch&&s.date===date&&s.session===session&&shareAvailable(s);
 const freshRows=()=>role==="sorter"?loadQueue():loadArrivals();
 const items=targets.map(x=>({id:x.id,entryNumber:x.entryNumber,driverId:x.driverId??null,driverName:x.driverName,arrivalTime:x.arrivalTime,admitted:x.admitted,admissionVersion:x.admissionVersion}));
 s.busy=true;s.operation="status";syncArrivalShare(role);
 try{
  if(targets.some(x=>x.departedAt)&&!admitted&&!await confirmBox("Return this departed driver to waiting? This clears their timer and makes them eligible for entry announcements again.","Mark waiting"))return;
  if(targets.length>1&&!await confirmBox(`Mark ${targets.length} selected drivers as inside the warehouse? Only do this after they have entered.`,"Mark inside"))return;
  if(!current()||!keys.every(k=>s.rows.some(x=>arrivalShareKey(x)===k)))throw Error("The arrival list changed. Refresh and review the selection.");
  shareStatus(s,"Saving warehouse entry status…");
  const d=await rpc("fo_v15_set_admitted",{p_date:date,p_as_admin:role==="admin",p_items:items,p_admitted:admitted},role);
  if(!d?.success||d.admitted!==admitted||d.changedCount!==items.length)throw Error("Status could not be confirmed. Refresh the list.");
  if(!current())return;
  const fresh=await freshRows();
  if(!current())return;
  if(!fresh){resetArrivalShare(role);return}
  shareEl(s,"Numbers").value="";
  const confirmed=items.every(item=>s.rows.some(x=>x.id===item.id&&x.admitted===admitted&&x.admissionVersion===item.admissionVersion+1));
  if(!confirmed){shareStatus(s,"The status was saved, but the list changed again. Review the current statuses.","error");return}
  shareStatus(s,admitted?`Marked ${d.changedCount} ${d.changedCount===1?"driver":"drivers"} inside. ${warehouseMinutes}-minute timers started; excluded from entry selection.`:`Marked ${d.changedCount} ${d.changedCount===1?"driver":"drivers"} waiting. Available for selection again.`,"success");
  if(role==="admin")refreshAudit();
 }catch(e){
  if(!current())return;
  const fresh=await freshRows();
  if(!current())return;
  if(!fresh){resetArrivalShare(role);return}
  shareStatus(s,`Status update not confirmed: ${e.message} Review the refreshed list before retrying.`,"error");
 }finally{if(s.epoch===epoch){s.busy=false;s.operation=null;syncArrivalShare(role)}}
}
/* ---------- V16: authoritative forty-minute warehouse clocks ---------- */
function timerEl(s,suffix){return $(s.prefix+"Timer"+suffix)}
function timerAvailable(s){return !!s.timerClock&&shareAvailable(s)&&s.date===localDate()}
function serverNow(s){return s.timerClock.serverMs+Math.max(0,performance.now()-s.timerClock.received)}
function driverRemaining(row,now){
 if(!row.admitted||row.departedAt||!row.admittedAt)return null;
 const start=Date.parse(row.admittedAt);
 return Number.isFinite(start)?start+WAREHOUSE_LIMIT_MS-now:null;
}
function clockLabel(ms){const seconds=Math.max(0,Math.ceil(ms/1000));return String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0")}
function dueDrivers(s){
 if(!timerAvailable(s))return [];
 const now=serverNow(s);
 return s.rows.filter(r=>{const t=driverRemaining(r,now);return t!==null&&t<=0})
  .sort((a,b)=>Date.parse(a.admittedAt)-Date.parse(b.admittedAt)||a.entryNumber-b.entryNumber);
}
function syncWarehouseTimers(s){
 const available=timerAvailable(s),panel=timerEl(s,"Panel");
 panel.hidden=!available;
 if(!available){
  timerEl(s,"List").textContent="";timerEl(s,"Copy").disabled=true;timerEl(s,"Preview").value="";timerEl(s,"Preview").hidden=true;
  timerEl(s,"Status").textContent="";s.timerSignature=null;return;
 }
 const now=serverNow(s),byNum=new Map(s.rows.map(x=>[String(x.entryNumber),x]));
 $(s.body).querySelectorAll("[data-warehouse-clock]").forEach(el=>{
  const row=byNum.get(el.dataset.warehouseClock),ms=row?driverRemaining(row,now):null;
  const label=ms===null?"Entry time unknown":ms<=0?"Time up · "+clockLabel(-ms)+" overdue":"Time left · "+clockLabel(ms);
  el.textContent=ms===null?"Time unknown":ms<=0?"Time up · "+clockLabel(-ms):clockLabel(ms);el.setAttribute("title",label);el.setAttribute("aria-label",label);el.classList.toggle("time-up",ms!==null&&ms<=0);
  styleDeskTimer(el,ms);el.classList.toggle("time-unknown",ms===null);el.closest("tr")?.classList.toggle("overdue-row",ms!==null&&ms<=0);
 });
 const due=dueDrivers(s),unknown=s.rows.filter(x=>x.admitted&&!x.departedAt&&driverRemaining(x,now)===null).length;
 const active=s.rows.filter(x=>x.admitted&&!x.departedAt).length;
 timerEl(s,"Count").textContent=due.length+" time up";
 timerEl(s,"Count").classList.toggle("time-up",due.length>0);
 timerEl(s,"Hint").textContent=active+" currently inside"+(unknown?" · "+unknown+" entry time unknown":"")+". Timers start when marked inside.";
 timerEl(s,"Copy").disabled=s.busy||!due.length;
 const signature=JSON.stringify(due.map(arrivalShareKey));
 if(s.timerSignature!==signature){
  s.timerSignature=signature;
  timerEl(s,"Preview").value="";timerEl(s,"Preview").hidden=true;
  timerEl(s,"List").innerHTML=due.map(x=>`<li><span><strong>#${esc(x.entryNumber)}</strong> · ${esc(x.driverName)}</span><button type="button" class="admission-toggle mark-left" data-left-entry="${esc(x.entryNumber)}">Mark left</button></li>`).join("")||'<li class="muted">No drivers have reached the warehouse time limit.</li>';
 }
 timerEl(s,"List").querySelectorAll("button").forEach(b=>b.disabled=s.busy);
}
async function markDriverLeft(s,row){
 if(!timerAvailable(s)||s.busy||!row?.admitted||row.departedAt)return;
 const epoch=s.epoch,session=s.session,date=s.date;
 const current=()=>s.epoch===epoch&&s.session===session&&s.date===date&&timerAvailable(s);
 const snap=arrivalShareKey(row);
 if(!await confirmBox("Confirm "+row.driverName+" (#"+row.entryNumber+") has left the warehouse?","Mark left")||!current()||!s.rows.some(x=>arrivalShareKey(x)===snap))return;
 s.busy=true;s.operation="left";syncArrivalShare(s.role);
 try{
  const d=await rpc("fo_v16_mark_left",{p_date:date,p_as_admin:s.role==="admin",p_item:{id:row.id,entryNumber:row.entryNumber,driverId:row.driverId??null,driverName:row.driverName,arrivalTime:row.arrivalTime,admissionVersion:row.admissionVersion}},s.role);
  if(d?.success!==true)throw Error("Departure could not be confirmed.");
  if(!current())return;
  await (s.role==="sorter"?loadQueue():loadArrivals());
  if(current())timerEl(s,"Status").textContent="Departure recorded.";
  if(s.role==="admin")refreshAudit();
 }catch(e){if(current()){await (s.role==="sorter"?loadQueue():loadArrivals());if(current())timerEl(s,"Status").textContent=roleWording(e.message)}}
 finally{if(s.epoch===epoch){s.busy=false;s.operation=null;syncArrivalShare(s.role)}}
}
async function copyDueDrivers(s){
 if(!timerAvailable(s)||s.busy||!dueDrivers(s).length)return;
 const epoch=s.epoch,session=s.session,date=s.date;
 const current=()=>s.epoch===epoch&&s.session===session&&s.date===date&&timerAvailable(s);
 s.busy=true;s.operation="due-copy";syncArrivalShare(s.role);
 const verified=(async()=>{
  const ok=await (s.role==="sorter"?loadQueue():loadArrivals());
  if(!ok||!current())throw Error("Cannot verify the current departure list.");
  const rows=dueDrivers(s);
  if(!rows.length)throw Error("No drivers currently have time up.");
  return rows.map(x=>"#"+x.entryNumber+" — "+String(x.driverName).replace(/[\s\u0000-\u001f\u007f]+/g," ").trim()).join("\n");
 })();
 let write=null;
 if(navigator.clipboard?.write&&typeof ClipboardItem==="function"){
  const blob=verified.then(t=>new Blob([t],{type:"text/plain"}));blob.catch(()=>{});
  try{write=navigator.clipboard.write([new ClipboardItem({"text/plain":blob})]);write.catch(()=>{})}catch{}
 }
 try{
  const text=await verified;if(!current())return;let copied=false;
  if(write)try{await write;copied=true}catch{}
  if(!current())return;
  if(!copied&&navigator.clipboard?.writeText)try{await navigator.clipboard.writeText(text);copied=true}catch{}
  if(!current())return;
  if(!copied){timerEl(s,"Panel").open=true;const field=timerEl(s,"Preview");field.hidden=false;field.value=text;field.focus();field.select();try{copied=document.execCommand("copy")}catch{}}
  if(current())timerEl(s,"Status").textContent=copied?"Copied driver names and arrival numbers.":"Select and copy the verified names below.";
 }catch(e){if(current())timerEl(s,"Status").textContent=roleWording(e.message)}
 finally{if(s.epoch===epoch){s.busy=false;s.operation=null;syncArrivalShare(s.role)}}
}
for(const state of Object.values(shareStates)){
 timerEl(state,"Copy").onclick=()=>copyDueDrivers(state);
 const handler=e=>{const b=e.target.closest("[data-left-entry]");if(b&&!b.disabled)markDriverLeft(state,state.rows.find(x=>String(x.entryNumber)===b.dataset.leftEntry))};
 timerEl(state,"List").addEventListener("click",handler);
 $(state.body).addEventListener("click",handler);
}
setInterval(()=>{if(!document.hidden)for(const state of Object.values(shareStates))syncWarehouseTimers(state)},1000);

for(const s of Object.values(shareStates)){
 shareEl(s,"Apply").onclick=()=>{if(!shareAvailable(s)||s.busy)return;try{const {keys,skipped}=parseShareNumbers(shareEl(s,"Numbers").value,s.rows);updateShareSelection(s,keys);if(skipped)shareStatus(s,`${skipped} ${skipped===1?"driver already inside was":"drivers already inside were"} skipped.`)}catch(e){shareStatus(s,e.message,"error")}};
 shareEl(s,"Numbers").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();shareEl(s,"Apply").click()}};
 shareEl(s,"All").onclick=()=>{if(!shareAvailable(s)||s.busy)return;shareEl(s,"Numbers").value="";updateShareSelection(s,new Set(s.rows.filter(isWaiting).map(arrivalShareKey)))};
 shareEl(s,"Clear").onclick=()=>{if(!shareAvailable(s)||s.busy)return;shareEl(s,"Numbers").value="";updateShareSelection(s,new Set())};
 shareEl(s,"IncludeAnnouncement").onchange=()=>{if(!shareAvailable(s)||s.busy)return;s.includeAnnouncementOverride=shareEl(s,"IncludeAnnouncement").checked;syncArrivalShare(s.role)};
 shareEl(s,"Copy").onclick=()=>copyArrivalMessage(s.role);
 shareEl(s,"Mark").onclick=()=>changeArrivalAdmission(s.role,selectedShareRows(s),true);
 $(s.prefix+"QuickCopy").onclick=()=>copyArrivalMessage(s.role);
 $(s.prefix+"QuickMark").onclick=()=>changeArrivalAdmission(s.role,selectedShareRows(s),true);
 $(s.body).addEventListener("click",e=>{
  const btn=e.target.closest("[data-admission-entry]");if(!btn||btn.disabled||!shareAvailable(s)||s.busy)return;
  const row=s.rows.find(x=>String(x.entryNumber)===btn.dataset.admissionEntry);
  if(row)changeArrivalAdmission(s.role,[row],!row.admitted);
 });
 $(s.body).addEventListener("change",e=>{
  const el=e.target;if(!el.matches("[data-share-entry]")||!shareAvailable(s)||s.busy)return;
  const row=s.rows.find(x=>String(x.entryNumber)===el.dataset.shareEntry);if(!isWaiting(row)){syncArrivalShare(s.role);return}
  const key=arrivalShareKey(row),keys=new Set(s.selected);if(el.checked)keys.add(key);else keys.delete(key);
  shareEl(s,"Numbers").value="";updateShareSelection(s,keys);
 });
}

/* ---------- Sorter: arrival list and check-in ---------- */
let queueRequest=0,queueRows=[];
function clearQueueDisplay(text,keepPreferences=false){
 clearVisualRefresh("Queue");timerObservations.delete("queue");
 clearPollSlot("queue"); ++queueRequest;queueRows=[];resetArrivalShare("sorter");
 $("queueContent").hidden=true;$("queueBody").textContent="";$("queueV18Overview").textContent="";$("queueActivityStatus").textContent="";
 $("queueDate").className="muted";$("queueDate").setAttribute("role","status");$("queueDate").hidden=false;$("queueDate").textContent=text;$("queueCount").textContent=$("latestNumber").textContent="—";
 $("queueResultCount").textContent="";if(!keepPreferences){$("queueSearch").value="";$("queueFilter").value="all"}
}
function searchFold(x){return String(x??"").normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().trim()}
function routeLabel(x){return Array.isArray(x.routeIds)&&x.routeIds.length?x.routeIds.join(", "):"—"}
function isOverdue(row){return row.admitted===true&&!row.departedAt&&!!row.admittedAt&&Date.now()-Date.parse(row.admittedAt)>=WAREHOUSE_LIMIT_MS}
function arrivalMatches(row,query,filter){
 if(/^#\d+$/.test(query)&&Number(query.slice(1))!==row.entryNumber)return false;
 const text=searchFold([row.entryNumber,row.entryNumber!=null?"#"+row.entryNumber:"",row.driverId,row.driverName,row.sorterName,routeLabel(row)].join(" "));
 return (!query||searchFold(query).split(/\s+/).every(t=>text.includes(t)))&&(filter==="all"||!filter
 ||filter==="waiting"&&row.admitted===false||filter==="inside"&&row.admitted===true&&!row.departedAt
 ||filter==="left"&&row.admitted===true&&!!row.departedAt||filter==="overdue"&&isOverdue(row)
 ||filter==="no-route"&&!row.routeIds?.length||filter==="conflict"&&row.routeConflict===true);
}
function arrivalRow(role,x){
 const admin=role==="admin",num=esc(x.entryNumber),left=x.admitted===true&&!!x.departedAt;
 return `<tr class="arrival-card${left?' departed-row':''}${isOverdue(x)?' overdue-row':''}" data-arrival-status="${x.admitted===true?(left?"left":"inside"):x.admitted===false?"waiting":"unknown"}">${shareCell(role,x)}<td class="card-number"><span class="mobile-prefix">#</span>${num}</td><td class="card-driverid" data-label="Driver ID">${esc(x.driverId??"Unverified")}</td>${admissionDriverCell(role,x)}${admin?`<td class="card-coordinator" data-label="Co-ordinator">${esc(x.sorterName)}</td>`:''}<td class="card-time" data-label="Arrival time">${esc(clock(x.arrivalTime))}</td></tr>`;
}
function renderQueueRows(){
 syncOverviewFilter("queueV18Overview");
 const q=$("queueSearch").value.trim().toLowerCase(),filter=$("queueFilter").value;
 const list=queueRows.filter(x=>arrivalMatches(x,q,filter));
 $("queueResultCount").textContent=list.length+" of "+queueRows.length+" arrivals";
 $("queueBody").innerHTML=list.map(x=>arrivalRow("sorter",x)).join("")||'<tr class="arrival-empty"><td colspan="6">No matching arrivals.</td></tr>';
 syncArrivalShare("sorter");
}
$("queueSearch").oninput=renderQueueRows;$("queueFilter").onchange=renderQueueRows;
async function loadQueue(passive=false){
 const s=sessions.sorter;if(!s||$("arrivalView").hidden)return false;
 $("queueIdentity").textContent=s.displayName?"Signed in as "+s.displayName:"";
 const n=++queueRequest;
 const visualTicket=beginVisualRefresh("Queue",passive,$("queueContent").hidden);
 try{
  const d=await readListSnapshot("queue","queue",null,"sorter",passive,()=>api("/api/checkins/today",{},"sorter"));if(n!==queueRequest||sessions.sorter!==s||$("arrivalView").hidden)return false;
  if(!Array.isArray(d.arrivals)||!d.date||typeof d.visible!=="boolean")throw Error("Invalid arrival list response.");
  $("queueContent").hidden=d.visible!==true;
  if(d.visible===false){clearQueueDisplay("");showListRestriction("queueDate");return false}
  applyWarehousePolicy(d);renderOverview("queueV18Overview",d.dashboard);const rows=d.arrivals.slice().sort((a,b)=>a.entryNumber-b.entryNumber);const changed=JSON.stringify(queueRows)!==JSON.stringify(rows);queueRows=rows;
  $("queueDate").className="muted";$("queueDate").setAttribute("role","status");$("queueDate").hidden=false;$("queueDate").textContent=d.date+" · Warehouse local time";$("queueCount").textContent=rows.length;$("latestNumber").textContent=rows.length?rows.at(-1).entryNumber:"—";
  const previousReady=shareStates.sorter.ready,previousTimer=!!shareStates.sorter.timerClock;
  const admissionReady=setArrivalShareRows("sorter",rows,d.date,d.admissionEnabled,d);
  if(!admissionReady)$("queueDate").textContent=d.date+" · Install the V15 database update to enable warehouse entry status and sharing.";
  if(changed||previousReady!==admissionReady||previousTimer!==!!shareStates.sorter.timerClock||!$("queueBody").innerHTML)renderQueueRows();else syncArrivalShare("sorter");markVisualFresh("Queue",visualTicket);endVisualRefresh("Queue",visualTicket,true);return true;
 }catch(e){if(n===queueRequest&&sessions.sorter===s&&!$("arrivalView").hidden){clearQueueDisplay("");message("queueDate","Unable to refresh: "+roleWording(e.message),"error",passive!==true);}return false}
 finally{endVisualRefresh("Queue",visualTicket)}
}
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
async function loadAdmin(){const s=sessions.admin;if(!s)return false;try{const [a,d]=await Promise.all([api("/api/admin/summary",{},"admin"),api("/api/admin/drivers",{},"admin")]);if(sessions.admin!==s)return false;$("arrivalCount").textContent=a.todayArrivals??"—";$("driverCount").textContent=a.activeDrivers??"—";drivers=d.drivers||[];render();await Promise.all([loadArrivals(),loadVisibility(),loadDashboardRoutes(),adminSection==="routes"?loadRoutesAdmin():Promise.resolve()]);return true}catch(e){message("adminMessage",e.message);return false}}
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
let visibilityRequest=0,visibilityBusy=false;
function renderVisibility(value){
 visibility=value;
 $("visibilityLabel").textContent=value===true?"Authorized — Co-ordinators can view both Arrival List and Route List":value===false?"Restricted — both lists are hidden from Co-ordinators":"Could not verify list access";
 $("visibilityBtn").textContent=value===true?"Disable both lists":"Enable both lists";
 $("visibilityBtn").setAttribute("aria-pressed",String(value===true));
 $("visibilityBtn").disabled=value===null||visibilityBusy;
}
async function loadVisibility(){
 const s=sessions.admin,n=++visibilityRequest;if(!s)return;
 $("visibilityBtn").disabled=true;
 try{
  const d=await rpc("fo_v10_visibility",{p_visible:null},"admin");
  if(sessions.admin!==s||n!==visibilityRequest)return;
  if(typeof d?.visible!=="boolean")throw Error("Could not verify list access.");
  renderVisibility(d.visible);
 }catch(e){if(sessions.admin===s&&n===visibilityRequest){renderVisibility(null);message("adminMessage",e.message)}}
}
function invalidateCoordinatorLists(){
 clearQueueDisplay("Refreshing list access…",true);
 if(routeListRole==="sorter")clearRouteList(true);
 // Both list reads on all devices are still guarded by the same backend
 // sorter_list_visible flag. Refresh any visible list in this browser now.
}
$("visibilityBtn").onclick=async()=>{
 const s=sessions.admin,previous=visibility;
 if(!s||previous===null||visibilityBusy)return;
 visibilityBusy=true;$("visibilityBtn").disabled=true;
 try{
  if(!await confirmBox(previous?"Disable Co-ordinator access to both Arrival List and Route List? Driver check-in remains available.":"Enable Co-ordinator access to both Arrival List and Route List?",previous?"Disable both lists":"Enable both lists")||sessions.admin!==s||visibility!==previous)return;
  ++visibilityRequest;invalidateCoordinatorLists();
  try{
   const d=await rpc("fo_v10_visibility",{p_visible:!previous},"admin");
   if(sessions.admin!==s)return;
   if(typeof d?.visible!=="boolean")throw Error("Could not verify the visibility change.");
   renderVisibility(d.visible);
  }catch(e){if(sessions.admin===s)message("adminMessage",e.message)}
  finally{
   if(sessions.admin===s){
    invalidateCoordinatorLists();
    await Promise.all([loadVisibility(),loadQueue(),loadRouteList()]);
   }
  }
 }finally{
  visibilityBusy=false;
  if(sessions.admin===s)$("visibilityBtn").disabled=visibility===null;
 }
};
function renderArrivals(){
 syncOverviewFilter("adminArrivalV18Overview");
 const q=$("arrivalSearch").value.trim().toLowerCase();
 const list=arrivals.filter(x=>arrivalMatches(x,q,$("adminArrivalFilter").value));
 $("arrivalResultCount").textContent=list.length+" of "+arrivals.length+" arrivals";
 $("arrivalsBody").innerHTML=list.map(x=>arrivalRow("admin",x)).join("")||'<tr class="arrival-empty"><td colspan="7">No matching arrivals.</td></tr>';
 syncArrivalShare("admin");
}
async function loadArrivals(passive=false){
 const s=sessions.admin,date=$("arrivalDate").value,n=++arrivalRequest;if(!s||!date)return false;
 const visualTicket=beginVisualRefresh("AdminArrival",passive,!$("adminArrivalV18Overview").innerHTML);
 try{
  const d=await readListSnapshot("arrivals","arrivals",date,"admin",passive,()=>api("/api/admin/arrivals?date="+encodeURIComponent(date),{},"admin"));if(sessions.admin!==s||$("arrivalDate").value!==date||n!==arrivalRequest)return false;
  if(!Array.isArray(d.arrivals))throw Error("Invalid arrival list response.");
  applyWarehousePolicy(d);renderOverview("adminArrivalV18Overview",d.dashboard);if(date===localDate())renderOverview("adminV18Overview",d.dashboard);const changed=JSON.stringify(arrivals)!==JSON.stringify(d.arrivals)||!shareAvailable(shareStates.admin);arrivals=d.arrivals;const previousReady=shareStates.admin.ready,previousTimer=!!shareStates.admin.timerClock;const admissionReady=setArrivalShareRows("admin",arrivals,date,d.admissionEnabled,d);if(changed||previousReady!==admissionReady||previousTimer!==!!shareStates.admin.timerClock||!$("arrivalsBody").innerHTML)renderArrivals();else syncArrivalShare("admin");
  if(!admissionReady)message("adminMessage","Install the V15 database update to enable warehouse entry status and sharing.");if(changed&&adminSection==="live"&&$("resetRecoveryPanel").open)refreshResetRecovery();markVisualFresh("AdminArrival",visualTicket);endVisualRefresh("AdminArrival",visualTicket,true);return true;
 }catch(e){if(n===arrivalRequest&&sessions.admin===s){clearPollSlot("arrivals");resetArrivalShare("admin");arrivals=[];$("adminArrivalV18Overview").textContent="";renderArrivals();message("adminMessage",e.message,"error",passive!==true)}return false}
 finally{endVisualRefresh("AdminArrival",visualTicket)}
}
function cancelEdit(){editTarget=null;$("arrivalEditForm").hidden=true}
$("arrivalDate").onchange=()=>{clearVisualRefresh("AdminArrival");$("adminArrivalV18Overview").textContent="";resetArrivalShare("admin");cancelEdit();$("auditPanel").hidden=true;$("auditBody").textContent="";arrivals=[];$("arrivalsBody").textContent="";loadArrivals()};
$("cancelArrivalEdit").onclick=cancelEdit;
$("editGuestCheck").onchange=()=>toggleGuest($("editGuestCheck").checked,"editArrivalIdField","editArrivalDriverId","editArrivalNameField","editArrivalName");
$("arrivalsBody").onclick=async e=>{const id=e.target.dataset.arrivalEdit||e.target.dataset.arrivalRemove,row=arrivals.find(x=>x.id===id);if(!row||!sessions.admin)return;const date=$("arrivalDate").value,s=sessions.admin;
if(e.target.dataset.arrivalEdit){editTarget={id,date};$("editArrivalNumber").textContent="#"+row.entryNumber;$("editGuestCheck").checked=row.driverId===null;$("editArrivalDriverId").value=row.driverId??"";$("editArrivalName").value=row.driverId===null?row.driverName:"";$("editGuestCheck").onchange();$("arrivalEditForm").hidden=false;$("arrivalEditForm").scrollIntoView({block:"nearest"});return}
e.target.disabled=true;
try{
 const p=await rpc("fo_v22_preview_remove",{p_id:id,p_date:date},"admin");
 if(sessions.admin!==s||$("arrivalDate").value!==date)return;
 if(!Array.isArray(p.affected)||typeof p.revision!=="string")throw Error("Could not verify renumbering preview.");
 const changes=p.affected.map(x=>"#"+x.from+" → #"+x.to);
 const summary=changes.length?changes.length+" arrival numbers will change: "+changes.slice(0,24).join(", ")+(changes.length>24?" … and "+(changes.length-24)+" more":"")+". Previously copied WhatsApp numbers may no longer be correct.":"No other numbers will change.";
 if(!await confirmBox("Remove #"+p.number+" · "+p.name+"? "+summary+" The removed record stays in audit history.","Remove arrival")||sessions.admin!==s||$("arrivalDate").value!==date)return;
 await rpc("fo_v22_remove",{p_id:id,p_date:date,p_revision:p.revision},"admin");
 if(sessions.admin!==s)return;cancelEdit();invalidateReport();await loadAdmin();refreshAudit();loadQueue();refreshResetRecovery();message("adminMessage","Arrival removed; "+changes.length+" numbers updated.","success");
}catch(x){if(sessions.admin===s){message("adminMessage",x.message);loadArrivals()}}finally{e.target.disabled=false}};
$("arrivalEditForm").onsubmit=async e=>{e.preventDefault();if(!editTarget||!sessions.admin)return;const btn=e.target.querySelector('button[type="submit"]'),guest=$("editGuestCheck").checked,target=editTarget;btn.disabled=true;try{await rpc("fo_v10_edit",{p_id:target.id,p_date:target.date,p_driver_id:guest?null:normId($("editArrivalDriverId").value),p_guest_name:guest?$("editArrivalName").value.trim():null},"admin");cancelEdit();message("adminMessage","Arrival corrected.","success");await loadAdmin();refreshAudit();loadQueue()}catch(x){message("adminMessage",x.message)}finally{btn.disabled=false}};
$("resetBtn").onclick=async()=>{
 const s=sessions.admin;if(!s)return;$("resetBtn").disabled=true;
 try{
  const p=await rpc("fo_v22_reset_preview",{},"admin");
  if(sessions.admin!==s||adminSection!=="live"||p.date!==localDate())return;
  if(!p.count){message("adminMessage","There are no arrivals to reset.");return}
  if(!await confirmBox("Reset all "+p.count+" arrivals for "+p.date+"? This archives current arrivals and numbering restarts at #1. Undo is possible only before new arrivals or arrival changes.","Reset arrivals")||sessions.admin!==s||adminSection!=="live")return;
  const d=await rpc("fo_v22_reset",{p_date:p.date,p_revision:p.revision},"admin");
  if(sessions.admin!==s)return;
  cancelEdit();invalidateReport();$("arrivalDate").value=d.date;await loadAdmin();refreshAudit();loadQueue();await refreshResetRecovery();$("resetRecoveryPanel").open=true;
  message("adminMessage",d.count+" arrivals archived. Next arrival starts at #1. Undo is available until new arrival activity.","success");
 }catch(e){if(sessions.admin===s){message("adminMessage",e.message);refreshResetRecovery()}}finally{$("resetBtn").disabled=false}
};
function csvCell(v){let s=String(v??"");if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
function downloadCsv(rows,name){const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["\ufeff"+rows.map(r=>r.map(csvCell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
$("exportBtn").onclick=async()=>{const date=$("arrivalDate").value,s=sessions.admin;try{const d=await api("/api/admin/arrivals?date="+encodeURIComponent(date),{},"admin");if(sessions.admin!==s)return;downloadCsv([["Arrival No.","Date","Driver ID","Driver Name","Route ID(s)","Co-ordinator Name","Arrival Time (local)","Arrival Time (ISO)","Status","Warehouse entry"],...(d.arrivals||[]).map(x=>[x.entryNumber,date,x.driverId,x.driverName,routeLabel(x)==="—"?"":routeLabel(x),x.sorterName,clock(x.arrivalTime),x.arrivalTime,x.driverId===null?"Unverified":"Verified",x.departedAt?"Left warehouse":x.admitted===true?"Inside warehouse":x.admitted===false?"Waiting":"Unavailable"])],"FO_Arrivals_"+date+".csv")}catch(x){message("adminMessage",x.message)}};
function auditText(x){if(!x)return "—";if("visible" in x)return x.visible?"Visible":"Restricted";if("warehouseMinutes" in x)return x.warehouseMinutes+" minutes";return "#"+x.entry_number+" · "+(x.driver_id??"Unverified")+" · "+x.driver_name+" · "+x.sorter_name+" · "+clock(x.checkin_time)+(typeof x.admitted==="boolean"?" · "+(x.departed_at?"Left warehouse":x.admitted?"Inside warehouse":"Waiting"):"")}
async function refreshAudit(){if($("auditPanel").hidden||!sessions.admin)return;const s=sessions.admin,date=$("auditDate").value;try{const d=await rpc("fo_v10_history",{p_date:date},"admin");if(sessions.admin!==s||$("auditDate").value!==date||$("auditPanel").hidden)return;$("auditBody").innerHTML=(d.events||[]).map(x=>`<tr><td>${esc(roleWording(String(x.action).replaceAll("_"," ")))}</td><td>${esc(x.actor)}</td><td>${esc(clock(x.eventTime))}</td><td>${esc(auditText(x.before))}</td><td>${esc(auditText(x.after))}</td></tr>`).join("")||'<tr><td colspan="5">No changes recorded.</td></tr>'}catch(e){message("adminMessage",e.message)}}
$("auditBtn").onclick=()=>{$("auditPanel").hidden=!$("auditPanel").hidden;if(!$("auditPanel").hidden)refreshAudit();else $("auditBody").textContent=""};
$("auditExport").onclick=async()=>{const s=sessions.admin,date=$("auditDate").value;try{const d=await rpc("fo_v10_history",{p_date:date},"admin");if(sessions.admin!==s)return;downloadCsv([["Date","Action","Changed by","Event time","Before record","After record"],...(d.events||[]).map(x=>[date,x.action,x.actor,x.eventTime,JSON.stringify(x.before),JSON.stringify(x.after)])],"FO_Audit_"+date+".csv")}catch(e){message("adminMessage",e.message)}};

/* ---------- V13 confirmation receipt and optional chime ---------- */
let receiptAudio=null;
try{$("receiptSound").checked=localStorage.getItem("fo_receipt_sound")==="on"}catch{}
$("receiptSound").onchange=()=>{try{localStorage.setItem("fo_receipt_sound",$("receiptSound").checked?"on":"off")}catch{}prepareReceiptSound()};
function prepareReceiptSound(){if(!$("receiptSound").checked)return;try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;if(!receiptAudio)receiptAudio=new AC();if(receiptAudio.state==="suspended")receiptAudio.resume().catch(()=>{})}catch{}}
function playReceiptSound(){if(!$("receiptSound").checked||!receiptAudio||receiptAudio.state!=="running")return;try{const o=receiptAudio.createOscillator(),g=receiptAudio.createGain();o.type="sine";o.frequency.value=740;g.gain.setValueAtTime(.07,receiptAudio.currentTime);g.gain.exponentialRampToValueAtTime(.001,receiptAudio.currentTime+.16);o.connect(g);g.connect(receiptAudio.destination);o.start();o.stop(receiptAudio.currentTime+.18)}catch{}}
function clearReceipt(){$("copyReceiptDriver").hidden=true;$("receiptCopyStatus").textContent="";$("receipt").hidden=true;$("receiptRouteWrap").hidden=true;["receiptNumber","receiptDriverId","receiptDriverName","receiptTime","receiptSorter","receiptRoute","receiptDetails"].forEach(id=>$(id).textContent="")}
function showReceipt(d,value,guest,s){
 $("receiptNumber").textContent="#"+d.entryNumber;
 $("receiptDriverId").textContent=guest?"Unverified":d.driverId||value;
 $("receiptDriverName").textContent=d.driverName||(guest?value:"—");
 $("receiptTime").textContent=clock(d.arrivalTime);
 $("receiptSorter").textContent=d.sorterName||s.displayName;$("receiptRouteWrap").hidden=!d.routeIds?.length;$("receiptRoute").textContent=routeLabel(d);
 $("receiptDetails").textContent="Number at check-in · Ready for the next driver";
 $("copyReceiptDriver").hidden=guest;$("receiptCopyStatus").textContent="";$("receipt").hidden=false;playReceiptSound();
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
 $("checkinView").hidden=$("supervisorView").hidden=$("arrivalView").hidden=$("routeListView").hidden=true;clearRouteList();$("pendingPasswordPanel").hidden=false;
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
const sectionIds={dashboard:"adminDashboard",live:"arrivalsScreen",history:"arrivalsScreen",drivers:"driversScreen",staff:"staffScreen",reports:"reportScreen",routes:"routesScreen",settings:"settingsScreen"};
function setAdminSection(section){
 clearDeskToast();timerObservations.clear();clearVisualRefresh("AdminArrival");clearVisualRefresh("Dashboard");
 clearPollSlot("arrivals");clearPollSlot("dashboard");clearPollSlot("routes-admin");clearPollSlot("roster-admin");
 if(!sessions.admin||!sectionIds[section]||(section==="staff"&&!sessions.admin.canManageStaff))return;
 if(adminSection==="history")historyDate=$("arrivalDate").value||historyDate;
 resetArrivalShare("admin");if(section!=="routes"){clearSupervisorRouteList(true);clearRemovedRoutes()}adminSection=section;saveTabNav("supervisor");
 document.querySelectorAll(".admin-section").forEach(b=>{const active=b.dataset.section===section;b.classList.toggle("active",active);if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
 for(const id of new Set(Object.values(sectionIds)))$(id).hidden=id!==sectionIds[section];
 if(section!=="live"){++resetRecoveryRequest;resetRecovery=null;$("resetUndoBtn").disabled=true;$("resetRecoveryInfo").textContent="";$("resetRecoveryBadge").textContent=""}
 if(section==="live"||section==="history"){
  cancelEdit();$("adminArrivalV18Overview").textContent="";$("arrivalDate").value=section==="live"?localDate():historyDate;
  $("arrivalDate").disabled=section==="live";$("resetBtn").hidden=section!=="live";$("resetRecoveryPanel").hidden=section!=="live";if(section==="live")refreshResetRecovery();
  $("arrivalsHeading").textContent=section==="live"?"Live arrivals":"Arrival history";
  arrivals=[];renderArrivals();loadArrivals();
 }else if(section==="routes"){loadRoutesAdmin();if($("removedRoutesPanel").open)loadRemovedRoutes()}else if(section==="dashboard"){loadDashboardRoutes()}else if(section==="drivers")render();
 else if(section==="staff"){loadStaff();loadStaffAudit()}
 else if(section==="settings"){loadVisibility();loadSystemSettings();if(!$("auditPanel").hidden)refreshAudit()}
}
document.querySelectorAll(".admin-section").forEach(b=>b.onclick=()=>setAdminSection(b.dataset.section));
document.querySelectorAll("[data-go]").forEach(b=>b.onclick=()=>setAdminSection(b.dataset.go));
$("arrivalSearch").oninput=renderArrivals;$("adminArrivalFilter").onchange=renderArrivals;$("refreshArrivals").onclick=loadArrivals;
$("auditDate").value=localDate();$("auditDate").onchange=()=>{ $("auditBody").textContent="";if(!$("auditPanel").hidden)refreshAudit()};
async function expireSession(role,s){
 if(sessions[role]!==s)return;
 const dual=s.dual===true;
 await logout(role);
 if(!sessions[role])message(role==="admin"?"adminMessage":"checkinMessage","Session expired. Please sign in again.");
 if(dual){const other=role==="admin"?"sorter":"admin";if(!sessions[other])message(other==="admin"?"adminMessage":"checkinMessage","Session expired. Please sign in again.")}
}
async function checkSessionTimeouts(){
 for(const role of ["admin","sorter"]){const s=sessions[role];if(s?.idleDeadline&&Date.now()>=s.idleDeadline)await expireSession(role,s)}
}
// Only trusted human activity extends the backend session. Background queue
// polling, token refreshes, timer ticks and page restoration never do so.
const activitySends=new WeakMap();
function recordActivity(e){
 if(!e.isTrusted||document.hidden)return;
 const role=!$("routeListView").hidden?routeListRole:$("supervisorView").hidden?"sorter":"admin",s=sessions[role];
 if(!s?.idleDeadline)return;
 if(Date.now()>=s.idleDeadline){expireSession(role,s);return}
 const prev=activitySends.get(s)||0;
 if(Date.now()-prev<15000)return;
 activitySends.set(s,Date.now());
 rpc("fo_v16_touch_session",{},role).then(info=>{
  if(sessions[role]!==s)return;
  applySessionInfo(s,info);persist(role);
 }).catch(e=>{if(sessions[role]===s&&!e.network)message(role==="sorter"?"checkinMessage":"adminMessage",e.message)});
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
async function reportPage(q,offset,limit){return rpc("fo_v18_report",{...q,p_offset:offset,p_limit:limit},"admin")}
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
  $("reportBody").innerHTML=d.rows.map(x=>`<tr><td>${esc(x.date)}</td><td>${esc(x.entryNumber)}</td><td>${esc(x.driverId??"Unverified")}</td><td>${esc(x.driverName)}</td><td>${esc(routeLabel(x))}</td><td>${esc(x.sorterName)}</td><td>${esc(clock(x.arrivalTime))}</td><td>${warehouseDuration(x)}</td><td>${esc(x.source)}</td></tr>`).join("")||'<tr><td colspan="9">No matching records.</td></tr>';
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
   for(const x of d.rows)rows.push([x.date,x.entryNumber,x.driverId,x.driverName,routeLabel(x)==="—"?"":routeLabel(x),x.sorterName,clock(x.arrivalTime),x.arrivalTime,x.driverId===null?"Unverified":"Verified",warehouseDuration(x),x.source]);
   offset+=d.rows.length;
   if(offset>expected)throw Error("Arrival records changed during export. Please retry.");
  }while(offset<expected);
  if(!rows.length)throw Error("No matching records.");
  downloadCsv([["Date","Arrival No.","Driver ID","Driver name","Route ID(s)","Co-ordinator name","Time (warehouse local)","Timestamp (ISO)","Verification","Inside warehouse (HH:MM:SS)","Record type"],...rows],"FO_Report_"+q.p_start+"_to_"+q.p_end+".csv");
  message("reportMessage",rows.length+" matching arrival records exported.","success");
 }catch(e){if(sessions.admin===s)message("reportMessage",e.message)}
 finally{reportExportBusy=false;$("reportExport").disabled=!reportQuery||!reportTotal}
};

/* ---------- Private owner-only staff management ---------- */
let staffRows=[],staffEditId=null,staffRequest=0,staffAuditRequest=0,staffBusy=false;
const accessLabel=v=>v==="dual"?"Co-ordinator + supervisor":v==="admin"?"Supervisor only":"Co-ordinator only";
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
 $("staffAuditBody").innerHTML=(d.events||[]).map(x=>`<tr><td>${esc(dateTime(x.time))}</td><td>${esc(x.actor)}</td><td>${esc(roleWording(String(x.action).replaceAll("_"," ")))}</td><td>${esc(staffSnapshot(x.before))}</td><td>${esc(staffSnapshot(x.after))}</td></tr>`).join("")||'<tr><td colspan="5">No staff changes recorded yet.</td></tr>'}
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
 $("arrivalSearch").value="";$("adminArrivalFilter").value="all";$("arrivalResultCount").textContent="";$("driverSearch").value="";$("editDriverId").value=$("editDriverName").value="";
 $("reportDriver").value=$("reportSorter").value="";$("reportIncludeReset").checked=false;$("reportPreset").value="today";applyPreset();
 $("auditBody").textContent="";$("auditPanel").hidden=true;
 adminSection="dashboard";historyDate=localDate();
}

/* ---------- V18: daily route assignments and compact dashboard ---------- */
let routePreviewData=null,routeRequest=0,routeRows=[],routeBusy=false,routeEditTarget=null;
const overviewFilters={queueV18Overview:"queueFilter",adminArrivalV18Overview:"adminArrivalFilter"};
function syncOverviewFilter(id){
 const el=$(id),value=$(overviewFilters[id]).value||"all";
 el.querySelectorAll("[data-quick]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.quick===value)));
}
for(const [id,filterId] of Object.entries(overviewFilters)){
 $(id).onclick=e=>{
  const key=e.target.closest?.("button[data-quick]")?.dataset.quick;
  if(!key)return;
  const select=$(filterId);
  select.value=select.value===key?"all":key;
  select.onchange();
 };
}
function renderOverview(id,d){
 const el=$(id);if(!d){el.textContent="";return}
 const fields=[["Arrived",d.total],["Waiting",d.waiting],["Inside",d.inside],["Left",d.left],["Time up",d.overdue],["Expected",d.expected],["Not arrived",d.notArrived],["Conflicts",d.conflicts]];
 const filterId=overviewFilters[id],active=filterId?$(filterId).value||"all":"";
 const shortcuts=["all","waiting","inside","left","overdue"];
 const previous=el.querySelectorAll(".v18-metrics strong");
 const focused=el.contains?.(document.activeElement)?document.activeElement?.dataset?.quick:null;
 const markup='<div class="v18-metrics">'+fields.map(([label,v],i)=>{
  const key=filterId&&shortcuts[i],tag=key?"button":"div";
  const action=key?' type="button" data-quick="'+key+'" aria-pressed="'+(active===key)+'" title="Filter arrivals · '+label+'"':"";
  return '<'+tag+action+((i===4||i===7)&&v>0?' class="attention"':'')+'><small>'+esc(label)+'</small><strong>'+esc(v??"—")+'</strong></'+tag+'>';
 }).join("")+'</div><p class="muted small v18-sync">Routes: '+esc(d.lastSync?dateTime(d.lastSync):"Not imported for this date")+'</p>'+(id==="adminV18Overview"?dashboardCharts(d):"");
 if(previous.length&&previous.length===fields.length&&fields.every((f,i)=>previous[i].textContent===String(f[1]??"—"))&&el.querySelector(".v18-sync")?.textContent===("Routes: "+(d.lastSync?dateTime(d.lastSync):"Not imported for this date"))){if(filterId)syncOverviewFilter(id);return;}
 el.innerHTML=markup;
 if(focused)el.querySelector('[data-quick="'+focused+'"]')?.focus({preventScroll:true});
 el.querySelectorAll(".v18-metrics strong").forEach((node,i)=>{
  if(previous[i]&&previous[i].textContent!==node.textContent)node.classList.add("metricChanged");
 });
}
function clearRoutePreview(){routePreviewData=null;$("routeConfirmation").value="";$("routeConfirmationPanel").hidden=true;$("routeOnlyImport").checked=false;$("routeApplyBtn").disabled=$("routeRestoreBtn").disabled=true;$("routePreview").hidden=true;$("routePreview").textContent=""}
function clearRouteWorkspace(){closeRogers();clearSupervisorRouteList();++routeRequest;clearRoutePreview();routeRows=[];$("routeFile").value="";$("routeSummary").textContent=$("routeExpectedBody").textContent=$("routeAuditBody").textContent=$("routeExpectedCount").textContent=$("adminV18Overview").textContent=$("adminArrivalV18Overview").textContent="";$("routeExpectedSearch").value="";hide("routeMessage");closeRouteEdit()}
async function loadDashboardRoutes(passive=false){
 const s=sessions.admin;if(!s)return;const date=localDate();
 const visualTicket=beginVisualRefresh("Dashboard",passive,!$("adminV18Overview").innerHTML);
 try{
  const d=await readListSnapshot("dashboard","dashboard",date,"admin",passive,()=>rpc("fo_v18_admin_routes",{p_date:date},"admin"));
  if(sessions.admin===s&&visualRequests.get("Dashboard")===visualTicket&&date===localDate()){applyWarehousePolicy(d);renderOverview("adminV18Overview",d.dashboard);if(d.dashboard){markVisualFresh("Dashboard",visualTicket);endVisualRefresh("Dashboard",visualTicket,true)}}
 }catch(e){if(sessions.admin===s&&visualRequests.get("Dashboard")===visualTicket)$("adminV18Overview").textContent=""}
 finally{endVisualRefresh("Dashboard",visualTicket)}
}
function renderExpected(){
 const q=$("routeExpectedSearch").value,filter=$("routeExpectedFilter").value;
 const rows=routeRows.filter(x=>arrivalMatches(x,q,"all")&&(filter==="all"||((filter==="arrived")===!!x.arrived)));
 $("routeExpectedCount").textContent=rows.length+" of "+routeRows.length+" expected drivers";
 $("routeExpectedBody").innerHTML=rows.map(x=>'<tr><td><strong>'+esc(x.driverName)+'</strong><div class="muted small">'+esc(x.driverId)+'</div></td><td><strong class="route-badge">'+esc(routeLabel(x))+'</strong></td><td>'+esc(x.arrived?"Arrived":"Not arrived")+'</td></tr>').join("")||'<tr><td colspan="3">No matching drivers.</td></tr>';
}
async function loadRoutesAdmin(passive=false){
 const s=sessions.admin,date=$("routeDate").value,n=++routeRequest;if(!s||!date)return;
 const rosterLoad=loadSupervisorRouteList(passive===true);
 try{const d=await readListSnapshot("routes-admin","routes_admin",date,"admin",passive,()=>rpc("fo_v18_admin_routes",{p_date:date},"admin"));if(sessions.admin!==s||n!==routeRequest||$("routeDate").value!==date)return;
  applyWarehousePolicy(d);renderOverview("routeSummary",d.dashboard);routeRows=d.dashboard?.expectedDrivers||[];renderExpected();
  $("routeAuditBody").innerHTML=(d.audit||[]).map(x=>'<tr><td>'+esc(clock(x.event_time))+' · '+esc(x.actor_name)+'<div class="muted small">'+esc(x.action)+'</div></td><td>'+esc(x.driver_id||"Unverified arrival")+'</td><td>'+esc((x.before_routes||[]).join(", ")||"—")+'</td><td>'+esc((x.after_routes||[]).join(", ")||"—")+'</td></tr>').join("")||'<tr><td colspan="4">No route changes.</td></tr>';
 }catch(e){if(sessions.admin===s&&n===routeRequest){clearPollSlot("routes-admin");routeRows=[];renderExpected();$("routeSummary").textContent=$("routeAuditBody").textContent="";message("routeMessage",e.message)}}
 await rosterLoad;
}
$("routeDate").value=localDate();
$("routeDate").onchange=()=>{clearVisualRefresh("AdminRoute");closeRogers();clearRemovedRoutes();clearSupervisorRouteList(true);if($("removedRoutesPanel").open)loadRemovedRoutes();clearRoutePreview();hide("routeMessage");loadRoutesAdmin()};
$("routeFile").onchange=()=>{clearRoutePreview();hide("routeMessage");const f=$("routeFile").files?.[0];const date=f?.name.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];if(date&&date!==$("routeDate").value)message("routeMessage","File name suggests "+date+". Check the delivery date before previewing.","success")};
$("routeRefresh").onclick=loadRoutesAdmin;$("routeExpectedSearch").oninput=renderExpected;$("routeExpectedFilter").onchange=renderExpected;
$("routePreviewBtn").onclick=async()=>{
 const s=sessions.admin,date=$("routeDate").value,file=$("routeFile").files?.[0];if(!s||routeBusy)return;
 clearRoutePreview();hide("routeMessage");if(!date||!file){message("routeMessage","Choose a delivery date and a CSV or Excel file.");return}
 routeBusy=true;$("routePreviewBtn").disabled=true;
 try{
  const x=await FO_ROUTES.readFile(file);if(sessions.admin!==s||$("routeDate").value!==date||$("routeFile").files?.[0]!==file)return;
  const args={p_date:date,p_items:x.pairs,p_unassigned:x.unassigned,p_route_ids:x.routeIds};const d=await rpc("fo_v22_preview_import",args,"admin");
  if(sessions.admin!==s||$("routeDate").value!==date||$("routeFile").files?.[0]!==file)return;
  const bad=x.badRows||[],unknown=d.unknownIds||[],conflicts=d.conflicts||[];
  const summary=["Delivery date: "+date,
   x.hasZone?"Excluded Logiwave 5/6 routes: "+x.excluded.length+(x.excluded.length?" · "+x.excluded.join(", "):""):"FSA Zone missing — unable to filter Logiwave 5/6.",
   "Assignment pairs to add: "+d.willAdd,"Assignment pairs to remove: "+d.willRemove,"Drivers with replacement routes: "+d.driversWithReplacements,"Imported route codes to remove: "+d.willRemoveRoutes,
   ...(x.hasDriverColumn?[]:["WARNING: no recognized Driver ID / Assigned column. Select intentional unassigned import or restore codes only."]),
   ...(x.formulaRows.length||x.routeFormulaRows.length?["FORMULAS ignored in driver or route column, rows: "+[...x.formulaRows,...x.routeFormulaRows].join(", ")+". Apply blocked. Paste values in Excel and preview again."]:[]),"Distinct route IDs: "+d.totalRoutes,"Routes without a matched driver: "+d.blankRoutes,"Previously renamed codes ignored: "+d.retiredRoutes,"Matched assignments: "+d.matchedPairs+" ("+d.matchedDrivers+" drivers)","Unassigned route rows: "+x.unassigned,"Duplicate pairs: "+d.duplicates,"Unknown or inactive IDs: "+unknown.length+(unknown.length?" — "+unknown.join(", "):""),"Invalid rows: "+bad.length+(bad.length?" — row "+bad.join(", "):""),"Manual assignments retained: "+d.manualKept,"Route conflicts: "+conflicts.length,...conflicts.map(c=>c.routeId+": "+c.driverIds.join(", ")),"", "This replaces imported assignments for the selected date only. Manual corrections remain. All eligible route IDs are retained, with blank driver names when no active ID matches. Invalid route codes are skipped."];
  $("routePreview").textContent=summary.join("\n");$("routePreview").hidden=false;routePreviewData={s,date,file,args,d,bad,parsed:x};$("routeRestoreBtn").disabled=!d.totalRoutes||x.routeFormulaRows.length>0;updateImportControls();
  message("routeMessage",d.totalRoutes?"Preview ready. Review additions and removals before applying.":"No valid route IDs.",d.totalRoutes?"success":"error");
 }catch(e){if(sessions.admin===s)message("routeMessage",e.message)}
 finally{routeBusy=false;$("routePreviewBtn").disabled=false;updateImportControls()}
};
function importDecision(p,routeOnly,typed){
 if(!p?.parsed||!p.d||!Number.isSafeInteger(p.d.willRemove)||!Number.isSafeInteger(p.d.willAdd)||!Number.isSafeInteger(p.d.willRemoveRoutes))return {allowed:false,confirm:false};
 const x=p.parsed,d=p.d,zero=d.matchedPairs===0;
 const blocked=!d.totalRoutes||!Number.isSafeInteger(d.matchedPairs)||typeof d.confirmRequired!=="boolean"||x.formulaRows.length>0||x.routeFormulaRows.length>0||(!x.hasDriverColumn&&!routeOnly)||(zero&&!routeOnly)||(routeOnly&&!zero);
 const required=d.confirmRequired===true||routeOnly||p.bad.length>0||d.unknownIds?.length>0;
 return {allowed:!blocked&&(!required||typed==="REPLACE"),confirm:!!required};
}
function updateImportControls(){
 const p=routePreviewData,r=importDecision(p,$("routeOnlyImport").checked,$("routeConfirmation").value);
 $("routeConfirmationPanel").hidden=!p||!r.confirm;
 $("routeApplyBtn").disabled=routeBusy||!r.allowed;
}
$("routeOnlyImport").onchange=updateImportControls;
$("routeConfirmation").oninput=updateImportControls;
$("routeApplyBtn").onclick=async()=>{
 const p=routePreviewData;if(!p||routeBusy||sessions.admin!==p.s||$("routeDate").value!==p.date||$("routeFile").files?.[0]!==p.file)return;
 const routeOnly=$("routeOnlyImport").checked,typed=$("routeConfirmation").value;
 if(!importDecision(p,routeOnly,typed).allowed)return;
 if(!await confirmBox("Apply "+p.d.totalRoutes+" route IDs for "+p.date+"? "+p.d.willAdd+" assignment pairs added, "+p.d.willRemove+" removed; "+p.d.manualKept+" manual corrections stay.","Apply assignments")||sessions.admin!==p.s||routePreviewData!==p||$("routeDate").value!==p.date||$("routeFile").files?.[0]!==p.file||routeBusy)return;
 routeBusy=true;$("routeApplyBtn").disabled=$("routeRestoreBtn").disabled=true;$("routePreviewBtn").disabled=true;
 try{const saved=await rpc("fo_v22_apply_import",{...p.args,p_revision:p.d.revision,p_confirmation:typed,p_route_only:routeOnly},"admin");if(sessions.admin!==p.s)return;if(saved?.success!==true||saved.missingRouteCount!==0)throw Error("Could not verify the full route import.");clearRoutePreview();if($("routeDate").value===p.date)openRogers(true);message("routeMessage","Saved "+saved.savedRouteCount+" route IDs · "+saved.savedUnassignedCount+" unassigned · "+p.date+".","success");await Promise.all([loadRoutesAdmin(),loadDashboardRoutes(),loadArrivals(),loadQueue(),loadRouteList()])}
 catch(e){if(sessions.admin===p.s){clearRoutePreview();message("routeMessage",e.message+" Preview again before retrying.");loadRoutesAdmin()}}
 finally{routeBusy=false;$("routePreviewBtn").disabled=false}
};
$("routeRestoreBtn").onclick=async()=>{
 const p=routePreviewData;if(!p||routeBusy||sessions.admin!==p.s||$("routeDate").value!==p.date||$("routeFile").files?.[0]!==p.file)return;
 if(!await confirmBox("Restore missing route IDs from this "+p.d.totalRoutes+"-route sheet for "+p.date+"? Existing assignments and arrival records will not change.","Restore missing routes")||sessions.admin!==p.s||routePreviewData!==p)return;
 routeBusy=true;$("routeApplyBtn").disabled=$("routeRestoreBtn").disabled=true;$("routePreviewBtn").disabled=true;
 try{const d=await rpc("fo_v20_restore_route_catalog",{p_date:p.date,p_route_ids:p.args.p_route_ids},"admin");
  if(sessions.admin!==p.s)return;if(d?.success!==true)throw Error("Could not verify restored routes.");
  clearRoutePreview();message("routeMessage","Restored "+d.added+" missing routes · "+d.savedRouteCount+" total · "+d.savedUnassignedCount+" unassigned. Driver assignments unchanged.","success");
  await Promise.all([loadRoutesAdmin(),loadRouteList()]);
 }catch(e){if(sessions.admin===p.s){clearRoutePreview();message("routeMessage",e.message+" Preview the file again.")}}
 finally{routeBusy=false;$("routePreviewBtn").disabled=false}
};
function routeSnapshot(x){return {id:x.id,driverId:x.driverId??null,driverName:x.driverName,entryNumber:x.entryNumber,arrivalTime:x.arrivalTime,routeVersion:x.routeVersion??null,admissionVersion:x.admissionVersion}}
function closeRouteEdit(){routeEditTarget=null;$("routeEditCodes").value="";$("routeEditLabel").textContent="";hide("routeEditMessage");if($("routeEditDialog").open)$("routeEditDialog").close()}
function openRouteEdit(role,x){
 const s=sessions.admin,state=shareStates[role];if(!s||!shareAvailable(state)||(role==="sorter"&&s!==sessions.sorter))return;
 routeEditTarget={s,date:state.date,item:routeSnapshot(x),role};$("routeEditLabel").textContent="#"+x.entryNumber+" · "+x.driverName+" · "+state.date;$("routeEditCodes").value=(x.routeIds||[]).join(", ");hide("routeEditMessage");$("routeEditDialog").showModal();
}
$("routeEditCancel").onclick=closeRouteEdit;$("routeEditDialog").onclose=()=>{routeEditTarget=null;$("routeEditCodes").value="";$("routeEditLabel").textContent=""};
$("routeEditForm").onsubmit=async e=>{
 e.preventDefault();const t=routeEditTarget;if(!t||sessions.admin!==t.s)return;const codes=[...new Set($("routeEditCodes").value.trim().toUpperCase().split(/[\s,;]+/).filter(Boolean))];
 if(codes.length>100||codes.some(x=>!FO_ROUTES.validRoute(x))){message("routeEditMessage","Enter valid route codes, separated by commas or spaces.");return}
 $("routeEditSave").disabled=true;
 try{const d=await rpc("fo_v18_edit_route",{p_date:t.date,p_item:t.item,p_routes:codes},"admin");if(sessions.admin!==t.s)return;closeRouteEdit();await Promise.all([loadArrivals(),loadQueue(),loadDashboardRoutes(),loadRouteList(),loadSupervisorRouteList()]);shareStatus(shareStates[t.role],d.routeConflict?"Route saved. Warning: this route is assigned to more than one driver.":"Route assignment saved.","success")}
 catch(e){if(sessions.admin===t.s)message("routeEditMessage",e.message)}
 finally{$("routeEditSave").disabled=false}
};
async function undoStatus(role,x){
 const s=shareStates[role],session=sessions[role];if(!shareAvailable(s)||s.busy||!x.canUndo)return;
 const date=s.date;if(!await confirmBox("Undo the latest warehouse status change for #"+x.entryNumber+" · "+x.driverName+"?","Undo status")||sessions[role]!==session||s.date!==date||!shareAvailable(s))return;
 s.busy=true;syncArrivalShare(role);
 try{await rpc("fo_v18_undo_status",{p_date:date,p_as_admin:role==="admin",p_item:routeSnapshot(x)},role);if(sessions[role]!==session)return;await (role==="admin"?loadArrivals():loadQueue());shareStatus(s,"Last status change undone.","success")}
 catch(e){if(sessions[role]===session){await (role==="admin"?loadArrivals():loadQueue());shareStatus(s,e.message,"error")}}
 finally{s.busy=false;syncArrivalShare(role)}
}
for(const state of Object.values(shareStates))$(state.body).addEventListener("click",e=>{
 const b=e.target.closest("[data-route-edit],[data-undo-entry]");if(!b||b.disabled)return;
 const x=state.rows.find(x=>x.id===(b.dataset.routeEdit||b.dataset.undoEntry));if(!x)return;
 if(b.dataset.routeEdit)openRouteEdit(state.role,x);else undoStatus(state.role,x);
});

/* ---------- V19: full route roster and synchronized arrival actions ---------- */
let routeListRole="sorter",routeListRows=[],routeListDate="",routeListCanEdit=false,routeListCanMark=false,routeListRequest=0,routeListOrder="route",routeListDirection=1,routeListEditTarget=null,routeListSaving=false;
const adminRoster={rows:[],date:"",canEdit:false,canMark:false,request:0,order:"route",direction:1,clock:null,importUnassignedRows:0};
let routeRosterClock=null,routeRosterImportUnassigned=0;
const routeMarkPending=new Set(),routeListCollator=new Intl.Collator("en-CA",{numeric:true,sensitivity:"base"});
function closeRouteListEdit(){
 routeListEditTarget=null;$("routeListEditDriver").value=$("routeListEditRoute").value="";$("routeListEditLabel").textContent=$("routeListEditDriverHint").textContent="";hide("routeListEditMessage");
 if($("routeListEditDialog").open)$("routeListEditDialog").close();
}
let compactDriverDetailsSurface=null;
function closeCompactDriverDetails(){
 driverCopyDetails=null;$("detailCopyStatus").textContent="";$("copyDetailDriver").hidden=true;
 compactDriverDetailsSurface=null;
 const dialog=$("routeDriverDetailsDialog");
 $("routeDriverDetailsName").textContent=$("routeDriverDetailsMeta").textContent="";
 if(dialog.open)dialog.close();
}
function showCompactDriverDetails(x,surface){
 const st=rosterContext(surface);
 if(!st.visible||!x||!st.rows.includes(x)||!x.driverName)return;
 compactDriverDetailsSurface=surface;driverCopyDetails={surface,date:st.date,session:sessions[st.role],route:x.routeId,driver:st.role==="admin"?(x.driverId??null):null};$("copyDetailDriver").hidden=!driverCopyDetails.driver;$("detailCopyStatus").textContent="";
 $("routeDriverDetailsName").textContent=x.driverName;
 $("routeDriverDetailsMeta").textContent="Route "+x.routeId+(st.role==="admin"&&x.driverId?" · "+x.driverId:"")+(x.arrivalNumber!=null?" · Arrival #"+x.arrivalNumber:"");
 $("routeDriverDetailsDialog").showModal();
}
$("routeDriverDetailsClose").onclick=closeCompactDriverDetails;
$("routeDriverDetailsDialog").onclose=()=>{driverCopyDetails=null;$("detailCopyStatus").textContent="";compactDriverDetailsSurface=null;$("routeDriverDetailsName").textContent=$("routeDriverDetailsMeta").textContent=""};
function clearRouteList(keepPreferences=false){
 clearVisualRefresh("Route");timerObservations.delete("Route");$("routeListQuickFilters").textContent="";$("routeListCopyStatus").textContent="";
 $("mainRestoreRoutes").hidden=true;
 clearPollSlot("roster-main"); if(compactDriverDetailsSurface==="main")closeCompactDriverDetails();
 ++routeListRequest;routeListRows=[];routeListDate="";routeListCanEdit=routeListCanMark=false;routeRosterClock=null;routeRosterImportUnassigned=0;$("routeListContent").hidden=true;
 $("routeListBody").textContent=$("routeListCount").textContent=$("routeListDate").textContent=$("routeListIdentity").textContent="";if(!keepPreferences){$("routeListSearch").value="";$("routeListFilter").value="all";routeListOrder="route";routeListDirection=1}
 hide("routeListMessage");if(routeListEditTarget?.surface==="main")closeRouteListEdit();
}
function clearSupervisorRouteList(keepPreferences=false){
 clearVisualRefresh("AdminRoute");timerObservations.delete("AdminRoute");$("adminRouteListQuickFilters").textContent="";$("adminRouteListCopyStatus").textContent="";
 $("rogersEdit").hidden=true;
 clearBulkRoutes(true);
 clearPollSlot("roster-admin");clearPollSlot("routes-admin"); if(compactDriverDetailsSurface==="admin")closeCompactDriverDetails();
 ++adminRoster.request;adminRoster.rows=[];adminRoster.date="";adminRoster.canEdit=adminRoster.canMark=false;adminRoster.clock=null;adminRoster.importUnassignedRows=0;
 $("adminRouteListContent").hidden=true;$("adminRouteListBody").textContent=$("adminRouteListCount").textContent="";if(!keepPreferences){$("adminRouteListSearch").value="";$("adminRouteListFilter").value="all";adminRoster.order="route";adminRoster.direction=1}
 hide("adminRouteListMessage");$("adminRouteListTitle").textContent="Route List";if(routeListEditTarget?.surface==="admin")closeRouteListEdit();
}
function routeListVisible(){return !$("routeListView").hidden&&!!sessions[routeListRole]&&!pendingPassword&&!recoveryToken}
function adminRosterVisible(){return !!sessions.admin&&!$("supervisorView").hidden&&!$("routesScreen").hidden&&adminSection==="routes"&&!pendingPassword&&!recoveryToken}
function rosterContext(surface){
 return surface==="admin"?{...adminRoster,role:"admin",prefix:"adminRouteList",visible:adminRosterVisible()}:
 {rows:routeListRows,date:routeListDate,canEdit:routeListCanEdit,canMark:routeListCanMark,order:routeListOrder,direction:routeListDirection,role:routeListRole,prefix:"routeList",visible:routeListVisible(),clock:routeRosterClock,importUnassignedRows:routeRosterImportUnassigned};
}
function routeRowStatus(x){return x.rowKind==="unassigned"?"unassigned":x.departed?"left":x.admitted?"inside":x.arrivalNumber!=null?"waiting":"not-arrived"}
function sortRouteList(rows,query,order,direction){
 const q=searchFold(query).split(/\s+/).filter(Boolean),compare=(a,b)=>routeListCollator.compare(String(a??""),String(b??""));
 return rows.filter(x=>q.every(t=>searchFold([x.driverName,x.routeId,x.driverId,x.arrivalNumber==null?"":"#"+x.arrivalNumber].join(" ")).includes(t)))
 .slice().sort((a,b)=>{
  if(order==="arrival"){if(a.arrivalNumber==null&&b.arrivalNumber!=null)return 1;if(b.arrivalNumber==null&&a.arrivalNumber!=null)return -1;return direction*((a.arrivalNumber??0)-(b.arrivalNumber??0)||compare(a.routeId,b.routeId))}
  if(order==="name"){if(!a.driverName&&b.driverName)return 1;if(!b.driverName&&a.driverName)return -1;return direction*(compare(a.driverName,b.driverName)||compare(a.routeId,b.routeId))}
  return direction*(compare(a.routeId,b.routeId)||compare(a.driverName,b.driverName));
 });
}
function routeCompactIcon(action){
 const shapes={
  arrive:'<path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M19 8v6m-3-3h6"/>',
  inside:'<path d="M10 17l5-5-5-5M15 12H3M15 3h5a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-5"/>',
  left:'<path d="M9 21H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5"/><path d="M10 12h11m-4-4 4 4-4 4"/>',
  edit:'<path d="m13.5 6.5 4 4m-12 8 1.1-4.6L17 3.5a2.8 2.8 0 0 1 4 4L10.1 18.4l-4.6 1.1Z"/><path d="M4 21h16"/>',
  assign:'<path d="M18 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 8v6m-3-3h6"/>'
 };
 return '<svg class="route-compact-icon" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'+(shapes[action]||'')+'</svg>';
}
function routeCompactLabel(action,label){return routeCompactIcon(action)+'<span class="route-full-label">'+esc(label)+'</span>'}
function renderRoster(surface){
 const st=rosterContext(surface),p=st.prefix,index=new Map(st.rows.map((x,i)=>[x,i])),filter=$(p+"Filter").value||"all";
 routeQuickFilters(st);
 const rows=sortRouteList(st.rows,$(p+"Search").value,st.order,st.direction).filter(x=>filter==="all"||filter==="rogers"&&x.rogers===true||routeRowStatus(x)===filter);
 const canEdit=st.canEdit&&st.role==="admin"&&!!sessions.admin;if(surface==="main")$("mainRestoreRoutes").hidden=!canEdit;
 const routeCount=new Set(st.rows.map(x=>x.routeId)).size,unassigned=st.rows.filter(x=>x.rowKind==="unassigned").length;
 $(p+"Count").textContent=rows.length+" shown · "+unassigned+" unassigned";
 if(surface==="main")$("routeListDate").textContent=st.date+" · "+routeCount+" routes · "+unassigned+" unassigned";else $("adminRouteListTitle").textContent="Route List · "+routeCount+" routes · "+unassigned+" unassigned";
 const notice=$(p+"Notice");
 notice.hidden=!(st.role==="admin"&&unassigned===0&&st.importUnassignedRows>0);
 notice.innerHTML=notice.hidden?"":'<span>Missing routes?</span> <button type="button" class="route-repair-link" aria-label="Open Daily routes to restore missing routes from the full sheet">Restore from sheet</button>';
 if(!notice.hidden)notice.querySelector(".route-repair-link")?.addEventListener("click",()=>{
  if(!sessions.admin)return;switchWorkspace("supervisor",false);setAdminSection("routes");$("routeImportTools").open=true;$("routeImportTools").scrollIntoView?.({block:"center",behavior:"smooth"});
 });
 for(const [key,label] of [["name","Name"],["route","Route"],["arrival","Arrival"]]){
  $(p+label+"Arrow").textContent=st.order===key?(st.direction===1?"↑":"↓"):"↕";
  if(st.order===key)$(p+label+"Header").setAttribute("aria-sort",st.direction===1?"ascending":"descending");else $(p+label+"Header").removeAttribute("aria-sort");
 }
 $(p+"Body").innerHTML=rows.map(x=>{
  const status=routeRowStatus(x),i=index.get(x),busy=routeMarkPending.size>0,name=x.driverName||"Unassigned route";
  const btn=(action,label,cls,title,icon=action)=>'<button type="button" class="route-inline-control '+cls+'" data-route-list-action="'+action+'" data-route-list-index="'+i+'" '+(busy?'disabled ':'')+'title="'+esc(title)+'" aria-label="'+esc(title+": "+name)+'">'+routeCompactLabel(icon,label)+'</button>';
  const badge='<span class="route-status route-status-'+status+'">'+({inside:"Inside",left:"Left",waiting:"Waiting","not-arrived":"Not arrived",unassigned:"Unassigned"}[status])+'</span>';
  let mark=badge;
  if(st.canMark&&x.actionKey){
   if(status==="not-arrived")mark=btn("inside","Arrive","route-arrive-small","Register arrival and mark inside warehouse","arrive");
   else if(status==="waiting")mark=btn("inside","Arrive","route-arrive-small","Mark inside warehouse (keep arrival number)","arrive");
   else if(status==="inside")mark='<span class="route-status route-status-inside route-status-wide">Inside</span><span class="route-status route-clock" data-route-clock="'+i+'" aria-label="Inside warehouse">Inside</span>'+btn("left","Exit","route-leave-small","Exit warehouse");
  }
  const actionName=x.rowKind==="unassigned"?"Assign":"Edit";
  const edit=canEdit?'<button type="button" class="route-inline-control route-edit-small" data-route-list-edit="'+i+'" title="'+actionName+'" aria-label="'+(x.rowKind==="unassigned"?"Assign driver to ":"Edit route ")+esc(x.routeId)+'">'+routeCompactLabel("edit",actionName)+'</button>':"";
  const driver=x.driverName?'<button type="button" class="route-driver-info" data-route-driver-info="'+i+'" title="'+esc(x.driverName+(canEdit&&x.driverId?" · "+x.driverId:""))+'" aria-label="View '+esc(x.driverName)+' details"><strong>'+esc(x.driverName)+'</strong>'+(canEdit&&x.driverId?'<small class="route-list-driver-id">'+esc(x.driverId)+'</small>':"")+'</button>':'';
  return '<tr class="route-compact-row" data-route-status="'+status+'"><td class="route-code-cell"><button type="button" class="route-list-code route-code-copy" data-copy-route="'+i+'" title="Copy route '+esc(x.routeId)+'" aria-label="Copy route '+esc(x.routeId)+'">'+esc(x.routeId)+'</button>'+(x.rogers===true?'<span class="rogersFlag" role="img" aria-label="Rogers envelope" title="Hand Rogers envelope to driver">✉</span>':'')+'</td><td class="route-name-cell">'+driver+'</td><td class="route-arrival-cell">'+(x.arrivalNumber!=null?'<strong>#'+esc(x.arrivalNumber)+'</strong>':'<span class="muted">—</span>')+'</td><td class="route-list-edit-cell"><div class="route-row-actions">'+mark+edit+'</div></td></tr>';
 }).join("")||'<tr><td colspan="4" class="route-list-empty">'+(st.rows.length?"No matching drivers or routes.":"No routes imported for this date.")+'</td></tr>';
 updateRouteClocks(surface);
}
function updateRouteClocks(surface){
 const st=rosterContext(surface);if(!st.visible||!st.clock)return;
 const now=st.clock.serverMs+Math.max(0,performance.now()-st.clock.received);
 $(st.prefix+"Body").querySelectorAll("[data-route-clock]").forEach(el=>{
  const x=st.rows[Number(el.dataset.routeClock)],ms=x?driverRemaining(x,now):null;
  el.textContent=ms===null?"—":ms<=0?"Time up":clockLabel(ms);
  el.setAttribute("title",ms===null?"Inside · entry time unknown":ms<=0?"Inside · "+warehouseMinutes+"-minute limit reached":"Inside · time remaining");el.setAttribute("aria-label",ms===null?"Inside, entry time unknown":ms<=0?"Inside, time up":"Inside, "+clockLabel(ms)+" remaining");
  el.classList.toggle("time-up",ms!==null&&ms<=0);styleDeskTimer(el,ms);
 });
}
function rosterClock(d){const t=Date.parse(d.serverTime);return Number.isFinite(t)?{serverMs:t,received:performance.now()}:null}
function renderRouteList(){renderRoster("main")}
function changeRouteListSort(order,surface="main"){
 if(surface==="admin"){if(adminRoster.order===order)adminRoster.direction*=-1;else{adminRoster.order=order;adminRoster.direction=1}}
 else{if(routeListOrder===order)routeListDirection*=-1;else{routeListOrder=order;routeListDirection=1}}
 renderRoster(surface);
}
function validateRoster(d,canEdit,canMark){
 if(!d||d.visible!==true||!Array.isArray(d.rows)||typeof d.date!=="string")return false;
 if(d.rows.some(x=>typeof x.driverName!=="string"||typeof x.routeId!=="string"||!FO_ROUTES.validRoute(x.routeId)||!["driver","guest","unassigned"].includes(x.rowKind)
 ||(x.arrivalNumber!=null&&(!Number.isSafeInteger(x.arrivalNumber)||x.arrivalNumber<1))
 ||(canMark&&x.rowKind!=="unassigned"&&(typeof x.actionKey!=="string"||!x.actionKey))
 ||(canMark&&x.arrivalNumber!=null&&(typeof x.checkinId!=="string"||!Number.isInteger(x.admissionVersion)))
 ||(canEdit&&(typeof x.version!=="string"||(x.rowKind==="unassigned"?(x.driverId!=null||x.arrivalId!=null):((typeof x.driverId==="string")===(typeof x.arrivalId==="string")))))))throw Error("Could not verify route assignments. Refresh the list.");
 return true;
}
function showRouteListIdentity(){
 const s=sessions[routeListRole];
 $("routeListIdentity").textContent=s?.displayName?"Signed in as "+s.displayName:"";
 $("routeListBack").textContent=routeListRole==="admin"&&!sessions.sorter?"← Supervisor":"← Check-in";
}
async function loadRouteList(passive=false){
 if(!routeListVisible())return false;showRouteListIdentity();if(navigator.onLine===false){clearRouteList();showRouteListIdentity();message("routeListMessage","Offline. Reconnect to view the Route List.");return false}
 const role=routeListRole,s=sessions[role],n=++routeListRequest;
 const visualTicket=beginVisualRefresh("Route",passive,$("routeListContent").hidden);
 try{
  const d=await readListSnapshot("roster-main","roster",null,role,passive,()=>rpc("fo_v20_route_list",{p_as_admin:role==="admin",p_date:null},role));
  if(n!==routeListRequest||!routeListVisible()||routeListRole!==role||sessions[role]!==s)return false;
  const canEdit=role==="admin"&&s.canAdmin===true&&d?.canEdit===true,canMark=d?.canMark===true;
  if(d?.visible===false&&Array.isArray(d.rows)&&typeof d.date==="string"){clearRouteList();showRouteListIdentity();showListRestriction("routeListMessage");return false}
  if(!validateRoster(d,canEdit,canMark))throw Error("Could not verify route list access. Refresh and try again.");
  if(routeListEditTarget?.surface==="main"&&(!canEdit||(routeListDate&&routeListDate!==d.date)))closeRouteListEdit();
  applyWarehousePolicy(d);routeListRows=d.rows;routeListDate=d.date;routeListCanEdit=canEdit;routeListCanMark=canMark;routeRosterClock=rosterClock(d);routeRosterImportUnassigned=(Number(d.importUnassignedRows)||0)+(Number(d.importUnknownIds)||0);
  $("routeListContent").hidden=false;hide("routeListMessage");renderRouteList();markVisualFresh("Route",visualTicket);endVisualRefresh("Route",visualTicket,true);return true;
 }catch(e){if(n===routeListRequest&&routeListVisible()&&sessions[role]===s){clearRouteList();showRouteListIdentity();message("routeListMessage",e.message,"error",passive!==true)}return false}
 finally{endVisualRefresh("Route",visualTicket)}
}
async function loadSupervisorRouteList(passive=false){
 if(!adminRosterVisible())return false;
 const s=sessions.admin,date=$("routeDate").value,n=++adminRoster.request;
 if(!date||navigator.onLine===false){clearSupervisorRouteList();return false}
 const visualTicket=beginVisualRefresh("AdminRoute",passive,$("adminRouteListContent").hidden);
 try{const d=await readListSnapshot("roster-admin","roster",date,"admin",passive,()=>rpc("fo_v20_route_list",{p_as_admin:true,p_date:date},"admin"));
  if(n!==adminRoster.request||!adminRosterVisible()||sessions.admin!==s||$("routeDate").value!==date)return false;
  const canEdit=s.canAdmin===true&&d?.canEdit===true,canMark=d?.canMark===true;
  if(!validateRoster(d,canEdit,canMark)||d.date!==date)throw Error("Route List access is restricted.");
  if(routeListEditTarget?.surface==="admin"&&(!canEdit||(adminRoster.date&&adminRoster.date!==date)))closeRouteListEdit();
  applyWarehousePolicy(d);Object.assign(adminRoster,{rows:d.rows,date,canEdit,canMark,clock:rosterClock(d),importUnassignedRows:(Number(d.importUnassignedRows)||0)+(Number(d.importUnknownIds)||0)});$("adminRouteListContent").hidden=false;hide("adminRouteListMessage");renderRoster("admin");$("rogersEdit").hidden=s.canAdmin!==true;markVisualFresh("AdminRoute",visualTicket);endVisualRefresh("AdminRoute",visualTicket,true);return true;
 }catch(e){if(n===adminRoster.request&&adminRosterVisible()&&sessions.admin===s){clearSupervisorRouteList();message("adminRouteListMessage",e.message,"error",passive!==true)}return false}
 finally{endVisualRefresh("AdminRoute",visualTicket)}
}
async function refreshRouteSurfaces(){
 await Promise.all([loadRouteList(),loadSupervisorRouteList(),loadArrivals(),loadQueue(),loadDashboardRoutes()]);
}
$("routeListRefresh").onclick=loadRouteList;
$("routeListLogout").onclick=()=>logout(routeListRole);
$("routeListBack").onclick=()=>{
 if(routeListRole==="admin"&&!sessions.sorter)switchWorkspace("supervisor");
 else switchWorkspace("checkin");
};
for(const [surface,p] of [["main","routeList"],["admin","adminRouteList"]]){
 $(p+"Search").oninput=$(p+"Filter").onchange=()=>renderRoster(surface);
 for(const [key,label] of [["name","Name"],["route","Route"],["arrival","Arrival"]])$(p+"Sort"+label).onclick=()=>changeRouteListSort(key,surface);
 $(p+"Body").addEventListener("click",e=>{
  const b=e.target.closest("[data-route-list-edit],[data-route-list-action],[data-route-driver-info],[data-copy-route]");if(!b||b.disabled)return;
  const st=rosterContext(surface);
  if(b.dataset.copyRoute!==undefined){
   const row=st.rows[Number(b.dataset.copyRoute)],session=sessions[st.role];
   if(!st.visible||!row||!session)return;
   copyDeskText(row.routeId,p+"CopyStatus",()=>{const latest=rosterContext(surface);return latest.visible&&latest.date===st.date&&sessions[latest.role]===session&&latest.rows.some(x=>x.routeId===row.routeId)});
  }else if(b.dataset.routeDriverInfo!==undefined)showCompactDriverDetails(st.rows[Number(b.dataset.routeDriverInfo)],surface);
  else if(b.dataset.routeListEdit!==undefined)openRouteListEdit(st.rows[Number(b.dataset.routeListEdit)],surface);
  else performRouteAction(st.rows[Number(b.dataset.routeListIndex)],b.dataset.routeListAction,surface);
 });
}
async function performRouteAction(x,action,surface="main"){
 const st=rosterContext(surface),s=sessions[st.role];
 if(!st.visible||!st.canMark||!s||!x||!st.rows.includes(x)||!x.actionKey||routeMarkPending.size)return;
 const status=routeRowStatus(x);
 if(!(action==="arrive"&&status==="not-arrived"||action==="inside"&&["not-arrived","waiting"].includes(status)||action==="left"&&status==="inside"))return;
 routeMarkPending.add(x.actionKey);renderRoster(surface);
 try{
  const d=await rpc("fo_v20_route_action",{p_date:st.date,p_as_admin:st.role==="admin",p_route_id:x.routeId,p_action_key:x.actionKey,p_action:action,p_checkin_id:x.checkinId??null,p_entry_number:x.arrivalNumber??null,p_version:x.admissionVersion??null},st.role);
  if(d?.success!==true)throw Error(d?.message||"Route action could not be confirmed.");
  if(sessions[st.role]!==s)return;
  await refreshRouteSurfaces();
  if(rosterContext(surface).visible&&sessions[st.role]===s)message(st.prefix+"Message",(action==="left"?"Left warehouse":action==="arrive"?"Arrival registered":d.created?"Arrival registered + inside":"Marked inside")+" · #"+d.entryNumber+(action==="inside"?" · "+warehouseMinutes+"-minute timer started.":""),"success");
 }catch(e){if(sessions[st.role]===s){await refreshRouteSurfaces();if(rosterContext(surface).visible)message(st.prefix+"Message",e.message)}}
 finally{routeMarkPending.delete(x.actionKey);if(rosterContext(surface).visible)renderRoster(surface)}
}
function markRouteHere(x,surface="main"){return performRouteAction(x,"inside",surface)}
setInterval(()=>{if(!document.hidden){updateRouteClocks("main");updateRouteClocks("admin");syncOverdueSounds()}},1000);
function updateRouteListDriverHint(){
 const t=routeListEditTarget;if(!t)return;const id=normId($("routeListEditDriver").value),d=drivers.find(x=>normId(x.driverId)===id&&x.active!==false);
 $("routeListEditDriverHint").textContent=d?"Driver name: "+d.name:
 !id&&t.kind==="unassigned"?"Enter Driver ID to assign this route.":!id&&t.kind==="guest"?"Leave blank to keep the unverified driver.":"Enter an active Driver ID. The server will verify it when you save.";
}
$("routeListEditDriver").oninput=updateRouteListDriverHint;
function openRouteListEdit(x,surface="main"){
 const st=rosterContext(surface);if(!st.visible||!st.canEdit||st.role!=="admin"||!sessions.admin||routeListSaving||!x||!st.rows.includes(x))return;
 const t=routeListEditTarget={s:sessions.admin,date:st.date,kind:x.rowKind,surface,driverId:x.driverId??null,arrivalId:x.arrivalId??null,routeId:x.routeId,version:x.version};
 $("routeListEditLabel").textContent=(x.driverName||"Unassigned")+" · "+x.routeId;
 $("routeListEditDriver").required=x.driverId!=null;$("routeListEditDriver").value=x.driverId??"";
 $("routeListEditRoute").value=x.routeId;$("routeListRemove").disabled=false;hide("routeListEditMessage");updateRouteListDriverHint();$("routeListEditDialog").showModal();$("routeListEditDriver").focus?.();
 // Refresh approved master list for the inline lookup, never for a coordinator.
 api("/api/admin/drivers",{},"admin").then(d=>{if(sessions.admin===t.s&&routeListEditTarget===t){drivers=d.drivers||[];updateRouteListDriverHint()}}).catch(()=>{});
}
$("routeListEditCancel").onclick=closeRouteListEdit;
$("routeListEditDialog").onclose=()=>{routeListEditTarget=null;$("routeListEditDriver").value=$("routeListEditRoute").value="";$("routeListEditLabel").textContent=$("routeListEditDriverHint").textContent=""};
$("routeListEditForm").onsubmit=async e=>{
 e.preventDefault();const t=routeListEditTarget;if(!t||routeListSaving||sessions.admin!==t.s)return;
 const st=rosterContext(t.surface);if(!st.visible||!st.canEdit||st.role!=="admin"||st.date!==t.date)return;
 const did=normId($("routeListEditDriver").value)||null,rid=normId($("routeListEditRoute").value);
 if(!FO_ROUTES.validRoute(rid)||(did&&!FO_ROUTES.validId(did))||(!did&&t.kind==="driver")){message("routeListEditMessage","Enter a valid route and active Driver ID.");return}
 routeListSaving=true;$("routeListEditSave").disabled=$("routeListRemove").disabled=true;
 try{
  const d=await rpc("fo_v19_edit_assignment",{p_date:t.date,p_kind:t.kind,p_driver_id:t.driverId,p_arrival_id:t.arrivalId,p_route_id:t.routeId,p_version:t.version,p_new_driver_id:did,p_new_route_id:rid},"admin");
  if(sessions.admin!==t.s)return;
  closeRouteListEdit();if(reportQuery)invalidateReport();await refreshRouteSurfaces();
  if(adminRosterVisible()){await loadRoutesAdmin();if($("removedRoutesPanel").open)loadRemovedRoutes()}
  if(sessions.admin===t.s&&rosterContext(t.surface).visible)message(st.prefix+"Message",d.routeConflict?"Assignment saved. Warning: another driver has this route.":"Assignment saved. Other pages will use the updated assignment.","success");
 }catch(e){if(sessions.admin===t.s&&routeListEditTarget===t)message("routeListEditMessage",e.message)}
 finally{routeListSaving=false;$("routeListEditSave").disabled=$("routeListRemove").disabled=false}
};

// Remove the original selected route, never an unsaved code in the edit field.
$("routeListRemove").onclick=async()=>{
 const t=routeListEditTarget;if(!t||routeListSaving||sessions.admin!==t.s)return;
 const st=rosterContext(t.surface);
 if(!st.visible||!st.canEdit||st.role!=="admin"||st.date!==t.date)return;
 routeListSaving=true;$("routeListEditSave").disabled=$("routeListRemove").disabled=true;
 try{
  const confirmed=await confirmBox("Remove route "+t.routeId+" from today's Route List? All assignments to this route will be removed for today only. Driver accounts, arrival numbers, warehouse status and timers will be kept. The route will stay removed if the same sheet is re-uploaded.","Remove route");
  const current=rosterContext(t.surface);
  if(!confirmed||sessions.admin!==t.s||routeListEditTarget!==t||!current.visible||!current.canEdit||current.role!=="admin"||current.date!==t.date)return;
  const d=await rpc("fo_v20_3_remove_route",{p_date:t.date,p_kind:t.kind,p_driver_id:t.driverId,p_arrival_id:t.arrivalId,p_route_id:t.routeId,p_version:t.version},"admin");
  if(d?.success!==true||d.routeId!==t.routeId||d.date!==t.date)throw Error("Route removal could not be confirmed. Refresh the list.");
  if(sessions.admin!==t.s)return;
  closeRouteListEdit();clearRoutePreview();if(reportQuery)invalidateReport();
  await refreshRouteSurfaces();
  if(adminRosterVisible()){await loadRoutesAdmin();if($("removedRoutesPanel").open)loadRemovedRoutes()}
  if(sessions.admin===t.s&&rosterContext(t.surface).visible)message(st.prefix+"Message","Route "+t.routeId+" removed for today. Arrival records preserved.","success");
 }catch(e){if(sessions.admin===t.s&&routeListEditTarget===t)message("routeListEditMessage",e.message)}
 finally{routeListSaving=false;$("routeListEditSave").disabled=$("routeListRemove").disabled=false}
};

/* ---------- V22 recovery and central settings ---------- */
let resetRecovery=null, resetRecoveryRequest=0, removedRows=[], removedRequest=0, settingsSnapshot=null, settingsRequest=0;
function clearRemovedRoutes(){
 ++removedRequest;removedRows=[];$("removedRoutesRows").textContent="";$("removedRoutesCount").textContent="";hide("removedRoutesMessage");
}
function clearV22Admin(){
 ++resetRecoveryRequest;resetRecovery=null;$("resetRecoveryPanel").hidden=true;$("resetRecoveryPanel").open=false;$("resetUndoBtn").disabled=true;$("resetRecoveryInfo").textContent="";$("resetRecoveryBadge").textContent="";
 clearRemovedRoutes();$("removedRoutesPanel").open=false;++settingsRequest;settingsSnapshot=null;$("systemSettingsForm").hidden=true;$("systemSettingsInfo").textContent="";$("warehouseMinutes").value="";hide("systemSettingsMessage");
}
async function refreshResetRecovery(){
 const s=sessions.admin,n=++resetRecoveryRequest;resetRecovery=null;$("resetUndoBtn").disabled=true;
 if(!s||adminSection!=="live"||$("supervisorView").hidden)return;
 try{
  const d=await rpc("fo_v22_reset_status",{},"admin");
  if(sessions.admin!==s||n!==resetRecoveryRequest||adminSection!=="live"||$("supervisorView").hidden)return;
  $("resetRecoveryPanel").hidden=false;resetRecovery=d;
  $("resetRecoveryBadge").textContent=d.available?d.count+" available":"";
  $("resetRecoveryInfo").textContent=d.available?"Restore "+d.count+" arrivals reset by "+d.actor+" at "+clock(d.resetAt)+". Original numbers, identity and entry/exit times are retained.":d.reason||"No recoverable reset today.";
  $("resetUndoBtn").disabled=d.available!==true;
 }catch(e){if(sessions.admin===s&&n===resetRecoveryRequest){$("resetRecoveryBadge").textContent="";$("resetRecoveryInfo").textContent=e.message;$("resetRecoveryPanel").hidden=false}}
}
$("resetRecoveryRefresh").onclick=refreshResetRecovery;
$("resetRecoveryPanel").ontoggle=()=>{if($("resetRecoveryPanel").open)refreshResetRecovery()};
$("resetUndoBtn").onclick=async()=>{
 const s=sessions.admin,p=resetRecovery;if(!s||!p?.available||adminSection!=="live")return;
 if(!await confirmBox("Restore "+p.count+" original arrivals? New arrival activity will prevent restoration. Existing check-ins will never be overwritten.","Undo reset")||sessions.admin!==s||resetRecovery!==p||adminSection!=="live")return;
 $("resetUndoBtn").disabled=true;
 try{const d=await rpc("fo_v22_undo_reset",{p_batch:p.batchId},"admin");if(sessions.admin!==s)return;invalidateReport();await loadAdmin();refreshAudit();loadQueue();loadRouteList();message("adminMessage",d.count+" arrivals restored with original numbers and timestamps.","success")}
 catch(e){if(sessions.admin===s)message("adminMessage",e.message)}finally{if(sessions.admin===s)refreshResetRecovery()}
};
async function loadRemovedRoutes(){
 const s=sessions.admin,date=$("routeDate").value,n=++removedRequest;
 if(!s||!adminRosterVisible()||!$("removedRoutesPanel").open)return;
 try{
  const d=await rpc("fo_v22_removed_routes",{p_date:date},"admin");
  if(sessions.admin!==s||n!==removedRequest||$("routeDate").value!==date||!adminRosterVisible())return;
  if(!Array.isArray(d.rows)||d.rows.some(x=>!FO_ROUTES.validRoute(x.routeId)||typeof x.version!=="string"))throw Error("Invalid removed route list");
  removedRows=d.rows;$("removedRoutesCount").textContent="("+removedRows.length+")";
  $("removedRoutesRows").innerHTML=removedRows.map((x,i)=>'<div class="v22-removed-row"><strong>'+esc(x.routeId)+'</strong><button type="button" data-restore-removed="'+i+'">Restore</button></div>').join("")||'<p class="muted small">No removed routes for today.</p>';
 }catch(e){if(sessions.admin===s&&n===removedRequest){clearRemovedRoutes();message("removedRoutesMessage",e.message)}}
}
$("removedRoutesPanel").ontoggle=()=>{if($("removedRoutesPanel").open)loadRemovedRoutes();else clearRemovedRoutes()};
$("removedRoutesRefresh").onclick=loadRemovedRoutes;
$("mainRestoreRoutes").onclick=()=>{
 if(!sessions.admin||routeListRole!=="admin"||!routeListCanEdit)return;
 switchWorkspace("supervisor",false);setAdminSection("routes");$("routeDate").value=localDate();
 $("removedRoutesPanel").open=true;loadRoutesAdmin();loadRemovedRoutes();$("removedRoutesPanel").scrollIntoView?.({block:"center"});
};
$("removedRoutesRows").onclick=async e=>{
 const b=e.target.closest("[data-restore-removed]"),x=b&&removedRows[Number(b.dataset.restoreRemoved)],s=sessions.admin,date=$("routeDate").value;
 if(!x||!s||!adminRosterVisible())return;
 if(!await confirmBox("Restore "+x.routeId+" as an unassigned route? No driver or arrival records change.","Restore route")||sessions.admin!==s||$("routeDate").value!==date||!adminRosterVisible()||!removedRows.includes(x))return;
 b.disabled=true;
 try{await rpc("fo_v22_restore_removed_route",{p_date:date,p_route:x.routeId,p_version:x.version},"admin");if(sessions.admin!==s)return;clearRoutePreview();await Promise.all([loadRemovedRoutes(),loadRoutesAdmin(),loadRouteList()]);message("removedRoutesMessage",x.routeId+" restored. Use Assign to choose the driver.","success")}
 catch(e){if(sessions.admin===s){message("removedRoutesMessage",e.message);loadRemovedRoutes()}}finally{b.disabled=false}
};
async function loadSystemSettings(){
 const s=sessions.admin,n=++settingsRequest;
 if(!s)return;
 try{
  const d=await rpc("fo_v22_settings",{},"admin");
  if(sessions.admin!==s||n!==settingsRequest)return;
  applyWarehousePolicy(d);settingsSnapshot=d;
  $("systemSettingsInfo").textContent="Warehouse time: "+d.warehouseMinutes+" minutes · Time zone: "+d.timezone+" · Owner idle: "+d.ownerIdleMinutes+" min · Staff idle: "+d.staffIdleMinutes+" min · Privileged maximum: "+d.privilegedMaxHours+" h";
  $("warehouseMinutes").value=d.warehouseMinutes;$("systemSettingsForm").hidden=!(d.canEdit===true&&s.canManageStaff===true);
 }catch(e){if(sessions.admin===s&&n===settingsRequest){settingsSnapshot=null;$("systemSettingsForm").hidden=true;message("systemSettingsMessage",e.message)}}
}
$("systemSettingsRefresh").onclick=loadSystemSettings;
$("systemSettingsForm").onsubmit=async e=>{
 e.preventDefault();const s=sessions.admin,p=settingsSnapshot,m=Number($("warehouseMinutes").value);
 if(!s?.canManageStaff||!p?.canEdit||!Number.isSafeInteger(m)||m<5||m>180)return;
 if(!await confirmBox("Change warehouse time from "+p.warehouseMinutes+" to "+m+" minutes for all active and future drivers?","Save settings")||sessions.admin!==s||settingsSnapshot!==p)return;
 $("warehouseSettingsSave").disabled=true;
 try{const d=await rpc("fo_v22_save_settings",{p_minutes:m,p_expected:p.warehouseMinutes},"admin");if(sessions.admin!==s)return;applyWarehousePolicy(d);await loadSystemSettings();pollSnapshots.clear();await refreshRouteSurfaces();message("systemSettingsMessage","Warehouse settings saved.","success")}
 catch(e){if(sessions.admin===s){message("systemSettingsMessage",e.message);loadSystemSettings()}}finally{$("warehouseSettingsSave").disabled=false}
};
// Compact tab keyboard navigation: authorization remains inside switchWorkspace.
document.querySelector('nav[role="tablist"]')?.addEventListener("keydown",e=>{
 if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;
 const tabs=Array.from(document.querySelectorAll(".tab")),i=tabs.indexOf(e.target);if(i<0)return;
 const j=e.key==="Home"?0:e.key==="End"?tabs.length-1:(i+(e.key==="ArrowRight"?1:-1)+tabs.length)%tabs.length;
 e.preventDefault();tabs[j].focus();tabs[j].click();
});
/* ---------- V23: supervisor-only recoverable bulk route removal ---------- */
let bulkSnapshot=null,bulkSelected=new Set(),bulkReview=null,bulkRequest=0,bulkSaving=false;
function bulkScope(s,date){
 return !!s?.canAdmin&&sessions.admin===s&&adminRosterVisible()&&$("bulkRoutesPanel").open&&$("routeDate").value===date&&date===localDate()&&navigator.onLine!==false;
}
function clearBulkRoutes(close=false){
 ++bulkRequest;bulkSnapshot=null;bulkSelected.clear();bulkReview=null;
 $("bulkRoutesContent").hidden=true;$("bulkRoutesRows").textContent=$("bulkRoutesCount").textContent=$("bulkRoutesSelected").textContent="";
 $("bulkRoutesSearch").value=$("bulkRoutesCodes").textContent=$("bulkRoutesEffect").textContent="";
 $("bulkRoutesConfirm").hidden=true;$("bulkRoutesReview").disabled=$("bulkRoutesApply").disabled=true;
 $("bulkRoutesRefresh").disabled=bulkSaving;hide("bulkRoutesMessage");
 if(close)$("bulkRoutesPanel").open=false;
}
function bulkCurrent(p=bulkSnapshot){
 return !!p&&bulkSnapshot===p&&bulkScope(p.s,p.date);
}
function bulkShown(){
 const q=searchFold($("bulkRoutesSearch").value).split(/\s+/).filter(Boolean);
 return (bulkSnapshot?.rows||[]).filter(x=>q.every(v=>searchFold(x.routeId+" "+x.driverNames).includes(v)));
}
function cancelBulkReview(){
 bulkReview=null;$("bulkRoutesConfirm").hidden=true;$("bulkRoutesCodes").textContent=$("bulkRoutesEffect").textContent="";$("bulkRoutesApply").disabled=true;
}
function updateBulkSelection(){
 const p=bulkSnapshot,selected=p?.rows.filter(x=>bulkSelected.has(x.routeId))||[],assigned=selected.filter(x=>x.assigned).length;
 $("bulkRoutesSelected").textContent=selected.length+" selected · "+assigned+" assigned · "+(selected.length-assigned)+" unassigned";
 $("bulkRoutesReview").disabled=!bulkCurrent()||bulkSaving||!selected.length;
 $("bulkRoutesApply").disabled=!bulkCurrent()||bulkSaving||routeBusy||!bulkReview;
}
function renderBulkRows(){
 if(!bulkCurrent())return;
 const rows=bulkShown();
 $("bulkRoutesRows").innerHTML=rows.map(x=>'<label class="v221-bulk-row"><input type="checkbox" data-bulk-route="'+esc(x.routeId)+'"'+(bulkSelected.has(x.routeId)?' checked':'')+(bulkSaving?' disabled':'')+'><strong>'+esc(x.routeId)+'</strong><span class="muted">'+esc(x.driverNames||(x.assigned?"Stored assignment":"Unassigned"))+'</span></label>').join("")||'<p class="muted small">No matching routes.</p>';
 $("bulkRoutesCount").textContent="("+bulkSnapshot.rows.length+")";
 updateBulkSelection();
}
async function loadBulkRoutes(){
 const s=sessions.admin,date=$("routeDate").value;
 if(bulkSaving)return;
 clearBulkRoutes();
 if(!bulkScope(s,date)){if(s?.canAdmin&&adminRosterVisible()&&$("bulkRoutesPanel").open)message("bulkRoutesMessage","Bulk removal is only available for today. Select today's delivery date.");return;}
 const n=bulkRequest;$("bulkRoutesRefresh").disabled=true;message("bulkRoutesMessage","Loading routes…","success");
 try{
  const d=await rpc("fo_v23_bulk_routes",{p_date:date},"admin");
  if(n!==bulkRequest||!bulkScope(s,date))return;
  if(!d||d.date!==date||typeof d.revision!=="string"||!(/^[0-9a-f]{32}$/).test(d.revision)||!Array.isArray(d.rows)||d.rows.some(x=>!FO_ROUTES.validRoute(x.routeId)||typeof x.driverNames!=="string"||typeof x.assigned!=="boolean")||new Set(d.rows.map(x=>x.routeId)).size!==d.rows.length)
   throw Error("Could not verify the bulk route list. Refresh and try again.");
  bulkSnapshot={...d,s};$("bulkRoutesContent").hidden=false;hide("bulkRoutesMessage");renderBulkRows();
 }catch(e){if(n===bulkRequest&&bulkScope(s,date))message("bulkRoutesMessage",e.message)}
 finally{if(n===bulkRequest)$("bulkRoutesRefresh").disabled=false}
}
function selectBulkRows(kind){
 if(!bulkCurrent()||bulkSaving)return;
 cancelBulkReview();
 if(kind==="clear")bulkSelected.clear();
 else {
  const rows=kind==="shown"?bulkShown():kind==="unassigned"?bulkSnapshot.rows.filter(x=>!x.assigned):bulkSnapshot.rows;
  // Dedicated "all unassigned" never keeps a prior assigned selection.
  if(kind==="unassigned"||kind==="all")bulkSelected.clear();
  for(const x of rows)bulkSelected.add(x.routeId);
 }
 renderBulkRows();
}
$("bulkRoutesPanel").ontoggle=()=>{if($("bulkRoutesPanel").open){if(!bulkSnapshot)loadBulkRoutes()}else clearBulkRoutes()};
$("bulkRoutesRefresh").onclick=loadBulkRoutes;
$("bulkRoutesSearch").oninput=()=>{if(!bulkSaving){cancelBulkReview();renderBulkRows()}};
$("bulkRoutesSelectShown").onclick=()=>selectBulkRows("shown");
$("bulkRoutesSelectUnassigned").onclick=()=>selectBulkRows("unassigned");
$("bulkRoutesSelectAll").onclick=()=>selectBulkRows("all");
$("bulkRoutesClear").onclick=()=>selectBulkRows("clear");
$("bulkRoutesRows").onchange=e=>{
 const code=e.target.dataset?.bulkRoute;
 if(!bulkCurrent()||bulkSaving||!bulkSnapshot.rows.some(x=>x.routeId===code))return;
 cancelBulkReview();
 if(e.target.checked)bulkSelected.add(code);else bulkSelected.delete(code);
 updateBulkSelection();
};
$("bulkRoutesReview").onclick=()=>{
 if(!bulkCurrent()||bulkSaving||!bulkSelected.size)return;
 const p=bulkSnapshot,rows=p.rows.filter(x=>bulkSelected.has(x.routeId)),codes=rows.map(x=>x.routeId);
 if(!codes.length||codes.length>10000)return;
 const assigned=rows.filter(x=>x.assigned).length;
 bulkReview={p,codes};$("bulkRoutesEffect").textContent="Remove "+codes.length+" route IDs for "+p.date+" ("+assigned+" with assignments, "+(codes.length-assigned)+" unassigned)? This clears only their route assignments, NOT driver or arrival records. They stay removed on re-import; restore as unassigned if needed.";
 $("bulkRoutesCodes").textContent=codes.join(", ");$("bulkRoutesConfirm").hidden=false;
 updateBulkSelection();$("bulkRoutesCancel").focus();
};
$("bulkRoutesCancel").onclick=cancelBulkReview;
$("bulkRoutesApply").onclick=async()=>{
 const r=bulkReview,p=r?.p;
 if(!r||!bulkCurrent(p)||bulkSaving||routeBusy||routeListSaving||r.codes.length!==bulkSelected.size||r.codes.some(code=>!bulkSelected.has(code)))return;
 const s=p.s,date=p.date;
 bulkSaving=true;routeBusy=true;$("bulkRoutesRefresh").disabled=true;
 updateBulkSelection();renderBulkRows();
 try{
  const d=await rpc("fo_v23_remove_routes",{p_date:date,p_routes:r.codes,p_revision:p.revision,p_confirmed:true},"admin");
  if(d?.success!==true||d.date!==date||d.removedCount!==r.codes.length)throw Error("Removal could not be verified. Refresh to check the actual route list.");
  if(sessions.admin!==s)return;
  clearRoutePreview();pollSnapshots.clear();if(reportQuery)invalidateReport();
  if(bulkCurrent(p))clearBulkRoutes();
  await refreshRouteSurfaces();
  if(adminRosterVisible())await loadRoutesAdmin();
  if(adminRosterVisible()&&$("removedRoutesPanel").open)await loadRemovedRoutes();
  if(bulkScope(s,date))message("bulkRoutesMessage",d.removedCount+" routes removed. Arrival records preserved. Use Restore removed routes to recover them.","success");
 }catch(e){
  if(bulkCurrent(p)){clearBulkRoutes();message("bulkRoutesMessage",e.message+" Refresh the bulk list before retrying.")}
 }finally{
  bulkSaving=false;routeBusy=false;$("bulkRoutesRefresh").disabled=false;updateBulkSelection();updateImportControls();
 }
};

/* ---------- Restore, connectivity, timers ---------- */
function saveTabNav(view){try{sessionStorage.setItem(TAB_NAV_KEY,JSON.stringify({view,section:adminSection,routeListRole}))}catch{}}
async function restoreOne(stored,role,privileged){
 if(!stored?.token||!stored.refreshToken||stored.shared)return false;
 if(!Number.isFinite(stored.idleDeadline)||stored.idleDeadline<=Date.now())return false;
 stored.restoring=true;sessions[role]=stored;
 try{
  const d=await rpc("fo_v13_profile",{},role);
  if(!d.displayName||d.needsPasswordChange||Boolean(d.canAdmin)!==privileged||(privileged&&!d.freshAdmin)||!(role==="admin"?d.canAdmin:d.canSort))throw Error("Account access changed. Sign in again.");
  Object.assign(stored,d);
  const info=await rpc("fo_v16_session_status",{},role);
  if(sessions[role]!==stored)return false;
  applySessionInfo(stored,info);stored.dual=!!(d.canAdmin&&d.canSort);delete stored.restoring;
  if(stored.dual){sessions.sorter=sessions.admin=stored;persist("sorter");showSession("sorter");showSession("admin")}else{persist(role);showSession(role)}
  return true;
 }catch(e){if(sessions[role]===stored){stored.dual=false;clearSession(role)}message(role==="admin"?"adminMessage":"checkinMessage",e.network?"Cannot verify session. Please reconnect and sign in.":e.message);return false}
}
async function restore(){
 let nav={},tab={},regular=null;
 try{nav=JSON.parse(sessionStorage.getItem(TAB_NAV_KEY)||"{}");tab=JSON.parse(sessionStorage.getItem(TAB_SESSION_KEY)||"{}")}catch{}
 try{regular=JSON.parse(localStorage.getItem(key)||"null")}catch{}
 const stored=tab.admin||tab.sorter;
 if(stored)await restoreOne(stored,tab.admin?"admin":"sorter",true);
 if(!sessions.sorter&&regular)await restoreOne(regular,"sorter",false);
 persist("sorter");
 if(nav.view==="supervisor"&&sessions.admin){switchWorkspace("supervisor",false);if(sectionIds[nav.section])setAdminSection(nav.section)}
 else if(nav.view==="arrivals"&&sessions.sorter)switchWorkspace("arrivals",false);
 else if(nav.view==="route-list"&&(sessions.admin||sessions.sorter))switchWorkspace("route-list",false,nav.routeListRole==="admin"?"admin":"sorter");
}
let serverConnected=false;
function updateConnection(){const off=navigator.onLine===false;$("offlineBanner").hidden=!off;$("connection").textContent=!ready?"Not configured":off?"Offline":serverConnected?"Connected":"Connecting / not verified";$("connection").dataset.state=off?"offline":serverConnected?"online":"pending"}
window.addEventListener("online",()=>{updateConnection();if(routeListVisible())loadRouteList();if(sessions.sorter)loadQueue();if(sessions.admin){if(!$("arrivalsScreen").hidden)loadArrivals();if(adminSection==="routes")loadRoutesAdmin();if(adminSection==="dashboard")loadDashboardRoutes()}});window.addEventListener("offline",()=>{clearDeskToast();timerObservations.clear();clearVisualRefresh("AdminArrival");clearVisualRefresh("Dashboard");pollSnapshots.clear();serverConnected=false;updateConnection();if(routeListVisible()){clearRouteList();message("routeListMessage","Offline. Reconnect to view the Route List.")}clearQueueDisplay("Offline. Reconnect to refresh the arrival list.");resetArrivalShare("admin");arrivalRequest++;arrivals=[];$("arrivalsBody").textContent="";clearRouteWorkspace();clearV22Admin();$("adminV18Overview").textContent=$("adminArrivalV18Overview").textContent=""});
updateConnection();if(ready&&!recoveryToken)restore();
document.addEventListener("visibilitychange",()=>{pollSnapshots.clear();if(!document.hidden){checkSessionTimeouts();if(routeListVisible()){clearRouteList(true);loadRouteList()}if(adminRosterVisible()){clearSupervisorRouteList(true);clearRemovedRoutes();loadRoutesAdmin();if($("removedRoutesPanel").open)loadRemovedRoutes()}if(sessions.sorter&&!$("arrivalView").hidden){$("queueContent").hidden=true;loadQueue()}if(sessions.admin&&!$("supervisorView").hidden&&!$("arrivalsScreen").hidden){loadArrivals();if(adminSection==="live")refreshResetRecovery()}}});
setInterval(()=>{if(sessions.sorter&&!document.hidden&&!$("arrivalView").hidden&&!shareStates.sorter.busy&&!$("routeEditDialog").open)loadQueue(true)},15000);
setInterval(()=>{if(!document.hidden&&routeListVisible()&&!routeListSaving&&!routeMarkPending.size)loadRouteList(true)},15000);
/* Role-based idle sign-out, with passive live refresh for both roles. */
["pointerdown","keydown","input","click"].forEach(ev=>document.addEventListener(ev,recordActivity,{passive:true,capture:true}));
setInterval(checkSessionTimeouts,5000);
setInterval(()=>{if(sessions.admin&&!document.hidden&&!$("supervisorView").hidden&&!$("arrivalsScreen").hidden&&adminSection==="live"&&!shareStates.admin.busy&&$("arrivalEditForm").hidden&&!$("routeEditDialog").open)loadArrivals(true)},15000);
setInterval(()=>{if(sessions.admin&&!document.hidden&&!$("supervisorView").hidden){if(adminSection==="dashboard")loadDashboardRoutes(true);if(adminSection==="routes"&&!routeBusy&&!routeListSaving&&!routeMarkPending.size){loadRoutesAdmin(true);if($("removedRoutesPanel").open)loadRemovedRoutes()}}},30000);
/* Move the arrival-date field forward after midnight */
setInterval(()=>{const t=localDate();if(t===lastToday)return;const follow=$("arrivalDate").value===lastToday,followRoutes=$("routeDate").value===lastToday;lastToday=t;if(followRoutes){closeRogers();clearRemovedRoutes();$("routeDate").value=t;clearRoutePreview();clearSupervisorRouteList();if(adminRosterVisible())loadRoutesAdmin()}if(routeListVisible()){clearRouteList();loadRouteList()}if(follow||adminSection==="live"){clearVisualRefresh("AdminArrival");resetArrivalShare("admin");$("arrivalDate").value=t;if(sessions.admin){cancelEdit();loadArrivals()}}},60000);

// Completed warehouse visits are shown only in the supervisor report.
function warehouseDuration(row){
 if(!row.admittedAt||!row.departedAt)return "—";
 const seconds=Math.floor((Date.parse(row.departedAt)-Date.parse(row.admittedAt))/1000);
 if(!Number.isFinite(seconds)||seconds<0)return "—";
 return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,"0")).join(":");
}
let rogersState=null;
function closeRogers(){
 rogersState=null;
 if($("rogersDialog").open)$("rogersDialog").close();
 $("rogersChoices").textContent=$("rogersSearch").value=$("rogersCount").textContent="";
 hide("rogersMessage");
}
function rogersActive(r){
 return !!r&&r===rogersState&&r.s===sessions.admin&&r.s.canAdmin===true&&r.date===$("routeDate").value;
}
function showRogersRoutes(){
 const r=rogersState;if(!rogersActive(r)||!r.rows)return;
 hide("rogersQuestion");$("rogersPicker").hidden=$("rogersSave").hidden=false;
 const q=searchFold($("rogersSearch").value.trim());
 $("rogersChoices").innerHTML=r.rows.filter(x=>searchFold(x.routeId+" "+x.driverNames).includes(q)).map(x=>
 '<label><input type="checkbox" value="'+esc(x.routeId)+'" '+(r.selected.has(x.routeId)?"checked":"")+'><strong>'+esc(x.routeId)+'</strong><span>'+esc(x.driverNames||"Unassigned")+'</span></label>').join("")||"No matching routes.";
 $("rogersCount").textContent=r.selected.size+" selected · "+[...r.selected].sort().join(", ");
}
async function openRogers(ask){
 const s=sessions.admin,date=$("routeDate").value;
 if(!s?.canAdmin||!date)return;
 closeRogers();
 const r=rogersState={s,date};$("rogersDialog").querySelectorAll("input,button").forEach(b=>b.disabled=false);
 $("rogersDate").textContent=date;
 hide("rogersQuestion");hide("rogersPicker");hide("rogersSave");
 $("rogersSave").disabled=false;
 $("rogersDialog").showModal();
 message("rogersMessage","Loading routes…","info");
 try{
  const d=await rpc("fo_v24_rogers",{p_date:date,p_routes:null,p_revision:null},"admin");
  if(!rogersActive(r))return;
  if(d.date!==date||!Array.isArray(d.rows)||!Array.isArray(d.selected)||!d.revision)throw Error("Unable to verify routes.");
  const ids=new Set(d.rows.map(x=>x.routeId));
  Object.assign(r,{originalCount:d.selected.length,rows:d.rows,revision:d.revision,selected:new Set(d.selected.filter(x=>ids.has(x)))});
  hide("rogersMessage");
  if(ask)$("rogersQuestion").hidden=false;else showRogersRoutes();
 }catch(e){if(rogersActive(r))message("rogersMessage",e.message+" Reopen Rogers envelopes to retry.")}
}
$("rogersEdit").onclick=()=>openRogers(false);
$("rogersYes").onclick=showRogersRoutes;
$("rogersSearch").oninput=showRogersRoutes;
$("rogersChoices").onchange=e=>{
 const r=rogersState;if(!rogersActive(r)||r.busy)return;
 const t=e.target;if(t.checked)r.selected.add(t.value);else r.selected.delete(t.value);
 $("rogersCount").textContent=r.selected.size+" selected · "+[...r.selected].sort().join(", ");
};
$("rogersDialog").oncancel=e=>{e.preventDefault();if(!rogersState?.busy)closeRogers()};
$("rogersCancel").onclick=()=>{if(!rogersState?.busy)closeRogers()};
async function saveRogers(no){
 const r=rogersState;if(!rogersActive(r)||!r.rows||r.busy)return;
 const routes=no?[]:[...r.selected];
 if(no&&!r.selected.size){closeRogers();return}
 if(!routes.length&&r.originalCount&&!await confirmBox("Clear all Rogers envelope markers for "+r.date+"?","Clear markers"))return;
 if(!rogersActive(r)||r.busy)return;
 r.busy=true;$("rogersDialog").querySelectorAll("input,button").forEach(b=>b.disabled=true);
 try{
  const d=await rpc("fo_v24_rogers",{p_date:r.date,p_routes:routes,p_revision:r.revision},"admin");
  if(!rogersActive(r))return;
  if(d?.success!==true||d.count!==routes.length)throw Error("Save could not be confirmed. Reopen to verify.");
  closeRogers();message("routeMessage","Rogers envelopes saved for "+routes.length+" routes.","success");
  await Promise.all([loadRouteList(),loadSupervisorRouteList()]);
 }catch(e){if(rogersActive(r))message("rogersMessage",e.message)}
 finally{r.busy=false;if(!rogersState||r===rogersState)$("rogersDialog").querySelectorAll("input,button").forEach(b=>b.disabled=false)}
}
$("rogersSave").onclick=()=>saveRogers(false);
$("rogersNo").onclick=()=>saveRogers(true);

// Clear-search buttons reuse the existing list render handlers.
for(const id of ["queueSearch","arrivalSearch","routeListSearch","adminRouteListSearch","driverSearch","routeExpectedSearch","rogersSearch"]){
 $(id+"Clear").onclick=()=>{const input=$(id);input.value="";input.oninput?.();input.focus()};
}
for(const prefix of ["routeList","adminRouteList"]){
 $(prefix+"QuickFilters").onclick=e=>{
  const key=e.target.closest?.("button[data-route-quick]")?.dataset.routeQuick;
  if(!key)return;const select=$(prefix+"Filter");select.value=select.value===key?"all":key;select.onchange();
 };
}
function copyDetailCurrent(d){
 if(!d||driverCopyDetails!==d||!$("routeDriverDetailsDialog").open)return false;
 const st=rosterContext(d.surface);
 return st.visible&&st.date===d.date&&sessions[st.role]===d.session&&st.rows.some(x=>x.routeId===d.route&&(st.role!=="admin"||(x.driverId??null)===d.driver));
}
$("copyDetailRoute").onclick=()=>{const d=driverCopyDetails;return copyDeskText(d?.route,"detailCopyStatus",()=>copyDetailCurrent(d))};
$("copyDetailDriver").onclick=()=>{const d=driverCopyDetails;return copyDeskText(d?.driver,"detailCopyStatus",()=>copyDetailCurrent(d))};
$("copyReceiptDriver").onclick=()=>{
 const s=sessions.sorter,value=$("receiptDriverId").textContent,entry=$("receiptNumber").textContent;
 return copyDeskText(value,"receiptCopyStatus",()=>!!s&&sessions.sorter===s&&!$("receipt").hidden&&!$("copyReceiptDriver").hidden&&$("receiptNumber").textContent===entry&&$("receiptDriverId").textContent===value);
};

// Preserve current sticky behavior while accounting for a wrapped mobile toolbar.
if(typeof ResizeObserver==="function"){
 const header=document.querySelector("header"),toolbar=document.querySelector("#routeListContent .route-list-toolbar");
 const observer=new ResizeObserver(()=>{
  if(header?.offsetHeight)document.documentElement.style.setProperty("--fo-mobile-header-height",header.offsetHeight+"px");
  if(toolbar?.offsetHeight)document.documentElement.style.setProperty("--desk-route-toolbar-height",toolbar.offsetHeight+"px");
 });
 if(header)observer.observe(header);if(toolbar)observer.observe(toolbar);
}
