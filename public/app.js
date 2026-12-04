/* GoRide local-first MVP. Demo records stay in this browser only. */
const KEY = "goride_local_v1";
const $ = id => document.getElementById(id);
const money = n => `NPR ${Math.round(Number(n)||0).toLocaleString("en-IN")}`;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
const initial = { applications: [], rides: [], driverOnline: false, wallet: 0, withdrawals: [], completedRides: 0, activeRideId: null, currentRole: "passenger" };
let db = Object.assign({...initial}, read() || {});
db.applications = Array.isArray(db.applications) ? db.applications : [];
db.rides = Array.isArray(db.rides) ? db.rides : [];
let reviewApplicationId = null;

function save(){ localStorage.setItem(KEY, JSON.stringify(db)); render(); }
function escapeHTML(v){ return String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function fareFor(type){ return ({Bike:110, "Auto / E-rickshaw":140, Auto:140, Car:300})[type] || 140; }
function setStatus(message, good=false){ $("rideStatus").textContent=message; $("rideStatus").className="status-box"+(good?" success":""); }
function getSession(){ try { return JSON.parse(sessionStorage.getItem("goride_demo_session_v1")); } catch { return null; } }
function statusLabel(status){ return ({pending:"Pending",under_review:"Under review",action_required:"Action required",approved:"Approved",rejected:"Rejected",suspended:"Suspended"})[status] || "Pending"; }
function switchView(view){
  const session=getSession();
  if(!session || session.role!==view) return;
  db.currentRole=view;
  document.querySelectorAll(".role-tab").forEach(t=>t.classList.toggle("active",t.dataset.view===view));
  Object.entries({passenger:$("passengerView"),driver:$("driverView"),admin:$("adminView")}).forEach(([k,v])=>v.classList.toggle("active",k===view));
  render();
}
document.querySelectorAll(".role-tab").forEach(t=>t.addEventListener("click",()=>switchView(t.dataset.view)));

const vehicle=$("vehicleType");
function updateFare(){ $("fare").textContent=money(fareFor(vehicle.value))+" (estimate)"; }
vehicle.addEventListener("change",updateFare);
$("destination").addEventListener("input",()=>{ if($("destination").value.trim()) setStatus("Destination entered. Submit to save a local ride request."); });
$("bookingForm").addEventListener("submit",e=>{
  e.preventDefault();
  const pickup=$("pickup").value.trim(), destination=$("destination").value.trim();
  if(!pickup||!destination){setStatus("Enter both pickup and destination.");return;}
  const session=getSession(); const localHour=new Date().getHours(); const requestedFemaleDriver=!!$("preferFemaleDriver")?.checked && (localHour>=18 || localHour<6); const pickupCoords=window.goridePickupCoordinates && Number.isFinite(window.goridePickupCoordinates.lat) && Number.isFinite(window.goridePickupCoordinates.lng) ? {...window.goridePickupCoordinates} : null; const ride={id:"R"+Date.now(),pickup,destination,vehicle:vehicle.value,payment:$("paymentMethod").value,fare:fareFor(vehicle.value),status:"searching",createdAt:new Date().toISOString(),passenger:"Local passenger",passengerPhone:session?.phone||"",pickupCoords,requestedFemaleDriver,chat:[],rating:null};
  db.rides.unshift(ride); save(); setStatus(`Ride ${ride.id} saved in this browser. It is waiting for an approved driver to accept.`,true);
});

$("availabilityToggle").addEventListener("click",()=>{
  const session=getSession();
  const app=db.applications.find(a=>a.status==="approved" && session && String(a.phone)===String(session.phone));
  if(!app){$("availabilityHelp").textContent="Your driver application must be approved by the admin first.";return;}
  db.driverOnline=!db.driverOnline; save();
});
const subscriptionCatalog={
  Car:[
    {value:"daily",label:"Daily",price:100,days:1},
    {value:"monthly",label:"Monthly",price:2000,days:30},
    {value:"yearly",label:"Yearly",price:20000,days:365}
  ],
  Bike:[
    {value:"daily",label:"Daily",price:40,days:1},
    {value:"weekly",label:"Weekly",price:250,days:7},
    {value:"monthly",label:"Monthly",price:900,days:30}
  ],
  "Auto / E-rickshaw":[
    {value:"daily",label:"Daily",price:40,days:1},
    {value:"weekly",label:"Weekly",price:250,days:7},
    {value:"monthly",label:"Monthly",price:900,days:30}
  ]
};
function renderDriverSubscriptionOptions(vehicleType,selectedValue="demo_free"){
  const fieldset=document.querySelector(".subscription-picker");
  if(!fieldset)return;
  const plans=subscriptionCatalog[vehicleType]||subscriptionCatalog.Bike;
  const selected=plans.some(plan=>plan.value===selectedValue)?selectedValue:"demo_free";
  fieldset.innerHTML='<legend class="field-label">Choose a driver subscription</legend>'+
    plans.map((plan,index)=>`<label class="subscription-option"><input type="radio" name="driverSubscription" value="${plan.value}" ${index===0?'required':''} ${selected===plan.value?'checked':''}><span><strong>${plan.label}</strong><b>NPR ${plan.price.toLocaleString("en-IN")}</b><small>Valid for ${plan.days} day${plan.days===1?"":"s"}</small></span></label>`).join("")+
    `<label class="subscription-option demo-plan"><input type="radio" name="driverSubscription" value="demo_free" ${selected==="demo_free"?"checked":""}><span><strong>Free demo</strong><b>NPR 0</b><small>For testing only · no payment</small></span></label>`;
}
function subscriptionSummary(vehicleType,planValue){
  if(planValue==="demo_free")return "Free demo · NPR 0";
  const plan=(subscriptionCatalog[vehicleType]||[]).find(item=>item.value===planValue);
  return plan?`${plan.label} · NPR ${plan.price.toLocaleString("en-IN")}`:"Not selected";
}
$("driverVehicle").addEventListener("change",()=>{
  const selected=document.querySelector('input[name="driverSubscription"]:checked')?.value||"demo_free";
  renderDriverSubscriptionOptions($("driverVehicle").value,selected);
});

$("driverApply").addEventListener("click",()=>{
  const session=getSession();
  const app=session && db.applications.find(a=>String(a.phone)===String(session.phone));
  const form=$("applicationForm");
  form.reset();
  form.querySelectorAll("input,select").forEach(el=>el.disabled=false);
  $("driverPhone").readOnly=false;
  const submitButton=form.querySelector('[type="submit"]');
  submitButton.disabled=false;
  if(app){
    $("driverName").value=app.name||"";$("driverPhone").value=app.phone||"";
    $("driverLicense").value=app.license||"";$("driverVehicleNumber").value=app.vehicleNumber||"";
    $("driverVehicle").value=app.vehicle||"Bike";$("driverVehicleModel").value=app.vehicleModel||"";
    $("driverVehicleColor").value=app.vehicleColor||"";
    $("driverPhone").readOnly=true;
    renderDriverSubscriptionOptions(app.vehicle||"Bike",app.subscriptionPlan||"demo_free");
    $("applicationMessage").textContent=app.status==="action_required"?"The admin requested corrections. Update the fields and resubmit your application.":`Your application is ${statusLabel(app.status)}.`;
    submitButton.textContent=app.status==="action_required"?"Resubmit corrected application":"Application details";
    if(app.status!=="action_required"){
      form.querySelectorAll("input,select").forEach(el=>el.disabled=true);
      submitButton.disabled=true;
    }
  }else{
    $("driverPhone").readOnly=false;
    renderDriverSubscriptionOptions($("driverVehicle").value,"demo_free");
    $("applicationMessage").textContent="Complete the form and choose a subscription plan.";
    submitButton.textContent="Submit application";
  }
  $("applicationDialog").showModal();
});
$("closeApplication").addEventListener("click",()=>$("applicationDialog").close());

$("applicationForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const message=$("applicationMessage");
  try{
    const name=$("driverName").value.trim(),phone=$("driverPhone").value.trim();
    const license=$("driverLicense").value.trim(),vehicleNumber=$("driverVehicleNumber").value.trim();
    const vehicle=$("driverVehicle").value,vehicleModel=$("driverVehicleModel").value.trim(),vehicleColor=$("driverVehicleColor").value.trim();
    if(!name||!phone||!license||!vehicleNumber||!vehicleModel||!vehicleColor){message.textContent="Complete all required driver and vehicle fields.";return;}
    const existing=db.applications.find(a=>String(a.phone)===phone);
    const driverGender=getSession()?.gender||"prefer_not_to_say";
    const selectedPlan=document.querySelector('input[name="driverSubscription"]:checked');
    if(!selectedPlan){message.textContent="Choose one subscription option to continue.";return;}
    const subscriptionPlan=selectedPlan.value;
    const now=new Date().toISOString();
    if(existing){
      if(existing.status!=="action_required"){message.textContent=`This application is ${statusLabel(existing.status)}. Only applications marked Action required can be resubmitted in this demo.`;return;}
      Object.assign(existing,{name,gender:driverGender,license,vehicle,vehicleNumber,vehicleModel,vehicleColor,subscriptionPlan,status:"pending",updatedAt:now,adminNote:""});
      existing.history=Array.isArray(existing.history)?existing.history:[];
      existing.history.unshift({status:"pending",note:"Corrected application resubmitted by driver.",at:now,by:"Applicant"});
    }else{
      db.applications.unshift({id:"A"+Date.now(),name,phone,gender:driverGender,license,vehicle,vehicleNumber,vehicleModel,vehicleColor,subscriptionPlan,status:"pending",createdAt:now,updatedAt:now,history:[{status:"pending",note:"Application submitted.",at:now,by:"Applicant"}]});
    }
    save(); message.textContent="Application saved. It is pending admin review.";
    $("applicationForm").reset();
    $("applicationForm").querySelector('[type="submit"]').textContent="Submit application";
  }catch(err){message.textContent=err.message;}
});

function acceptRide(id){
  if(db.activeRideId){alert("Complete your current ride first.");return;}
  const r=db.rides.find(x=>x.id===id); if(!r||r.status!=="searching")return;
  const session=getSession(); r.status="accepted"; r.driverPhone=session?.phone||""; r.chat=Array.isArray(r.chat)?r.chat:[]; db.activeRideId=id; db.driverOnline=false; save();
}
function declineRide(id){const r=db.rides.find(x=>x.id===id);if(r){r.status="declined";save();}}
function completeRide(){
  const r=db.rides.find(x=>x.id===db.activeRideId);if(!r)return;
  r.status="completed";r.completedAt=new Date().toISOString();
  r.commission=Math.round(r.fare*.10);r.driverEarning=r.fare-r.commission;
  db.wallet+=r.driverEarning;db.completedRides++;db.activeRideId=null;save();
}

function renderChatPanel(ride,containerId){
  const host=$(containerId); if(!host || !ride) return;
  let panel=host.querySelector(".goride-chat-panel");
  if(!panel){panel=document.createElement("section");panel.className="goride-chat-panel";panel.style.cssText="margin-top:16px;padding:14px;background:#fff;border:1px solid #e5e9ef;border-radius:12px";host.appendChild(panel);}
  const messages=Array.isArray(ride.chat)?ride.chat:[];
  panel.innerHTML=`<h3 style="margin:0 0 8px;font-size:14px">Ride chat <small style="font-weight:400;color:#7a8494">· local demo only</small></h3>
    <div class="goride-chat-messages" style="max-height:150px;overflow:auto;font-size:12px">${messages.map(m=>`<p style="margin:6px 0"><b>${escapeHTML(m.sender)}:</b> ${escapeHTML(m.text)}</p>`).join("")||"<p>No messages yet. Keep messages limited to ride coordination.</p>"}</div>
    <form class="goride-chat-form" style="display:flex;gap:7px;margin-top:10px"><input aria-label="Chat message" maxlength="300" placeholder="Message your ride partner" required style="flex:1;min-width:0;border:1px solid #dce2ea;border-radius:8px;padding:9px"><button class="primary-btn" type="submit">Send</button></form>`;
  panel.querySelector("form").addEventListener("submit",e=>{e.preventDefault();const input=e.currentTarget.querySelector("input");const text=input.value.trim();if(!text)return;const session=getSession();ride.chat=Array.isArray(ride.chat)?ride.chat:[];ride.chat.push({sender:session?.role==="driver"?"Driver":"Passenger",text,at:new Date().toISOString()});save();});
}
function changeApplicationStatus(id,status){
  const app=db.applications.find(a=>a.id===id); if(!app)return;
  const reasonNeeded=["action_required","rejected","suspended"].includes(status);
  let note="";
  if(reasonNeeded){
    note=prompt(status==="action_required"?"Tell the driver what needs correction:":status==="rejected"?"Enter the reason for rejection:":"Enter the reason for suspension:");
    if(note===null)return;
    note=note.trim();
    if(!note){alert("A reason is required for this decision.");return;}
  } else if(status==="under_review") note="Application opened for admin review.";
  else note="Application approved by admin.";
  const now=new Date().toISOString();
  app.status=status;app.updatedAt=now;app.adminNote=note;
  app.history=Array.isArray(app.history)?app.history:[];
  app.history.unshift({status,note,at:now,by:"Admin"});
  if(status!=="approved") db.driverOnline=false;
  save();
}
function openApplicationReview(id){
  const app=db.applications.find(a=>a.id===id);if(!app)return;
  reviewApplicationId=id;
  const history=Array.isArray(app.history)?app.history:[];
  $("applicationReviewContent").innerHTML=`
    <p class="eyebrow">DRIVER VERIFICATION · ${escapeHTML(app.id)}</p>
    <h2>${escapeHTML(app.name)}</h2>
    <span class="application-status status-${escapeHTML(app.status)}">${escapeHTML(statusLabel(app.status))}</span>
    <div class="review-details">
      <div><small>Phone</small><strong>${escapeHTML(app.phone)}</strong></div>
      <div><small>Gender (optional)</small><strong>${escapeHTML(app.gender||"Prefer not to say")}</strong></div>
      <div><small>Driving licence (demo)</small><strong>${escapeHTML(app.license||"Not supplied")}</strong></div>
      <div><small>Vehicle type</small><strong>${escapeHTML(app.vehicle)}</strong></div>
      <div><small>Registration (demo)</small><strong>${escapeHTML(app.vehicleNumber||"Not supplied")}</strong></div>
      <div><small>Model and colour</small><strong>${escapeHTML(app.vehicleModel||"")} · ${escapeHTML(app.vehicleColor||"")}</strong></div>
      <div><small>Selected subscription</small><strong>${escapeHTML(subscriptionSummary(app.vehicle,app.subscriptionPlan))}</strong></div>
      <div><small>Submitted</small><strong>${escapeHTML(new Date(app.createdAt).toLocaleString())}</strong></div>
    </div>
    ${app.adminNote?`<p class="admin-note"><b>Latest admin note:</b> ${escapeHTML(app.adminNote)}</p>`:""}
    <h3>Application timeline</h3>
    <ol class="application-timeline">${history.map(h=>`<li><b>${escapeHTML(statusLabel(h.status))}</b><span>${escapeHTML(h.note||"")}</span><small>${escapeHTML(h.by||"System")} · ${escapeHTML(new Date(h.at).toLocaleString())}</small></li>`).join("") || "<li>Application submitted.</li>"}</ol>
    <div class="review-actions">
      <button type="button" class="secondary-btn" data-review-status="under_review">Mark under review</button>
      <button type="button" class="secondary-btn" data-review-status="action_required">Request correction</button>
      <button type="button" class="approve-btn" data-review-status="approved">Approve</button>
      <button type="button" class="secondary-btn" data-review-status="rejected">Reject</button>
      ${app.status==="approved"?'<button type="button" class="secondary-btn" data-review-status="suspended">Suspend</button>':""}
    </div>`;
  $("applicationReviewContent").querySelectorAll("[data-review-status]").forEach(btn=>btn.addEventListener("click",()=>{
    changeApplicationStatus(reviewApplicationId,btn.dataset.reviewStatus);
    if($("applicationReviewDialog").open) $("applicationReviewDialog").close();
  }));
  $("applicationReviewDialog").showModal();
}
$("applicationSearch").addEventListener("input",renderApplications);
$("applicationStatusFilter").addEventListener("change",renderApplications);
function renderApplications(){
  const query=($("applicationSearch").value||"").trim().toLowerCase();
  const filter=$("applicationStatusFilter").value;
  const apps=db.applications.filter(a=>{
    const hay=[a.id,a.name,a.phone,a.vehicle,a.vehicleNumber,a.vehicleModel,a.license].join(" ").toLowerCase();
    return (!query||hay.includes(query))&&(filter==="all"||a.status===filter);
  });
  const rows=$("applicationRows");
  rows.innerHTML=apps.length?apps.map(a=>`<tr>
    <td><strong>${escapeHTML(a.name)}</strong><small>${escapeHTML(a.phone)}</small><small>${escapeHTML(a.id)}</small></td>
    <td>${escapeHTML(a.vehicle)}<small>${escapeHTML(a.vehicleNumber||"No registration")}</small><small>${escapeHTML(a.vehicleModel||"")} · ${escapeHTML(a.vehicleColor||"")}</small></td>
    <td><span class="application-status status-${escapeHTML(a.status)}">${escapeHTML(statusLabel(a.status))}</span><small>Updated: ${escapeHTML(new Date(a.updatedAt||a.createdAt).toLocaleDateString())}</small></td>
    <td><button class="secondary-btn" data-review="${escapeHTML(a.id)}">Review details</button></td>
  </tr>`).join(""):`<tr><td colspan="4">${db.applications.length?"No matching applications.":"No applications submitted yet."}</td></tr>`;
  rows.querySelectorAll("[data-review]").forEach(b=>b.addEventListener("click",()=>openApplicationReview(b.dataset.review)));
}

window.addEventListener("storage",e=>{
  if(e.key===KEY){try{db=Object.assign({...initial},JSON.parse(e.newValue)||{});}catch{}render();}
});

function renderDriverSuggestions(){
  const panel=$("driverSuggestionContent");
  if(!panel) return;
  const session=getSession();
  if(!session || session.role!=="driver"){
    panel.innerHTML="<strong>Driver view only</strong><p>Sign in with a driver account to see automatic area suggestions.</p>";
    return;
  }

  let locations=[];
  try{
    const stored=JSON.parse(localStorage.getItem("goride_demo_locations_v2"));
    locations=Array.isArray(stored)?stored:[];
  }catch{}

  const now=Date.now();
  const activeDrivers=locations.filter(p=>
    p.role==="driver" &&
    String(p.phone)!==String(session.phone) &&
    Number.isFinite(Number(p.lat)) &&
    Number.isFinite(Number(p.lng)) &&
    now-Number(p.updatedAt)<120000
  );
  const openRides=db.rides.filter(r=>r.status==="searching");
  const recentCompleted=db.rides.filter(r=>
    r.status==="completed" &&
    now-new Date(r.createdAt||0).getTime()<6*60*60*1000
  );
  const sourceRides=openRides.length?openRides:recentCompleted;
  const groups=new Map();

  sourceRides.forEach(ride=>{
    const coords=ride.pickupCoords &&
      Number.isFinite(Number(ride.pickupCoords.lat)) &&
      Number.isFinite(Number(ride.pickupCoords.lng))
      ? {lat:Number(ride.pickupCoords.lat),lng:Number(ride.pickupCoords.lng)} : null;
    const key=coords
      ? "geo:"+coords.lat.toFixed(2)+":"+coords.lng.toFixed(2)
      : "text:"+String(ride.pickup||"Unknown pickup").trim().toLowerCase().replace(/\s+/g," ").slice(0,55);
    if(!groups.has(key)) groups.set(key,{label:ride.pickup||"Pickup area not specified",count:0,totalFare:0,coords});
    const group=groups.get(key);
    group.count++;
    group.totalFare+=Number(ride.fare)||0;
    if(!group.coords && coords) group.coords=coords;
  });

  const ranked=[...groups.values()].map(group=>{
    const nearby=group.coords?activeDrivers.filter(driver=>{
      const km=Math.hypot(
        (Number(driver.lat)-group.coords.lat)*111,
        (Number(driver.lng)-group.coords.lng)*100
      );
      return km<=2.5;
    }).length:0;
    return {...group,nearby,score:group.count/(nearby+1)};
  }).sort((a,b)=>b.score-a.score || b.count-a.count);

  if(ranked.length){
    const best=ranked[0];
    const title=openRides.length?"Move toward this pickup area":"Recent trip activity";
    const detail=openRides.length
      ? `${best.count} open request(s) · ${best.nearby} other online driver(s) within about 2.5 km`
      : `No open requests right now. ${best.count} completed demo trip(s) recently started here.`;
    const advice=openRides.length
      ? "This area currently has the strongest request-to-driver signal in the available demo data."
      : "Consider staying near this recent pickup area, but wait for new requests before relocating.";
    panel.innerHTML=`<div class="suggestion-main"><span class="suggestion-pin">↗</span><div><strong>${escapeHTML(title)}</strong><h3>${escapeHTML(best.label)}</h3><p>${escapeHTML(detail)}</p></div></div><p class="suggestion-advice">${escapeHTML(advice)}</p>${ranked.length>1?`<div class="suggestion-alternatives"><b>Other observed areas</b>${ranked.slice(1,3).map(item=>`<span>${escapeHTML(item.label)} · ${item.count} trip(s)</span>`).join("")}</div>`:""}`;
    return;
  }

  panel.innerHTML=`<div class="suggestion-empty"><strong>No demand signal yet</strong><p>When ride requests are created in this browser, GoRide will automatically identify pickup areas with more requests and fewer nearby online drivers.</p><p>For now, keep GPS enabled and stay near a familiar, safe public pickup point.</p></div>`;
}

function render(){
  const driverSession=getSession();
  const driverApplication=driverSession?.role==="driver"?db.applications.find(a=>String(a.phone)===String(driverSession.phone)):null;
  const approved=!!(driverApplication&&driverApplication.status==="approved");
  const toggle=$("availabilityToggle");toggle.disabled=!approved;toggle.setAttribute("aria-pressed",String(db.driverOnline&&approved));
  const approvalBanner=$("driverView").querySelector(".approval-banner");
  if(approvalBanner){
    const status=driverApplication?.status||"not submitted";
    const messages={
      pending:"Your application is waiting for admin review.",
      under_review:"An admin is reviewing your application.",
      action_required:"The admin requested corrections. Check the latest note with the company admin.",
      approved:"Your application is approved. You can now go online.",
      rejected:"Your application was rejected. Review the admin's reason.",
      suspended:"Your driver access is suspended. Contact the company admin.",
      "not submitted":"Submit your driver application before going online."
    };
    approvalBanner.innerHTML=`<span class="approval-icon">${approved?"✓":"!"}</span><div><strong>Driver application: ${escapeHTML(statusLabel(status))}</strong><small>${messages[status]||messages["not submitted"]}</small>${driverApplication?.adminNote?`<small class="driver-admin-note">Admin note: ${escapeHTML(driverApplication.adminNote)}</small>`:""}</div>`;
  }
  $("availabilityDot").style.background=db.driverOnline?"#16a36a":"#9aa4b3";
  $("availabilityText").textContent=db.driverOnline?"Available":"Offline";
  $("availabilityHelp").textContent=!approved?"Admin approval required.":db.driverOnline?"You are online and can receive local requests.":"You are offline.";
  renderDriverSuggestions();
  const active=db.rides.find(r=>r.id===db.activeRideId);
  const available=db.driverOnline?db.rides.filter(r=>r.status==="searching"):[];
  $("requestCount").textContent=String(available.length);$("requestEmpty").classList.toggle("hidden",available.length>0);$("requestCard").classList.toggle("hidden",available.length===0);
  if(available.length){const r=available[0];$("requestCard").innerHTML=`<div class="request-top"><strong>Ride request · ${escapeHTML(r.id)}</strong><span class="new-tag">NEW</span></div><p><b>Pickup</b><span>${escapeHTML(r.pickup)}</span></p><p><b>Drop-off</b><span>${escapeHTML(r.destination)}</span></p><p><b>Ride</b><span>${escapeHTML(r.vehicle)}</span></p>${r.requestedFemaleDriver?`<p><b>Passenger preference</b><span>Female driver requested (optional)</span></p>`:""}<div class="request-fare"><span>Estimated fare</span><strong>${money(r.fare)}</strong></div><div class="button-row"><button class="secondary-btn" id="rejectRide">Decline</button><button class="primary-btn" id="acceptRide">Accept ride</button></div>`;$("rejectRide").onclick=()=>declineRide(r.id);$("acceptRide").onclick=()=>acceptRide(r.id);}
  $("activeRide").classList.toggle("hidden",!active);
  if(active)$("activeRide").innerHTML=`<span class="live-badge"><i></i> Ride accepted</span><h3>Passenger trip</h3><p>${escapeHTML(active.pickup)} → ${escapeHTML(active.destination)}</p><p>Estimated fare: <b>${money(active.fare)}</b></p><button id="completeRide" class="primary-btn">Complete ride (demo)</button>`;
  if(active){$("completeRide").onclick=completeRide; renderChatPanel(active,"activeRide");}


  const driverRatingBox=document.getElementById("driverRatingBox");
  const sessionNow=getSession();
  if(sessionNow?.role==="driver"){
    const rated=db.rides.filter(r=>r.driverPhone===sessionNow.phone&&Number(r.rating)>0);
    const average=rated.length?(rated.reduce((sum,r)=>sum+Number(r.rating),0)/rated.length).toFixed(1):"Not rated yet";
    let box=driverRatingBox;
    if(!box){box=document.createElement("section");box.id="driverRatingBox";box.className="panel";box.style.marginBottom="18px";$("driverView").querySelector(".content-grid")?.after(box);}
    box.innerHTML=`<h3>Driver rating</h3><strong style="font-size:24px">${average}${rated.length?" ★":""}</strong><p class="fine-print">${rated.length} passenger rating(s) in this browser demo.</p>`;
  }

  const pending=db.applications.filter(a=>["pending","under_review","action_required"].includes(a.status)).length;
  $("pendingCount").textContent=String(pending).padStart(2,"0");
  renderApplications();
  const stat=$("adminView").querySelector(".notice span");if(stat)stat.textContent="Local browser data only. Records do not sync to other devices.";
  const stats=$("adminView").querySelectorAll(".admin-stats>div");
  if(stats.length>=4){stats[0].querySelector("strong").textContent=db.applications.filter(a=>a.status==="approved").length;stats[1].querySelector("strong").textContent=db.rides.filter(r=>r.status==="accepted").length;stats[2].querySelector("strong").textContent=db.rides.filter(r=>r.status==="completed").length;stats[3].querySelector("strong").textContent=pending;}
  const pLabel=$("adminView").querySelector(".pending-label");if(pLabel)pLabel.textContent=`${pending} awaiting action`;
  let history=document.getElementById("rideHistory");
  if(!history){history=document.createElement("section");history.id="rideHistory";history.className="panel";history.style.marginTop="18px";$("passengerView").appendChild(history);}
  history.innerHTML=`<div class="panel-heading"><div><p class="eyebrow">LOCAL RECORDS</p><h2>Your ride history</h2></div><button id="clearLocal" class="secondary-btn">Clear local data</button></div>`+(db.rides.length?`<div class="table-scroll"><table><thead><tr><th>Route</th><th>Vehicle</th><th>Fare</th><th>Status</th></tr></thead><tbody>${db.rides.map(r=>`<tr><td>${escapeHTML(r.pickup)} → ${escapeHTML(r.destination)}</td><td>${escapeHTML(r.vehicle)}</td><td>${money(r.fare)}</td><td>${escapeHTML(r.status)}</td></tr>`).join("")}</tbody></table></div>`:`<p class="fine-print">No rides booked on this browser yet.</p>`);
  if(driverSession?.role==="passenger"){
    const unrated=db.rides.filter(r=>r.status==="completed"&&r.passengerPhone===driverSession.phone&&!r.rating);
    let ratingBox=document.getElementById("rideRatingBox");
    if(unrated.length){
      if(!ratingBox){ratingBox=document.createElement("section");ratingBox.id="rideRatingBox";ratingBox.className="panel";ratingBox.style.marginTop="18px";}
      ratingBox.innerHTML=`<h3>Rate your completed ride</h3><p class="fine-print">Ratings are stored in this browser demo.</p>${unrated.map(r=>`<div style="padding:10px 0;border-bottom:1px solid #eee"><b>${escapeHTML(r.id)}</b> · ${escapeHTML(r.destination)} <div style="display:flex;gap:6px;margin-top:8px">${[1,2,3,4,5].map(n=>`<button type="button" class="secondary-btn" data-rate-ride="${escapeHTML(r.id)}" data-rating="${n}">${n} ★</button>`).join("")}</div></div>`).join("")}`;
      history.after(ratingBox);
      ratingBox.querySelectorAll("[data-rate-ride]").forEach(b=>b.addEventListener("click",()=>{const ride=db.rides.find(r=>r.id===b.dataset.rateRide);if(ride){ride.rating=Number(b.dataset.rating);save();}}));
    } else if(ratingBox) ratingBox.remove();
  }
  const passengerSession=getSession();
  if(passengerSession?.role==="passenger"){
    const assigned=db.rides.find(r=>r.status==="accepted"&&r.passengerPhone===passengerSession.phone);
    if(assigned) renderChatPanel(assigned,"rideHistory");
  }
  document.getElementById("clearLocal").onclick=()=>{if(confirm("Delete all GoRide demo data stored in this browser? This cannot be undone.")){localStorage.removeItem(KEY);db={...initial,applications:[],rides:[]};save();setStatus("Local demo data cleared.");}};
}
$("profileBtn").addEventListener("click",()=>$("profileDialog").showModal());
updateFare();
render();

// Refresh automatic driver suggestions as local ride/location data changes.
setInterval(()=>{ if(getSession()?.role==="driver") renderDriverSuggestions(); },20000);
