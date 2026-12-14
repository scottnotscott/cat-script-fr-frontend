// ==UserScript==
// @name         Feudal World War Relay
// @namespace    scottnotscott.feudalworld
// @version      0.9.84
// @match        https://www.torn.com/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        unsafeWindow
// @connect      167.114.182.109
// @updateURL    https://raw.githubusercontent.com/scottnotscott/cat-script-fr-frontend/main/war-relay.user.js
// @downloadURL  https://raw.githubusercontent.com/scottnotscott/cat-script-fr-frontend/main/war-relay.user.js
// ==/UserScript==
(() => {
  'use strict';
  if (window.top !== window.self || window.__fwRelay) return;
  window.__fwRelay = true;
  let socket, authenticated = false, status = 'Torn key needed', feed = [], panel, output, title;
  const pending = new Map();
  const sentObservations = new Map();
  const RELAY_BASE = 'http://167.114.182.109:8787';
  const RELAY_URL = RELAY_BASE.replace(/^http/,'ws')+'/relay';
  const TORN_API_KEY = '###PDA-APIKEY###';
  const validKey = value => /^[a-zA-Z0-9]{16}$/.test(value);
  let key='', keyRejected=false;
  const keySlot='fw.relay.key', rejectedSlot='fw.relay.rejected';
  function pdaStore(){return typeof PDA_storage!=='undefined'?PDA_storage:pageWindow.PDA_storage;}
  async function readStored(slot){
    const readers=[()=>typeof GM_getValue==='function'?GM_getValue(slot,null):null,()=>typeof GM!=='undefined'&&typeof GM.getValue==='function'?GM.getValue(slot,null):null,()=>{const p=pdaStore();return p&&typeof p.get==='function'?p.get(slot,null):null;}];
    for(const read of readers){try{const v=await read();if(typeof v==='string'&&v!=='')return v;}catch{}}
    try{return sessionStorage.getItem(slot)||'';}catch{return '';}
  }
  async function writeStored(slot,value){
    let durable=false;
    const stores=[[()=>typeof GM_setValue==='function'&&typeof GM_getValue==='function',()=>GM_setValue(slot,value),()=>GM_getValue(slot,null)],[()=>typeof GM!=='undefined'&&typeof GM.setValue==='function'&&typeof GM.getValue==='function',()=>GM.setValue(slot,value),()=>GM.getValue(slot,null)],[()=>{const p=pdaStore();return p&&typeof p.set==='function'&&typeof p.get==='function';},()=>pdaStore().set(slot,value),()=>pdaStore().get(slot,null)]];
    for(const [available,write,read] of stores){try{if(available()){await write();if(await read()===value)durable=true;}}catch{}}
    try{sessionStorage.setItem(slot,value);}catch{}return durable;
  }
  async function keyFingerprint(value){try{const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');}catch{return '';}}
  async function restoreKey(){const saved=await readStored(keySlot),rejected=await readStored(rejectedSlot);for(const candidate of [saved,TORN_API_KEY]){if(!validKey(candidate))continue;const fingerprint=await keyFingerprint(candidate);if(rejected&&fingerprint===rejected)continue;key=candidate;if(candidate===saved)await writeStored(keySlot,candidate);return;}keyRejected=!!rejected;status=keyRejected?'Limited API key rejected · enter replacement':'Limited Torn API key needed';}
  async function rejectKey(){const rejected=key;key='';keyRejected=true;signedIn=false;authenticated=false;sessionToken=null;clearTimeout(retry);const fp=await keyFingerprint(rejected);if(fp)await writeStored(rejectedSlot,fp);await writeStored(keySlot,'');status='Limited API key rejected · enter replacement';render();}
  let signedIn=false, loginForm, connectionNote;
  let retry;
  let revision, me, order, rosterAt = 0, online = [], leaders, target, directive, presence, owner, notice;
  const candidates = new Map();
  const commands = ['EVERYONE TURTLE','EVERYONE PILE ON','DRAG CHAIN OUT','AIM->1k CHAIN','INSIDE HITS ONLY','Clear order','BUILD CHAIN','CHAIN DENIAL - HOSP ONLINERS'];
  let ops={}, nextIntel=0, chainObservation=null, opsBox, assignments, recipient, memberCommand, watchList, extras, attackAlert, shareButton;
  let previousFights=null, fightUntil=0, selectedFight=null, previousSignal=null;
  const dismissedFights=new Map();

  const endpoint = path => RELAY_BASE+path;
  const activityHints=new Set();let hintTimer;
  function hintActivity(url,method){try{const u=new URL(String(url),location.href);if(u.origin!==location.origin)return;const path=(u.pathname+' '+u.search+' '+location.pathname+' '+location.search).toLowerCase();if(String(method).toUpperCase()!=='POST')return;for(const [category,pattern] of [['Gym',/gym/],['Racing',/racing|race/],['Armoury',/armou?ry|item\.php|itemuse/],['Attacks',/attack/]])if(pattern.test(path))activityHints.add(category);if(activityHints.size&&!hintTimer)hintTimer=setTimeout(()=>{hintTimer=null;void refreshIntel();},2500);}catch{}}
  async function refreshIntel(){
    if(Date.now()<nextIntel || (!sessionToken && !authenticated))return;
    const hints=[...activityHints];activityHints.clear();
    nextIntel=Date.now()+12000;
    if(authenticated){socket.send(JSON.stringify({type:'intel',key,hints,loadout:true}));return;}
    try { await postNative(endpoint('/intel'),'Bearer '+sessionToken,{}, {'X-Torn-Key':key,'X-Activity-Hints':hints.join(','),'X-Relay-Loadout':'1'}); } catch {}
  }
  let titleLabel, balanceLabel, ownBalance, viewedBalance;
  let orderHistory=[],primaryDuration,secondaryDuration,orderHistoryBox,inlineOrder,takeoverDialog;
  let memberLoadout, detailedActivity=null, ownActivityPreferences={}, activityLoading=false, activityRequest=0;
  const activityCategories=['Racing','Gym','Attacking','Armoury','Networth','Medical','Travel','Drugs','Energy','Crimes','Awards'];
  let attackView='Summary';

  let sharedMembers=[], activityDialog, activityId, activityTab='Pages', activitySignature='', personalInline;
  function accept(data) {
    if (authenticated || !onRankedWarPage() || !warFastAt) applyWarState(data);
    scheduleWarRender();
    if(Object.hasOwn(data,'ownBalance'))ownBalance=data.ownBalance;
    if(data.badges)rankBadges=data.badges;if(data.badgeDetails)rankBadgeDetails=data.badgeDetails;
    if(Array.isArray(data.members)){sharedMembers=data.members;const own=sharedMembers.find(m=>m.name===(data.me?.name||me?.name));if(pendingSay!==undefined&&own?.say===pendingSay)pendingSay=undefined;}if(Array.isArray(data.orderHistory))orderHistory=data.orderHistory;
    ops=data.ops || {};alarmSeenAt=Date.now();
    if(Array.isArray(data.attackChanges)){
      const entries=new Map(feed.map(a=>[a.id,a]));
      for(const id of data.removedAttacks || [])entries.delete(id);
      for(const a of data.attackChanges)entries.set(a.id,a);
      data.attacks=[...entries.values()].sort((a,b)=>b.at-a.at);
    }
    const recent=data.attacks || [];
    const now=Date.now();
    const signatures=new Map(recent.map(a=>[a.id,JSON.stringify([a.result,a.live,a.attackerLife,a.defenderLife,a.attackerMax,a.defenderMax,a.respect])]));
    for(const [id,stamp] of dismissedFights)if(now-stamp>120000)dismissedFights.delete(id);
    const live=recent.filter(a=>a.live&&now-(a.sampleAt||a.at)<25000&&!dismissedFights.has(a.id)).sort((a,b)=>(b.sampleAt||b.at)-(a.sampleAt||a.at));
    // Live fights are independent of chain count, war state and watcher assignments.
    if(live.length){selectedFight=live[0];fightUntil=(selectedFight.sampleAt||selectedFight.at)+25000;}
    else if(previousFights){
      const changed=recent.filter(a=>!a.live&&signatures.get(a.id)!==previousFights.get(a.id)&&now-(a.sampleAt||a.at)<15000);
      if(changed.length){selectedFight=changed.sort((a,b)=>b.at-a.at)[0];fightUntil=now+5000;}
      else if(selectedFight?.live)fightUntil=0;
    }
    previousFights=signatures;
    me = data.me; order = data.order; online = data.online || []; rosterAt = data.rosterAt || 0;
    feed = data.attacks || [];
  }
  function metricAge(stamp){if(!(Number(stamp)>0))return 'Unknown';const n=Math.max(0,Math.floor((Date.now()-Number(stamp))/1000)),d=Math.floor(n/86400),h=Math.floor(n%86400/3600),m=Math.floor(n%3600/60),sec=n%60;const unit=(v,u)=>v+' '+u+(v===1?'':'s');if(d)return unit(d,'day')+(h?', '+unit(h,'hour'):'')+' ago';if(h)return unit(h,'hour')+(m?', '+m+' mins':'')+' ago';if(n>=600)return unit(m,'minute')+' ago';if(m)return unit(m,'minute')+(sec?' and '+unit(sec,'second'):'')+' ago';return unit(sec,'second')+' ago';}
  function compactAge(stamp){if(!(Number(stamp)>0))return '—';const n=Math.max(0,Math.floor((Date.now()-Number(stamp))/1000)),d=Math.floor(n/86400),h=Math.floor(n%86400/3600),m=Math.floor(n%3600/60),sec=n%60;return (d?d+'d '+h+'h':h?h+'h '+m+'m':m?m+'m '+sec+'s':sec+'s')+' ago';}
  function metricCooldown(until){if(until==null||!Number.isFinite(Number(until)))return 'Unknown';const n=Math.max(0,Math.ceil((Number(until)-Date.now())/1000));return n===0?'Ready':n>=3600?Math.floor(n/3600)+'h '+Math.floor(n%3600/60)+'m':Math.floor(n/60)+':'+String(n%60).padStart(2,'0');}
  function metricHits(m){return Number.isFinite(m?.energy)?String(Math.max(0,Math.floor(m.energy/25))):'?';}
  function metricHP(m){return m?.life==null?'?':String(m.life)+'/'+(m.maxLife??'?');}
  function liveMetric(kind,value,prefix){const n=element('span','metricAge');n.dataset.metric=kind;n.dataset.value=value??'';n.dataset.prefix=prefix;n.textContent=prefix+(kind==='cooldown'?metricCooldown(value):kind==='compactAge'?compactAge(value):metricAge(value));return n;}
  function refreshMetrics(root){for(const n of root.querySelectorAll('[data-metric]')){const v=n.dataset.value===''?null:Number(n.dataset.value);n.textContent=n.dataset.prefix+(n.dataset.metric==='cooldown'?metricCooldown(v):n.dataset.metric==='compactAge'?compactAge(v):metricAge(v));}}
  function elapsed(stamp) {
    const seconds = Math.max(0, Math.floor((Date.now()-stamp)/1000));
    if (seconds < 60) return seconds+'s';
    const pad = n => String(n).padStart(2,'0');
    const mins = Math.floor(seconds/60);
    return (mins>=60 ? Math.floor(mins/60)+':'+pad(mins%60) : mins)+':'+pad(seconds%60);
  }
  function element(tag,cls,text) {
    const node=document.createElement(tag);
    node.className=cls;
    if (text!=null) node.textContent=text;
    return node;
  }
  function clock(at) {
    const t=element('time','age');
    if (at) {t.dataset.stamp=at;t.textContent=elapsed(at)+' ago';}
    return t;
  }
  let lastOrder='', lastRoster='', lastFeed='', flash, flashTimer;
  function visibleIconRow() {
    const selectors = '#sidebarroot [class*="status-icons"],#sidebarroot [class*="statusIcons"],#status-icons,.status-icons,[class*="iconTray"],[class*="icon-tray"],[class*="statusIcons"],[class*="status-icons"],[class*="user-information-icons"]';
    for (const node of document.querySelectorAll(selectors)) {
      const r=node.getBoundingClientRect();
      if (r.width>80 && r.height>8 && r.height<100 && r.right>0 && r.left<innerWidth) return node;
    }
    // On mobile layouts the row may only expose individual icon tooltips.
    for (const icon of document.querySelectorAll('[title*="Points" i],[aria-label*="points" i],[data-tooltip*="points" i],#user_points')) {
      for (let n=icon; n && n!==document.body; n=n.parentElement) {
        const r=n.getBoundingClientRect();
        if (r.height>90) break;
        if (r.width>innerWidth*.55 && r.height>=12 && r.bottom>0 && r.top<innerHeight/2 && n.querySelectorAll('img,svg,i,a,li').length>=3) return n;
      }
    }
    return null;
  }
  let stopTracking=()=>{};
  function dismissFlash() {
    clearTimeout(flashTimer);
    stopTracking();
    if (flash) flash.hidden=true;
  }
  function showFlash() {
    dismissFlash();
    if(!isWarView())return;
    flash.hidden=false;flash.classList.remove('anchored');flash.style.removeProperty('top');flashTimer=setTimeout(dismissFlash,10000);
  }
  function isWarView(){const q=new URLSearchParams(location.search);const h=location.hash;return location.pathname==='/factions.php'&&q.get('step')!=='rankreport'&&q.get('step')!=='profile'&&(!q.get('type')||q.get('type')==='1')&&!h.includes('tab=')&&!/^#\/war\/\d+$/.test(h)&&(!h||h==='#/'||h.startsWith('#/war'));}
  function roomView(){return currentPage()!=='Attack';}
  function presenceDot(state){const d=element('span','presenceDot '+(state||'offline'),'●');d.title=state||'offline';d.setAttribute('aria-label',state||'offline');return d;}
  let armouryQuery={kind:'used',xanax:false,page:1},rankBadges={},rankBadgeDetails={},leaderboardQuery={metric:'strength',period:'month'},leaderboardData=null,leaderboardMode=false;
  async function loadActivity(preferences){
    const id=activityId,request=++activityRequest;const leaderboard=leaderboardMode?leaderboardQuery:undefined;activityLoading=true;activitySignature='';if(!activityDialog?.querySelector('.activityBody')||activityDialog.dataset.view!==(leaderboardMode?'leaderboard':String(activityId)+':'+activityTab))renderActivity();
    try{
      if(authenticated&&socket?.readyState===1){socket.send(JSON.stringify({type:'activity',id,preferences,armoury:armouryQuery,leaderboard}));return;}
      if(!sessionToken)throw Error('Not connected');
      const r=await postNative(endpoint('/activity'),'Bearer '+sessionToken,{id,preferences,armoury:armouryQuery,leaderboard});
      if(Number(r.status)!==200)throw Error('Activity request failed');
      const d=JSON.parse(r.responseText);if(request!==activityRequest)return;memberLoadout=d.loadout;viewedBalance=d.balance;detailedActivity=d.activity;leaderboardData=d.leaderboard||null;ownActivityPreferences=d.ownPreferences||{};activityLoading=false;
    }catch{if(request!==activityRequest)return;memberLoadout=undefined;viewedBalance=null;detailedActivity=null;activityLoading=false;}
    activitySignature='';renderActivity();
  }
  function updateMemberDialog(heading,nav,body,view){
    const previous=activityDialog.querySelector('.activityBody'),oldHeading=activityDialog.querySelector('.activityHeading'),oldNav=activityDialog.querySelector('.activityNav,.leaderboardControls');
    const same=activityDialog.dataset.view===view,themeSame=activityDialog.classList.contains('modernTheme')===modernTheme;
    const scroll=same?previous?.scrollTop||0:0;
    activityDialog.classList.toggle('modernTheme',modernTheme);
    // Keep the navigation attached even across tabs; only selection changes.
    if(oldHeading&&oldHeading.textContent===heading.textContent){}else if(oldHeading)oldHeading.replaceWith(heading);else activityDialog.append(heading);
    if(oldNav&&themeSame&&oldNav.className===nav.className&&oldNav.children.length===nav.children.length&&[...oldNav.children].every((n,i)=>n.tagName==='BUTTON'&&n.textContent===nav.children[i].textContent)){
      [...oldNav.children].forEach((n,i)=>{n.className=nav.children[i].className;});
    }else if(oldNav)oldNav.replaceWith(nav);else activityDialog.append(nav);
    // Identical content needs no DOM replacement. Keep charts intact on idle refreshes.
    if(same&&themeSame&&previous&&previous.dataset.renderKey===body.innerHTML){return;}
    body.dataset.renderKey=body.innerHTML;
    destroyCharts();
    if(previous)previous.replaceWith(body);else activityDialog.append(body);
    if(modernTheme)mountCharts(body,false);
    // Avoid opacity/transform animations on data panels: PDA composites these as flashes.
    lastAnimatedView=view;activityDialog.dataset.view=view;body.scrollTop=scroll;
  }
  function openActivity(id,name){leaderboardMode=false;activityId=id??name;armouryQuery={kind:'used',xanax:false,page:1};activityTab='Overview';attackView='Summary';activitySignature='';memberLoadout=undefined;viewedBalance=null;detailedActivity=null;activityDialog.replaceChildren();activityDialog.dataset.view='';activityDialog.hidden=false;renderActivity();void loadActivity();}
  function openLeaderboard(metric,period='month'){if(typeof metric==='string')leaderboardQuery={metric,period};leaderboardMode=true;leaderboardData=null;activityId=sharedMembers.find(m=>m.name===me?.name)?.id;activitySignature='';activityDialog.hidden=false;void loadActivity();}
  function compactStat(n){if(!Number.isFinite(n))return '—';const a=Math.abs(n);return a>=1e9?(n/1e9).toFixed(2).replace(/\.?0+$/,'')+'b':a>=1e6?(n/1e6).toFixed(2).replace(/\.?0+$/,'')+'m':a>=1e3?(n/1e3).toFixed(1).replace(/\.0$/,'')+'k':n.toLocaleString('en-GB',{maximumFractionDigits:2});}
  function statTile(label,value,cls=''){const tile=element('div','statTile');tile.append(element('small','',label),element('strong',cls,value));return tile;}
  function currentWeek(now=Date.now()){const d=new Date(now);d.setUTCHours(0,0,0,0);d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return +d;}
  function nextMonth(now=Date.now()){const d=new Date(now);return Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1);}
  function resetText(end,now=Date.now()){const n=Math.max(0,Math.ceil((end-now)/1000));if(!n)return 'Period ended · Archived';const days=Math.floor(n/86400),hours=Math.floor(n%86400/3600),mins=Math.floor(n%3600/60),secs=n%60;return 'Resets in '+(days?days+'d ':'')+(hours?hours+'h ':'')+(mins?mins+'m ':'')+secs+'s';}
  function resetCounter(end,label){const bar=element('div','resetCounter'),timer=element('strong','resetTime',resetText(end));timer.dataset.resetAt=String(end);bar.append(timer,element('small','',label+' · '+new Date(end).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})+' 00:00 TCT'));return bar;}
  function periodNav(body,week){week=currentWeek(week);const bar=element('div','periodNav'),prev=element('button','','‹'),next=element('button','','›');prev.title='Previous week';next.title='Next week';prev.onclick=()=>{armouryQuery={...armouryQuery,week:week-604800000};loadActivity();};next.disabled=week+604800000>Date.now();next.onclick=()=>{armouryQuery={...armouryQuery,week:week+604800000};loadActivity();};const fmt=t=>new Date(t).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});bar.append(prev,element('b','',fmt(week)+' – '+fmt(week+6*86400000)+' · TCT'),next);body.append(bar,resetCounter(week+604800000,'Weekly reset'));}
  const modernSlot='fw.relay.modernTheme';
  let modernTheme=false, modernLoaded=false, modernLoading=null, chartInstances=[], lastAnimatedView='';
  const chartConfigs=new WeakMap();
  const library=(name,url,test)=>new Promise(resolve=>{
    if(test()){resolve(true);return;}
    const el=document.createElement('script');el.src=url;el.async=true;el.referrerPolicy='no-referrer';
    const timer=setTimeout(()=>{el.remove();resolve(false);},8000);
    el.onload=()=>{clearTimeout(timer);resolve(test());};el.onerror=()=>{clearTimeout(timer);el.remove();resolve(false);};
    (document.head||document.documentElement).append(el);
  });
  const getChart=()=>typeof Chart==='function'?Chart:pageWindow.Chart;
  const getAnime=()=>typeof anime==='function'?anime:pageWindow.anime;
  function loadModern(){
    if(modernLoading)return modernLoading;
    modernLoading=Promise.all([library('Chart.js','https://cdn.jsdelivr.net/npm/chart.js@4.4.9/dist/chart.umd.js',()=>typeof getChart()==='function'),library('Anime.js','https://cdnjs.cloudflare.com/ajax/libs/animejs/3.2.2/anime.min.js',()=>typeof getAnime()==='function')]).then(()=>{modernLoaded=true;if(modernTheme){activitySignature='';renderActivity();}});
    return modernLoading;
  }
  void readStored(modernSlot).then(value=>{modernTheme=value==='1';if(modernTheme)void loadModern();});
  function destroyCharts(){for(const c of chartInstances){try{c.destroy();}catch{}}chartInstances=[];}
  function addChart(wrap,config){if(modernTheme)chartConfigs.set(wrap,config);}
  function mountCharts(body,animate){
    const C=getChart();if(typeof C!=='function')return;
    for(const wrap of body.querySelectorAll('.analyticsDonut,.wealthGraph')){
      const config=chartConfigs.get(wrap);if(!config)continue;
      const holder=element('div','modernChart'),canvas=element('canvas','');canvas.setAttribute('role','img');canvas.setAttribute('aria-label',config.label||'Analytics chart');holder.append(canvas);wrap.prepend(holder);
      try{const chart=new C(canvas,{type:config.type,data:config.data,options:{responsive:true,maintainAspectRatio:false,animation:animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches?{duration:400}:false,plugins:{legend:{display:config.type==='line',labels:{color:'#c6d5de',boxWidth:12}},tooltip:{enabled:true}},...config.options}});chartInstances.push(chart);const fallback=wrap.querySelector('svg');if(fallback)fallback.hidden=true;}catch{holder.remove();}
    }
  }
  // Inline icons are intentionally independent of CDN availability and WebView CSP.
  const tabGlyphs={Overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',Loadout:'M8 3l4 3 4-3 6 4-4 5-2-1v10H8V11l-2 1-4-5z',Pages:'M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h8',Racing:'M4 22V3 M4 4h16v12H4 M9 4v12 M15 4v12 M4 10h16',Gym:'M2 9v6 M6 6v12 M18 6v12 M22 9v6 M6 12h12',Attacking:'M3 3l6 2 11 11-4 4L5 9z M15 15l6 6 M21 3l-6 2-4 4 M9 15l-5 5 M3 21l5-5',Armoury:'M3 8l9-5 9 5v12H3z M3 12h18 M10 12v4h4v-4',Networth:'M12 2v20 M17 6H9a4 4 0 000 8h6a4 4 0 010 8H6',Medical:'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',Travel:'M2 12l20-9-8 19-3-8z M11 14l11-11',Drugs:'M5 19a5 5 0 010-7l7-7a5 5 0 017 7l-7 7a5 5 0 01-7 0z M8 9l7 7',Energy:'M13 2L4 14h7l-1 8 10-13h-8z',Crimes:'M3 11l3-5h12l3 5-3 7h-4l-2-3-2 3H6z M7 11h3 M14 11h3',Awards:'M7 3h10v7a5 5 0 01-10 0z M7 5H3v3a4 4 0 004 4 M17 5h4v3a4 4 0 01-4 4 M12 15v6 M7 21h10'};
  function themeIcon(button,tab){if(!modernTheme)return;const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');svg.setAttribute('class','themeIcon');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.8');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');path.setAttribute('d',tabGlyphs[tab]||tabGlyphs.Overview);svg.append(path);button.prepend(svg);}
  // Chain marshal alarms: local preferences, no extra API requests.
  const alarmSlot='fw.relay.chainAlarm.v1';
  let alarmPrefs={enabled:false,mode:'sound',volume:70,pattern:'triple',urgent:true,threshold:60,tone:'siren',repeat:true,notification:false},alarmContext=null,alarmNodes=[],alarmSeenAt=0,alarmCycle='',alarmFired=new Set(),alarmGeneration=0;
  let alarmReady=false;
  const alarmChannel=typeof BroadcastChannel==='function'?new BroadcastChannel('fw.relay.chainAlarm.v1'):null;
  if(alarmChannel)alarmChannel.onmessage=e=>{if(e.data?.type==='fired'&&e.data.cycle===alarmCycle)alarmFired.add(e.data.threshold);};
  let alarmPrefsAt=0,alarmSaveQueue=Promise.resolve();
  function normalizeAlarmPrefs(p){return {enabled:p.enabled===true,mode:['sound','vibration','both'].includes(p.mode)?p.mode:'sound',volume:Math.max(0,Math.min(100,Number(p.volume)||0)),pattern:['single','triple','long'].includes(p.pattern)?p.pattern:'triple',urgent:p.urgent!==false,threshold:Number.isFinite(Number(p.threshold))?Math.max(15,Math.min(180,Math.round(Number(p.threshold)/5)*5)):60,tone:['siren','beep','custom'].includes(p.tone)?p.tone:'siren',repeat:p.repeat!==false,notification:p.notification===true};}
  function applyAlarmPrefs(raw){try{const p=JSON.parse(raw);if(!p||typeof p!=='object')return;const at=Number(p.savedAt)||0;if(at<alarmPrefsAt)return;alarmPrefsAt=at;alarmPrefs=normalizeAlarmPrefs(p);if(!alarmPrefs.enabled)stopChainAlarm();}catch{}}
  function localAlarmPrefs(){try{return localStorage.getItem(alarmSlot)||'';}catch{return '';}}
  async function restoreAlarmPrefs(){applyAlarmPrefs(localAlarmPrefs());applyAlarmPrefs(await readStored(alarmSlot));try{applyAlarmPrefs(await alarmFile('prefsGet'));}catch{}alarmReady=true;activitySignature='';if(activityDialog&&!activityDialog.hidden&&!activityDialog.querySelector('[data-editing="1"]'))renderActivity();}
  function persistAlarmPrefs(){alarmPrefsAt=Math.max(Date.now(),alarmPrefsAt+1);const raw=JSON.stringify({...alarmPrefs,savedAt:alarmPrefsAt});try{localStorage.setItem(alarmSlot,raw);}catch{}alarmChannel?.postMessage({type:'prefs',raw});alarmSaveQueue=alarmSaveQueue.catch(()=>{}).then(async()=>{await Promise.allSettled([writeStored(alarmSlot,raw),alarmFile('prefsPut',raw)]);});}
  window.addEventListener('storage',e=>{if(e.key===alarmSlot)applyAlarmPrefs(e.newValue);});
  if(alarmChannel)alarmChannel.addEventListener('message',e=>{if(e.data?.type==='prefs')applyAlarmPrefs(e.data.raw);});
  let customAlarm=null,customSource=null,customBuffer=null,customName='',alarmNotice=null;
  function alarmDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open('fw-relay-alarms',1);req.onupgradeneeded=()=>req.result.createObjectStore('audio');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
  async function alarmFile(mode,file){const db=await alarmDB();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('audio',mode==='get'||mode==='prefsGet'?'readonly':'readwrite'),store=tx.objectStore('audio'),req=mode==='prefsGet'?store.get('prefs'):mode==='prefsPut'?store.put(file,'prefs'):mode==='get'?store.get('custom'):mode==='delete'?store.delete('custom'):store.put(file,'custom');tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}finally{db.close();}}
  async function restoreCustomAlarm(){try{const file=await alarmFile('get');if(file&&file!==customAlarm){customAlarm=file;customName=file.name||'Custom MP3';customBuffer=null;}}catch{}} const alarmInit=Promise.allSettled([restoreAlarmPrefs(),restoreCustomAlarm()]);
  function notifyChainAlarm(test=false){if(!alarmPrefs.notification||typeof Notification==='undefined'||Notification.permission!=='granted')return false;try{alarmNotice?.close();alarmNotice=new Notification(test?'War Relay alarm test':'War Relay · Chain marshal',{body:test?'Desktop notifications are working.': 'Chain: '+Math.max(0,Math.ceil((Number(ops.chain?.endsAt)-Date.now())/1000))+'s remaining. Check Torn.',tag:'fw-chain-marshal',renotify:true});return true;}catch{return false;}}
  function stopChainAlarm(){try{customSource?.stop();}catch{}customSource=null;try{alarmNotice?.close();}catch{}alarmNotice=null;alarmGeneration++;for(const node of alarmNodes){try{node.stop();}catch{}}alarmNodes=[];try{navigator.vibrate?.(0);}catch{}}
  function unlockChainAudio(){try{const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return Promise.resolve(false);alarmContext ||= new Audio();if(alarmContext.state==='running')return Promise.resolve(true);return Promise.race([alarmContext.resume().then(()=>alarmContext.state==='running',()=>false),new Promise(resolve=>setTimeout(()=>resolve(false),1500))]);}catch{return Promise.resolve(false);}}
  const armAlarmAudio=()=>{if(alarmPrefs.enabled&&alarmPrefs.mode!=='vibration'&&alarmContext?.state!=='running')void unlockChainAudio().then(ok=>{if(ok){alarmLastAttempt=0;tickChainAlarm();}});};for(const event of ['pointerup','touchend','click','keydown'])document.addEventListener(event,armAlarmAudio,{capture:true,passive:true});
  async function playChainAlarm(urgent=false,test=false){
    stopChainAlarm();const generation=alarmGeneration,p={...alarmPrefs};let sound=false,vibration=false;const notification=notifyChainAlarm(test);
    if(p.mode!=='sound'){try{const patterns={single:[300],triple:[220,130,220,130,220],long:[900,200,600]};vibration=navigator.vibrate?.(patterns[p.pattern])===true;}catch{}}
    if(p.mode!=='vibration'&&p.volume>0){
      const ready=await unlockChainAudio();if(generation!==alarmGeneration)return {sound:false,vibration:false};
      if(ready){if(p.tone==='custom'&&!customAlarm)await restoreCustomAlarm();if(generation!==alarmGeneration)return {sound:false,vibration:false,notification};if(p.tone==='custom'&&customAlarm){try{const ctx=alarmContext;if(!customBuffer)customBuffer=await ctx.decodeAudioData(await customAlarm.arrayBuffer());if(generation!==alarmGeneration)return {sound:false,vibration:false,notification};const source=ctx.createBufferSource(),gain=ctx.createGain();source.buffer=customBuffer;gain.gain.value=p.volume/100;source.connect(gain);gain.connect(ctx.destination);customSource=source;source.onended=()=>{source.disconnect();gain.disconnect();if(customSource===source)customSource=null;};source.start(0,0,Math.min(customBuffer.duration,10));return {sound:true,vibration,notification};}catch{}}try{const ctx=alarmContext,start=ctx.currentTime+.03;for(let i=0;i<(urgent?12:8);i++){const oscillator=ctx.createOscillator(),gain=ctx.createGain(),t=start+i*.27;oscillator.type=p.tone!=='beep'?'triangle':'sine';oscillator.frequency.setValueAtTime(p.tone!=='beep'?(i%2?1450:850):1100,t);if(p.tone!=='beep')oscillator.frequency.linearRampToValueAtTime(i%2?850:1450,t+.19);gain.gain.setValueAtTime(0,t);gain.gain.linearRampToValueAtTime(p.volume/100,t+.025);gain.gain.exponentialRampToValueAtTime(.0001,t+.19);oscillator.connect(gain);gain.connect(ctx.destination);oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();alarmNodes=alarmNodes.filter(n=>n!==oscillator);};alarmNodes.push(oscillator);oscillator.start(t);oscillator.stop(t+.21);}sound=true;}catch{}}
    }
    return {sound,vibration,notification};
  }
  function alarmState(now){
    const chain=ops.chain||{},count=Number(chain.count)||0,end=Number(chain.endsAt)||0,slots=ops.watchSlots||{primary:ops.watchers?.[0],secondary:ops.watchers?.[1]};
    const assigned=!!me?.name&&['primary','secondary'].some(role=>slots[role]===me.name&&(!ops.watchUntil?.[role]||Number(ops.watchUntil[role])>now));
    return {eligible:alarmReady&&alarmPrefs.enabled&&authenticated&&assigned&&count>0&&end>now&&now-alarmSeenAt<25000,count,end,seconds:Math.ceil((end-now)/1000)};
  }
  function alarmStage(seconds,p){if(seconds<=0||seconds>p.threshold)return null;if(p.urgent&&seconds<=30&&p.threshold>30)return 30;return p.threshold;}
  async function deliverChainAlarm(cycle,threshold){
    const slot='fw.relay.alarmFired.v2.'+String(me?.name||'');
    const run=()=>{const state=alarmState(Date.now());if(!state.eligible||alarmCycle!==cycle||alarmStage(state.seconds,alarmPrefs)===null)return;const now=Date.now();try{const old=JSON.parse(localStorage.getItem(slot)||'null'),same=old&&old.count===state.count&&Math.abs(old.end-state.end)<=10000;if(same&&(now-old.at<2500||(old.threshold===threshold&&(!alarmPrefs.repeat||now-old.at<10000))))return;localStorage.setItem(slot,JSON.stringify({count:state.count,end:state.end,threshold,at:now}));}catch{}alarmChannel?.postMessage({type:'fired',cycle,threshold});void playChainAlarm(state.seconds<=30).then(result=>{if(result.sound||result.vibration||result.notification)return;alarmFired.delete(threshold);alarmLastStage=null;try{const last=JSON.parse(localStorage.getItem(slot)||'null');if(last?.at===now)localStorage.removeItem(slot);}catch{}});};
    if(navigator.locks?.request){try{await navigator.locks.request(slot,run);return;}catch{}}
    run();
  }
  let alarmLastAttempt=0,alarmLastStage=null;
  function tickChainAlarm(){
    const a=alarmState(Date.now());if(!a.eligible){if(alarmCycle){stopChainAlarm();alarmCycle='';alarmFired.clear();alarmLastAttempt=0;alarmLastStage=null;}return;}
    // Count plus expiry bucket distinguishes cycles while tolerating small timer jitter.
    const previous=alarmCycle.split(':');if(!alarmCycle||Number(previous[0])!==a.count||Math.abs(Number(previous[1])-a.end)>10000){stopChainAlarm();alarmCycle=a.count+':'+a.end;alarmFired.clear();alarmLastAttempt=0;alarmLastStage=null;}
    const threshold=alarmStage(a.seconds,alarmPrefs);if(threshold===null)return;const now=Date.now(),changed=alarmLastStage!==threshold;if(!changed&&(!alarmPrefs.repeat||now-alarmLastAttempt<10000))return;if(!alarmPrefs.repeat&&alarmFired.has(threshold))return;alarmLastStage=threshold;alarmLastAttempt=now;alarmFired.add(threshold);void deliverChainAlarm(alarmCycle,threshold);
  }
  function chainAlarmSettings(body,m){
    if(!me?.name||m?.name!==me.name)return;
    const box=element('fieldset','chainAlarmSettings'),legend=element('legend','','Chain marshal alarm');box.append(legend,element('small','panelNote','Primary and secondary only'));
    const controls=element('div','');box.append(controls);const status=element('small','panelNote','');box.append(status);
    const save=()=>{persistAlarmPrefs();if(!alarmPrefs.enabled)stopChainAlarm();else if(alarmPrefs.mode!=='vibration')void unlockChainAudio();};
    const check=(label,key)=>{const row=element('label','alarmCheck'),input=element('input','');input.type='checkbox';input.checked=alarmPrefs[key];input.onchange=()=>{alarmPrefs[key]=input.checked;save();};row.append(input,element('span','',label));controls.append(row);};
    const select=(label,key,opts)=>{const row=element('label','alarmField'),input=element('select','');for(const [value,name] of opts){const o=element('option','',name);o.value=value;input.append(o);}input.value=alarmPrefs[key];input.onchange=()=>{alarmPrefs[key]=input.value;save();};row.append(element('span','',label),input);controls.append(row);return input;};
    if(!alarmReady){controls.append(element('small','panelNote','Loading saved alarm settings…'));body.append(box);return;}check('Enable chain alarm','enabled');const mode=select('Alarm type','mode',[['sound','Sound'],['vibration','Vibration'],['both','Sound + vibration']]);
    const volume=element('label','alarmField'),range=element('input',''),value=element('span','','Volume · '+alarmPrefs.volume+'%');range.type='range';range.min='0';range.max='100';range.step='5';range.value=String(alarmPrefs.volume);range.oninput=()=>{alarmPrefs.volume=Number(range.value);value.textContent='Volume · '+range.value+'%';};range.onchange=save;volume.append(value,range);controls.append(volume);
    const trigger=element('label','alarmField'),slider=element('input',''),triggerLabel=element('span','','Trigger · '+alarmPrefs.threshold+'s remaining');slider.type='range';slider.min='15';slider.max='180';slider.step='5';slider.value=String(alarmPrefs.threshold);slider.oninput=()=>{alarmPrefs.threshold=Number(slider.value);triggerLabel.textContent='Trigger · '+slider.value+'s remaining';};slider.onchange=save;trigger.append(triggerLabel,slider);controls.append(trigger);select('Sound pattern','tone',[['siren','Alternating siren'],['beep','Strong beeps'],['custom','Custom MP3']]);check('Repeat every 10 seconds','repeat');
    select('Vibration pattern','pattern',[['single','Single pulse'],['triple','Three pulses'],['long','Extended vibration']]);check('Urgent alarm at 30 seconds (if trigger is earlier)','urgent');
    const fileRow=element('div','alarmField'),fileInput=element('input',''),fileLabel=element('span','',customName||'No custom MP3');fileInput.type='file';fileInput.accept='audio/mpeg,.mp3';fileInput.onchange=async()=>{const file=fileInput.files?.[0];if(!file)return;if(file.size>5*1024*1024||!(/\.mp3$/i.test(file.name)||file.type==='audio/mpeg')){status.textContent='Choose an MP3 up to 5 MB.';return;}try{if(!await unlockChainAudio())throw Error('Audio unavailable');const decoded=await alarmContext.decodeAudioData(await file.arrayBuffer());await alarmFile('put',file);customAlarm=file;customBuffer=decoded;customName=file.name;fileLabel.textContent=file.name;alarmPrefs.tone='custom';const toneControl=[...controls.querySelectorAll('select')].find(x=>[...x.options].some(o=>o.value==='custom'));if(toneControl)toneControl.value='custom';save();status.textContent='MP3 saved on this browser.';}catch{status.textContent='Could not decode or store this MP3.';}};fileInput.style.maxWidth='100%';fileRow.append(fileLabel,fileInput);controls.append(fileRow);
    const remove=element('button','','Remove custom MP3');remove.type='button';remove.onclick=async()=>{try{await alarmFile('delete');customAlarm=null;customBuffer=null;customName='';fileLabel.textContent='No custom MP3';if(alarmPrefs.tone==='custom'){alarmPrefs.tone='siren';const t=[...controls.querySelectorAll('select')].find(x=>[...x.options].some(o=>o.value==='custom'));if(t)t.value='siren';save();}status.textContent='Custom MP3 removed.';}catch{status.textContent='Could not remove MP3.';}};controls.append(remove);
    if(typeof Notification!=='undefined'){const row=element('label','alarmCheck'),input=element('input','');input.type='checkbox';input.checked=alarmPrefs.notification;input.onchange=async()=>{if(input.checked){try{const permission=await Notification.requestPermission();input.checked=permission==='granted';if(!input.checked)status.textContent='Notifications not permitted by browser.';}catch{input.checked=false;}}alarmPrefs.notification=input.checked;save();};row.append(input,element('span','','Desktop notifications'));controls.append(row);}
    const test=element('button','','Test alarm');test.type='button';test.onclick=async()=>{status.textContent='Testing…';const result=await playChainAlarm(false,true);status.textContent=result.sound||result.vibration||result.notification?'Test: '+[result.sound?'sound played':'',result.vibration?'vibration requested':'',result.notification?'notification sent':''].filter(Boolean).join(' + '):'No supported output. Check device audio, permissions and volume.';};controls.append(test);
    box.addEventListener('pointerdown',()=>{box.dataset.editing='1';});box.addEventListener('focusin',()=>{box.dataset.editing='1';});box.addEventListener('focusout',()=>{setTimeout(()=>{if(!box.matches(':focus-within'))delete box.dataset.editing;},0);});
    box.append(element('small','panelNote','On iPhone, keep PDA open and the screen awake for reliable alarms. After returning, tap the page to re-enable audio if needed.'));box.append(element('small','panelNote',typeof navigator.vibrate==='function'?'Vibration strength is device controlled.':'Vibration unavailable in this browser. Use sound.'));body.append(box);
  }
  function modernToggle(body){const label=element('label','modernToggle'),input=element('input','');input.type='checkbox';input.checked=modernTheme;input.onchange=()=>{modernTheme=input.checked;void writeStored(modernSlot,modernTheme?'1':'0');if(modernTheme)void loadModern();activitySignature='';renderActivity();};label.append(input,element('span','','Modern theme · charts, icons and animations'));body.append(label);}
  function reportDonut(parts,label){
    const valid=parts.filter(p=>Number.isFinite(p.n)&&p.n>0),total=valid.reduce((a,p)=>a+p.n,0),wrap=element('div','analyticsDonut');if(!total)return wrap;
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 150 150');svg.setAttribute('role','img');svg.setAttribute('aria-label',label+': '+valid.map(p=>p.label+' '+p.n).join(', '));let offset=0;
    for(const p of valid){const c=document.createElementNS(ns,'circle'),share=p.n/total*100;for(const [k,v] of Object.entries({cx:75,cy:75,r:54,fill:'none',stroke:p.color,'stroke-width':23,pathLength:100,'stroke-dasharray':share+' '+(100-share),'stroke-dashoffset':-offset,transform:'rotate(-90 75 75)'}))c.setAttribute(k,String(v));svg.append(c);offset+=share;}
    for(const [y,value,size] of [[72,label,11],[89,compactStat(total),16]]){const t=document.createElementNS(ns,'text');t.setAttribute('x','75');t.setAttribute('y',String(y));t.setAttribute('text-anchor','middle');t.setAttribute('fill','currentColor');t.setAttribute('font-size',String(size));t.textContent=value;svg.append(t);}
    const legend=element('div','analyticsLegend');for(const p of valid){const l=element('div','reportLine'),name=element('span','',p.label),dot=element('i','');dot.style.background=p.color;name.prepend(dot);l.append(name,element('b','',(100*p.n/total).toFixed(1)+'%'));legend.append(l);}wrap.append(svg,legend);addChart(wrap,{label,type:'doughnut',data:{labels:valid.map(p=>p.label),datasets:[{data:valid.map(p=>p.n),backgroundColor:valid.map(p=>p.color),borderWidth:0}]},options:{cutout:'65%'}});return wrap;
  }
  function reportPanel(body,r,comparison,member,scope){
    const controls=element('div','roomNav reportControls'),period=element('select',''),other=element('select','');
    for(const [v,label] of [['month','This month'],['week','This week'],['day','Last 24 hours'],['7d','Last 7 days'],['30d','Last 30 days'],['1y','Last year'],['life','Lifetime recorded']])period.add(new Option(label,v));
    period.value=armouryQuery.reportPeriod||'month';other.add(new Option('Compare with…',''));for(const m of sharedMembers.filter(m=>String(m.id)!==String(activityId)).sort((a,b)=>a.name.localeCompare(b.name)))other.add(new Option(m.name,String(m.id)));other.value=String(armouryQuery.compareId||'');
    period.onchange=other.onchange=()=>{armouryQuery={...armouryQuery,reportPeriod:period.value,compareId:other.value};void loadActivity();};controls.append(period,other);body.append(controls);
    if(activityLoading){body.append(element('p','','Loading reports…'));return;}if(!r){body.append(element('p','emptyState','No report received. Update the relay backend.'));return;}
    const destination=body;body=element('div','');
    const v=r.values||{},fmt=(n,unit='')=>Number.isFinite(n)?(unit==='$'?(n<0?'−$':'$')+compactStat(Math.abs(n)):compactStat(n)+unit):'—';
    const section=(name,rows)=>{const card=element('section','progressReport analyticsCard'),tiles=element('div','statTiles');const themes={'Gym progression':['🏋','#dfa84f'],'Combat':['⚔','#df7777'],'Energy expenditure':['⚡','#dfa84f'],'Drugs & boosters':['💊','#89c987'],'Travel & racing':['✈','#6bbfce'],'Medical & awards':['✚','#89c987'],'Net worth':['$','#89c987'],'Racing performance':['🏁','#6bbfce'],'Rehab':['✚','#df7777']};const theme=themes[name]||['','#93b5c1'];card.dataset.reportSection=name;card.style.setProperty('--report-accent',theme[1]);card.append(element('h4','',theme[0]+' '+name));for(const [label,n,unit] of rows)tiles.append(statTile(label,fmt(n,unit)));card.append(tiles);body.append(card);return card;};
    const keys=['strength','defense','speed','dexterity'],sum=x=>keys.every(k=>Number.isFinite(x?.[k]))?keys.reduce((a,k)=>a+x[k],0):null;
    const gain=sum(v),gym=section('Gym progression',[['Total gains',gain],['Gym energy',v.gymenergy,' E'],['Stats gained / E',Number.isFinite(gain)&&v.gymenergy>0?gain/v.gymenergy:null]]);
    const dates=keys.map(k=>r.coverage?.[k]).filter(Boolean),from=dates.length===4?Math.max(...dates.map(d=>d.from)):null,to=dates.length===4?Math.min(...dates.map(d=>d.to)):null;
    if(from!==null&&to>from&&dates.every(d=>d.from===from&&d.to===to)){const days=(to-from)/86400000;gym.append(statTile('Recorded gains / day',fmt(gain===null?null:gain/days)));}
    const dist=element('div','progressDistribution');for(const [i,k] of keys.entries()){const n=v[k];if(n>0){const p=element('span','');p.style.background=['#df9e43','#ce6767','#69aeb5','#76b96d'][i];p.style.flex=String(n);p.title=k+': '+n;dist.append(p);}}gym.append(dist);const parts=keys.map((k,i)=>({label:k,n:v[k],color:['#df9e43','#ce6767','#69aeb5','#76b96d'][i]})).filter(x=>x.n>0);if(parts.length)gym.append(reportDonut(parts,'Stat gains'));
    for(const [i,k] of keys.entries()){const line=element('div','reportLine');line.append(element('span','',['Strength','Defence','Speed','Dexterity'][i]),element('b',v[k]<0?'negative':'positive',fmt(v[k])));gym.append(line);}
    const combat=section('Combat',[['Outgoing attacks',r.attacks],['Respect',r.respect],['Respect / attack',r.attacks>0?r.respect/r.attacks:null],['Damage',v.damage],['Money mugged',v.moneyMugged,'$']]);
    for(const [k,n] of Object.entries(r.outcomes||{}).sort((a,b)=>b[1]-a[1])){const line=element('div','reportLine');line.append(element('span','',k),element('b','',String(n)));combat.append(line);}
    const expenditure=section('Energy expenditure',[['Recorded gym energy',v.gymenergy,' E'],['Attack energy (nominal)',Number.isFinite(r.attacks)?r.attacks*25:null,' E']]);expenditure.append(element('small','panelNote','Nominal attacks ×25 is not measured expenditure; refunds, assists and other exceptions may change it. Total energy balance is not available.'));
    section('Drugs & boosters',[['Xanax taken',v.xanaxTaken],['Faction Xanax used / withdrawn',r.armouryXanax],['Overdoses',v.overdoses],['Energy refills',v.energyRefills],['Boosters used',v.boosters]]);
    section('Travel & racing',[['Trips',v.travelTrips],['Recorded travel time counter gain',v.travelTime],['Items bought abroad',v.itemsImported]]);
    const racing=section('Racing performance',[['Race points earned',v.racePoints],['Race wins',v.raceWins],['Days raced',r.raceDays],['Skill gained',v.raceSkill]]);
    for(const t of r.tracks||[]){const c=element('div','analyticsTrack');c.append(element('h4','',t.name),element('p','',t.races+' finished races · '+(t.knownSkill?t.skillGain.toFixed(4)+' skill gained':'Skill gain —')));if(t.knownPositions){const podium=element('div','statTiles');for(const [i,label] of ['🥇 First','🥈 Second','🥉 Third'].entries())podium.append(statTile(label,String(t.podiums[i])));c.append(podium,element('small','panelNote',t.knownPositions+'/'+t.races+' results recorded'));}racing.append(c);}
    section('Rehab',[['Rehab sessions',v.rehabs],['Rehab spending',v.rehabCost,'$'],['Cannabis taken',v.cannabisTaken]]);
    if(Object.keys(r.outcomes||{}).length)combat.append(reportDonut(Object.entries(r.outcomes).map(([label,n],i)=>({label,n,color:['#75be85','#d6a752','#6bbfce','#d57575','#a5a0cf','#8d9da5'][i%6]})),'Attacks'));
    section('Medical & awards',[['Revives',v.revives],['Revive skill gain',v.reviveSkill],['Medical items',v.medicalItems],['Blood withdrawn',v.bloodWithdrawn]]);
    section('Awards',[['Awards',v.awards],['Honours',v.honors]]);
    const wealth=section('Net worth',[['Net change',v.networth,'$'],['Latest recorded',r.coverage?.networth?.latest,'$']]);
    const cleanSeries=rows=>(rows||[]).filter(p=>Number.isFinite(p.value)&&Number.isFinite(p.at)).sort((a,b)=>a.at-b.at);
    const series=[{name:member?.name||'Selected member',color:'#80c98b',points:cleanSeries(r.series)}];if(comparison?.report)series.push({name:comparison.name,color:'#69aeb5',points:cleanSeries(comparison.report.series)});
    const all=series.flatMap(x=>x.points);
    if(all.length){const wrap=element('div','wealthGraph'),ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 300 110');svg.setAttribute('class','wealthTrend');const min=Math.min(...all.map(p=>p.value)),max=Math.max(...all.map(p=>p.value)),first=Math.min(...all.map(p=>p.at)),last=Math.max(...all.map(p=>p.at));const x=p=>8+284*(p.at-first)/Math.max(1,last-first),y=p=>max===min?55:100-90*(p.value-min)/(max-min);
      for(const row of series){if(!row.points.length)continue;const line=document.createElementNS(ns,'polyline');line.setAttribute('points',row.points.map(p=>x(p)+','+y(p)).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke',row.color);line.setAttribute('stroke-width','2');svg.append(line);for(const p of row.points){const dot=document.createElementNS(ns,'circle');dot.setAttribute('cx',x(p));dot.setAttribute('cy',y(p));dot.setAttribute('r','2');dot.setAttribute('fill',row.color);const title=document.createElementNS(ns,'title');title.textContent=row.name+' · '+new Date(p.at).toISOString().slice(0,10)+' · $'+p.value.toLocaleString('en-GB');dot.append(title);svg.append(dot);}}
      wrap.append(svg);for(const row of series){const legend=element('div','reportLine');legend.append(element('span','',row.name),element('b','',row.points.length?fmt(row.points.at(-1).value,'$'):'No recorded readings'));legend.lastChild.style.color=row.color;wrap.append(legend);}
      addChart(wrap,{label:'Net worth comparison',type:'line',data:{datasets:series.filter(row=>row.points.length).map(row=>({label:row.name,data:row.points.map(p=>({x:p.at,y:p.value})),borderColor:row.color,backgroundColor:row.color,pointRadius:3,tension:0,fill:false}))},options:{scales:{x:{type:'linear',ticks:{color:'#a9bbc5',maxTicksLimit:4,callback:n=>new Date(n).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'})},grid:{color:'#ffffff10'}},y:{ticks:{color:'#a9bbc5',callback:n=>fmt(n,'$')},grid:{color:'#ffffff10'}}}}});wealth.append(wrap,element('small','panelNote','Daily recorded net worth · '+fmt(min,'$')+' – '+fmt(max,'$')));}
    else wealth.append(element('p','emptyState','No recorded net worth readings for this period.'));
    const details=r.details||{};const detail=(name,rows,heading,fields)=>{if(!rows?.length)return;const card=section(name,[]);for(const x of rows){const block=element('div','analyticsTrack');block.append(element('h4','',String(x[heading]||'Unknown')));const tiles=element('div','statTiles');for(const [k,label,unit] of fields)tiles.append(statTile(label,fmt(x[k],unit)));block.append(tiles);card.append(block);}};
    detail('Organised crime outcomes',details.oc,'name',[['count','Participations'],['success','Successful'],['failed','Unsuccessful'],['unknown','Unknown outcomes'],['payout','Payout','$']]);detail('Travel destinations',details.destinations,'destination',[['events','Travel events'],['duration','Recorded duration',' s']]);detail('Imports by destination',details.imports,'destination',[['quantity','Items purchased'],['cost','Recorded cost','$']]);detail('Drug outcomes & streaks',details.drugs,'drug',[['uses','Uses'],['overdoses','Overdoses'],['currentStreak','Current recorded streak'],['longestStreak','Longest recorded streak']]);detail('Measured energy events',details.energy,'category',[['spent','Spent',' E'],['gained','Gained',' E'],['lost','Lost',' E']]);detail('Racing personal bests',details.best,'track',[['best','Best lap (API units)']]);
    const scopes={Gym:['Gym progression'],Attacking:['Combat'],Racing:['Racing performance','Racing personal bests'],Networth:['Net worth'],Medical:['Medical & awards'],Armoury:['Drugs & boosters'],Drugs:['Drugs & boosters','Rehab','Drug outcomes & streaks'],Travel:['Travel & racing','Travel destinations','Imports by destination'],Energy:['Energy expenditure','Measured energy events'],Crimes:['Organised crime outcomes'],Awards:['Awards']};
    const comparisonLabels={Gym:['Gym gains','Gym energy'],Attacking:['Attacks','Respect','Damage'],Drugs:['Xanax taken'],Armoury:['Xanax taken'],Networth:['Net worth gains'],Medical:['Revives'],Energy:['Gym energy','Active minutes'],Racing:['Races','Racing skill gains'],Travel:['Trips'],Awards:['Awards','Honours'],Crimes:[]};
    if(comparison?.report){const b=comparison.report,w=b.values||{},card=element('section','progressReport');card.append(element('h4','','Compare progression'),element('p','', (member?.name||'Selected member')+' vs '+comparison.name));for(const [label,a,c,unit] of [['Gym gains',gain,sum(w)],['Gym energy',v.gymenergy,w.gymenergy,' E'],['Attacks',r.attacks,b.attacks],['Respect',r.respect,b.respect],['Damage',v.damage,w.damage],['Xanax taken',v.xanaxTaken,w.xanaxTaken],['Net worth gains',v.networth,w.networth,'$'],['Revives',v.revives,w.revives],['Active minutes',r.active,b.active],['Races',r.races,b.races],['Racing skill gains',v.raceSkill,w.raceSkill],['Trips',v.travelTrips,w.travelTrips],['Awards',v.awards,w.awards],['Honours',v.honors,w.honors]]){if(scope&&!comparisonLabels[scope]?.includes(label))continue;const row=element('div','compareMetric'),line=element('div','reportLine');line.append(element('b','positive',fmt(a,unit)),element('span','',label),element('b','compareOther',fmt(c,unit)));row.append(line);if(Number.isFinite(a)&&Number.isFinite(c)&&a>=0&&c>=0&&Math.max(a,c)>0){const bars=element('div','compareBars');for(const [n,color] of [[a,'#80c98b'],[c,'#69aeb5']]){const track=element('div','rankingTrack'),fill=element('div','rankingFill');fill.style.width=(100*n/Math.max(a,c))+'%';fill.style.background=color;track.append(fill);bars.append(track);}row.append(bars);}card.append(row);}if(card.querySelector('.compareMetric'))destination.append(card);}
    const matching=[...body.children].filter(c=>!scope||scopes[scope]?.includes(c.dataset.reportSection));for(const c of matching)destination.append(c);if(!matching.length)destination.append(element('p','emptyState','No detailed records for this period.'));body=destination;
    body.append(element('small','panelNote','Recorded coverage varies by member and metric. Missing values are shown as —. Counters are changes between available samples; event totals are observed history, not guaranteed complete.'));
  }
  function gymReport(body,d){
    const keys=['strength','defense','speed','dexterity'],labels=['Strength','Defence','Speed','Dexterity'],colors=['#df9e43','#ce6767','#69aeb5','#76b96d'];if(!keys.every(k=>Number.isFinite(d.delta?.[k])))return;
    const gains=keys.map(k=>d.delta[k]),total=gains.reduce((a,b)=>a+b,0),positive=gains.reduce((a,b)=>a+Math.max(0,b),0),energy=d.delta?.gymenergy;
    const card=element('section','progressReport');card.append(element('h4','','Training breakdown'));
    if(positive>0){const bar=element('div','progressDistribution');gains.forEach((n,i)=>{if(n>0){const part=element('span','');part.style.background=colors[i];part.style.flex=String(n);part.title=labels[i]+': '+n.toLocaleString();bar.append(part);}});card.append(bar);}
    keys.forEach((k,i)=>{const line=element('div','progressLine'),name=element('span','',labels[i]),dot=element('i','');dot.style.background=colors[i];name.prepend(dot);line.append(name,element('b',gains[i]<0?'negative':'positive',(gains[i]>=0?'+':'')+compactStat(gains[i])),element('small','',positive>0&&gains[i]>0?(100*gains[i]/positive).toFixed(1)+'%':'—'));card.append(line);});
    if(Number.isFinite(energy)&&energy>0){const tiles=element('div','statTiles');tiles.append(statTile('Stats gained / E',(total/energy).toLocaleString('en-GB',{maximumFractionDigits:2})),statTile('Recorded gym energy',compactStat(energy)+' E'));card.append(tiles);}
    card.append(element('small','panelNote','Share of positive recorded stat gains, not energy allocation.'));body.append(card);
  }
  function gymPanel(body,d,week){periodNav(body,week);if(!d?.base){body.append(element('p','emptyState','No gym readings for this week.'));return;}const keys=['strength','defense','speed','dexterity'],complete=keys.every(k=>Number.isFinite(d.base[k])&&Number.isFinite(d.delta?.[k]));const total=complete?keys.reduce((n,k)=>n+d.base[k],0):null,gain=complete?keys.reduce((n,k)=>n+d.delta[k],0):null;const latest=keys.every(k=>Number.isFinite(d.latest?.[k]))?keys.reduce((n,k)=>n+d.latest[k],0):null;const summary=element('div','statTiles');const current=statTile('Latest total stats',compactStat(latest));current.style.gridColumn='1 / -1';current.title=latest==null?'No complete reading':latest.toLocaleString('en-GB',{maximumFractionDigits:2});summary.append(current,statTile('Starting total stats',compactStat(total)),statTile('Total gains',gain==null?'—':(gain>=0?'+':'')+compactStat(gain),gain<0?'negative':'positive'));body.append(summary);for(const [k,label] of [['strength','Strength'],['defense','Defence'],['speed','Speed'],['dexterity','Dexterity']]){const row=element('div','gymStat'),left=element('div','gymName');left.append(element('b','',label),element('small','','Starting: '+(Number.isFinite(d.base[k])?d.base[k].toLocaleString('en-GB',{maximumFractionDigits:0}):'—')));left.append(element('small','','Latest: '+(Number.isFinite(d.latest?.[k])?d.latest[k].toLocaleString('en-GB',{maximumFractionDigits:0}):'—')));const g=d.delta?.[k];row.append(left,element('strong',g<0?'negative':'positive',Number.isFinite(g)?(g>=0?'+':'')+compactStat(g):'—'));body.append(row);}const foot=element('div','gymFoot');foot.append(element('span','','Gym energy expenditure'),element('b','',Number.isFinite(d.delta?.gymenergy)?d.delta.gymenergy.toLocaleString('en-GB')+' E':'—'));body.append(foot);gymReport(body,d);if(d.since)body.append(element('small','panelNote','Baseline '+new Date(d.since).toISOString().slice(0,16).replace('T',' ')+' TCT · Stat changes may include non-gym gains.'));}
  function armouryPanel(body,d){const t=d?.xanaxTotals||{},summary=element('div','statTiles');summary.append(statTile('Xanax used / withdrawn',String(t.quantity??0),'gold'),statTile('Recorded events',String(t.events??0)));if(d?.xanax)body.append(summary);const controls=element('div','roomNav activityNav armouryTabs');for(const [kind,label] of [['donated','Deposited'],['used','Used'],['xanax','Xanax']]){const selected=kind==='xanax'?d?.xanax:!d?.xanax&&d?.kind===kind;const b=element('button',selected?'selected':'',label);b.onclick=()=>{armouryQuery={...armouryQuery,kind:kind==='xanax'?'used':kind,xanax:kind==='xanax',page:1};loadActivity();};controls.append(b);}body.append(controls);body.append(element('small','panelNote','Lifetime recorded history · '+(d?.count??0)+' matching records'));if(d?.xanax&&t.unknown)body.append(element('small','panelNote',t.unknown+' Xanax events have unknown quantity.'));for(const r of d?.rows||[]){const row=element('div','armouryCard'),symbol=element('span','itemSymbol',r.xanax?'X':'▦'),content=element('div','armouryText');content.append(element('b','',r.item||(r.xanax?'Xanax':r.text)),element('small','',([r.action?r.action[0].toUpperCase()+r.action.slice(1):'',new Date(r.at).toISOString().slice(0,16).replace('T',' ')+' TCT'].filter(Boolean).join(' · '))));content.title=r.text||'';row.append(symbol,content);if(r.quantity!=null)row.append(element('strong',r.kind==='donated'?'positive':'gold',(r.kind==='donated'?'+':'−')+r.quantity));body.append(row);}if(!d?.rows?.length)body.append(element('p','emptyState','No recorded armoury activity.'));const pager=element('div','periodNav'),prev=element('button','','Previous'),next=element('button','','Next');prev.disabled=(d?.page||1)<=1;next.disabled=(d?.page||1)>=(d?.pages||1);prev.onclick=()=>{armouryQuery={...armouryQuery,page:d.page-1};loadActivity();};next.onclick=()=>{armouryQuery={...armouryQuery,page:d.page+1};loadActivity();};pager.append(prev,element('small','','Page '+(d?.page||1)+' / '+(d?.pages||1)),next);body.append(pager);}
  function renderLeaderboard(){const heading=element('div','activityHeading');const close=element('button','','Close');close.onclick=()=>{activityDialog.hidden=true;destroyCharts();lastAnimatedView='';activityRequest++;leaderboardMode=false;};heading.append(element('b','','Faction leaderboard'),close);const controls=element('div','roomNav leaderboardControls');const metric=element('select',''),period=element('select','');for(const [v,label] of [['strength','Strength gains'],['defense','Defence gains'],['speed','Speed gains'],['dexterity','Dexterity gains'],['attacks','Outgoing attacks'],['respect','Respect earned'],['xanax','Xanax used/withdrawn'],['raceSkillCurrent','Racing skill'],['raceSkill','Racing skill gains'],['networthCurrent','Net worth'],['networthGain','Net worth gains'],['races','Completed races'],['activity','Relay active minutes'],['damage','Damage'],['boosters','Boosters used'],['awards','Awards earned (merits)'],['honors','Honours collected'],['meritsBought','Merits purchased'],['revives','Revives performed (gains)'],['totalRevives','Total revives'],['totalAwards','Total awards'],['totalHonors','Total honours'],['totalMeritsBought','Total merits purchased'],['reviveSkill','Revive skill'],['reviveSkillGain','Revive skill gains'],['medicalItems','Medical items used'],['bloodWithdrawn','Blood withdrawn']])metric.add(new Option(label,v));for(const [v,label] of [['month','This month'],['week','This week'],['day','Last 24 hours'],['weekend','Weekend (TCT)'],['7d','Last 7 days'],['30d','Last 30 days'],['1y','Last year'],['life','Lifetime recorded']])period.add(new Option(label,v));metric.value=leaderboardQuery.metric;period.value=leaderboardQuery.period;const absolute=v=>['raceSkillCurrent','networthCurrent','reviveSkill','totalRevives','totalAwards','totalHonors','totalMeritsBought'].includes(v);if(absolute(metric.value)){period.value='life';period.disabled=true;}metric.onchange=period.onchange=()=>{leaderboardQuery={metric:metric.value,period:absolute(metric.value)?'life':period.value};loadActivity();};controls.append(metric,period);const body=element('div','activityBody');if(activityLoading)body.append(element('p','','Loading rankings…'));else if(!leaderboardData?.rows?.length)body.append(element('p','','No qualifying scores recorded for this metric and period.'));else for(const r of leaderboardData.rows){const line=element('button','leaderboardRow');const rank=element('strong','rankNumber rank'+r.rank,'#'+r.rank),detail=element('div','rankDetail'),top=element('div','rankingRow');top.append(element('b','',r.name),element('span','',(leaderboardQuery.metric.startsWith('networth')?(r.value<0?'−$':'$')+Math.abs(r.value).toLocaleString('en-GB',{maximumFractionDigits:0}):r.value.toLocaleString('en-GB',{maximumFractionDigits:2}))));const bar=element('div','rankingTrack'),fill=element('div','rankingFill');fill.style.width=Math.max(0,Math.min(100,100*r.value/Math.max(1,leaderboardData.rows[0].value)))+'%';bar.append(fill);detail.append(top,bar);line.append(rank,detail);line.onclick=()=>openActivity(r.id,r.name);body.append(line);}body.append(element('small','','Based on recorded data; historical coverage may vary.'));updateMemberDialog(heading,controls,body,'leaderboard');}
  function cooldownIcon(until,symbol,label){const n=liveMetric('cooldown',until,symbol+' ');n.title=label+' cooldown';return n;}
  const expandedTags=new Set();
  function tagDescription(tag){const match=String(tag).match(/^#(\d+)\s+(.+)$/);if(!match)return String(tag);const n=Number(match[1]),ordinal=n+({1:'st',2:'nd',3:'rd'}[n]||'th');const label=({Str:'strength gains',Def:'defence gains',Spd:'speed gains',Dex:'dexterity gains',Atk:'outgoing attacks',R:'respect earned',Respect:'respect earned',Xan:'recorded Xanax used or withdrawn',Active:'recorded relay active minutes',Dmg:'damage dealt',Boost:'boosters used','Race+':'racing skill gains',RS:'current racing skill',RaceSkill:'current racing skill',RaceGain:'racing skill gains',Races:'completed races','NW+':'net worth gains',NW:'current net worth',Merit:'awards earned (merits)',Honour:'honours collected',MeritBuy:'merits purchased',Revive:'revives performed',Revives:'revives performed',TotalRev:'total lifetime revives',TotalAwards:'total lifetime awards',TotalHonours:'total lifetime honours',TotalMeritBuy:'total lifetime merits purchased',ReviveSkill:'current revive skill',ReviveGain:'revive skill gains',RevSkill:'current revive skill','Rev+':'revive skill gains',Med:'medical items used',Blood:'blood withdrawn'})[match[2]]||match[2];return ordinal+' for '+label + (['RS','RaceSkill','NW','RevSkill','ReviveSkill','TotalRev','TotalAwards','TotalHonours','TotalMeritBuy'].includes(match[2])?' (latest recorded value).':' in '+new Date().toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'})+'.');}
  function tagGroup(metric){if(['strength','defense','speed','dexterity'].includes(metric))return 'Gym';if(['attacks','respect','damage'].includes(metric))return 'Combat';if(['xanax','boosters'].includes(metric))return 'Consumables';if(['raceSkill','raceSkillCurrent','races'].includes(metric))return 'Racing';if(['networthCurrent','networthGain'].includes(metric))return 'Wealth';if(['revives','totalRevives','reviveSkill','reviveSkillGain','medicalItems','bloodWithdrawn'].includes(metric))return 'Medical';if(['awards','honors','meritsBought','totalAwards','totalHonors','totalMeritsBought'].includes(metric))return 'Achievements';return 'Activity and other';}
  function overviewTagsPanel(id){
    const tags=[...(rankBadges[id]||[])].sort((a,b)=>parseInt(a.slice(1))-parseInt(b.slice(1))),wrap=element('section','hudCabinet'),head=element('div','hudCabinetHead'),history=element('button','','Medal history');history.onclick=()=>{activityTab='Tag history';armouryQuery={...armouryQuery,tagHistory:true,tagSearch:'',tagPage:1};loadActivity();};head.append(element('b','','Medal cabinet · '+tags.length),history);wrap.append(head);
    for(const rank of [1,2,3]){const group=tags.filter(t=>parseInt(t.slice(1))===rank);if(!group.length)continue;const section=element('section','hudMedalGroup'),items=element('div','hudMedalItems');section.append(element('small','hudRank'+rank,['','Gold','Silver','Bronze'][rank]+' · '+group.length));for(const tag of group){const d=rankBadgeDetails[id]?.[tag],absolute=['raceSkillCurrent','networthCurrent','reviveSkill','totalRevives','totalAwards','totalHonors','totalMeritsBought'].includes(d?.metric),b=element('button','hudMedalDetail'),label=tagDescription(tag),txt=element('div','hudMedalText');txt.append(element('b','',label.replace(/^\d+(?:st|nd|rd|th) for /,'').replace(/ in .+\.$| \(latest recorded value\)\.$/,'')),element('small','',rank+['','st','nd','rd'][rank]+' · '+(absolute?'Lifetime':new Date().toLocaleDateString('en-GB',{month:'short',year:'numeric',timeZone:'UTC'}))));if(Number.isFinite(d?.value)){const currency=String(d.metric||'').startsWith('networth')?'$':'';txt.append(element('small',d.value<0?'negative':'positive',Number.isFinite(d.current)?currency+compactStat(d.current)+' ('+(d.value>=0?'+':'−')+currency+compactStat(Math.abs(d.value))+')':currency+compactStat(d.value)));}b.append(element('span','hudMedalIcon',hudMedal(tag)),txt);b.disabled=!d?.metric;b.onclick=()=>openLeaderboard(d.metric,absolute?'life':'month');items.append(b);}section.append(items);wrap.append(section);}if(!tags.length)wrap.append(element('small','panelNote','No current medals'));wrap.append(resetCounter(nextMonth(),'Monthly progression reset'));return wrap;}
  let latestHudVersion='';
  async function checkHudVersion(){try{const res=await fetch('https://raw.githubusercontent.com/scottnotscott/cat-script-fr-frontend/main/war-relay.user.js',{cache:'no-store'});if(res.ok){latestHudVersion=(await res.text()).match(/@version\s+([\d.]+)/)?.[1]||'';render();}}catch{}}
  function hudPulse(state){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');svg.setAttribute('class','hudPulse '+(state||'offline'));svg.setAttribute('data-state',state||'offline');svg.setAttribute('viewBox','0 0 30 14');svg.setAttribute('aria-label',state||'offline');svg.setAttribute('role','img');path.setAttribute('d',state==='offline'?'M1 7H29':state==='idle'?'M1 7H7L10 4L13 10L16 7H29':'M1 7H6L10 5L12 12L16 1L19 7H29');svg.append(path);return svg;}
  function hudState(m,v){const state=String(v?.status||'').toLowerCase();if(m?.presence==='offline')return ['Offline','offline'];if(v?.landAt>Date.now()||/travel/.test(state))return ['In flight','flight'];if(/hospital/.test(state))return ['Hospital','hospital'];if(/abroad/.test(state))return ['Abroad','flight'];if(/jail|federal/.test(state))return [v.status,'hospital'];if(state==='okay')return ['Okay',m?.presence==='idle'?'idle':'online'];return [v?.status||'Unknown','offline'];}
  function hudMedal(tag){return ['','🥇','🥈','🥉'][Number(String(tag).match(/^#(\d+)/)?.[1])||3]||'';}
  function flightLine(v){const line=element('div','flightLine');line.append(element('span','','✈ '+String(v?.destination||'Unknown destination')));if(Number.isFinite(v?.landAt)&&v.landAt>Date.now()){line.append(element('span','',new Date(v.landAt).toISOString().slice(11,16)+' TCT'),liveMetric('cooldown',v.landAt,''));}return line;}
  function hudLocation(m,v){const out=element('div','hudLocation');if(m?.presence==='offline')out.append(liveMetric('compactAge',m.seenAt,'Last seen '));else if(v?.landAt>Date.now()&&v.destination)out.append(flightLine(v));else if(/hospital|abroad|jail/i.test(v?.status||''))out.append(element('span','',v.statusDescription||v.status));else out.append(element('span','',m?.page||'Unknown page'));return out;}
  function overviewPanel(body,m,v){
    const core=element('section','hudProfile'),hero=element('div','hudHero'),dial=element('div','hudDial'),inside=element('div','hudDialInner');dial.style.setProperty('--energy',Math.max(0,Math.min(100,(v?.energy||0)/(v?.maxEnergy||150)*100))+'%');inside.append(element('b','',String(v?.energy??'—')),element('small','','ENERGY / '+(v?.maxEnergy??'?')));dial.append(inside);
    const info=element('div','hudHeroInfo'),[label,tone]=hudState(m,v),state=element('div','hudState '+tone);state.append(hudPulse(m?.presence),element('span','',label));info.append(state,element('b','hudHeroHits',metricHits(v)+' hits'),element('small','','Available energy equivalents'),hudLocation(m,v));hero.append(dial,info);const health=hpBar('♥',v?.life,v?.maxLife,true,!!v?.at&&Date.now()-v.at>90000);health.classList.add('hudHP');core.append(hero,health);
    const cds=element('div','hudProfileCD');for(const [name,value] of [['🍻 Booster',v?.boosterUntil],['💉 Medical',v?.medicalUntil],['💊 Drug',v?.drugUntil]]){const tile=element(name.includes('Booster')?'button':'div','hudFact');tile.append(element('small','',name),liveMetric('cooldown',value,''));if(name.includes('Booster'))tile.onclick=()=>{activityTab='Boosters';armouryQuery={...armouryQuery,boosterHistory:true,boosterPage:1};loadActivity();};cds.append(tile);}core.append(cds);
    const facts=element('div','hudFacts'),minutes=m?.relayMinutes,rank=Number.isFinite(minutes)&&minutes>0?1+sharedMembers.filter(x=>Number.isFinite(x.relayMinutes)&&x.relayMinutes>minutes).length:null;
    const values=[['Relay heartbeat',liveMetric('compactAge',m?.seenAt,'')],['Torn activity',liveMetric('compactAge',m?.tornLastAt,'')],['Total relay time',(Number.isFinite(minutes)?minutes.toLocaleString('en-GB')+' min':'—')+(rank?' · #'+rank:'')],['Client',(m?.platform==='PDA'?'Torn PDA · Mobile':m?.platform==='PC'?'Browser · PC assumed':'Unknown')+(me?.leader&&m?.version?' · v'+m.version:'')],...(viewedBalance?[['Faction balance',balanceText(viewedBalance).replace('Faction balance ','')]]:[]),['Level',m?.level??'—']];
    for(const [label,value] of values){const item=element(label==='Total relay time'?'button':'div','hudFact');item.append(element('small','',label),typeof value==='object'?value:element('b','',String(value)));if(label==='Total relay time')item.onclick=()=>openLeaderboard('activity','life');facts.append(item);}core.append(facts,overviewTagsPanel(m?.id));body.append(core);
    if(m?.name===me?.name){const form=element('form','sayForm'),label=element('label','','Say something'),input=element('input','');input.type='text';input.maxLength=48;input.placeholder='Your faction status';input.value=pendingSay??m.say??'';label.append(input);const save=element('button','','Save'),clear=element('button','','Clear'),note=element('small','panelNote','Letters numbers and spaces only · Visible to faction members');save.type='submit';clear.type='button';const submit=value=>{pendingSay=value.slice(0,240).replace(/[^a-zA-Z0-9 ]/g,'').replace(/\\s+/g,' ').trim().slice(0,48);input.value=pendingSay;note.textContent='Saved locally · Sending on next heartbeat';reportPresence();};input.oninput=()=>{input.value=input.value.replace(/[^a-zA-Z0-9 ]/g,'');};form.onsubmit=e=>{e.preventDefault();submit(input.value);};clear.onclick=()=>submit('');form.append(label,save,clear,note);body.append(form);}}
  function wealthPanel(body,d,week){periodNav(body,week);if(!d?.base||!Number.isFinite(d.base.networth)){body.append(element('p','emptyState','No net worth readings for this week.'));return;}const gain=d.delta?.networth;const tiles=element('div','statTiles');tiles.append(statTile('Starting net worth','$'+compactStat(d.base.networth)),statTile('Net change',Number.isFinite(gain)?(gain>=0?'+$':'−$')+compactStat(Math.abs(gain)):'—',gain<0?'negative':'positive'));body.append(tiles,statTile('Latest net worth','$'+compactStat(d.latest?.networth)));if(d.since)body.append(element('small','panelNote','Baseline '+new Date(d.since).toISOString().slice(0,16).replace('T',' ')+' TCT'));}
  function statLines(body,values){for(const [k,v] of Object.entries(values||{})){const row=element('div','activityRow');row.append(element('b','',k.replace(/_/g,' ')),element('span','',typeof v==='number'?v.toLocaleString('en-GB',{maximumFractionDigits:2}):String(v)));body.append(row);}}
  const hairCacheSlot='fw.relay.combatHair';
  const combatHairPattern=/^hair-[a-z0-9_-]{1,80}-[mf]\.webp$/i;
  let combatHair={};
  async function restoreCombatHair(){
    try{const saved=JSON.parse(await readStored(hairCacheSlot)||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))combatHair=saved;}catch{}
  }
  function observedCombatHair(id){
    if(document.visibilityState!=='visible'||!document.hasFocus()||currentPage()!=='Attack')return '';
    const target=new URLSearchParams(location.search).get('user2ID');
    const self=sharedMembers.find(member=>member.name===me?.name)?.id;
    const index=String(id)===String(self)?0:String(id)===target?1:-1;
    if(index<0||!target||String(self)===target)return '';
    // Torn's two-player layout renders me first and the rival second.
    // Its single-player layout can switch subjects without changing the URL.
    const groups=document.querySelectorAll('[class*="players___"]');
    if(groups.length!==1)return '';
    const panels=Array.from(groups[0].children).filter(node=>Array.from(node.classList).some(cls=>cls.startsWith('player___')));
    if(panels.length!==2)return '';
    const models=panels[index].querySelectorAll('[class*="playerWindow___"] [id="modelLayersContainer"]');
    if(models.length!==1)return '';
    const hair=new Set();
    for(const img of models[0].querySelectorAll('img[src*="/user_model/hairstyles/"]')){
      if(!img.getClientRects().length)continue;
      const url=new URL(img.src,location.href);
      const base='/images/v2/user_model/hairstyles/';
      if(url.origin!==location.origin||!url.pathname.startsWith(base))continue;
      const file=url.pathname.slice(base.length).replace(/@[234]x\.webp$/,'.webp');
      if(combatHairPattern.test(file))hair.add(file);
    }
    return hair.size===1?[...hair][0]:'';
  }
  let hairWrite=Promise.resolve();
  function cacheCombatHair(event){
    if(!event.isTrusted||currentPage()!=='Attack'||document.visibilityState!=='visible'||!document.hasFocus())return;
    const target=new URLSearchParams(location.search).get('user2ID');
    const ownId=sharedMembers.find(member=>member.name===me?.name)?.id;
    const members=[String(ownId??''),target].filter(id=>id&&sharedMembers.some(member=>String(member.id)===id));
    let updated=false;
    for(const id of members){
      const file=observedCombatHair(id);
      if(!file||file===combatHair[id]?.file)continue;
      combatHair[id]={file,at:Date.now()};
      updated=true;
    }
    if(!updated)return;
    const latest=Object.entries(combatHair).sort(([,a],[,b])=>b.at-a.at).slice(0,100);
    combatHair=Object.fromEntries(latest);
    hairWrite=hairWrite.catch(()=>{}).then(()=>writeStored(hairCacheSlot,JSON.stringify(combatHair)));
    if(activityTab==='Loadout'&&activityDialog&&!activityDialog.hidden){
      activitySignature='';renderActivity();
    }
  }
  function equipmentCard(label,item,position=''){
    const card=element('div','loadoutSlot '+position);
    card.append(element('small','',label));
    if(!item){card.append(element('span','','Empty'));return card;}
    if(Number.isSafeInteger(item.id)&&item.id>0){
      const sprite=element('img','equipmentSprite');
      sprite.src='https://www.torn.com/images/items/'+item.id+'/large.png';
      sprite.alt='';sprite.loading='lazy';sprite.onerror=()=>sprite.remove();
      card.append(sprite);
    }
    card.append(element('strong','',item.name));
    const ratings=[['Armour',item.stats?.armor],['Accuracy',item.stats?.accuracy],['Damage',item.stats?.damage]]
      .filter(([,value])=>Number.isFinite(value)).map(([label,value])=>label+' '+value.toLocaleString('en-GB',{maximumFractionDigits:2}));
    if(ratings.length)card.append(element('span','',ratings.join(' · ')));
    if(item.coverage?.length)card.append(element('span','','Coverage · '+item.coverage.map(part=>part.name+' '+part.value.toLocaleString('en-GB',{maximumFractionDigits:2})+'%').join(', ')));
    for(const bonus of item.bonuses||[])card.append(element('span','gold',bonus.name+(bonus.value==null?'':' ('+bonus.value+')')));
    if(item.mods?.length)card.append(element('span','','Mods · '+item.mods.join(', ')));
    if(item.ammo){
      const ammo=[item.ammo.name,item.ammo.type,item.ammo.quantity==null?'':item.ammo.quantity+' rounds'].filter(Boolean);
      card.append(element('span','','Ammo · '+ammo.join(' · ')));
    }
    return card;
  }
  function racingGarage(body,garage){
    body.append(element('h4','','Enlisted cars'));
    if(!Array.isArray(garage?.cars)||!garage.cars.length){
      body.append(element('p','panelNote',garage?.cars?'No active enlisted cars.':'Awaiting an API sync for this member\u2019s cars.'));
      return;
    }
    const options=[['topSpeed','Top speed'],['acceleration','Acceleration'],['handling','Handling'],['braking','Braking'],['dirt','Dirt'],['tarmac','Tarmac'],['safety','Safety'],['won','Wins']];
    const controls=element('div','roomNav'),carClass=element('select',''),metric=element('select',''),list=element('div','loadoutGrid');
    carClass.setAttribute('aria-label','Car class');metric.setAttribute('aria-label','Sort cars by');
    carClass.add(new Option('All classes',''));
    for(const cls of [...new Set(garage.cars.map(car=>car.class).filter(Boolean))].sort())carClass.add(new Option('Class '+cls,cls));
    for(const [key,label] of options)metric.add(new Option(label,key));
    function draw(){
      list.replaceChildren();
      const cars=garage.cars.filter(car=>!carClass.value||car.class===carClass.value);
      cars.sort((a,b)=>(b[metric.value]??-1)-(a[metric.value]??-1)||a.model.localeCompare(b.model));
      for(const car of cars){
        const card=element('div','loadoutSlot');
        card.append(element('small','','Class '+(car.class||'—')),element('strong','',car.model||'Car'));
        if(car.nickname)card.append(element('span','',car.nickname));
        if(car.entered!=null||car.won!=null)card.append(element('span','',(car.won??'—')+' wins / '+(car.entered??'—')+' entries'));
        if(car.points!=null)card.append(element('span','',car.points+' upgrade points spent'));
        for(const [key,label] of options.slice(0,-1))if(car[key]!=null)card.append(element('span',metric.value===key?'gold':'',label+' '+car[key]));
        list.append(card);
      }
    }
    carClass.onchange=metric.onchange=draw;
    controls.append(carClass,metric);body.append(controls,list);
    if(garage.carsAt)body.append(element('small','panelNote','Cars checked '+metricAge(garage.carsAt)));
    draw();
  }
  function equipmentFigure(equipment,clothing=[],hair=''){
    const figure=element('div','equipmentFigure');
    figure.setAttribute('role','img');
    figure.setAttribute('aria-label','Clothing and armour preview on a standard body model');
    figure.append(element('div','equipmentHead'),element('div','equipmentBody'));
    const assetBase='/images/v2/user_model/';
    function addLayer(path,isBody=false){
      const layer=element('img','equipmentLayer'+(isBody?' equipmentBase':''));
      layer.alt='';layer.decoding='async';
      layer.onerror=()=>{
        layer.remove();
        if(isBody){figure.classList.remove('hasEquipmentBase');
          for(const overlay of figure.querySelectorAll('.equipmentLayer'))overlay.remove();
        }
      };
      if(isBody)layer.onload=()=>figure.classList.add('hasEquipmentBase');
      layer.src=assetBase+path;
      figure.append(layer);
    }
    const hasHair=typeof hair==='string'&&combatHairPattern.test(hair);
    const variant=hasHair?hair.slice(-6,-5):'m';
    addLayer('body/body-'+variant+'.webp',true);
    if(hasHair)addLayer('hairstyles/'+hair);
    const armour=[7,8,4,9,6].map(slot=>equipment.find(item=>item.slot===slot)?.id);
    const layers=new Set([...clothing.map(item=>item.id).filter(id=>!armour.includes(id)),...armour]);
    for(const id of layers){
      if(Number.isSafeInteger(id)&&id>0)addLayer('items/'+id+variant+'.webp');
    }
    return figure;
  }
  function loadoutPanel(body,snapshot){
    if(!snapshot){
      const message=activityLoading?'Loading equipment…':snapshot===null?
        'Awaiting the first equipment check with this member\u2019s Relay key.':
        'Equipment data is unavailable. Check the Relay connection and server version.';
      body.append(element('p','emptyState',message));
    }else{
      const checked=new Date(snapshot.checkedAt).toISOString().slice(0,16).replace('T',' ');
      body.append(element('p','panelNote','Last checked '+checked+' TCT'));
      if(!snapshot.equipment.length)body.append(element('p','emptyState','Torn returned no equipped combat gear.'));
      const slots=[[6,'Head'],[1,'Primary'],[4,'Body'],[2,'Secondary'],[9,'Hands'],[3,'Melee'],[7,'Legs'],[5,'Temporary'],[8,'Feet']];
      const stage=element('div','equipmentStage');
      const clothingItems=Array.isArray(snapshot.clothing)?snapshot.clothing:[];
      const memberId=String(activityId??'');
      const cachedHair=combatHair[memberId];
      stage.append(equipmentFigure(snapshot.equipment,clothingItems,cachedHair?.file));
      if(cachedHair?.at)body.append(element('small','panelNote','Combat hair seen '+metricAge(cachedHair.at)+' · This device'));
      for(const [slot,label] of slots){
        const item=snapshot.equipment.find(row=>row.slot===slot);
        stage.append(equipmentCard(label,item,'slot'+slot));
      }
      body.append(stage);
      const extra=snapshot.equipment.filter(row=>!slots.some(([slot])=>slot===row.slot));
      if(extra.length){
        const grid=element('div','loadoutGrid');
        for(const item of extra)grid.append(equipmentCard(item.type||'Other gear',item));
        body.append(grid);
      }
      if(clothingItems.length){
        const clothing=element('details','');
        const clothes=element('div','loadoutGrid clothingGrid');
        for(const item of clothingItems)clothes.append(equipmentCard(item.type||'Clothing',item));
        clothing.append(element('summary','','Clothing ('+clothingItems.length+')'),clothes);
        body.append(clothing);
      }
    }
    const refresh=element('button','','Refresh snapshot');
    refresh.disabled=activityLoading;
    refresh.onclick=()=>void loadActivity();
    body.append(refresh);
  }
  function renderActivity(){
    try{renderActivityView();}catch(err){console.error('[FW Relay] Activity render',err);activitySignature='';if(!activityDialog||activityDialog.hidden)return;const heading=element('div','activityHeading'),close=element('button','','Close');close.onclick=()=>{activityDialog.hidden=true;activityRequest++;};heading.append(element('b','','Member overview'),close);const body=element('div','activityBody'),retry=element('button','','Retry');retry.onclick=()=>{activitySignature='';renderActivity();};body.append(element('p','panelNote','Unable to render this view: '+String(err?.message||err).slice(0,160)),retry);activityDialog.replaceChildren(heading,body);}}
  function renderActivityView(){
    if(!activityDialog||activityDialog.hidden)return;
    if(activityTab==='Pages'&&!me?.leader)activityTab='Overview';
    const resource=(ops.resources||[]).find(r=>String(r.id)===String(activityId)||r.name===activityId),m=sharedMembers.find(v=>String(v.id)===String(activityId)||v.name===activityId)||(resource?{id:resource.id,name:resource.name,presence:resource.presence|| (resource.online?'online':'offline')}:undefined),v=resource||(ops.resources||[]).find(r=>m&&String(r.id)===String(m.id));
    // Only invalidate the active view when data consumed by that view changes.
    const overview=activityTab==='Overview'?[m?.page,m?.presence,m?.platform,m?.version,m?.say,m?.relayMinutes,m?.seenAt,m?.tornLastAt,sharedMembers.map(x=>[x.id,x.relayMinutes]),rankBadges[m?.id],rankBadgeDetails[m?.id],v,viewedBalance]:null;
    const tabData=activityTab==='Loadout'?memberLoadout:activityTab==='Pages'?m?.visits:activityTab==='Attacking'&&attackView!=='Summary'?[attackView,attackView==='Sent'?m?.sent:m?.received]:activityTab==='Overview'?overview:[armouryQuery,detailedActivity,activityLoading,activityTab==='Attacking'?attackView:null];
    const signature=JSON.stringify([activityId,me?.leader,modernTheme,modernLoaded,leaderboardMode,leaderboardMode?[leaderboardQuery,leaderboardData,activityLoading]:[m?.name,activityTab,tabData]]);
    const sameView=activityDialog.dataset.view===(leaderboardMode?'leaderboard':String(activityId)+':'+activityTab);if(sameView&&(signature===activitySignature||activityDialog.querySelector('.chainAlarmSettings[data-editing]')||activityDialog.querySelector('.sayForm input:focus,.activityBody input:not([type=checkbox]):focus')))return;
    if(leaderboardMode){renderLeaderboard();activitySignature=signature;return;}
    const heading=element('div','activityHeading');heading.append(element('b','',m?.name||String(activityId)));const close=element('button','','Close');close.onclick=()=>{activityDialog.hidden=true;destroyCharts();lastAnimatedView='';activityRequest++;};heading.append(close);
    const nav=element('div','roomNav activityNav');for(const tab of ['Overview','Loadout',...(me?.leader?['Pages']:[]),...activityCategories]){const btn=element('button',tab===activityTab?'selected':'',tab);btn.onclick=()=>{activityTab=tab;if(activityCategories.includes(tab)){armouryQuery.reportPeriod=armouryQuery.reportPeriod||'month';void loadActivity();}else if(tab==='Loadout')void loadActivity();else renderActivity();};themeIcon(btn,tab);nav.append(btn);}
    const body=element('div','activityBody');
    if(activityLoading&&activityCategories.includes(activityTab)){body.append(element('p','emptyState','Loading activity…'));const prior=activityDialog.querySelector('.activityBody');if(prior)body.style.minHeight=Math.min(prior.clientHeight,Math.max(120,innerHeight*.55))+'px';updateMemberDialog(heading,nav,body,String(activityId)+':'+activityTab);return;}
    if(activityTab==='Overview'){overviewPanel(body,m,v);modernToggle(body);chainAlarmSettings(body,m);}
    else if(activityTab==='Loadout'){loadoutPanel(body,memberLoadout);}
    else if(activityTab==='Attacking'){const nav=element('div','roomNav activityNav');for(const label of ['Summary','Sent','Received']){const b=element('button',attackView===label?'selected':'',label);b.onclick=()=>{attackView=label;activitySignature='';renderActivity();};nav.append(b);}body.append(nav);if(attackView==='Summary'){const d=detailedActivity?.categories?.Attacks;if(!detailedActivity?.report&&d?.totals)statLines(body,d.totals);}else{const rows=attackView==='Sent'?m?.sent:m?.received;for(const r of rows||[]){const line=element('div','historyCard');line.append(element('b','',attackSentence(r,m?.name,attackView)),element('small','',new Date(r.at).toLocaleString()));body.append(line);}if(!rows?.length)body.append(element('p','emptyState','No recorded attacks'));}}
    else if(activityTab==='Medical'){periodNav(body,detailedActivity?.week||armouryQuery.week||currentWeek());const stats=detailedActivity?.medical||{},tiles=element('div','statTiles');for(const [k,label] of [['revives','Revives performed'],['revivesReceived','Revives received'],['reviveSkill','Revive skill'],['medicalItems','Medical items used'],['bloodWithdrawn','Blood withdrawn']]){const d=stats[k],tile=statTile(label,Number.isFinite(d?.current)?compactStat(d.current):'—');if(Number.isFinite(d?.gain))tile.append(element('small',d.gain<0?'negative':'positive',(d.gain>=0?'+':'')+d.gain.toLocaleString('en-GB',{maximumFractionDigits:2})+' this week'));tiles.append(tile);}body.append(tiles);}

    else if(activityTab==='Tag history'){const back=element('button','','Back to overview');back.onclick=()=>{activityTab='Overview';renderActivity();};const form=element('form','periodNav'),search=element('input','');search.type='search';search.placeholder='Search tag or month';search.value=armouryQuery.tagSearch||'';const submit=element('button','','Search');submit.type='submit';form.append(search,submit);form.onsubmit=e=>{e.preventDefault();armouryQuery={...armouryQuery,tagSearch:search.value,tagPage:1};loadActivity();};body.append(back,form);const h=detailedActivity?.tagHistory;if(activityLoading)body.append(element('p','','Loading…'));else{for(const r of h?.rows||[]){const card=element('div','historyCard');card.append(element('b','gold',r.tag+' · '+new Date(r.month).toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'})),element('strong','positive',(r.metric.startsWith('networth')?'$':'')+r.value.toLocaleString('en-GB',{maximumFractionDigits:2})));if(r.record)card.append(element('small','gold','Personal record among archived achievements'));body.append(card);}if(!h?.rows?.length)body.append(element('p','emptyState','No matching achievements yet.'));const pager=element('div','periodNav'),prev=element('button','','Previous'),next=element('button','','Next');prev.disabled=(h?.page||1)<=1;next.disabled=(h?.page||1)>=(h?.pages||1);prev.onclick=()=>{armouryQuery.tagPage=h.page-1;loadActivity();};next.onclick=()=>{armouryQuery.tagPage=h.page+1;loadActivity();};pager.append(prev,element('small','','Page '+(h?.page||1)+' / '+(h?.pages||1)),next);body.append(pager,element('small','panelNote','Last observed monthly rankings; historical coverage begins with this update.'));}}
    else if(activityTab==='Boosters'){const back=element('button','','Back to overview');back.onclick=()=>{activityTab='Overview';renderActivity();};body.append(back);const h=detailedActivity?.boosterHistory;if(activityLoading)body.append(element('p','','Loading…'));else{body.append(element('h4','','Confirmed named armoury boosters'));for(const event of h?.named||[]){const card=element('div','historyCard');card.append(element('b','',event.item+' ×'+(event.quantity??'?')),element('small','',new Date(event.at).toISOString().slice(0,16).replace('T',' ')+' TCT · Faction armoury'));body.append(card);}if(!h?.named?.length)body.append(element('small','panelNote','No named armoury boosters recorded.'));body.append(element('h4','','API counter changes'));for(const event of h?.rows||[]){const card=element('div','historyCard');card.append(element('b','positive','+'+event.count+' boosters'),element('small','','Between '+new Date(event.from).toISOString().slice(0,16).replace('T',' ')+' and '+new Date(event.at).toISOString().slice(0,16).replace('T',' ')+' TCT'));body.append(card);}if(!h?.rows?.length)body.append(element('p','emptyState','No recorded changes yet.'));const pager=element('div','periodNav'),prev=element('button','','Previous'),next=element('button','','Next');prev.disabled=(h?.page||1)<=1;next.disabled=(h?.page||1)*20>=(h?.count||0);prev.onclick=()=>{armouryQuery.boosterPage=h.page-1;loadActivity();};next.onclick=()=>{armouryQuery.boosterPage=h.page+1;loadActivity();};pager.append(prev,element('small','','Page '+(h?.page||1)+' / '+Math.max(1,Math.ceil((h?.count||0)/20))),next);body.append(pager,element('small','panelNote','Counter changes may include the named armoury uses above; do not add the two lists together.'));}}
    else if(activityTab==='Networth'){if(activityLoading)body.append(element('p','emptyState','Loading activity…'));else wealthPanel(body,detailedActivity?.categories?.Networth,detailedActivity?.week||armouryQuery.week||Date.now());}
    else if(activityTab==='Gym'||activityTab==='Armoury'){if(activityLoading)body.append(element('p','emptyState','Loading activity…'));else if(activityTab==='Gym')gymPanel(body,detailedActivity?.categories?.Gym,detailedActivity?.week||armouryQuery.week||Date.now());else armouryPanel(body,detailedActivity?.categories?.Armoury);}
    else if(['Travel','Drugs','Energy','Crimes','Awards'].includes(activityTab)){} else if(activityCategories.includes(activityTab)){if(activityTab==='Attacks'||activityTab==='Racing')periodNav(body,detailedActivity?.week||armouryQuery.week||currentWeek());const d=detailedActivity?.categories?.[activityTab];if(activityLoading)body.append(element('p','','Loading activity…'));else if(!detailedActivity)body.append(element('p','','Activity unavailable. Check backend version or connection.'));else if(!d)body.append(element('p','','Awaiting first collection while member is connected.'));else{if(activityTab!=='Attacks'&&activityTab!=='Racing')body.append(element('small','',d.lifetime?'Lifetime recorded armoury history':'Week from '+new Date(detailedActivity.week).toISOString().slice(0,10)+' TCT'));if(activityTab==='Armoury'&&d.lifetime){const controls=element('div','roomNav activityNav');for(const [kind,label] of [['used','Used'],['donated','Deposited'],['xanax','Xanax']]){const b=element('button',(kind==='xanax'?d.xanax:!d.xanax&&d.kind===kind)?'selected':'',label);b.onclick=()=>{armouryQuery={...armouryQuery,kind:kind==='xanax'?'used':kind,xanax:kind==='xanax',page:1};loadActivity();};controls.append(b);}body.append(controls);const t=d.xanaxTotals||{};body.append(element('p','','Xanax used/withdrawn: '+(t.events??0)+' recorded events · '+(t.quantity??0)+' known units'+(t.unknown?' · '+t.unknown+' events with unknown quantity':'')));body.append(element('small','',d.count+' matching records'));}if(d.at)body.append(element('p','','Updated '+metricAge(d.at)));if(d.error&&activityTab!=='Armoury')body.append(element('p','',d.error));if(d.since)body.append(element('small','','Baseline: '+new Date(d.since).toISOString().slice(0,16).replace('T',' ')+' TCT'));if(activityTab==='Gym'&&d.base){const prev=element('button','','Previous week'),next=element('button','','Next week');prev.onclick=()=>{armouryQuery={...armouryQuery,week:detailedActivity.week-604800000};loadActivity();};next.disabled=detailedActivity.week+604800000>Date.now();next.onclick=()=>{armouryQuery={...armouryQuery,week:detailedActivity.week+604800000};loadActivity();};body.append(prev,next);const stats=['strength','defense','speed','dexterity'];const total=stats.reduce((n,k)=>n+(d.base[k]||0),0),gain=stats.reduce((n,k)=>n+(d.delta?.[k]||0),0);statLines(body,{'Total at baseline':total,'Total gain':gain});for(const k of stats){if(d.base[k]==null)continue;const line=element('div','rankingRow');line.append(element('b','',k+' '+d.base[k].toLocaleString('en-GB')),element('span','gain',(d.delta?.[k]>=0?'+':'')+(d.delta?.[k]??0).toLocaleString('en-GB',{maximumFractionDigits:2})));body.append(line);}if(d.delta?.gymenergy!=null)statLines(body,{'Gym energy':d.delta.gymenergy});}else if(d.delta)statLines(body,d.delta);if(activityTab==='Racing'&&d.raceSkill!=null)statLines(body,{'Racing skill':d.raceSkill});if(d.totals){const tiles=element('div','statTiles');for(const [k,n] of Object.entries(d.totals))tiles.append(statTile(k==='attacks'?'Outgoing attacks':k==='respect'?'Respect earned':k==='wins'?'Victories':k,compactStat(n)));body.append(tiles);}if(d.partial)body.append(element('small','','Observed API history only; coverage may be incomplete. Damage unavailable.'));if(activityTab==='Gym')body.append(element('small','','Battle stat changes include non-gym gains. Gym energy only when contributor data is available.'));for(const r of d.rows||[]){const line=element('div','historyCard');line.append(element('b','',r.text||r.track||'Race'),element('small','',[r.position!=null?'Position '+r.position:r.status,r.at?new Date(r.at<1e12?r.at*1000:r.at).toISOString().slice(0,16).replace('T',' ')+' TCT':''].filter(Boolean).join(' · ')));body.append(line);}if(!d.rows?.length&&!d.delta&&!d.totals&&!d.error)body.append(element('p','','No records returned'));if(activityTab==='Armoury'&&d.lifetime){const pager=element('div','roomNav');const prev=element('button','','Previous'),next=element('button','','Next');prev.disabled=d.page<=1;next.disabled=d.page>=d.pages;prev.onclick=()=>{armouryQuery={...armouryQuery,page:d.page-1};loadActivity();};next.onclick=()=>{armouryQuery={...armouryQuery,page:d.page+1};loadActivity();};pager.append(prev,element('span','','Page '+d.page+' / '+d.pages),next);body.append(pager);}}}
    else{const rows=activityTab==='Pages'?m?.visits:activityTab==='Sent'?m?.sent:m?.received;for(const r of rows||[]){const line=element('div','historyCard');line.append(element('b','',activityTab==='Pages'?r.page:attackSentence(r,m?.name,activityTab)),element('small','',new Date(r.at).toLocaleString()));body.append(line);}if(!rows?.length)body.append(element('p','','No recorded activity'));}
    if(activityTab==='Racing'&&!activityLoading){const garage=element('section','');racingGarage(garage,detailedActivity?.garage);body.prepend(garage);}
    if(activityCategories.includes(activityTab)&&(activityTab!=='Attacking'||attackView==='Summary')){if(['Gym','Racing','Medical','Networth','Armoury'].includes(activityTab))body.append(element('h4','','Period analytics'));reportPanel(body,detailedActivity?.report,detailedActivity?.comparison,m,activityTab);}
    if(activityCategories.includes(activityTab)){const refresh=element('button','','Refresh displayed data');refresh.onclick=()=>loadActivity();body.append(refresh);}
    updateMemberDialog(heading,nav,body,String(activityId)+':'+activityTab);activitySignature=signature;
  }

  function balanceText(balance){
    const money=(balance.money<0?'−':'')+'$'+Math.abs(balance.money).toLocaleString('en-GB');
    return 'Faction balance '+money+' · '+balance.points.toLocaleString('en-GB')+' pts';
  }
  function render() {
    if (!title || !flowRoot) return;
    if(connectionNote){connectionNote.textContent=status;connectionNote.hidden=signedIn&&status==='Connected';}
    if(loginForm)loginForm.hidden=signedIn||!!key;
    titleLabel.textContent='Feudal World · '+(me?me.name+' · '+me.role:status);
    const pulse=title.querySelector('.hudPulse');if(pulse&&pulse.getAttribute('data-state')!==(signedIn&&status==='Connected'?'online':'offline'))pulse.replaceWith(hudPulse(signedIn&&status==='Connected'?'online':'offline'));
    const version=title.querySelector('.hudVersion');if(version){version.classList.toggle('hudOld',!!latestHudVersion&&latestHudVersion!=='0.9.84');version.classList.toggle('hudCurrent',latestHudVersion==='0.9.84');}
    balanceLabel.hidden=!me||!ownBalance;
    balanceLabel.textContent=ownBalance?balanceText(ownBalance).replace('Faction balance ',''):'';
    title.title=status+' · v0.9.84';
    const signature=JSON.stringify(order || null);
    if (signature!==lastOrder) {
      lastOrder=signature;
      owner.hidden=!order||(!order.allPages&&location.pathname!=='/factions.php'&&order.allPages===false);
      dismissFlash();
      if (order) {
        const command=element('b','command',order.text);
        const who=element('div','issued','Issued by '+order.by+' · ');
        who.append(clock(order.at));
        owner.replaceChildren(element('small','','ACTIVE WAR ORDER'),command,who);owner.className='banner severity-'+(order.severity||'neutral')+(order.pulse?' orderPulse':'');
        if (false) {
          flash.replaceChildren(element('small','','NEW WAR ORDER'),command.cloneNode(true),element('span','',order.by));
          showFlash();
        }
      } else owner.replaceChildren();
    }
    renderOps();
    if (!panel.open){renderActivity();return;}
    leaders.hidden=!(me?.canOrder??me?.leader) || (roomTabs && roomTabs.querySelector('.selected')?.dataset.tab!=='Orders');
    renderActivity();
    const desktop=!pdaAvailable()&&(presence.clientWidth||roomHost.clientWidth)>=650;
    const rosterKey=JSON.stringify([desktop,onlineSort,rosterFilters.online,rankBadges,sharedMembers.map(m=>[m.id,m.name,m.presence,m.page,m.presence==='offline'?m.seenAt:null,m.level,m.relayMinutes,m.say]),online,(ops.resources||[]).map(m=>[m.id,m.energy,m.medicalUntil,m.boosterUntil,m.drugUntil,m.life,m.maxLife,m.status,m.statusDescription,m.online,m.destination,m.landAt,m.at,!!m.at&&Date.now()-m.at>90000])]);
    if(rosterKey!==lastRoster&&!presence.querySelector('.rosterSettings')){
      try{
      const members=(()=>{const resources=Array.isArray(ops.resources)?ops.resources:[],connectedNames=new Set((Array.isArray(online)?online:[]).map(x=>typeof x==='string'?x:x?.name).filter(Boolean)),roster=new Map();for(const m of sharedMembers){if(!m?.name)continue;const v=resources.find(r=>String(r.id)===String(m.id)||r.name===m.name);if(m.presence!=='offline'||v?.online||connectedNames.has(m.name)||(m.seenAt&&Date.now()-m.seenAt<50000))roster.set(m.name,{...m,presence:m.presence==='offline'&&(v?.online||connectedNames.has(m.name))?(v?.presence==='idle'?'idle':'online'):m.presence});}for(const v of resources){if(v?.name&&v.online&&!roster.has(v.name))roster.set(v.name,{id:v.id,name:v.name,presence:v.presence||'online'});}for(const name of connectedNames)if(!roster.has(name))roster.set(name,{name,presence:'online'});return [...roster.values()].map(m=>({m,v:resources.find(r=>(m.id!=null&&String(r.id)===String(m.id))||r.name===m.name)}));})().filter(({v})=>rosterMatches(v,rosterFilters.online));
      const sortValue=({m,v},key)=>({name:m.name.toLowerCase(),hp:Number.isFinite(v?.life)&&v?.maxLife>0?v.life/v.maxLife:null,hits:Number.isFinite(v?.energy)?Math.floor(v.energy/25):null,boost:v?.boosterUntil,med:v?.medicalUntil,drug:v?.drugUntil,relay:m.seenAt,torn:m.tornLastAt,page:m.page||'',say:m.say||'',tags:(rankBadges[m.id]||[]).length})[key];
      members.sort((a,b)=>rosterCompare(a,b,onlineSort));
      const head=element('div','rankingRow onlineHeading');const rank=element('button','','Leaderboard');rank.onclick=openLeaderboard;head.append(element('h4','','Connected · '+members.filter(({m})=>m.presence!=='offline').length),rosterControls('online'),rank);
      const grid=element('div','hudRoster'+(desktop?' hudDesktop':''));
      for(const {m,v} of members){
        const row=element('article','hudMember');row.tabIndex=0;row.setAttribute('role','button');row.onclick=()=>openActivity(m.id,m.name);row.onkeydown=e=>{if(e.target===row&&(e.key==='Enter'||e.key===' ')){e.preventDefault();row.click();}};
        if(m.presence==='offline'){row.dataset.offlineSince=String(Number(m.seenAt)+20000);row.classList.add('hudOffline');}
        const identity=element('div','hudIdentity'),name=element('div','hudName');name.append(hudPulse(m.presence),element('b','',m.name));identity.append(name,hudLocation(m,v));if(m.say)identity.append(element('small','hudSay',m.say));
        const energy=element('div','hudEnergy');energy.append(element('b','',Number.isFinite(v?.energy)?v.energy+'e':'—'),element('small','',metricHits(v)+' hits'));
        const [label,tone]=hudState(m,v),state=element('div','hudState '+tone,label);if(m.presence==='offline')state.classList.add('offlineCountdown');
        const hp=hpBar('',v?.life,v?.maxLife,true,!!v?.at&&Date.now()-v.at>90000);hp.classList.add('hudHP');
        const cds=element('div','hudCooldowns');cds.append(cooldownIcon(v?.boosterUntil,'🍻','Booster'),cooldownIcon(v?.medicalUntil,'💉','Medical'),cooldownIcon(v?.drugUntil,'💊','Drug'));
        const tags=element('div','memberTagStrip hudMedals');for(const badge of [...(rankBadges[m.id]||[])].sort((a,b)=>parseInt(a.slice(1))-parseInt(b.slice(1)))){const tag=element('button','hudMedal',hudMedal(badge)+' '+badge.replace(/^#\d+\s*/,''));tag.title=tagDescription(badge);tag.onclick=e=>{e.stopPropagation();openActivity(m.id,m.name);};tags.append(tag);}
        row.append(identity,energy,state,hp,cds,tags);grid.append(row);
      }
      if(!members.length)grid.append(element('p','emptyState',rosterFilters.online.length?'No members match the filters.':'No connected members reported yet.'));
      presence.replaceChildren(head,grid);lastRoster=rosterKey;
      }catch(err){console.error('[FW Relay] Online HUD',err);lastRoster='';if(!presence.querySelector('.hudRoster')){const fallback=element('div','hudRosterFallback');fallback.append(element('small','panelNote','Compact view unavailable: '+String(err?.message||err).slice(0,160)));for(const v of (ops.resources||[]).filter(v=>v.online)){const b=element('button','hudFallbackMember',v.name+' · '+(v.energy??'—')+'e · '+(v.status||'Unknown'));b.onclick=()=>openActivity(v.id,v.name);fallback.append(b);}presence.replaceChildren(fallback);}}
    }
    const feedKey=JSON.stringify(feed);
    if (feedKey!==lastFeed) {
      lastFeed=feedKey;
      const items=feed.map(r=>{
        const item=element('article','fight');
        item.append(element('b',r.live?'live':'result',r.live?'LIVE FIGHT':outcome(r)+(Number.isFinite(r.respect)?' · +'+r.respect.toFixed(2)+' R':'')),clock(r.sampleAt || r.at));
        const fighter=(name,life)=> (name && name!=='0'?name:'Unknown') + (r.live?' (last HP '+(life??'?')+')':'');
        if(r.live){const bars=element('div','fighters hpgrid');bars.append(hpBar(r.attacker,r.attackerLife,r.attackerMax),hpBar(r.defender,r.defenderLife,r.defenderMax));item.append(bars);}else item.append(element('div','fighters',fighter(r.attacker,r.attackerLife)+' → '+fighter(r.defender,r.defenderLife)));
        return item;
      });
      output.replaceChildren(element('h4','','Chain activity'),...(items.length?items:[element('p','','Waiting for chain observations')]));
    }
  }
  function flush() {
    if (!authenticated || socket.readyState !== 1 || (!pending.size && !chainObservation)) return;
    socket.send(JSON.stringify({type:'observe',chain:chainObservation, attacks:[...pending.values()]}));
    pending.clear();
  }
  let sessionToken;
  let onlineSort={key:'name',dir:1},energySort={key:'hits',dir:-1},rosterFilters={online:[],energy:[]},connectedEnergyOnly=true;
  function rosterMatches(v,filters){const now=Date.now();if(!filters.length)return true;if(!v?.at||now-v.at>90000)return false;return filters.every(k=>k==='energy'?Number.isFinite(v.energy)&&v.energy>=25:k==='med'?Number.isFinite(v.medicalUntil)&&v.medicalUntil<=now:k==='drug'?Number.isFinite(v.drugUntil)&&v.drugUntil<=now:true);}
  function rosterValue(m,v,key){return ({name:m.name?.toLowerCase(),hits:Number.isFinite(v?.energy)?v.energy:null,hp:Number.isFinite(v?.life)&&v?.maxLife>0?v.life/v.maxLife:null,med:v?.medicalUntil,drug:v?.drugUntil,boost:v?.boosterUntil,relay:m.seenAt,torn:m.tornLastAt,relayTotal:m.relayMinutes,level:m.level,page:m.page||'',tags:(rankBadges[m.id]||[]).length})[key];}
  function rosterCompare(a,b,sort){const x=rosterValue(a.m,a.v,sort.key),y=rosterValue(b.m,b.v,sort.key);if(x==null||y==null)return x==null?(y==null?a.m.name.localeCompare(b.m.name):1):-1;return (typeof x==='string'?x.localeCompare(String(y)):x-y)*sort.dir||a.m.name.localeCompare(b.m.name);}
  function rosterControls(kind){const wrap=element('div','rosterTools'),sort=element('button','','Sort by'),filter=element('button','','Filter'+(rosterFilters[kind].length?' ('+rosterFilters[kind].length+')':''));sort.onclick=()=>rosterSettings(kind,'sort');filter.onclick=()=>rosterSettings(kind,'filter');wrap.append(sort,filter);return wrap;}
  function rosterSettings(kind,mode){const old=roomHost.shadowRoot?.querySelector('.rosterSettings');if(old)old.remove();const anchor=kind==='online'?presence:opsBox.lastChild;const existing=anchor.querySelector('.rosterSettings');if(existing){existing.remove();return;}const pane=element('div','rosterSettings');const sort=kind==='online'?onlineSort:energySort;const close=element('button','','Done');const apply=()=>{pane.remove();lastRoster=null;opsKey=null;render();renderOps();};if(mode==='sort'){for(const [key,label,dir] of [['name','Name',1],['hits','Energy',-1],['hp','Health',-1],['level','Level',-1],['relayTotal','Total recorded relay time',-1],['relay','Latest heartbeat',-1],['med','Medical cooldown',1],['drug','Drug cooldown',1],['boost','Booster cooldown',1]]){const b=element('button','',label+(sort.key===key?(sort.dir===1?' ↑':' ↓'):''));b.onclick=()=>{const next={key,dir:sort.key===key?-sort.dir:dir};if(kind==='online')onlineSort=next;else energySort=next;apply();};pane.append(b);}}else{for(const [key,label] of [['energy','At least 25 energy'],['med','Medical cooldown ready'],['drug','Drug cooldown ready']]){const row=element('label',''),input=element('input','');input.type='checkbox';input.checked=rosterFilters[kind].includes(key);input.onchange=()=>{rosterFilters[kind]=input.checked?[...new Set([...rosterFilters[kind],key])]:rosterFilters[kind].filter(k=>k!==key);};row.append(input,document.createTextNode(label));pane.append(row);}const clear=element('button','','Clear filters');clear.onclick=()=>{rosterFilters[kind]=[];apply();};pane.append(clear);}close.onclick=apply;pane.append(close);anchor.prepend(pane);}

  function currentPage(){
    const p=location.pathname, h=location.hash;
    if(new URLSearchParams(location.search).get('sid')==='bookie')return 'Bookie';
    if(p==='/factions.php')return /war|chain/i.test(h)?'Faction war':'Faction';
    if((p==='/loader.php'||p==='/page.php') && new URLSearchParams(location.search).get('sid')==='attack')return 'Attack';
    return ({'/hospital.php':'Hospital','/travelagency.php':'Travel','/item.php':'Items','/gym.php':'Gym','/crimes.php':'Crimes','/profiles.php':'Profile'})[p]||'Other';
  }
  function meaningfulTitle(value){const t=String(value||'').replace(/\s+/g,' ').trim();return t&&t.length<=180&&!/^(?:forums?|thread|main|ann|torn|text based rpg(?:\s*[-–|]\s*torn)?|torn\s*[-–|]\s*text based rpg)$/i.test(t)?t:'';}
  function visibleTitle(node){if(!node||!node.getClientRects().length||node.closest('[hidden],[aria-hidden="true"]'))return '';return meaningfulTitle(node.textContent);}
  function forumTitle(root){
    // Torn uses its own title bars rather than updating document.title.
    const selectors=['[class*="threadTitle"]','[class*="thread-title"]','[class*="thread_title"]','[class*="topicTitle"]','[class*="topic-title"]','[class*="thread"] > .title-black','[class*="thread"] > .title','[class*="thread"] > h2','[class*="thread"] > h3'];
    for(const selector of selectors){for(const node of root.querySelectorAll(selector)){const t=visibleTitle(node);if(t)return t;}}
    // Locate the thread creation metadata, then inspect the preceding title bar
    // inside its containing thread. Avoid reading the post body or author.
    const nodes=root.querySelectorAll('div,span,p');
    for(const meta of nodes){if(meta.children.length>2||!/^Thread created on\b/i.test(meta.textContent.trim())||!meta.getClientRects().length)continue;let parent=meta;for(let depth=0;parent&&parent!==root&&depth<6;depth++,parent=parent.parentElement){let sibling=parent.previousElementSibling;for(let i=0;sibling&&i<3;i++,sibling=sibling.previousElementSibling){const candidates=[...sibling.querySelectorAll('.title-black,.title,[class*="title"],h2,h3,h4'),sibling];for(const node of candidates){if(node!==sibling||node.matches('.title-black,.title,[class*="title"],h2,h3,h4')){const t=visibleTitle(node);if(t&&!/^(?:thread created|posted by|last post|page \d)/i.test(t))return t;}}}}}
    return '';
  }
  function subsectionTitle(root,kind){
 if(location.pathname==='/factions.php'){const h=new URLSearchParams(location.hash.replace(/^#\/?/,''));const tab=h.get('tab');const labels={crimes:'Crimes',armoury:'Armoury',armory:'Armoury',territory:'Territory',rank:'Rank',upgrades:'Upgrades',controls:'Controls',info:'Info',main:'Faction'};if(location.hash.startsWith('#/war/'))return location.hash.includes('chain')?'Chain':'War';const label=labels[tab];if(label){const sub=h.get('sub');return label+(sub&&/^[a-z-]{1,25}$/i.test(sub)?' · '+sub[0].toUpperCase()+sub.slice(1):'');}const known=[...root.querySelectorAll('.title-black,.title-gray,h2,h3,h4')].map(visibleTitle).find(t=>/^(crimes|armou?ry|territory|rank|upgrades|controls)$/i.test(t));return known||'';}

 const k=kind.toLowerCase(),path=location.pathname.toLowerCase(),url=location.href.toLowerCase();
 const bookie=k==='bookie'||/sid=bookie/.test(url),market=k==='item market'||/sid=itemmarket/.test(url),items=path==='/item.php';
 if(!bookie&&!market&&!items)return '';
 const candidates=[...root.querySelectorAll('.title-black,.title-gray,.title,[class*="title"],h2,h3,h4')].map(visibleTitle).filter(Boolean);
 if(bookie){const t=candidates.find(t=>/^(?:upcoming\s+)?[\w &/.-]+\s+(?:matches|races|events)$/i.test(t));return t?t.replace(/^upcoming\s+/i,'').replace(/\s+(matches|races|events)$/i,''):'';}
 const categories=/^(?:medical|drugs|alcohol|candy|energy drinks|boosters|temporary|melee|primary|secondary|armor|armour|weapons|clothing|electronics|enhancers|collectibles|flowers|plushies|special|supplies|general|equipment|other|all items|tools|materials|ammunition|cars|books)$/i;
 if(items){const header=candidates.find(t=>categories.test(t));if(header)return header;const hash=location.hash.match(/^#([a-z-]+)-items$/i);return hash?hash[1].replace(/-/g,' '):'';}
 const selected=[...root.querySelectorAll('[aria-selected="true"],[aria-current="true"],[class*="selected"],[class*="active"]')].map(visibleTitle).filter(t=>t&&categories.test(t));
 const sub=selected.find(t=>!/^(equipment|supplies|general)$/i.test(t));return sub||selected[0]||candidates.find(t=>categories.test(t))||'';
 }
  function targetNameFromPage(id,root){if(!id)return '';for(const a of root.querySelectorAll('a[href*="XID="]')){try{if(new URL(a.href,location.href).searchParams.get('XID')!==id)continue;const t=a.textContent.trim();if(/^[\w-]{2,30}$/.test(t)&&t!==id)return t;}catch{}}const heading=[...root.querySelectorAll('[class*="defender"] [class*="name"],[class*="opponent"] [class*="name"]')].map(n=>n.textContent.trim()).find(t=>/^[\w-]{2,30}$/.test(t)&&t!==id);return heading||'';}
  function pageInfo(){const q=new URLSearchParams(location.search),kind=currentPage(),targetId=kind==='Attack'?q.get('user2ID'):kind==='Profile'?q.get('XID'):null;const root=safeContent()||document;const docTitle=meaningfulTitle(document.title.replace(/\s*[-|–]\s*Torn.*$/i,''));const forum=location.pathname==='/forums.php'&&/(?:^|[&#])t=\d+/.test(location.hash);const threadId=forum?location.hash.match(/(?:^|[&#])t=(\d+)/)?.[1]:null;const heading=[...root.querySelectorAll('.content-title h4,.content-title h1,h1')].map(visibleTitle).find(Boolean);const base=heading||docTitle||kind,sub=subsectionTitle(root,base);const title=(forum?'Forum · '+(forumTitle(root)||docTitle||('Thread #'+threadId)):sub?base+' · '+sub:base).slice(0,70);const targetName=sharedMembers.find(m=>String(m.id)===targetId)?.name||feed.find(a=>a.pair?.split('-')[1]===targetId)?.defender||targetNameFromPage(targetId,root)||targetId;return {page:targetId&&(kind==='Attack'||kind==='Profile')?kind+' · '+targetName:title,focused:pdaAvailable()? !document.hidden:document.hasFocus(),visible:!document.hidden,targetId,platform:pdaAvailable()?'PDA':'PC',version:'0.9.84',say:pendingSay};}

  let pendingSay;
  function reportPresence(){if(authenticated && socket?.readyState===1)socket.send(JSON.stringify({type:'presence',...pageInfo()}));}
  setInterval(tickChainAlarm,500);const recoverAlarm=()=>{if(document.hidden)return;void alarmInit.then(async()=>{await restoreAlarmPrefs();if(!customAlarm)await restoreCustomAlarm();if(alarmPrefs.enabled&&alarmPrefs.mode!=='vibration')await unlockChainAudio();tickChainAlarm();});};document.addEventListener('visibilitychange',recoverAlarm);window.addEventListener('pageshow',recoverAlarm);
  setInterval(reportPresence,5000);setInterval(()=>{if(authenticated)void refreshIntel();},12000);
  window.addEventListener('hashchange',reportPresence);

  let syncing = false, relayPageLeaving=false;
  const pageWindow=typeof unsafeWindow!=='undefined'?unsafeWindow:window;
  function pdaAvailable(){return typeof PDA_httpPost==='function'||typeof pageWindow.PDA_httpPost==='function'||typeof pageWindow.flutter_inappwebview?.callHandler==='function';}
  function gmAvailable(){return typeof GM_xmlhttpRequest==='function';}
  function nativeAvailable(){return pdaAvailable()||gmAvailable();}
  function transportName(){return pdaAvailable()?'PDA HTTP':gmAvailable()?'Tampermonkey HTTP':'HTTP bridge';}
  async function postNative(url, auth, data, extra = {}) {
    const args = [url, {Authorization: auth, 'Content-Type':'application/json', ...extra}, JSON.stringify(data)];
    let timer;
    try {
      let request;
      if(typeof PDA_httpPost==='function')request=PDA_httpPost(...args);
      else if(typeof pageWindow.PDA_httpPost==='function')request=pageWindow.PDA_httpPost(...args);
      else if(typeof pageWindow.flutter_inappwebview?.callHandler==='function')request=pageWindow.flutter_inappwebview.callHandler('PDA_httpPost',...args);
      else if(gmAvailable())request=new Promise((resolve,reject)=>GM_xmlhttpRequest({method:'POST',url,headers:args[1],data:args[2],timeout:14000,anonymous:true,onload:r=>resolve({status:r.status,responseText:r.responseText}),onerror:()=>reject(Error('VPS HTTP request failed')),ontimeout:()=>reject(Error('Request timed out')),onabort:()=>reject(Error('Request aborted'))}));
      else throw Error('No HTTP bridge');
      const result = await Promise.race([request, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Request timed out')), 15000);
      })]);
      return typeof result === 'string' ? JSON.parse(result) : result;
    } finally { clearTimeout(timer); }
  }
  async function syncNative() {
    if (syncing||!key||relayPageLeaving) return;
    if (!nativeAvailable()) {
      status = 'Waiting for HTTP bridge';
      render();
      retry = setTimeout(syncNative, 2000);
      return;
    }
    syncing = true;
    const base = RELAY_URL.replace(/^ws/, 'http').replace(/\/relay$/, '');
    const post = (path, auth, body) => postNative(base + path, auth, body);
    let delay = 3000;
    try {
      if (!sessionToken) {
        status = 'Signing in to VPS'; render();
        const login = await post('/login', 'ApiKey ' + key, {});
        if (Number(login.status) === 403) {await rejectKey();return;}
        if (Number(login.status) !== 200) throw Error('Login HTTP ' + (login.status || 0));
        sessionToken = JSON.parse(login.responseText).token;
        revision = null;
      }
      const batch = [...pending.values()];
      if (!signedIn) { status = 'Connecting via '+transportName(); render(); }
      const res = await post('/sync', 'Bearer ' + sessionToken, {attacks:batch,revision,delta:true,chain:chainObservation,...pageInfo()});
      if (Number(res.status) === 401) {sessionToken=null;nextIntel=0;}
      if (Number(res.status) !== 200) throw Error('Sync HTTP ' + (res.status || 0));
      const data = JSON.parse(res.responseText);
      if (!data.unchanged) { accept(data); revision = data.revision; }
      else warSnapshotAt=Date.now();
      if (rosterAt && Date.now()-rosterAt > 45000) await postNative(base+'/roster','Bearer '+sessionToken,{}, {'X-Torn-Key':key});
      for (const row of batch) if (pending.get(row.id) === row) pending.delete(row.id);
      void refreshIntel();
      status = 'Connected';signedIn=true;
      if(loginForm)loginForm.hidden=true;
    } catch (err) {
      const message = String(err?.message || '');
      status = (/^(Login HTTP \d+|Sync HTTP \d+|Request timed out)$/.test(message) ? message : 'request failed') + ' · retrying';
      delay = 10000;
    } finally { syncing = false; }
    render();
    retry = setTimeout(syncNative, delay);
  }
  function parkPdaRelay() {
    if (authenticated) reportPresence();
    else if (sessionToken) void postNative(endpoint('/ranked-war/park'),'Bearer '+sessionToken,{}).catch(()=>{});
  }
  document.addEventListener('visibilitychange',()=>{
    if (!pdaAvailable() || relayPageLeaving) return;
    if (document.hidden) parkPdaRelay();
    else if (authenticated) reportPresence();
    else {
      clearTimeout(retry);
      void syncNative();
    }
  });
  window.addEventListener('pagehide',event=>{
    relayPageLeaving=true;
    clearTimeout(retry);
    const parked=pdaAvailable() && (event.persisted || document.hidden);
    if (parked) parkPdaRelay();
    if (authenticated && socket?.readyState===1) socket.close(1000);
    else if (sessionToken && !parked) void postNative(endpoint('/ranked-war/leave'),'Bearer '+sessionToken,{}).catch(()=>{});
  });
  window.addEventListener('pageshow',event=>{
    if (!event.persisted || !relayPageLeaving) return;
    relayPageLeaving=false;
    authenticated=false;
    sessionToken=null;
    warFastAt=0;
    connect();
  });

  function fallback() {
    if (nativeAvailable()) return syncNative();
    status = 'HTTP bridge unavailable · enable Tampermonkey permissions or use PDA';
    render();
    retry = setTimeout(connect,10000);
  }
  function connect() {
    clearTimeout(retry);
    if (!key || relayPageLeaving) return;
    if (nativeAvailable() || validKey(TORN_API_KEY)) return syncNative();
    status = 'Connecting';
    render();
    try { socket = new WebSocket(RELAY_URL); } catch { return fallback(); }
    socket.onerror = () => { status = 'WebSocket blocked or unreachable'; render(); };
    socket.onopen = () => socket.send(JSON.stringify({type:'auth',delta:true, key}));
    socket.onmessage = e => {
      let data;
      try { data = JSON.parse(e.data); } catch { return; }
      if(data.type==='activity'){if(String(data.id)===String(activityId)){memberLoadout=data.loadout;viewedBalance=data.balance;detailedActivity=data.activity;leaderboardData=data.leaderboard||null;ownActivityPreferences=data.ownPreferences||{};activityLoading=false;activitySignature='';renderActivity();}return;}
      if(data.type==='orderResult'||data.type==='rankedWarResult'){const cb=orderWaiters.get(data.requestId);if(cb){orderWaiters.delete(data.requestId);cb(data);}return;}
      if (data.type === 'orderDenied') {notice.textContent='Order refused. Check your faction role.';return;}
      if (data.type !== 'snapshot' || !(Array.isArray(data.attacks)||Array.isArray(data.attackChanges))) return;
      authenticated = true;
      status = 'Connected';
      void refreshIntel();
      signedIn=true;if(loginForm)loginForm.hidden=true;
      accept(data);
      render();
      flush();
    };
    const connection=socket;
    socket.onclose = e => {
      if (connection!==socket) return;
      const hadSession = authenticated;
      authenticated = false;
      if (relayPageLeaving) return;
      if (!hadSession && e.code === 1006) return fallback();
      status = e.code === 1008 ? (e.reason || 'Access refused') : 'Disconnected';
      render();
      if(e.code===1008&&e.reason==='Check API key and faction membership'){void rejectKey();return;}if(e.code===1008)signedIn=false;retry = setTimeout(connect,10000);
    };
  }
  setInterval(() => {if (authenticated) {socket.send(JSON.stringify({type:'roster',key}));void refreshIntel();}},45000);
  function observe(data, sampleAt=Date.now()) {
    const own=String(data?.factionID ?? data?.warDesc?.factionID ?? '')==='55412';
    const source=data?.wars?.find?.(w=>w.key==='chain'||w.type==='chain')?.data ?? data?.warDesc ?? data;
    const count=source?.chainBar?.chain ?? source?.chain?.chain;
    if(own && count!=null && Number.isSafeInteger(Number(count)))chainObservation={count:Number(count),at:sampleAt,timeout:source?.chainBar?.timeout ?? source?.chain?.timeout};
    const members = data?.rankedWarMembers || data?.warDesc?.members;
    if (members && typeof members === 'object') {
      const fresh = new Map();
      for (const [id,m] of Object.entries(members)) {
        const name = m?.playername || m?.name || m?.userName;
        if (typeof name === 'string') fresh.set(String(m.userID ?? id),name);
      }
      if (fresh.size) { candidates.clear(); for (const [id,name] of fresh) candidates.set(id,name); fillTargets(); }
    }
    const desc = data?.warDesc ?? source?.warDesc ?? source ?? data;
    const users = desc?.users ?? source?.users ?? data?.users ?? {};
    const label = (id,value) => String(users[id]?.playername ?? users[id]?.name ?? value?.name ?? value ?? id ?? '').slice(0,60);
    for (const [live,rows] of [[true,desc?.currentAttacks ?? source?.currentAttacks ?? data?.currentAttacks],[false,desc?.recentAttacks ?? source?.recentAttacks ?? data?.recentAttacks]]) {
      for (const r of Object.values(rows || {}).slice(-100)) {
        if (!r || typeof r !== 'object') continue;
        const aid = r.attackerID ?? r.attackerId ?? r.attacker_id, did = r.defenderID ?? r.defenderId ?? r.defender_id;
        const pair = aid && did ? aid + '-' + did : '';
        const raw = live ? (r.key ?? pair) : (r.publicID ?? r.attackID ?? r.attackId ?? r.attack_id ?? r.id);
        if (!raw || !/^[\w-]{1,70}$/.test(String(raw))) continue;
        const id = (live ? 'live-' : '') + raw;
        const time = Number(r.finishTimestamp ?? r.timestamp_ended);
        const life = id => {
          const raw = users[id]?.life;
          const n = raw?.current ?? raw;
          return (typeof n === 'number' || typeof n === 'string' && /^\d+$/.test(n)) && Number.isSafeInteger(Number(n)) && Number(n)>=0 ? Number(n) : null;
        };
        const maxLife=id=>{const n=Number(users[id]?.life?.maximum ?? users[id]?.life?.max);return Number.isSafeInteger(n)&&n>0?n:null;};
        const rawRespect=r.respect ?? r.respect_gain ?? r.respectGain;
        const report={id,sampleAt,attackerMax:maxLife(aid),defenderMax:maxLife(did),respect:rawRespect!=null && Number.isFinite(Number(rawRespect))?Number(rawRespect):null,result:typeof r.result === 'string' ? r.result : '',attackerLife:live ? life(aid) : null,defenderLife:live ? life(did) : null,pair,live,finished:!live,at:time > 1e12 ? time : time*1000,attacker:label(aid,r.attackerName ?? r.attacker),defender:label(did,r.defenderName ?? r.defender)};
        const signature=JSON.stringify({...report,sampleAt:0});
        const prior=sentObservations.get(id);
        if(prior?.signature===signature && (!live || sampleAt-prior.at<15000))continue;
        sentObservations.set(id,{signature,at:sampleAt});
        if(sentObservations.size>300)sentObservations.delete(sentObservations.keys().next().value);
        pending.set(id,report);
        if (pending.size > 100) pending.delete(pending.keys().next().value);
      }
    }
    flush();
  }
  const relevant = value => {
    try { const u = new URL(value,location.href); return u.origin === location.origin && (u.pathname === '/faction_wars.php' || ['getwardata','getwarusers'].includes(u.searchParams.get('step'))); } catch { return false; }
  };
  // Firefox sandbox wrappers can break page-native Promise/XHR objects. Keep native network APIs untouched there; server API collection remains available.
  const firefoxDesktop=/Firefox\//i.test(navigator.userAgent)&&!pdaAvailable();
  if(firefoxDesktop)console.info('[War Relay] Firefox compatibility mode: native network observation disabled');
  else try {
  const original = pageWindow.fetch;
  const observedFetch = function(...args) {
    const result=original.apply(this,args),sampleAt=Date.now();
    try{result.then(res=>{try{if(res.ok)hintActivity(res.url,args[1]?.method||args[0]?.method||'GET');if(relevant(res.url))res.clone().json().then(data=>observe(data,sampleAt)).catch(()=>{});}catch{}},()=>{});}catch{}
    return result;
  };
  pageWindow.fetch=typeof exportFunction==='function'?exportFunction(observedFetch,pageWindow):observedFetch;
  const open = pageWindow.XMLHttpRequest.prototype.open;
  const observedOpen = function(method,url,...rest) {
    const sampleAt=Date.now();
    this.addEventListener('load',function(){if(this.status>=200&&this.status<300)hintActivity(this.responseURL||url,method);},{once:true});
    if (relevant(url)) this.addEventListener('load',function() {
      try { if (relevant(this.responseURL)) observe(this.responseType === 'json' ? this.response : JSON.parse(this.responseText),sampleAt); } catch {}
    },{once:true});
    return open.call(this,method,url,...rest);
  };
  pageWindow.XMLHttpRequest.prototype.open=typeof exportFunction==='function'?exportFunction(observedOpen,pageWindow):observedOpen;
  }catch(err){console.warn('[War Relay] Page observation hooks unavailable',err?.message);}
  function fillTargets() {
    if (!target) return;
    const names = new Set(candidates.values());
    for (const link of document.querySelectorAll('#faction_war_list_id a[href*="profiles.php"],.f-war-list a[href*="profiles.php"]')) {
      const n = link.textContent.trim();
      if (/^[a-zA-Z0-9_ -]{1,40}$/.test(n)) names.add(n);
    }
    names.add('Nutbaws');
    const list = [...names].sort();
    if (JSON.stringify(list) === target.dataset.names) return;
    const selected = target.value;
    target.replaceChildren(...list.map(name=>new Option(name,name)));
    target.value = names.has(selected) ? selected : 'Nutbaws';
    target.dataset.names = JSON.stringify(list);
  }
  function layout(host,button) {
    const hideClass='fw-news-hidden';
    const css=element('style','');
    css.textContent='.'+hideClass+'{display:none!important}';
    document.head.append(css);
    let hidden=false,section,anchor,chainAnchor,timer;
    try {hidden=localStorage.getItem('fw.hideNews')==='1';} catch {}
    function locate() {
      const scope=document.querySelector('#faction-main') || safeContent();
      if(!scope)return;
      const walker=document.createTreeWalker(scope,NodeFilter.SHOW_TEXT);
      const news=[];
      let announcement,chainLabel,warLabel;
      for(let node; (node=walker.nextNode());) {
        const text=node.nodeValue.trim().toLowerCase();
        if(!chainLabel && /^(no active chain|active chain|current chain)$/.test(text)) chainLabel=node.parentElement;
        if(!warLabel && /your faction is (?:not )?in a war|your faction is at war/.test(text)) warLabel=node.parentElement;
        if(text==='main news') news.push(node.parentElement);
        if(text==='faction announcement') announcement=node.parentElement;
      }
      const first=news[0];
      section=scope.querySelector('#faction-news,#faction-main-news,[data-section="main-news"],.faction-news') || null;
      if(!section && first) {
        // The outer title and inner filter have identical labels. Find their
        // common container and include the list beneath the filter.
        const last=news[news.length-1];
        let candidate=first;
        while(candidate && candidate!==scope && candidate!==document.body && !candidate.contains(announcement || host)) {
          const hasList=candidate.querySelector('ul,ol,table,[class*="news-list"],[class*="newsList"],[class*="news-row"]');
          if(candidate.contains(last) && (hasList || candidate.textContent.trim().length>110)) {section=candidate;break;}
          candidate=candidate.parentElement;
        }
      }
      if(section && (section.contains(announcement || host) || section===scope || section===document.body)) section=null;
      // The faction React app owns its internal layout, including positioned
      // ranked-war widgets. Never insert a sibling inside that app.
      mountRoom();
      section?.classList.toggle(hideClass,hidden);
      button.textContent=section ? (hidden?'Show main news':'Hide main news') : 'Main news unavailable';
      button.disabled=!section;
    }
    button.onclick=()=>{hidden=!hidden;try{localStorage.setItem('fw.hideNews',hidden?'1':'0');}catch{}locate();};
    locate();
    new MutationObserver(()=>{
      if(host.parentElement===safeContent() && section?.isConnected) return;
      if(!timer) timer=setTimeout(()=>{timer=null;locate();},700);
    }).observe(document.body,{childList:true,subtree:true});
  }
  function attackSentence(r,name,tab){const known=v=>v&&!/^(unknown|anonymous|\?)$/i.test(v)?v:'Someone';const attacker=known(tab==='Sent'?name:r.attacker),defender=known(tab==='Received'?name:r.defender),result=String(r.result||'').toLowerCase();if(result==='lost')return attacker+' fought '+defender+' and lost';if(result==='hospitalized'||result==='hospitalised')return attacker+' hospitalized '+defender;if(result==='stalemate')return attacker+' stalemated against '+defender;if(result==='mugged')return attacker+' mugged '+defender;if(result==='left'||result==='attacked')return attacker+' defeated '+defender+' and left them';if(result==='assist')return attacker+' assisted against '+defender;if(result==='escape'||result==='escaped')return attacker+' escaped from '+defender;return attacker+' fought '+defender+(result?' · '+outcome(r):'');}
  function outcome(a){return /^attacked$/i.test(a.result||'')?'Left':a.result||'Outcome unavailable';}
  function hpBar(name,hp,max,absolute=false,stale=false){
    const wrap=element('div','hpwrap'+(stale?' hpstale':''));
    const valid=Number.isFinite(hp)&&hp>=0;
    const exact=valid&&Number.isFinite(max)&&max>0&&(absolute||hp>100);
    const percent=valid&&!absolute&&!exact&&hp<=100;
    const ratio=exact?100*hp/max:percent?hp:null;
    const value=exact?hp.toLocaleString('en-GB')+'/'+max.toLocaleString('en-GB'):percent?hp+'%':valid&&absolute?hp.toLocaleString('en-GB')+'/?':'Unknown';
    const label=(name?name+' · ':'')+value+(stale&&valid?'*':'');
    wrap.append(element('div','hplabel',label));
    const bar=element('div','hpbar'+(ratio===null?' hpunknown':'')),fill=element('div','hpfill');
    if(ratio!==null){const pct=Math.max(0,Math.min(100,ratio));fill.style.width=pct+'%';bar.setAttribute('role','progressbar');bar.setAttribute('aria-label',(name||'Health')+(stale?' (last known)':''));bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');bar.setAttribute('aria-valuenow',String(Math.round(pct)));bar.setAttribute('aria-valuetext',value);bar.append(fill);}else bar.setAttribute('aria-label','Health percentage unknown');
    wrap.append(bar);return wrap;
  }
  function positionFight() {
    if(!attackAlert)return;
    attackAlert.hidden=!selectedFight || Date.now()>=fightUntil;
    if(attackAlert.hidden)return;
    const a=selectedFight;
    const fighter=(name,hp)=> (name && name!=='0'?name:'Unknown')+(a.live?' · HP '+(hp??'?'):'');
    if(a.live){const bars=element('div','hpgrid');bars.append(hpBar(a.attacker,a.attackerLife,a.attackerMax),hpBar(a.defender,a.defenderLife,a.defenderMax));attackAlert.replaceChildren(element('small','','LIVE · '+elapsed(a.sampleAt||a.at)+' ago'),bars);}else attackAlert.textContent=outcome(a)+' · '+fighter(a.attacker)+' → '+fighter(a.defender);
    attackAlert.style.position='static';attackAlert.style.removeProperty('top');
    
  }
  const orderWaiters=new Map();
  async function relayAction(payload,path) {
    if(authenticated && socket?.readyState===1){
      const requestId=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
      const result=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{orderWaiters.delete(requestId);reject(Error('No relay acknowledgement'));},12000);
        orderWaiters.set(requestId,data=>{clearTimeout(timer);resolve(data);});
        try{socket.send(JSON.stringify({...payload,key,requestId}));}catch(err){clearTimeout(timer);orderWaiters.delete(requestId);reject(err);}
      });
      if(!result.ok)throw Error(result.error||'Relay action rejected');
      return result;
    }else{
      if(!sessionToken)throw Error('Not signed in to VPS');
      const r=await postNative(endpoint(path),'Bearer '+sessionToken,payload,{'X-Torn-Key':key});
      if(Number(r.status)===401){sessionToken=null;clearTimeout(retry);void syncNative();throw Error('Session expired; reconnecting, retry action');}
      if(Number(r.status)!==200){let reason;try{reason=JSON.parse(r.responseText).error;}catch{}throw Error(reason||'Relay HTTP '+(r.status||0));}
      if (path==='/ranked-war') return JSON.parse(r.responseText);
      clearTimeout(retry);if(!syncing)void syncNative();
    }
  }
  async function sendAction(scope,command,target,ids,extra={}) {
    notice.textContent=' Sending…';
    try {
      await relayAction({type:'order',scope,command,target,ids,...extra},'/order');
      notice.textContent=' Confirmed';
      return true;
    }catch(err){notice.textContent=' '+(err?.message||'Order failed');return false;}
  }
  const rankedWarPath = '/factions.php?step=your&type=1#/war/rank';
  const warColumnSlot = 'fw.relay.warColumns';
  const optionalWarColumns = new Map([['level','Level'],['score','Score'],['status','Status'],['activity','Last action']]);
  const warPending = new Set();
  let rankedWar, warSnapshotAt=0, warToolbar, warNote, warAvailability, warFrame;
  let warFastAt=0, warPollBusy=false, warGeneration=0;
  const warPhone=matchMedia('(max-width:580px)');
  let warColumnPrefsSaved=false;
  let showWarAllies=false, showWarHonors=false, groupWarStatuses=true, rallyDialog, rallySelection, warResize, warSizedList;
  const hospitalTimers=new Map(), rankedStatusHeaders=new WeakSet();

  function applyWarState(data) {
    if (!data || !Object.hasOwn(data,'rankedWar')) return;
    rankedWar=data.rankedWar;
    warSnapshotAt=Date.now();
    scheduleWarRender();
  }

  async function pollRankedWar() {
    if (relayPageLeaving || warPollBusy || warPending.size || authenticated || !sessionToken || document.hidden || !onRankedWarPage()) return;
    warPollBusy=true;
    const generation=warGeneration, token=sessionToken;
    try {
      const result=await postNative(endpoint('/ranked-war/state'),'Bearer '+token,{});
      if (generation!==warGeneration || token!==sessionToken || !onRankedWarPage()) return;
      if (Number(result.status)===200) {
        warFastAt=Date.now();
        applyWarState(JSON.parse(result.responseText));
      }
    } catch {} finally { warPollBusy=false; }
  }
  let hiddenWarColumns = new Set();

  function readWarColumns(raw) {
    try {
      const columns = JSON.parse(raw);
      if (Array.isArray(columns)) {
        warColumnPrefsSaved=true;
        hiddenWarColumns=new Set(columns.filter(column=>optionalWarColumns.has(column)));
      }
    } catch {}
  }

  async function restoreWarColumns() {
    let raw;
    try { raw = localStorage.getItem(warColumnSlot); } catch {}
    const saved=raw || await readStored(warColumnSlot);
    if (saved) readWarColumns(saved);
    try {
      const view=JSON.parse(localStorage.getItem('fw.relay.warView') || '{}');
      showWarAllies=view.allies===true;
      showWarHonors=view.honors===true;
      groupWarStatuses=view.groupStatus!==false;
    } catch {}
    if (!saved && warPhone.matches) hiddenWarColumns=new Set(['level','score','activity']);
  }

  function saveWarColumns() {
    warColumnPrefsSaved=true;
    const value=JSON.stringify([...hiddenWarColumns]);
    try { localStorage.setItem(warColumnSlot,value); } catch {}
    void writeStored(warColumnSlot,value);
  }

  function onRankedWarPage() {
    return location.pathname==='/factions.php' && new URLSearchParams(location.search).get('step')==='your'
      && /^#\/war\/rank(?:[/?&]|$)/.test(location.hash);
  }

  function scheduleWarRender() {
    if (!onRankedWarPage() && !warToolbar) return;
    if (!warFrame) warFrame=requestAnimationFrame(()=>{
      warFrame=0;
      renderRankedWar();
    });
  }

  const warColumnSelectors = {
    level:'.level:not(.ffscouter-header,.ffscouter-cell)',
    score:'.points,.score',
    status:'.status',
    activity:'.last-action,.lastAction,[class*="lastAction___"]'
  };

  function collectWarOpponents(list,targets) {
    const rows=new Map();
    for (const row of list.querySelectorAll('.enemy')) {
      const profile=row.querySelector('.member a[href*="profiles.php?"]');
      const id=profile && new URL(profile.href,location.href).searchParams.get('XID');
      const cell=row.querySelector(':scope > .attack');
      if (!id || !cell) continue;
      const name=profile.getAttribute('aria-label')?.replace(/^View profile of\s+/i,'') ||
        profile.querySelector('[class*="honorName"]')?.textContent?.trim() || profile.textContent.trim() || id;
      const presenceLabel=row.querySelector('[class*="userStatusWrap"][aria-label]')?.getAttribute('aria-label') || '';
      const presence=presenceLabel.match(/\b(online|idle|offline)\s*$/i)?.[1]?.toLowerCase() || '';
      const member=row.querySelector(':scope > .member');
      if (!member) continue;
      let plain=member.querySelector(':scope > .fw-war-name');
      if (!plain) {
        plain=element('a','fw-war-name',name);
        member.append(plain);
      }
      if (plain.href!==profile.href) plain.href=profile.href;
      if (plain.textContent!==name) plain.textContent=name;
      if (plain.title!==name) plain.title=name;
      if (plain.dataset.presence!==presence) plain.dataset.presence=presence;
      const est=row.querySelector(':scope > .ffscouter-cell');
      if (est && est.style.backgroundColor!==est.style.getPropertyValue('--fw-est-tint')) {
        est.style.setProperty('--fw-est-tint',est.style.backgroundColor);
      }
      rows.set(row,{id,cell,name,ready:!!targets?.has(id)});
    }
    return rows;
  }

  function saveWarView() {
    try {
      localStorage.setItem('fw.relay.warView',JSON.stringify({
        allies:showWarAllies,honors:showWarHonors,groupStatus:groupWarStatuses
      }));
    } catch {}
  }

  function createWarToolbar() {
    const toolbar=element('div','fw-war-toolbar');
    const columns=element('details','');
    columns.append(element('summary','','Opponent columns'));
    const options=element('div','fw-war-options');
    for (const [key,label] of optionalWarColumns) {
      const checkbox=element('input','');
      checkbox.type='checkbox';
      checkbox.checked=!hiddenWarColumns.has(key);
      checkbox.onchange=()=>{
        if (checkbox.checked) hiddenWarColumns.delete(key);
        else hiddenWarColumns.add(key);
        saveWarColumns();
        scheduleWarRender();
      };
      const item=element('label','');
      item.append(checkbox,document.createTextNode(label));
      options.append(item);
    }
    for (const [label,checked,change] of [
      ['Show our roster',showWarAllies,value=>{showWarAllies=value;}],
      ['Show honor bars',showWarHonors,value=>{showWarHonors=value;}],
      ['Sort by status',groupWarStatuses,value=>{groupWarStatuses=value;}]
    ]) {
      const item=element('label',''), input=element('input','');
      input.type='checkbox';
      input.checked=checked;
      input.onchange=()=>{
        change(input.checked);
        saveWarView();
        scheduleWarRender();
      };
      if (label==='Sort by status') input.className='fw-war-status-sort';
      item.append(input,document.createTextNode(label));
      options.append(item);
    }
    const widthNote=element('small','fw-war-width-note');
    widthNote.hidden=true;
    columns.append(options,widthNote);
    warNote=element('span','');
    warNote.setAttribute('role','status');
    warAvailability=element('span','fw-war-availability');
    toolbar.append(columns,warAvailability,warNote);
    return toolbar;
  }

  function warStatus(row) {
    const cell=row.querySelector(':scope > .status');
    const text=Array.from(cell?.childNodes || []).filter(node=>!node.classList?.contains('fw-war-hospital'))
      .map(node=>node.textContent).join(' ').trim();
    const state=(cell?.className+' '+text).toLowerCase();
    if (/\bhospital\b/.test(state)) return {cell,group:1};
    if (/\btravell?ing\b/.test(state)) return {cell,group:2};
    if (/\babroad\b/.test(state)) return {cell,group:3};
    return {cell,group:0};
  }

  function tickWarHospital() {
    if (document.hidden) return;
    for (const [cell,{timer,until}] of hospitalTimers) {
      const seconds=Math.ceil((until-Date.now())/1000);
      if (seconds<=0 || !cell.isConnected) {
        timer.remove();
        cell.removeAttribute('data-fw-war-timed');
        hospitalTimers.delete(cell);
        continue;
      }
      const hours=Math.floor(seconds/3600), minutes=Math.floor(seconds%3600/60), secs=seconds%60;
      const label=hours ? hours+'h '+minutes+'m' : minutes ? minutes+'m '+secs+'s' : secs+'s';
      if (timer.textContent!==label) {
        timer.textContent=label;
        timer.title='Hospital · '+label+' remaining';
      }
    }
  }

  function syncWarHospital(war,rows) {
    const live=new Set(), hospitalized=[];
    const orderRow=(row,group,order)=>{
      const value=String(order);
      if (row.style.getPropertyValue('--fw-war-rank')!==value) row.style.setProperty('--fw-war-rank',value);
      if (row.dataset.fwWarOrder!==String(group)) row.dataset.fwWarOrder=String(group);
    };
    for (const [row,{id}] of rows) {
      const {cell,group}=warStatus(row);
      if (!cell || group!==1) {
        orderRow(row,group,group ? rows.size+group : 0);
        continue;
      }
      const local=Number(row.dataset.until || cell.dataset.until);
      const nativeUntil=local>1e12 ? local : local*1000;
      const until=nativeUntil>Date.now() ? nativeUntil : Number(war?.hospital?.[id])*1000;
      hospitalized.push({row,until:until>Date.now()?until:Infinity});
      if (!(until>Date.now())) continue;
      live.add(cell);
      let entry=hospitalTimers.get(cell);
      if (!entry || entry.timer.parentElement!==cell) {
        const timer=element('span','fw-war-hospital');
        cell.append(timer);
        cell.setAttribute('data-fw-war-timed','');
        entry={timer,until};
        hospitalTimers.set(cell,entry);
      }
      entry.until=until;
    }
    hospitalized.sort((a,b)=>a.until-b.until).forEach(({row},index)=>orderRow(row,1,index+1));
    for (const [cell,{timer}] of hospitalTimers) {
      if (live.has(cell)) continue;
      timer.remove();
      cell.removeAttribute('data-fw-war-timed');
      hospitalTimers.delete(cell);
    }
    tickWarHospital();
  }

  function tickWarChains(scope=document) {
    const now=Date.now();
    for (const line of scope.querySelectorAll('.fw-war-chain')) {
      const count=Number(line.dataset.count), end=Number(line.dataset.end);
      const endKnown=Number.isFinite(end) && end>0;
      const remaining=Math.max(0,Math.ceil((end-now)/1000));
      const label=line.dataset.label+' '+count.toLocaleString('en-GB')+
        (count>0 ? ' · '+(endKnown ? remaining+'s' : 'timer unavailable') : '');
      if (line.textContent!==label) line.textContent=label;
      line.classList.toggle('fw-war-chain-urgent',count>0 && endKnown && remaining<=30);
    }
  }

  function syncWarSummary(scope,war) {
    if (!scope) return;
    for (const [side,label,count,end] of [
      ['enemy','Enemy chain',war?.enemyChain,war?.enemyChainEndsAt],
      ['your','Our chain',ops.chain?.count,ops.chain?.endsAt]
    ]) {
      const heading=scope.querySelector(':scope > .faction-names > .'+side);
      if (!heading) continue;
      let line=heading.querySelector(':scope > .fw-war-chain');
      if (!Number.isSafeInteger(count)) { line?.remove(); continue; }
      if (!line) {
        line=element('span','fw-war-chain');
        line.dataset.label=label;
        heading.append(line);
      }
      line.dataset.count=count;
      line.dataset.end=end || '';
    }
    tickWarChains(scope);
    for (const native of scope.querySelectorAll(':is(.enemy-faction,.your-faction) > [class*="war-count"]')) {
      const counts=Array.from(native.textContent.matchAll(/\b(Online|Idle|Offline)\s*:\s*(\d+)/gi));
      let display=native.nextElementSibling;
      if (!display?.classList.contains('fw-war-presence')) display=null;
      native.classList.toggle('fw-war-native-presence',counts.length===3);
      if (counts.length!==3) { display?.remove(); continue; }
      if (!display) {
        display=element('div','fw-war-presence');
        native.after(display);
      }
      if (display.dataset.counts===native.textContent) continue;
      display.dataset.counts=native.textContent;
      display.replaceChildren(...counts.map(([,state,total])=>
        element('span','fw-war-presence-'+state.toLowerCase(),state+' '+total)));
    }
  }

  function bindWarStatusHeader(header) {
    if (!header || rankedStatusHeaders.has(header)) return;
    rankedStatusHeaders.add(header);
    header.addEventListener('click',event=>{
      const cell=event.target.closest('.status');
      if (!cell || cell.parentElement!==header || groupWarStatuses) return;
      groupWarStatuses=true;
      const checkbox=warToolbar?.querySelector('.fw-war-status-sort');
      if (checkbox) checkbox.checked=true;
      saveWarView();
      scheduleWarRender();
    });
  }

  function renderRankedWar() {
    const onPage=onRankedWarPage();
    const war=onPage && (authenticated || sessionToken) && Date.now()-warSnapshotAt<12000 ? rankedWar : null;
    const list=onPage && (document.querySelector('.enemy-faction .members-list,.enemy-faction.members-list')
      || Array.from(document.querySelectorAll('.members-list')).find(node=>node.querySelector('.enemy > .attack')));
    const rows=list ? collectWarOpponents(list,war && new Set(war.targets)) : new Map();
    const attackCells=new Set(Array.from(rows.values(),row=>row.cell));
    for (const node of document.querySelectorAll('[data-fw-war-group]')) {
      if (node!==list || !groupWarStatuses) node.removeAttribute('data-fw-war-group');
    }
    if (list && groupWarStatuses) list.toggleAttribute('data-fw-war-group',true);
    syncWarHospital(war,rows);
    for (const controls of document.querySelectorAll('.fw-war-controls')) {
      if (!attackCells.has(controls.parentElement)) controls.remove();
    }
    for (const row of document.querySelectorAll('[data-fw-war-row]')) {
      if (!rows.has(row)) {
        row.removeAttribute('data-fw-war-row');
        row.removeAttribute('data-fw-war-order');
        row.style.removeProperty('--fw-war-rank');
      }
    }

    const hidden=new Set(), layout=new Set();
    if (warResize && warSizedList!==list) {
      warResize.disconnect();
      warSizedList=list;
      if (list) warResize.observe(list);
    }
    for (const scope of document.querySelectorAll('[data-fw-war-view]')) {
      if (!list || scope!==list.closest('.faction-war')) {
        scope.removeAttribute('data-fw-war-view');
        scope.removeAttribute('data-fw-war-solo');
        scope.removeAttribute('data-fw-war-plain');
        for (const node of scope.querySelectorAll('.fw-war-chain,.fw-war-presence')) node.remove();
        for (const node of scope.querySelectorAll('.fw-war-native-presence')) node.classList.remove('fw-war-native-presence');
      }
    }
    if (rows.size) {
      if (!warToolbar) warToolbar=createWarToolbar();
      const scope=list.closest('.faction-war');
      scope?.toggleAttribute('data-fw-war-view',true);
      scope?.toggleAttribute('data-fw-war-solo',!showWarAllies);
      scope?.toggleAttribute('data-fw-war-plain',!showWarHonors);
      syncWarSummary(scope,war);
      const entries=new Map((war?.entries || []).map(entry=>[entry.target,entry]));
      const header=list.closest('.enemy-faction')?.querySelector('.white-grad,.table-header')
        || (list.previousElementSibling?.matches('.white-grad,.table-header') ? list.previousElementSibling : null);
      bindWarStatusHeader(header);
      const anchor=header?.parentElement===list ? list : header || list;
      if (warToolbar.nextElementSibling!==anchor) anchor.before(warToolbar);
      const selected=rallySelection && [...rows.values()].find(row=>row.id===rallySelection.id);
      if (rallySelection && (!selected?.ready || war?.id!==rallySelection.warId)) closeWarRally();
      if (rallySelection) renderRallyDialog(entries.get(rallySelection.id));
      const available=[...rows.values()].some(row=>row.ready);
      const availability=available?'':(authenticated||sessionToken?'Waiting for ranked-war roster':'Connect War Relay to call');
      if (warAvailability.textContent!==availability) warAvailability.textContent=availability;
      for (const [row,{id,cell,name,ready}] of rows) {
        if (!row.hasAttribute('data-fw-war-row')) row.setAttribute('data-fw-war-row','');
        renderWarControls(cell,ready ? war.id : null,id,name,ready ? entries.get(id) : null);
      }
      const effectiveHidden=new Set(hiddenWarColumns);
      if (header?.querySelector(':scope > .attack')) {
        const width=list.getBoundingClientRect().width;
        const narrow=warPhone.matches || (width>0 && width<600);
        const columns=[
          ['.member,.members','minmax(0,1fr)'],
          [warColumnSelectors.level,narrow?'27px':'62px','level'],
          ['.ffscouter-header,.ffscouter-cell',narrow?'40px':'69px'],
          [warColumnSelectors.score,narrow?'32px':'67px','score'],
          [warColumnSelectors.status,narrow?'49px':'92px','status'],
          ['.attack',narrow?'106px':'174px'],
          [warColumnSelectors.activity,narrow?'26px':'64px','activity']
        ];
        const sample=rows.keys().next().value;
        const widthByCell=cell=>columns.find(([selector])=>cell.matches(selector));
        const present=Array.from(header.children, widthByCell).filter(column=>column
          && Array.from(sample.children).some(cell=>cell.matches(column[0])));
        let reserved=present.reduce((total,[,track,key])=>total+
          (effectiveHidden.has(key)?0:(parseInt(track,10)||90)),0);
        if (narrow && width>0) {
          // Keep the name, estimate and three actions visible when extra columns are selected.
          for (const key of ['activity','level','score','status']) {
            if (reserved<=width) break;
            const column=present.find(item=>item[2]===key);
            if (!column || effectiveHidden.has(key)) continue;
            effectiveHidden.add(key);
            reserved-=parseInt(column[1],10);
          }
        }
        const visible=present.filter(([, , key])=>!effectiveHidden.has(key));
        for (const line of [header,...rows.keys()]) {
          const lineCells=Array.from(line.children);
          const ordered=visible.map(([selector])=>lineCells.find(cell=>cell.matches(selector)));
          if (ordered.some(cell=>!cell)) continue;
          layout.add(line);
          const template=visible.map(([,track])=>track).join(' ');
          line.toggleAttribute('data-fw-war-compact',narrow);
          if (line.style.getPropertyValue('--fw-war-grid')!==template) line.style.setProperty('--fw-war-grid',template);
          line.setAttribute('data-fw-war-grid','');
          ordered.forEach((cell,index)=>{
            const position=String(index+1);
            if (cell.style.getPropertyValue('--fw-war-column')!==position) cell.style.setProperty('--fw-war-column',position);
          });
        }
      }
      const reduced=[...effectiveHidden].filter(key=>!hiddenWarColumns.has(key));
      const hint=warToolbar.querySelector('.fw-war-width-note');
      const text=reduced.length?'Hidden at this width: '+reduced.map(key=>optionalWarColumns.get(key)).join(', '):'';
      if (hint.textContent!==text) hint.textContent=text;
      hint.hidden=!reduced.length;
      for (const column of effectiveHidden) {
        const selector=warColumnSelectors[column];
        const heading=Array.from(header?.children || []).find(cell=>cell.matches(selector));
        if (heading) hidden.add(heading);
        for (const row of rows.keys()) {
          const cell=Array.from(row.children).find(cell=>cell.matches(selector));
          if (cell) hidden.add(cell);
        }
      }
    } else {
      warToolbar?.remove();
      warToolbar=null;
      closeWarRally();
    }
    for (const line of document.querySelectorAll('[data-fw-war-grid]')) {
      if (layout.has(line)) continue;
      line.removeAttribute('data-fw-war-grid');
      line.removeAttribute('data-fw-war-compact');
      line.style.removeProperty('--fw-war-grid');
      for (const cell of line.children) cell.style.removeProperty('--fw-war-column');
    }
    for (const cell of document.querySelectorAll('[data-fw-war-hidden]')) {
      if (!hidden.has(cell)) cell.removeAttribute('data-fw-war-hidden');
    }
    for (const cell of hidden) if (!cell.hasAttribute('data-fw-war-hidden')) cell.setAttribute('data-fw-war-hidden','');
  }

  function renderWarControls(cell,warId,id,name,entry) {
    let controls=cell.querySelector(':scope > .fw-war-controls');
    const pending=warPending.has(warId+':'+id);
    const signature=JSON.stringify([warId,id,entry,pending]);
    if (controls?.dataset.state===signature) return;
    if (!controls) {
      controls=element('span','fw-war-controls');
      cell.append(controls);
    }
    controls.dataset.state=signature;
    const button=(label,action,title=label)=>{
      const control=element('button','',label);
      control.type='button';
      control.setAttribute('aria-label',title);
      control.disabled=pending || !warId;
      control.onclick=event=>{
        event.stopPropagation();
        void coordinateTarget(warId,id,action,controls);
      };
      return control;
    };
    const ready=entry?.ready || [];
    let call;
    if (entry?.caller) {
      const label=entry.caller+(entry.attacking?' · Attacking':'');
      call=entry.ownCall ? button('','release',label+' · release your call') : element('b','','');
      call.append(element('span','fw-war-call-name',entry.caller));
      call.setAttribute('aria-label',entry.ownCall ? label+' · release your call' : label);
      call.classList.add(entry.ownCall?'fw-war-mine':'fw-war-claimed');
      if (entry.attacking) {
        call.classList.add('fw-war-attacking');
        call.append(element('small','fw-war-fighting','Attacking'));
      }
    } else {
      call=button('Call','call');
      if (ready.length) call.disabled=true;
    }
    const rally=button(ready.length?'Rally '+ready.length:'Rally','rally',
      ready.length?'Rallying: '+ready.join(', '):'Rally for '+name);
    if (ready.length) {
      rally.classList.add('fw-war-rally');
      if (entry.ownReady) rally.classList.add('fw-war-ready');
      rally.setAttribute('aria-haspopup','dialog');
      rally.onclick=event=>{
        event.stopPropagation();
        rallySelection={warId,id,name,controls};
        renderRallyDialog(entry);
      };
    }
    controls.replaceChildren(call,rally);
  }

  function closeWarRally() {
    rallySelection=null;
    rallyDialog?.remove();
    rallyDialog=null;
  }

  function renderRallyDialog(entry) {
    const selection=rallySelection;
    if (!selection) return;
    const pending=warPending.has(selection.warId+':'+selection.id);
    const ready=entry?.ready || [];
    const signature=JSON.stringify([selection.id,ready,entry?.ownReady,pending]);
    if (rallyDialog?.dataset.state===signature) return;
    const opening=!rallyDialog;
    if (opening) {
      rallyDialog=element('dialog','fw-war-dialog');
      rallyDialog.setAttribute('aria-label','Rally for '+selection.name);
      rallyDialog.addEventListener('close',closeWarRally,{once:true});
      document.body.append(rallyDialog);
    }
    rallyDialog.dataset.state=signature;
    const heading=element('strong','','Rally for '+selection.name);
    const list=element('ul','');
    for (const name of ready) list.append(element('li','',name));
    const toggle=element('button','',entry?.ownReady?'Leave rally':'Mark ready');
    toggle.type='button';
    toggle.disabled=pending;
    toggle.onclick=()=>void coordinateTarget(selection.warId,selection.id,entry?.ownReady?'clearRally':'rally',selection.controls);
    const close=element('button','','Done');
    close.type='button';
    close.onclick=()=>rallyDialog.close();
    const actions=element('div','fw-war-dialog-actions');
    actions.append(toggle,close);
    rallyDialog.replaceChildren(heading,element('p','',ready.length?ready.length+' ready':'Waiting for members'),list,actions);
    if (opening) rallyDialog.showModal();
  }

  async function coordinateTarget(warId,id,action,controls) {
    const slot=warId+':'+id;
    if (warPending.has(slot)) return;
    warPending.add(slot);
    warGeneration++;
    scheduleWarRender();
    let message='';
    try {
      const result=await relayAction({type:'rankedWar',warId,target:id,action},'/ranked-war');
      applyWarState(result);
    } catch (err) {
      message=err.message || 'Ranked-war update failed';
    } finally {
      warGeneration++;
      warPending.delete(slot);
      void pollRankedWar();
      if (warNote?.isConnected) {
        if (warNote.textContent!==message) warNote.textContent=message;
      } else if (message && controls.isConnected) {
        const feedback=element('small','',message);
        feedback.setAttribute('role','status');
        controls.after(feedback);
        setTimeout(()=>feedback.remove(),4000);
      }
      scheduleWarRender();
    }
  }

  function mountRankedWar() {
    if (location.pathname!=='/factions.php') return;
    const warStyle=element('style','');
    warStyle.textContent=`
      .fw-war-controls{display:grid;grid-template-columns:62px 51px;align-items:center;gap:3px;flex:0 0 auto;min-width:0;line-height:1.15}
      .fw-war-controls button,.fw-war-claimed{text-align:center}
      .fw-war-controls .fw-war-mine{color:#f0fff7;background:#156748;border-color:#8df2b8}
      .fw-war-claimed{background:#49276e;color:#f5e9ff;border:1px solid #bd91f6;border-radius:4px;padding:3px}
      .fw-war-claimed .fw-war-fighting{color:#ffdf8f}
      .fw-war-call-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .fw-war-fighting{display:block;color:#ffd486;font-size:9px;white-space:nowrap}
      .fw-war-rally{white-space:nowrap}
      .fw-war-controls .fw-war-ready{outline:1px solid #ffe27c}
      .fw-war-dialog{background:#242a2d;color:#f4f6f7;border:1px solid #63727a;border-radius:8px;width:min(340px,calc(100vw - 28px));box-sizing:border-box;padding:16px;font:14px/1.4 system-ui,sans-serif}
      .fw-war-dialog::backdrop{background:#0008}
      .fw-war-dialog p{margin:5px 0}
      .fw-war-dialog ul{max-height:40vh;overflow:auto;margin:8px 0;padding-left:22px}
      .fw-war-dialog-actions{display:flex;justify-content:flex-end;gap:8px}
      .fw-war-dialog button{background:#304851;color:#fff;border:1px solid #78929d;border-radius:4px;padding:7px 10px}
      .fw-war-name{display:none!important}
      [data-fw-war-plain] [data-fw-war-row]>.member{display:flex!important;align-items:center;gap:5px}
      [data-fw-war-plain] [data-fw-war-row]>.member [class*="honorWrap"]{display:none!important}
      [data-fw-war-plain] [data-fw-war-row]>.member>[class*="userInfoBox"]{display:flex!important;align-items:center;gap:3px;flex:0 0 auto;width:auto!important;min-width:0!important;max-width:none!important}
      [data-fw-war-plain] [data-fw-war-row]>.member>.fw-war-name{display:block!important;flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:600 12px/1.3 system-ui,sans-serif;color:#cad1d7;text-decoration:none}
      [data-fw-war-plain] .fw-war-name[data-presence="online"]{color:#85d88d!important}
      [data-fw-war-plain] .fw-war-name[data-presence="idle"]{color:#f4c16b!important}
      [data-fw-war-plain] .fw-war-name[data-presence="offline"]{color:#cad1d7!important}
      @media(max-width:580px){
        [data-fw-war-plain] [data-fw-war-row]>.member [class*="factionWrap"]{display:none!important}
        [data-fw-war-plain] [data-fw-war-row]>.member>.fw-war-name{font-size:11px}
        [data-fw-war-plain] [data-fw-war-row]>.member{gap:3px}
      }
      [data-fw-war-solo]>.enemy-faction{display:block!important;float:none!important;width:100%!important;max-width:none!important}
      [data-fw-war-solo]>.your-faction{display:none!important}
      [data-fw-war-solo]>.faction-names{
        display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr));
        width:100%!important;max-width:100%!important;height:auto!important;box-sizing:border-box;
      }
      [data-fw-war-solo]>.faction-names>.name{
        display:grid!important;grid-template-columns:minmax(0,1fr) auto;align-content:center;align-items:center;
        column-gap:5px;row-gap:2px;float:none!important;position:relative!important;inset:auto!important;
        transform:none!important;width:100%!important;min-width:0!important;max-width:100%!important;
        height:auto!important;min-height:36px;box-sizing:border-box;padding:4px 7px!important;overflow:hidden;
      }
      [data-fw-war-solo]>.faction-names>.name>:first-child{
        position:static!important;float:none!important;width:auto!important;min-width:0!important;max-width:100%!important;
        margin:0!important;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;text-align:left;
      }
      [data-fw-war-solo]>.faction-names>.name>.score{
        position:static!important;inset:auto!important;transform:none!important;float:none!important;width:auto!important;
        min-width:0!important;max-width:100%!important;margin:0!important;text-align:right;white-space:nowrap;
        font-variant-numeric:tabular-nums;
      }
      [data-fw-war-solo]>.faction-names>.clear{display:none!important}
      .fw-war-chain{display:block;grid-column:1 / -1;color:inherit;font:700 13px/1.25 system-ui,sans-serif;text-align:left;font-variant-numeric:tabular-nums}
      .fw-war-chain.fw-war-chain-urgent{color:#ffd08b}
      .fw-war-native-presence{display:none!important}
      .fw-war-presence{display:flex;flex-wrap:wrap;justify-content:center;gap:3px 10px;padding:4px;font:650 11px/1.3 system-ui,sans-serif}
      .fw-war-presence-online{color:#85d88d}
      .fw-war-presence-idle{color:#f4c16b}
      .fw-war-presence-offline{color:#cad1d7}
      @media(max-width:580px){
        [data-fw-war-solo]>.faction-names>.name>:first-child,[data-fw-war-solo]>.faction-names>.name>.score{font-size:12px!important}
      }
      .fw-war-controls button,.fw-war-controls b{box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;font:600 11px/1.15 system-ui,sans-serif}
      .fw-war-controls button{min-height:22px;padding:2px 3px;border:1px solid #687a83;border-radius:4px;background:#263841;color:#f1f5f7;cursor:pointer}
      .fw-war-controls button:disabled{opacity:.55;cursor:wait}
      .fw-war-controls .fw-war-rally{border-color:#c19942;background:#533d12;color:#fff1a6}
      [data-fw-war-row]{height:auto!important;min-height:34px}
      [data-fw-war-row]>.attack{height:auto!important;min-width:0}
      [data-fw-war-hidden]{display:none!important}
      .fw-war-toolbar{display:flex;align-items:flex-start;flex-wrap:wrap;gap:4px 12px;padding:6px 8px;font:12px/1.35 system-ui,sans-serif}
      .fw-war-toolbar summary{cursor:pointer;font-weight:600}
      .fw-war-availability{color:inherit;opacity:.8}
      .fw-war-options{display:flex;flex-wrap:wrap;gap:6px 12px}
      .fw-war-options label{display:flex;align-items:center;gap:3px}
      [data-fw-war-grid]{display:grid!important;grid-template-columns:var(--fw-war-grid);grid-auto-flow:column;align-items:stretch;min-height:34px!important}
      [data-fw-war-grid]>*{grid-column:var(--fw-war-column);grid-row:1;box-sizing:border-box;width:auto!important;min-width:0!important;max-width:none!important}
      [data-fw-war-grid]>.clear{display:none!important}
      [data-fw-war-grid].white-grad>div{padding-inline:3px!important}
      [data-fw-war-compact][data-fw-war-grid]{min-height:29px!important}
      [data-fw-war-compact][data-fw-war-grid]>*{min-height:0!important}
      [data-fw-war-row]>.ffscouter-cell{
        align-self:center;justify-self:center;box-sizing:border-box;max-width:100%!important;
        padding:2px 3px!important;margin:0!important;border:0!important;border-radius:4px;
        border-left:2px solid var(--fw-est-tint,#75808a)!important;
        background:#252a30!important;
        background:color-mix(in srgb,var(--fw-est-tint,#75808a) 18%,#252a30)!important;
        color:#edf2f7!important;font:650 10px/1.2 system-ui,sans-serif!important;
        white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
      }
      [data-fw-war-grid]>:is(.level,.ffscouter-cell,.points,.score,.status){text-align:center;overflow:hidden;text-overflow:ellipsis}
      [data-fw-war-grid]>.member{overflow:hidden}
      [data-fw-war-grid]>.attack{display:flex!important;align-items:center;justify-content:flex-start;gap:5px;padding:3px 5px!important}
      [data-fw-war-grid]>.attack>:not(.fw-war-controls){flex:0 0 auto;order:-1}
      [data-fw-war-group]{display:flex!important;flex-direction:column}
      [data-fw-war-group]>[data-fw-war-order]{order:var(--fw-war-rank,0)}
      [data-fw-war-row]>.status[data-fw-war-timed]{font-size:0!important}
      [data-fw-war-timed]>:not(.fw-war-hospital){display:none!important}
      .fw-war-hospital{font:650 11px/1.1 system-ui,sans-serif;color:#ffaeaa;white-space:nowrap;font-variant-numeric:tabular-nums}
      [data-fw-war-compact] .fw-war-hospital{font-size:9px}
      [data-fw-war-compact][data-fw-war-grid]>:is(.points,.score){font:600 9px/1.15 system-ui,sans-serif;padding-inline:1px!important;font-variant-numeric:tabular-nums}
      @media(max-width:580px){
        [data-fw-war-view] .enemy-faction .members-list{padding-bottom:calc(46px + env(safe-area-inset-bottom,0px))}
      }
      [data-fw-war-grid]{width:100%!important}
      [data-fw-war-grid].white-grad>.attack::after{content:' / Call / Rally';white-space:pre}
      [data-fw-war-compact][data-fw-war-grid]>.attack{gap:2px;padding:1px 2px!important;min-width:0}
      [data-fw-war-compact][data-fw-war-grid]>.attack>:not(.fw-war-controls){font-size:10px;white-space:nowrap}
      [data-fw-war-compact][data-fw-war-grid].white-grad>.attack::after{content:none}
      [data-fw-war-compact] .fw-war-controls{grid-template-columns:32px 36px;gap:2px}
      [data-fw-war-compact] .fw-war-controls button,[data-fw-war-compact] .fw-war-controls b{
        min-height:22px;min-width:0;padding:1px 2px;line-height:1;font-size:9px;white-space:nowrap
      }
      [data-fw-war-compact] .fw-war-attacking{display:flex;align-items:center;justify-content:center;gap:1px}
      [data-fw-war-compact] .fw-war-fighting{display:inline;font-size:0}
      [data-fw-war-compact] .fw-war-fighting::after{content:'⚔';font-size:9px}
      [data-fw-war-compact][data-fw-war-grid]>.status{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;padding-inline:2px!important}
      .fw-war-width-note{opacity:.8}
    `;
    document.head.append(warStyle);
    if (typeof ResizeObserver==='function') warResize=new ResizeObserver(scheduleWarRender);
    new MutationObserver(scheduleWarRender).observe(document.body,{childList:true,subtree:true});
    window.addEventListener('hashchange',()=>{
      warFastAt=0; warGeneration++;
      void pollRankedWar();
      scheduleWarRender();
    });
    warPhone.addEventListener?.('change',()=>{
      if (!warColumnPrefsSaved) {
        hiddenWarColumns=new Set(warPhone.matches?['level','score','activity']:[]);
        warToolbar?.remove(); warToolbar=null;
      }
      scheduleWarRender();
    });
    setInterval(pollRankedWar,900);
    setInterval(()=>{if (!document.hidden) tickWarChains(); tickWarHospital();},1000);
    window.addEventListener('storage',event=>{
      if (event.key===warColumnSlot) { readWarColumns(event.newValue || '[]'); warToolbar?.remove(); warToolbar=null; scheduleWarRender(); }
    });
    document.addEventListener('visibilitychange',scheduleWarRender);
    setInterval(scheduleWarRender,3000);
    scheduleWarRender();
  }


  function options(select,list) {
    const sig=JSON.stringify(list);
    if(select.dataset.options===sig)return;
    const selected=[...select.selectedOptions].map(o=>o.value);
    select.replaceChildren(...list.map(([id,name])=>new Option(name,id)));
    for(const o of select.options)if(selected.includes(o.value))o.selected=true;
    select.dataset.options=sig;
  }
  function durationSelect(){const s=element('select','');for(let n=30;n<=720;n+=30)s.add(new Option((n>=60?Math.floor(n/60)+'h ':'')+(n%60?n%60+'m':''),String(n)));return s;}
  function takeOver(role){if(!takeoverDialog)return;const select=durationSelect(),confirm=element('button','','Take over'),cancel=element('button','','Cancel'),msg=element('p','','Choose your availability');confirm.onclick=async()=>{confirm.disabled=true;const ok=await sendAction('takeover','Take over',role,undefined,{minutes:Number(select.value)});if(ok)takeoverDialog.hidden=true;else{msg.textContent=notice.textContent;confirm.disabled=false;}};cancel.onclick=()=>takeoverDialog.hidden=true;takeoverDialog.replaceChildren(element('h4','','Take over '+role),msg,select,confirm,cancel);takeoverDialog.hidden=false;}
  function buildOps() {

    opsBox=element('details','headcount');
    opsBox.append(element('summary','','Energy headcount'),element('div','readings'));
    assignments=element('details','assignments');
    assignments.append(element('summary','','Member orders and chain watch'));
    watchList=element('select','');watchList.multiple=true;watchList.size=4;
    const enable=element('button','','Build chain · watch selected');
    enable.onclick=()=>sendAction('watch','Watch enemies','',[...watchList.selectedOptions].map(o=>o.value));
    const disable=element('button','','Stop enemy watch');disable.onclick=()=>sendAction('watch','Stop watching enemies');
    watchSection=element('details','assignments');watchSection.append(element('summary','','Enemy watch'),watchList,enable,disable);
    watcherSettings=element('div','orderGroup');primarySelect=element('select','');secondarySelect=element('select','');primaryDuration=durationSelect();secondaryDuration=durationSelect();const saveWatch=element('button','','Save watchers');saveWatch.onclick=()=>{if(primarySelect.value&&primarySelect.value===secondarySelect.value){notice.textContent='Choose two different members';return;}sendAction('member','Set chain watchers','',[primarySelect.value,secondarySelect.value],{durations:[Number(primaryDuration.value),Number(secondaryDuration.value)]});};const pLabel=element('label','','Primary');pLabel.append(primarySelect,primaryDuration);const sLabel=element('label','','Secondary');sLabel.append(secondarySelect,secondaryDuration);watcherSettings.append(element('h4','','Chain watchers'),pLabel,sLabel,saveWatch);assignments.append(watcherSettings);panel.insertBefore(watchSection,output);
    rosterTabs.append(opsBox);opsBox.hidden=true;panel.insertBefore(assignments,output);
  }
  let opsKey='', watchSection, guard, personalHeader, rosterTabs, headerRect, roomTabs, primarySelect, secondarySelect, watcherSettings, activeOrders, watcherSignature='', slotSignature='';
  function findTornLogo(){
    const scope='header,[role="banner"],#header,#headerroot,#header-root,#top-header,.header-wrapper,.header-wrap,[class*="headerWrapper"],[class*="headerRoot"]';
    const selectors='#logo,a[href="/index.php"],a[href="/"],a[href="https://www.torn.com/index.php"],[class*="logo___"],[class*="logoWrapper"],.logo';
    const main=safeContent();
    const nodes=[...document.querySelectorAll(selectors)].filter(n=>{
      if(main?.contains(n)||n.closest('#mainContainer,#sidebarroot,main,[role="main"],.content-wrapper'))return false;
      const header=n.closest(scope);
      const link=n.matches('a')?n:n.closest('a')||n.querySelector('a');
      let home=false;try{const u=new URL(link?.href||'',location.href);home=!!link&&u.origin===location.origin&&(u.pathname==='/index.php'||u.pathname==='/')&&!u.search&&!u.hash;}catch{}
      const explicit=n.id==='logo'||!!n.querySelector('img[alt="Torn" i],img[alt="Torn City" i]')||/^torn(?: city)?(?: logo)?$/i.test(n.getAttribute('aria-label')||n.getAttribute('title')||n.getAttribute('alt')||n.textContent.trim());
      return (header&& (home||explicit))||(home&&explicit);
    });
    const sized=nodes.map(n=>({n,r:n.getBoundingClientRect()})).filter(({n,r})=>r.width>=45&&r.width<=260&&r.height>=20&&r.height<=135&&getComputedStyle(n).display!=='none'&&getComputedStyle(n).visibility!=='hidden');
    sized.sort((a,b)=>b.r.width*b.r.height-a.r.width*a.r.height);
    return sized[0]?.n||null;
  }
  let tornLogoAnchor=null,logoOverlayHost=null,logoPositionRestore=null;
  function detachLogoOrder(){
    if(logoOverlayHost?.parentNode)logoOverlayHost.remove();
    if(logoPositionRestore){
      const {node,value,priority}=logoPositionRestore;
      if(node.style.getPropertyValue('position')==='relative'&&node.style.getPropertyPriority('position')===''){
        if(value)node.style.setProperty('position',value,priority);else node.style.removeProperty('position');
      }
      logoPositionRestore=null;
    }
    tornLogoAnchor=null;
    if(personalHeader)personalHeader.hidden=true;
  }
  function placePersonal(){
    if(!personalHeader||!logoOverlayHost)return;
    if(!roomView()){detachLogoOrder();return;}
    if(!order?.text||order.coverLogo===false){detachLogoOrder();return;}
    // Anchor to the actual header element, not viewport coordinates. Native
    // scrolling, sticky headers and WebView clipping now move both together.
    if(!tornLogoAnchor?.isConnected||logoOverlayHost.parentElement!==tornLogoAnchor){
      detachLogoOrder();
      const node=findTornLogo();
      if(!node||!node.isConnected||/^(IMG|INPUT|BR|HR|SVG|VIDEO|CANVAS)$/i.test(node.tagName))return;
      const css=getComputedStyle(node);
      if(css.position==='static'){
        logoPositionRestore={node,value:node.style.getPropertyValue('position'),priority:node.style.getPropertyPriority('position')};
        node.style.setProperty('position','relative');
      }
      tornLogoAnchor=node;
      node.append(logoOverlayHost);
    }
    const r=tornLogoAnchor.getBoundingClientRect(),css=getComputedStyle(tornLogoAnchor);
    if(r.width<45||r.width>260||r.height<20||r.height>135||css.display==='none'||css.visibility==='hidden'){detachLogoOrder();return;}
    const severity=['danger','warning','safe','neutral'].includes(order.severity)?order.severity:'neutral';
    const cls='personalHeader logoOrder severity-'+severity+(order.pulse?' orderPulse':'');
    if(personalHeader.className!==cls)personalHeader.className=cls;
    if(personalHeader.textContent!==order.text){personalHeader.textContent=order.text;personalHeader.title=order.text;}
    const font=Math.max(8,Math.min(20,r.height*.34,r.width/Math.max(5,Math.min(20,order.text.length)*.52)));
    const size=font.toFixed(2)+'px';
    if(personalHeader.style.fontSize!==size)personalHeader.style.fontSize=size;
    personalHeader.hidden=false;
  }
  let flowHost, roomHost, newsControl, watcherNode, flowRoot;
  function safeContent(){const candidates=document.querySelectorAll('#mainContainer > .content-wrapper[role="main"],#mainContainer > .content-wrapper,.content-wrapper[role="main"],main[role="main"],main');for(const n of candidates){if(n.id==='mainContainer'||n.closest('#sidebarroot')||n.querySelector('#sidebarroot,#mainContainer')||n===document.body)continue;return n;}return null;}
  function desktopLayout(){return !pdaAvailable()&&innerWidth>=760;}
  function mountRoom(){if(!roomView())return false;const main=safeContent();if(!main||!roomHost)return false;
    if(location.pathname==='/factions.php'){
      // Keep both injected hosts outside the native faction application's
      // positioned descendants, in the same normal-flow content column.
      const firstNative=[...main.children].find(n=>n!==roomHost&&n!==flowHost);
      if(roomHost.parentElement!==main||(firstNative&&roomHost.nextElementSibling!==firstNative)){
        if(firstNative)main.insertBefore(roomHost,firstNative);else main.append(roomHost);
      }
    }else if(roomHost.parentElement!==main){const heading=main.querySelector(':scope > .content-title');if(heading)heading.after(roomHost);else main.prepend(roomHost);}
    return true;}
  let attackWarningHost,attackWarningText;
  const bonusMilestones=[10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000];
  function attackWarning(ops,order,id,now){
    const count=Number(ops.chain?.count)||0,active=count>0&&Number(ops.chain?.endsAt)>now;
    const next=active?bonusMilestones.find(n=>n>count):undefined,remaining=next===undefined?Infinity:next-count;
    const inside=/\bINSIDE(?: HITS)? ONLY\b/i.test(order?.text||'')||(ops.instructions||[]).some(x=>/\bINSIDE(?: HITS)? ONLY\b/i.test(x));
    const known=!!ops.enemyRosterFresh&&!!id,enemy=known&&(ops.enemyIds||[]).some(x=>String(x)===String(id));
    if(ops.warActive){
      if(remaining<=10)return {text:remaining===1?'INSIDE ONLY · BONUS #'+next+' NEXT':'INSIDE HITS ONLY · '+next+' bonus in '+remaining+' hits',urgent:remaining===1};
      if(inside&&known&&!enemy)return {text:'INSIDE ONLY · Outside target',urgent:true};
    }else if(remaining<=10)return {text:remaining===1?'CHAIN BONUS #'+next+' NEXT':'Chain bonus #'+next+' in '+remaining+' hits',urgent:remaining===1};
    return null;
  }
  let tickerAnchor=null;
  function findAttackTicker(){
    const candidates=[...document.querySelectorAll('#news-ticker,#newsTicker,#ticker,[class*="newsTicker"],[class*="news-ticker"],[class*="ticker"],[class*="Ticker"]')];
    const main=safeContent();
    return candidates.filter(n=>{if(main?.contains(n)||n.closest('#sidebarroot'))return false;const r=n.getBoundingClientRect();return r.width>=180&&r.height>=12&&r.height<=65&&getComputedStyle(n).visibility!=='hidden'&&getComputedStyle(n).display!=='none';}).sort((a,b)=>{const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return y.width-x.width||x.height-y.height;})[0]||null;
  }
  function positionAttackTicker(){
    if(!attackWarningHost||attackWarningHost.hidden)return;
    if(!tickerAnchor?.isConnected)tickerAnchor=findAttackTicker();
    const r=tickerAnchor?.getBoundingClientRect();
    const st=attackWarningHost.style;
    if(r&&r.width>0&&r.height>0){st.left=Math.max(0,r.left)+'px';st.top=r.top+'px';st.width=Math.max(0,Math.min(innerWidth,r.right)-Math.max(0,r.left))+'px';st.height=r.height+'px';st.transform='none';attackWarningText.style.height='100%';attackWarningText.style.borderRadius='0';attackWarningText.style.display='flex';attackWarningText.style.alignItems='center';attackWarningText.style.justifyContent='center';st.visibility=r.bottom<=0||r.top>=innerHeight?'hidden':'visible';}
    else{st.left='50%';st.top='max(4px,env(safe-area-inset-top))';st.width='max-content';st.height='auto';st.transform='translateX(-50%)';st.visibility='visible';attackWarningText.style.height='auto';attackWarningText.style.borderRadius='4px';}
  }
  window.addEventListener('scroll',positionAttackTicker,{capture:true,passive:true});window.addEventListener('resize',positionAttackTicker);
  function updateAttackWarning(){
    const id=new URLSearchParams(location.search).get('user2ID'),warning=attackWarning(ops,order,id,Date.now());
    if(!warning){if(attackWarningHost)attackWarningHost.hidden=true;tickerAnchor=null;return;}
    if(!attackWarningHost){attackWarningHost=document.createElement('div');attackWarningHost.id='fw-attack-warning';attackWarningHost.style.cssText='position:fixed;z-index:2147483646;max-width:100vw;pointer-events:none;margin:0;padding:0';const root=attackWarningHost.attachShadow({mode:'closed'});const css=element('style','');css.textContent='.warning{box-sizing:border-box;font:700 12px/1.2 Arial,sans-serif;background:#563b14;color:#ffe4a3;border:1px solid #d5a34e;padding:3px 6px;text-align:center;overflow:hidden}.warning.urgent{background:#66292c;color:#fff;border-color:#ef7777}';attackWarningText=element('div','warning');attackWarningText.setAttribute('role','status');root.append(css,attackWarningText);document.documentElement.append(attackWarningHost);}
    attackWarningHost.hidden=false;attackWarningText.classList.toggle('urgent',warning.urgent);if(attackWarningText.textContent!==warning.text)attackWarningText.textContent=warning.text;positionAttackTicker();
  }
  function positionFlow(){
    if(!flowHost||!roomHost)return;
    const war=isWarView(), showRoom=roomView();
    if(!showRoom){
      roomHost.hidden=true;roomHost.style.setProperty('display','none','important');flowHost.hidden=true;flowHost.style.setProperty('display','none','important');detachLogoOrder();
      for(const d of [activityDialog,takeoverDialog,orderHistoryBox])if(d)d.hidden=true;
      updateAttackWarning();return;
    }
    roomHost.style.removeProperty('display');if(attackWarningHost)attackWarningHost.hidden=true;
    roomHost.hidden=!showRoom;
    owner.hidden=!order||(!order.allPages&&location.pathname!=='/factions.php'&&order.allPages===false);
    panel.hidden=!showRoom;
    if(showRoom)mountRoom();
    if(!war)flash.hidden=true;
    const hasContent=[flash,attackAlert,guard,watcherNode].some(n=>n&&!n.hidden)||!!extras?.children.length;
    if(!hasContent){flowHost.hidden=true;flowHost.style.setProperty('display','none','important');return;}
    const main=safeContent();
    if(location.pathname==='/factions.php'&&main&&roomHost.parentElement===main){if(flowHost.parentElement!==main||flowHost.nextElementSibling!==roomHost)main.insertBefore(flowHost,roomHost);flowHost.hidden=false;flowHost.style.setProperty('display','block','important');return;}
    if(desktopLayout()){if(main){if(main.firstElementChild!==flowHost)main.prepend(flowHost);flowHost.hidden=false;flowHost.style.setProperty('display','block','important');}else{flowHost.hidden=true;flowHost.style.setProperty('display','none','important');}return;}
    const row=visibleIconRow();
    let anchor=row;
    // Escape fixed-height header wrappers and insert in the normal page flow.
    if(anchor){for(let p=anchor.parentElement;p&&p!==document.body;p=p.parentElement){
      const css=getComputedStyle(p),r=p.getBoundingClientRect();
      if(r.height>360)break;
      if(/^(fixed|absolute|sticky)$/.test(css.position)||/hidden|clip/.test(css.overflowY)||/flex|grid/.test(css.display)||p.clientHeight<p.scrollHeight-2)anchor=p;
    }}
    if(anchor?.parentElement && anchor.parentElement.id!=='mainContainer' && anchor.parentElement!==document.body && !anchor.closest('#sidebarroot') && !anchor.querySelector('#sidebarroot') && !flowHost.contains(anchor) && !roomHost.contains(anchor) && !/^(fixed|absolute)$/.test(getComputedStyle(anchor.parentElement).position) && !/flex|grid/.test(getComputedStyle(anchor.parentElement).display)){
      if(anchor.nextElementSibling!==flowHost)anchor.after(flowHost);
    }else if(main && !flowHost.contains(main) && !/^(fixed|absolute)$/.test(getComputedStyle(main).position)){
      if(main.firstElementChild!==flowHost)main.prepend(flowHost);
    }
    flowHost.hidden=!flowHost.isConnected;
    flowHost.style.setProperty('display',flowHost.hidden?'none':'block','important');

  }

  function renderOps() {
    if(!extras || !opsBox || !flowRoot || !roomHost || !personalHeader)return;
    const personal=null;
    const lines=[...(ops.instructions || [])];
    
    const signal=JSON.stringify([lines,personal?.at,personal?.text]);
    if(signal!==previousSignal){
      const first=previousSignal===null;
      previousSignal=signal;
      extras.replaceChildren(...lines.map(line=>element('div','signal',line)));
      if((lines.length || (personal && !personal.cleared)) && (!first || (personal && Date.now()-personal.at<30000))){
        dismissFlash();flash.replaceChildren(element('small','','WAR DIRECTION'),element('b','command',lines.length?lines.join(' · '):personal.text));showFlash();
      }
    }
    const secs=Math.max(0,Math.ceil(((ops.chain?.endsAt||0)-Date.now())/1000));const timer=ops.chain?.endsAt?Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0'):'--:--';
    const watchers='🔗 '+(ops.chain?.count||0)+' · '+(ops.chain?.count?timer:'Inactive')+' · '+(ops.claim?ops.claim.name+' next':'Unclaimed');
    let watcher=watcherNode;if(!watcher){watcher=watcherNode=element('div','watchers');flowRoot.append(watcher);}
    const slots=ops.watchSlots||{primary:ops.watchers?.[0],secondary:ops.watchers?.[1]};
    const watchSig=JSON.stringify([slots,ops.watchUntil,ops.takeover,ops.watcherEnergy,ops.claim,ops.canClaim,ops.backupOpen,me?.name,sharedMembers.filter(m=>Object.values(slots).includes(m.name)).map(m=>[m.name,m.page,m.presence,m.seenAt,m.tornLastAt])]);
    const unavailable=Object.values(slots).filter(Boolean).some(name=>{const m=(ops.watcherEnergy||[]).find(v=>v.name===name);return !m?.online || m.idle || !Number.isFinite(m.energy) || m.energy<25;});
    watcher.classList.toggle('watchWarning',unavailable);
    watcher.hidden=!slots.primary&&!slots.secondary&&!ops.claim&&!ops.chain?.count;
    if(watcherSignature!==watchSig||!watcher.firstChild){watcherSignature=watchSig;const heading=element('div','watchTitle');const grid=element('div','watchGrid');for(const [role,name] of Object.entries(slots)){if(!name&&!ops.takeover?.[role])continue;const m=(ops.watcherEnergy||[]).find(v=>v.name===name);const card=element('div','watchMember');card.classList.toggle('watchUnavailable',!m?.online||m.idle||!Number.isFinite(m.energy)||m.energy<25);card.title=!m?.online?'Offline':m.idle?'Idle':!Number.isFinite(m.energy)?'Energy unknown':m.energy<25?'Insufficient energy':'Ready';card.append(element('span','watchName',(role==='primary'?'P':'S')+' · '+(name||'Vacant')),element('span','watchEnergy','⚡'+(m?.energy??'?')+'/'+(m?.maxEnergy??'?')));const liveMember=sharedMembers.find(v=>v.name===name);if(liveMember?.page)card.append(element('span','watchPage',liveMember.page));if(name){const stats=element('div','watchMetrics');stats.append(element('span','','Hits '+metricHits(m)),liveMetric('cooldown',m?.medicalUntil,'Med '));const health=hpBar('HP',m?.life,m?.maxLife,true,!!m?.at&&Date.now()-m.at>90000);health.classList.add('watchHealth');card.append(health,stats);}if(!m?.online)card.append(element('span','watchProblem','OFFLINE'));else if(m.idle)card.append(element('span','watchProblem','IDLE'));else if(!Number.isFinite(m.energy)||m.energy<25)card.append(element('span','watchProblem',Number.isFinite(m.energy)?'LOW E':'UNKNOWN E'));if(name&&ops.watchUntil?.[role]){const until=element('span','watchPage watchExpiry');until.dataset.until=String(ops.watchUntil[role]);card.append(until);};if(ops.takeover?.[role]){const take=element('button','claim',name?'Take over':'Claim '+role);take.onclick=()=>takeOver(role);card.append(take);}if(name&&name===me?.name){const resign=element('button','claim resign','Leave role');resign.onclick=async()=>{if(!window.confirm('Release your '+role+' watcher appointment?'))return;resign.disabled=true;const ok=await sendAction('releaseWatcher','Release watcher',role);if(!ok&&resign.isConnected)resign.disabled=false;};card.append(resign);}grid.append(card);}watcher.replaceChildren(heading,grid);
    }
    const watchHeading=watcher.firstChild;watchHeading.replaceChildren(document.createTextNode('🔗 '+(ops.chain?.count||0)+' | '),element('span',ops.chain?.count&&ops.chain?.endsAt&&secs<60?'chainUrgent':'',ops.chain?.count?timer:'Inactive'),document.createTextNode(' | '+(ops.chain?.count?(bonusMilestones.find(n=>n>ops.chain.count)?(bonusMilestones.find(n=>n>ops.chain.count)-ops.chain.count)+' hits to bonus':'No next bonus'):'No active bonus')));refreshMetrics(watcher);refreshMetrics(presence);refreshMetrics(opsBox);for(const row of presence.querySelectorAll('[data-offline-since]')){const sec=Math.max(0,Math.floor((Date.now()-Number(row.dataset.offlineSince))/1000));if(sec>=30)row.remove();else {const label=row.querySelector('.offlineCountdown');if(label)label.textContent='Offline';}}
    for(const node of watcher.querySelectorAll('[data-until]')){const end=Number(node.dataset.until),minutes=Math.max(0,Math.ceil((end-Date.now())/60000));const left=minutes<60?minutes+'m':Math.floor(minutes/60)+'h '+String(minutes%60).padStart(2,'0')+'m';node.textContent='Until '+new Date(end).toISOString().slice(11,16)+' TCT · '+left+' left';}
    placePersonal(personal);
    const fallbackOrder=null;
    if(fallbackOrder&&personalHeader?.hidden){let fallback=extras.querySelector('.personalFallback');if(!fallback){fallback=element('div','signal personalFallback');extras.prepend(fallback);}fallback.textContent=fallbackOrder.text;fallback.classList.toggle('personalOrder',fallbackOrder===personal);}else extras.querySelector('.personalFallback')?.remove();
    positionFight();positionFlow();
    if(roomTabs){let selected=roomTabs.querySelector('.selected')?.dataset.tab;if((selected==='Orders'&&!(me?.canOrder??me?.leader))||(selected==='Watch'&&(!me?.leader||!ops.warActive))){roomTabs.querySelector('[data-tab="Online"]')?.click();return;}assignments.hidden=!me?.leader||selected!=='Orders';opsBox.hidden=selected!=='Energy';leaders.hidden=!(me?.canOrder??me?.leader)||selected!=='Orders';for(const label of ['Orders','Watch']){const b=roomTabs.querySelector('[data-tab="'+label+'"]');if(b)b.hidden=label==='Orders'?!(me?.canOrder??me?.leader):!me?.leader||!ops.warActive;}}
    watchSection.hidden=!me?.leader || !ops.warActive || (roomTabs && roomTabs.querySelector('.selected')?.dataset.tab!=='Watch');
    if(guard)guard.hidden=true;
    positionFlow();
    if(!panel.open)return;
    if(me?.leader){

    const before=watchList.dataset.options;
    options(watchList,(ops.enemies || []).map(m=>[m.id,m.name+(m.online?' · online':'')]));
    if(before!==watchList.dataset.options)for(const o of watchList.options)o.selected=(ops.watchIds || []).includes(o.value);
    const list=[['','Unassigned'],...(ops.members||[]).map(n=>[n,n])];options(primarySelect,list);options(secondarySelect,list);const slotKey=JSON.stringify(ops.watchSlots||{});if(slotSignature!==slotKey){slotSignature=slotKey;primarySelect.value=ops.watchSlots?.primary||'';secondarySelect.value=ops.watchSlots?.secondary||'';}

    }
    const members=ops.resources || [], now=Date.now();
    const isFresh=m=>Number.isFinite(m.at)&&now-m.at<=(m.online?90000:360000);
    const connected=members.filter(m=>m.online);
    const fresh=connected.filter(m=>isFresh(m)&&Number.isFinite(m.energy));
    const ready=fresh.filter(m=>m.energy>=25&&/^(ok|okay)$/i.test(m.status||''));
    const sum=list=>list.reduce((n,m)=>n+m.energy,0);
    const hits=list=>list.reduce((n,m)=>n+Math.floor(Math.max(0,m.energy)/25),0);
    const label='⚡ '+sum(fresh)+'E connected · '+hits(ready)+' ready hits';
    if(roomTabs)roomTabs.dataset.energy=label;
    opsBox.firstChild.textContent=label;
    const compact=pdaAvailable()||(roomHost.clientWidth||innerWidth)<650;
    const sig=JSON.stringify([members,ready.length,energySort,rosterFilters.energy,connectedEnergyOnly,compact,sharedMembers.map(m=>[m.id,m.level,m.relayMinutes]),Math.floor(now/5000)]);
    if(sig===opsKey||opsBox.lastChild.querySelector('.rosterSettings'))return;opsKey=sig;
    const readings=opsBox.lastChild;
    const totals=element('div','energyTotals');
    for(const [name,value,sub] of [['Connected E',sum(fresh),connected.length+' connected'],['Ready hits',hits(ready),sum(ready)+' E · '+ready.length+' members'],['Offline E',sum(members.filter(m=>!m.online&&isFresh(m)&&Number.isFinite(m.energy))),members.filter(m=>!m.online&&isFresh(m)&&Number.isFinite(m.energy)).length+' fresh readings']]){
      const cell=element('div','energyTotal');cell.append(element('small','',name),element('b','',String(value)),element('small','energySummarySub',sub));totals.append(cell);
    }
    const toolbar=element('div','energyToolbar'),scope=element('div','energyScope');
    for(const [only,name] of [[true,'Connected ('+connected.length+')'],[false,'All ('+members.length+')']]){
      const button=element('button',connectedEnergyOnly===only?'selected':'',name);button.setAttribute('aria-pressed',String(connectedEnergyOnly===only));button.onclick=()=>{connectedEnergyOnly=only;opsKey=null;renderOps();};scope.append(button);
    }
    toolbar.append(scope,rosterControls('energy'));
    const table=element('div',compact?'chainEnergyList':'chainEnergyDesktop');
    if(!compact){const header=element('div','chainEnergyGrid chainEnergyHead');for(const name of ['Member','Energy / hits','🍻 Booster','💉 Medical','💊 Drug','HP'])header.append(element('span','',name));table.append(header);}
    const rows=members.map(v=>({v,m:sharedMembers.find(m=>m.id===v.id)||v})).filter(({v})=>(!connectedEnergyOnly||v.online)&&rosterMatches(v,rosterFilters.energy)).sort((a,b)=>rosterCompare(a,b,energySort));
    for(const {v:m,m:shared} of rows){
      const stale=!isFresh(m),row=element('div',compact?'chainEnergyCard':'chainEnergyGrid');
      row.classList.toggle('chainEnergyStale',stale);
      const person=element('div','chainEnergyPerson'),name=element('div','chainEnergyName');
      name.append(presenceDot(m.presence||(m.online?'online':'offline')),element('b','',m.name));
      const info=element('small','chainEnergyStatus',!m.at?'No reading':stale?'Seen '+compactAge(shared.seenAt||m.at):(/abroad/i.test(m.status||'')?(m.statusDescription&&/abroad|in |hospital/i.test(m.statusDescription)?m.statusDescription:m.destination&&m.destination!=='Torn'?'Abroad · '+m.destination:'Abroad'):m.statusDescription||m.status||'Unknown'));
      person.append(name,info);if(!m.online&&m.at&&!stale)person.append(element('small','chainEnergyStatus','API '+compactAge(m.at)));
      const energy=element('div','chainEnergyValue');
      energy.append(element('b','',Number.isFinite(m.energy)?m.energy+'e'+(stale?'*':''):'—'),element('small','',Number.isFinite(m.energy)?metricHits(m)+' hits'+(stale?'*':''):''));
      const health=hpBar('',m.life,m.maxLife,true,stale);
      const cds=[['🍻','Booster',m.boosterUntil],['💉','Medical',m.medicalUntil],['💊','Drug',m.drugUntil]].map(([icon,label,value])=>{
        const node=element('div','chainEnergyCD');node.title=label+(stale?' (last known)':'');
        node.append(element('span','',compact?icon:''),stale?element('span','','—'):liveMetric('cooldown',value,''));
        if(!stale&&Number.isFinite(value)&&value<=now)node.classList.add('chainCDReady');return node;
      });
      if(compact){const top=element('div','chainEnergyTop'),bottom=element('div','chainEnergyCooldowns');top.append(person,energy,health);bottom.append(...cds);row.append(top,bottom);}
      else row.append(person,energy,...cds,health);
      if(!stale&&m.destination&&(m.landAt>now||(/travel/i.test(m.status||'')&&m.destination!=='Torn'))){
        const travel=element('div','chainEnergyTravel');travel.append(element('span','','✈ '+m.destination));if(m.landAt>now)travel.append(element('span','',new Date(m.landAt).toISOString().slice(11,16)+' TCT'),liveMetric('cooldown',m.landAt,''));row.append(travel);
      }
      row.tabIndex=0;row.setAttribute('role','button');row.onclick=()=>openActivity(m.id,m.name);row.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openActivity(m.id,m.name);}};table.append(row);
    }
    if(!rows.length)table.append(element('p','emptyState','No members match this view.'));
    readings.replaceChildren(totals,toolbar,table,element('small','energyFoot','* Stale readings. Offline E includes only fresh API readings; ready hits require Relay connection and Okay status.'));

  }
  function mount() {
    const host = document.createElement('div');
    host.style.cssText='display:block;position:relative;width:100%;max-width:100%;min-width:0;flex:0 0 auto;box-sizing:border-box;margin:8px 0;clear:both';
    const root = host.attachShadow({mode:'closed'});
    const style = document.createElement('style');
    style.textContent = `
      [hidden]{display:none!important} strong{display:block;color:#ffe194}
      details { color-scheme:dark; background:#182123; color:#f3f6f6; border:1px solid #55676b; padding:7px 10px; font:13px/1.45 system-ui; border-radius:6px; max-width:85vw }
      summary { cursor:pointer }
      pre { max-height:25vh; overflow:auto; white-space:pre-wrap; font:inherit }
      select,input,button { background:#29383c; color:#fff; border:1px solid #839498; border-radius:4px; padding:6px; font:inherit }
      input::placeholder { color:#c6d0d2 }
      form { display:flex; gap:4px; flex-wrap:wrap }
    `;
    style.textContent += `
      :host{font:14px/1.4 system-ui;color:#f4f6f7} *{box-sizing:border-box}
      details{max-width:none;border-radius:4px;background:#20262a;padding:0}
      summary{padding:11px 12px;font-weight:650;background:#333a3e}
      .banner,.flash{background:#ffd46a;color:#211900;border-left:6px solid #ef9128;padding:10px 13px;line-height:1.25}
      .banner small,.flash small{display:block;font-size:10px;letter-spacing:.12em;font-weight:800}
      .command{display:block;font-size:clamp(20px,5vw,30px);margin:4px 0;overflow-wrap:anywhere}
      .issued,.issued .age{font-size:12px;color:#423111}
      .flash{display:block;width:100%;background:rgba(255,212,106,.5);border:0;border-left:6px solid rgba(239,145,40,.5);border-radius:0;text-align:left;cursor:pointer;color:white;text-shadow:0 1px 2px #000,0 0 3px #000}
      .flash.anchored{position:fixed;z-index:2147483646;left:0;right:0}
      .flash:focus-visible{outline:2px solid white;outline-offset:-2px}
      h4{margin:0 0 6px;font-size:13px}.roster,.feed,.controls{margin:10px 12px}
      .people{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:4px}
      .people li{padding:4px 6px;background:#30393e;border-radius:3px;overflow-wrap:anywhere}
      .people li:before{content:'●';color:#87d6a2;margin-right:6px}
      .feed{max-height:32vh;overflow:auto}.fight{border-top:1px solid #465057;padding:7px 0;display:grid;grid-template-columns:1fr auto;gap:2px 8px}
      .age{font:12px system-ui;color:#becbd3;font-variant-numeric:tabular-nums}
      .fighters{grid-column:1/-1;overflow-wrap:anywhere}.live{color:#ffcd65}.result{color:#d7e9f0}
      .controls{display:flex;gap:5px;flex-wrap:wrap}button.news{margin:0 12px 10px}
    `;
    style.textContent+=`
      .signal{padding:8px 12px;background:#63471b;color:#fff3cd;font-weight:750}.watchers,.reading{padding:5px 10px;background:#253038;color:#ecf2f5}
      .fightAlert{z-index:2147483645;left:0;right:0;width:100%;background:#263944eb;color:white;padding:6px 10px;border:0;border-radius:0;text-align:left;font-size:12px}
      .roomNav{display:flex;gap:3px;padding:6px;background:#171e22}.roomNav button{flex:1;min-width:0;padding:6px 2px;font-size:11px;border-color:#43535c}.roomNav button.selected{background:#45616a;color:#fff}.roomContent{padding:6px;min-height:54px}.roomContent .headcount,.roomContent .assignments{margin:0;border:0;background:transparent}.roomContent .headcount>summary,.roomContent .assignments>summary{display:none}.roomContent .roster,.roomContent .feed,.roomContent .controls{margin:3px}.watchers{border:1px solid #50616a;border-radius:5px;margin:4px 0;padding:6px!important}.watchTitle{font-weight:700}.watchMember{padding:3px 0}.roomContent .controls{display:flex;flex-direction:column;align-items:stretch;padding:10px;border:1px solid #43535c;border-radius:5px;background:#252f35;margin:0 0 9px}.roomContent .controls h4,.orderGroup h4,.activeOrders h4,.assignments h4{color:#d5e0e5;font-size:12px;letter-spacing:.035em;margin:0 0 7px}.roomContent .assignments{padding:10px;border:1px solid #43535c;border-radius:5px;background:#252f35}.assignments select,.assignments button{max-width:100%;margin:3px 0}.assignments>select{width:100%}.orderGroup,.activeOrders{border-top:1px solid #43535c;margin-top:12px;padding-top:10px}.orderGroup label{display:block;font-size:11px;color:#b8c8ce}.orderGroup select{display:block;width:100%}.orderLine{display:flex;align-items:center;justify-content:space-between;gap:5px;padding:6px 0;border-bottom:1px solid #39464d}.orderLine span{display:block;font-size:11px;color:#e8c780}.watchGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-top:6px}.watchMember{display:flex;flex-direction:column;gap:3px;background:#182329;border:1px solid #40535e;border-radius:4px;padding:6px!important;overflow-wrap:anywhere}.watchMember small{color:#a9bbc6;font-size:9px;letter-spacing:.06em}.watchMember .claim{margin:2px 0 0;width:100%;pointer-events:auto}.claimed{color:#91d18b;font-size:10px;font-weight:700}.hpgrid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.hpbar{height:5px;background:#a74040;border-radius:3px;overflow:hidden}.hpfill{height:100%;background:#77c75a;transition:width .25s ease}.hpwrap{min-width:0;display:flex;flex-direction:column;gap:2px}.hpunknown{background:#4b555a;background-image:repeating-linear-gradient(135deg,transparent,transparent 4px,#647078 4px,#647078 6px)}.hpstale{opacity:.7}.watchHealth{width:100%}.energyRow .hpwrap{text-align:right}.energyRow .hplabel{font-size:10px;white-space:normal}.watchHealth .hplabel{font-size:10px}@media(prefers-reduced-motion:reduce){.hpfill{transition:none}}.hplabel{font-size:11px;overflow-wrap:anywhere}.claim{pointer-events:auto;margin-left:5px;font-size:11px;padding:3px}.watchers{font-size:11px}.personalHeader{z-index:2147483647;color:#ffe194;background:#252525;display:flex;align-items:center;justify-content:center;text-align:center;line-height:1;overflow:hidden;pointer-events:none}.tabrow{display:flex;gap:4px;padding:4px}.tabrow button{flex:1;font-size:12px;padding:4px}.people{grid-template-columns:1fr!important}.people li{padding:2px 5px!important}.member{background:transparent;border:0;color:inherit;padding:2px}.headcount,.assignments,.share{margin:7px}.assignments select,.assignments button{margin:3px;max-width:96%}
    `;
    style.textContent+=`\n.watchers{margin:2px 0;padding:3px 5px!important;border-radius:3px;font-size:11px}.watchTitle{font-size:11px;line-height:15px}.watchGrid{gap:4px;margin-top:2px}.watchMember{display:flex;flex-direction:row;flex-wrap:wrap;align-items:center;gap:3px 5px;padding:3px!important;min-width:0}.watchName{font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}.watchEnergy{white-space:nowrap;color:#d0dce0}.watchBackup{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:3px 5px;margin-top:3px;border:1px solid #7e6843;border-radius:3px;color:#f1d199}.watchBackup .claim{margin:0;width:auto}.watchMember .claim{width:auto;margin:0;padding:2px 5px;line-height:14px;font-size:10px}.signal{padding:3px 6px;font-size:11px}.flash{position:static!important;padding:4px 6px;background:#5d4b28;color:#fff;text-shadow:none}.flash .command{font-size:12px;margin:1px 0}.flash small{font-size:9px}.fightAlert{position:static!important;padding:4px 6px}.banner{padding:5px 8px}.banner .command{font-size:15px}.banner small{font-size:9px}.issued{font-size:10px}.personalHeader{white-space:nowrap;background:transparent;text-overflow:ellipsis}`;
    style.textContent+=`
    .watchWarning{border-color:#e06868!important;animation:fwPulse 1.8s ease-in-out infinite}.watchUnavailable{border-color:#a95757}.watchProblem{font-size:9px;color:#ff9b9b;font-weight:700}@keyframes fwPulse{50%{box-shadow:inset 0 0 9px #c54a4a99}}@media(prefers-reduced-motion:reduce){.watchWarning{animation:none;box-shadow:inset 0 0 5px #c54a4a}}
    .energyTotals{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin-bottom:6px}.energyTotal{padding:6px;background:#26363d;border-radius:4px;display:flex;flex-direction:column;text-align:center}.energyTotal small{font-size:10px;color:#b5c6cc}.energyTotal b{font-size:16px;color:#d5eadb}.energyRow{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) minmax(0,.8fr) minmax(0,.9fr);gap:4px;align-items:center;border-bottom:1px solid #39464d;padding:6px 3px;font-size:11px;font-variant-numeric:tabular-nums}.energyRow>span{text-align:right;overflow-wrap:anywhere}.energyHead{font-size:10px;color:#aebfc6}.energyPerson{min-width:0;overflow-wrap:anywhere}.energyPerson small{display:block;font-size:10px;color:#a8b9bf}.energyTravel{grid-column:1 / -1;display:flex;align-items:center;flex-wrap:wrap;gap:3px 8px;font-size:10px;padding:2px 4px;color:#a8b9bf}.energyTravel>span{white-space:nowrap}.energyTravel>span:last-child{margin-left:auto}.relayRank{display:block;color:#a8b9bf;margin-top:4px}.tagExplainRow .rankTag{cursor:pointer;align-self:flex-start}
    `;
    style.textContent+='\n.loadoutGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,155px),1fr));gap:6px;margin-bottom:8px}.loadoutSlot{display:grid;gap:3px;padding:8px;border:1px solid #46525d;border-radius:6px;background:#202933;color:#f1f4f8;overflow-wrap:anywhere}.loadoutSlot small,.loadoutSlot span{font-size:11px}.loadoutSlot small{color:#bdcbd8}';
    style.textContent+='\n.relayBalance{font-size:11px;color:#efd290;margin-inline:6px}.equipmentStage{position:relative;display:grid;grid-template-columns:minmax(0,1fr) minmax(38px,.7fr) minmax(0,1fr);grid-template-areas:"head figure primary" "body figure secondary" "hands figure melee" "legs figure temporary" "feet figure .";gap:6px;margin-bottom:8px}.equipmentStage .slot1{grid-area:primary}.equipmentStage .slot2{grid-area:secondary}.equipmentStage .slot3{grid-area:melee}.equipmentStage .slot4{grid-area:body}.equipmentStage .slot5{grid-area:temporary}.equipmentStage .slot6{grid-area:head}.equipmentStage .slot7{grid-area:legs}.equipmentStage .slot8{grid-area:feet}.equipmentStage .slot9{grid-area:hands}.equipmentFigure{grid-area:figure;position:relative;align-self:center;width:100%;aspect-ratio:1/2.7;max-height:330px;background:radial-gradient(ellipse,#34465b,transparent 70%)}.equipmentHead{position:absolute;top:0;left:34%;width:32%;aspect-ratio:1/1.25;border-radius:47%;background:#6c7b89}.equipmentBody{position:absolute;inset:15% 0 0;background:linear-gradient(90deg,#465465,#8694a3,#465465);clip-path:polygon(37% 0,63% 0,82% 6%,100% 45%,89% 48%,72% 20%,68% 48%,73% 100%,55% 100%,50% 59%,45% 100%,27% 100%,32% 48%,28% 20%,11% 48%,0 45%,18% 6%)}.equipmentSprite{max-width:100%;width:62px;height:36px;object-fit:contain}.equipmentStage .loadoutSlot{align-content:start}';
    style.textContent+='\n.activityDialog.memberDialog{pointer-events:auto;top:clamp(8px,5vh,48px)!important;left:0!important;right:0!important;margin-inline:auto;width:min(820px,calc(100% - 16px))!important;transform:none!important;max-height:calc(95vh - 12px)!important;max-height:calc(95dvh - 12px)!important;overflow:hidden!important}.memberDialog:not([hidden]){display:flex;flex-direction:column}.memberDialog .activityHeading,.memberDialog .roomNav{flex:none}.memberDialog .activityBody{min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable}.memberDialog .activityNav button{flex:1 1 84px}.equipmentFigure{aspect-ratio:5/8;height:auto;max-height:none;max-width:240px;justify-self:center;isolation:isolate}.equipmentLayer{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;visibility:hidden}.hasEquipmentBase .equipmentLayer{visibility:visible}.hasEquipmentBase .equipmentHead,.hasEquipmentBase .equipmentBody{display:none}.clothingGrid{margin:6px}';
    style.textContent+='\n.energyToolbar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:5px;margin:6px 0}.energyScope{display:flex;gap:2px}.energyScope button{font-size:11px;padding:5px 7px}.energyScope .selected{background:#45616a;border-color:#78929d}.energySummarySub{font-size:9px!important;line-height:1.15}.chainEnergyList{display:grid;gap:4px}.chainEnergyCard{background:#29343b;border-radius:4px;padding:5px 6px;cursor:pointer;font-size:11px}.chainEnergyTop{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,.65fr) minmax(0,1fr);align-items:center;gap:5px}.chainEnergyPerson,.chainEnergyName{min-width:0}.chainEnergyName{display:flex;gap:4px;align-items:center}.chainEnergyName b{overflow-wrap:anywhere;line-height:1.15}.chainEnergyStatus,.chainEnergyValue small{display:block;color:#a8b9bf;font-size:10px;line-height:1.2}.chainEnergyValue{text-align:center;font-variant-numeric:tabular-nums}.chainEnergyValue b{font-size:13px}.chainEnergyCooldowns{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;margin-top:4px;padding-top:3px;border-top:1px solid #3b4850}.chainEnergyCD{display:flex;align-items:center;justify-content:center;gap:3px;white-space:nowrap;font-size:10px;font-variant-numeric:tabular-nums}.chainEnergyCD .metricAge{font-size:inherit}.chainCDReady{color:#8ed49d}.chainEnergyStale{opacity:.68}.chainEnergyTravel{grid-column:1/-1;display:flex;align-items:center;gap:6px;flex-wrap:wrap;color:#a9d8fa;font-size:10px;margin-top:3px}.chainEnergyTravel>span:last-child{margin-left:auto}.chainEnergyGrid{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,.8fr) repeat(3,minmax(0,.8fr)) minmax(0,1.1fr);align-items:center;gap:5px;border-bottom:1px solid #39464d;padding:5px 3px;font-size:11px;cursor:pointer}.chainEnergyHead{color:#a8b9bf;text-align:center;font-size:10px;cursor:default}.chainEnergyGrid .hpwrap,.chainEnergyTop .hpwrap{min-width:0;width:100%}.chainEnergyGrid .hplabel,.chainEnergyTop .hplabel{font-size:10px;text-align:right;white-space:nowrap}.chainEnergyGrid .chainEnergyCD>span:empty{display:none}.onlineTableWrap{overflow-x:auto;overflow-anchor:none}.onlineTable.onlineTable{table-layout:fixed;width:100%;min-width:0;font-size:10px}.onlineTable.onlineTable th,.onlineTable.onlineTable td{padding:4px 2px;min-width:0!important;max-width:none!important;white-space:normal!important;overflow-wrap:anywhere}.onlineTable th:nth-child(1){width:15%}.onlineTable th:nth-child(2){width:10%}.onlineTable th:nth-child(3),.onlineTable th:nth-child(4),.onlineTable th:nth-child(5){width:7%}.onlineTable th:nth-child(6),.onlineTable th:nth-child(7){width:9%}.onlineTable th:nth-child(8){width:13%}.onlineTable th:nth-child(9){width:11%}.onlineTable th:nth-child(10){width:12%}.onlineTable.onlineTable th button{white-space:normal;padding:2px 0;font-size:9px}.desktopMember .desktopName,.desktopMember .desktopLocation{min-width:0;max-width:none}.desktopMember .desktopName{gap:2px}.desktopMember .desktopName b{overflow-wrap:anywhere}.desktopMember .desktopSay{display:block;width:100%;font-size:9px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.desktopMember .memberTagStrip{gap:2px;padding:0;max-width:none}.desktopMember .rankTagInline{font-size:8px!important;padding:1px 2px!important;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}.desktopMember .rosterHits{white-space:normal;font-size:10px}.desktopMember .metricAge{font-size:9px}.desktopMember .desktopFlight{display:block;color:#a9d8fa;font-size:10px}.desktopMember .rosterHealth{min-width:0;max-width:100%}.desktopMember .hplabel{font-size:9px}.energyTable:not(.memberEnergy) .energyRow{grid-template-columns:minmax(0,1.35fr) minmax(0,.8fr) minmax(0,.85fr) minmax(76px,1fr)}.energyRow>.hpwrap{min-width:0}.compactHP .rosterHealth{flex:0 1 62%;margin-left:auto}.compactTop .memberSay{flex:1;min-width:0;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e5c777;font-size:10px}.compactTop .rosterPage{flex:none;max-width:38%}.compactTop b{flex:0 1 auto}.desktopSay{color:#e5c777;overflow-wrap:anywhere}.onlineTable td:last-child{min-width:85px;max-width:145px}.onlineTable td:nth-child(2){min-width:0!important;max-width:none!important}.tagGroup{display:grid;gap:3px;margin:3px 0 8px}.tagGroupTitle{margin:0;padding:5px 2px;color:#a9c2cd;font-size:11px;text-transform:uppercase;letter-spacing:.06em;border-bottom:1px solid #40535c}.tagExplainRow{padding:5px!important;gap:5px!important}.tagValueContent{gap:2px!important}.tagValues{font-size:14px!important}.sayForm{display:flex;gap:5px;margin-top:10px;align-items:flex-end}.sayForm label{flex:1;min-width:0;font-weight:600}.sayForm input{display:block;width:100%;margin-top:4px}.sayForm .panelNote{width:100%;margin:3px 0}.rosterTools{display:flex;gap:3px;flex-wrap:wrap;align-items:center}.rosterTools button{font-size:10px;padding:4px 5px}.onlineHeading{flex-wrap:wrap}.rosterSettings{display:flex;flex-wrap:wrap;gap:6px;padding:8px;background:#29383e;border:1px solid #536873;border-radius:5px;margin-bottom:6px}.rosterSettings label{display:flex;gap:5px;align-items:center;font-size:12px}.rosterSettings button{font-size:11px}.bookieSection{margin:12px 0}.bookieSection>b{display:block;margin:0 0 6px}.bookieAmount{white-space:nowrap;flex:none;font-size:14px}.bookieLink{display:inline-block;margin:8px;color:#a9d8fa}.resetCounter{display:flex;flex-direction:column;gap:3px;margin:4px 0 9px;padding:6px 9px;background:#29383e;border-radius:5px;text-align:center;font-variant-numeric:tabular-nums}.resetTime{color:#e5c777;font-size:12px}.resetCounter small{color:#b5c6cc;font-size:10px}.resetTime.resetEnded{color:#b5c6cc}.tagHelp .resetCounter{margin-top:8px}.onlineHeading{padding:4px 2px!important;margin:0 0 4px!important}.onlineHeading h4{margin:0}.compactPeople{gap:3px!important}.compactMember{padding:5px 7px!important}.compactTop{display:flex;align-items:center;gap:6px;width:100%;border:0!important;background:transparent!important;padding:0!important;text-align:left}.compactTop b{min-width:0;overflow-wrap:anywhere}.compactTop .rosterPage{margin-left:auto;text-align:right;max-width:48%}.rosterPage{overflow-wrap:anywhere;font-size:11px;color:#b5c6cc;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.compactHP{display:flex;align-items:center;gap:8px;margin:2px 0}.compactHP .rosterHealth{flex:1;min-width:0;margin:0}.compactHP .hplabel{font-size:10px}.compactHP .hpbar{height:5px}.rosterHits{white-space:nowrap;font-size:11px}.compactMember .memberCooldowns{padding:2px 0!important}.compactFoot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:2px 6px}.compactAges{display:flex;gap:6px;font-size:10px;color:#b5c6cc;flex-wrap:wrap}.compactFoot .memberTagStrip{margin-left:auto;padding:0!important}.compactFoot .memberTagStrip:empty{display:none}.onlineTableWrap{width:100%;max-width:100%;overflow-x:auto}.onlineTable{width:100%;border-collapse:collapse;font-size:11px;table-layout:auto}.onlineTable th,.onlineTable td{padding:5px 4px;text-align:left;border-bottom:1px solid #40535c;vertical-align:middle}.onlineTable th button{font-size:10px;padding:3px;border:0;background:transparent;white-space:nowrap}.onlineTable td:nth-child(2){min-width:85px;max-width:145px}.onlineTable td:nth-child(n+3):nth-child(-n+8){white-space:nowrap}.desktopMember{cursor:pointer}.desktopMember:hover{background:#34424a}.desktopName{display:flex;align-items:center;gap:4px;flex-wrap:wrap;min-width:90px}.desktopLocation{min-width:70px;max-width:180px}.desktopMember .rosterHealth{margin:0}.desktopMember .memberTagStrip{justify-content:flex-start;max-width:180px}.desktopMember.offlineGrace{opacity:.45;filter:grayscale(1)}.desktopMember .offlineCountdown{width:100%;font-size:9px}.desktopMember .rankTagInline{font-size:9px!important}.presenceMember .memberPage{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;line-height:1.2}.presenceMember{padding:3px 5px!important;margin-bottom:4px!important}.presenceMember .memberMetrics{padding:1px 3px!important;gap:2px 6px!important;font-size:10px!important}.presenceMember .memberCooldowns{padding:1px 3px;gap:2px}.presenceMember .memberTagStrip{padding:1px 3px;gap:3px}.presenceMember .rankTagInline{font-size:9px!important;padding:1px 3px!important}.presenceMember .memberRight{width:55%;grid-template-columns:minmax(40px,1fr) minmax(35px,65px)}.flightLine{display:flex;flex-wrap:wrap;justify-content:space-between;gap:3px;color:#a9d8fa;font-size:10px;padding:2px 4px}.statTile[role=button]{cursor:pointer;border:1px solid #536873}.memberCooldowns{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;padding:2px 4px 4px 20px;font-size:clamp(9px,2.7vw,11px);color:#b5c6cc;align-items:center}.memberCooldowns span{white-space:nowrap;min-width:0;font-variant-numeric:tabular-nums}.tagValueContent{display:flex;flex-direction:column;gap:5px;flex:1;min-width:0}.tagValues{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;font-size:16px;font-variant-numeric:tabular-nums}.memberTagStrip{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px;padding:2px 4px 4px}.rankTagInline{font-size:10px!important;line-height:1.3;padding:2px 5px!important;border:1px solid #53616a!important;border-radius:4px;background:#34424a!important;color:#e5c777!important;margin:0!important}.tagHelp{margin-top:10px;border-top:1px solid #40535c;padding:9px 0}.tagHelp summary{cursor:pointer;font-weight:700}.tagExplainList{display:grid;gap:6px;margin-top:8px}.tagExplainRow{display:flex;gap:8px;align-items:flex-start;background:#29383e;border-radius:5px;padding:8px;font-size:12px;line-height:1.4}.tagExplainRow .rankTag{flex:none}.activityDialog{box-sizing:border-box!important;width:min(92vw,620px)!important;left:50%!important;transform:translateX(-50%);max-height:76vh!important}.overviewStatus{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin:4px 0 10px}.overviewStatus small{margin-left:auto;color:#b5c6cc;font-size:11px}.overviewTags{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0}.overviewTags .rankTag{font-size:11px;background:#34424a;padding:3px 5px;border-radius:4px}.historyCard{display:flex;flex-direction:column;gap:5px;background:#29343b;border-radius:5px;padding:9px;margin:5px 0}.historyCard small{color:#b5c6cc;font-size:11px}.activityBody{padding:9px 2px}.statTiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:10px 0}.statTile{min-width:0;background:#29383e;border-radius:6px;padding:10px;display:flex;flex-direction:column;gap:6px}.statTile small,.gymName small,.armouryText small,.panelNote{color:#b5c6cc;font-size:11px;display:block}.statTile strong{font-size:clamp(17px,5vw,25px);overflow-wrap:anywhere;line-height:1.15}.positive{color:#86cf92}.negative{color:#f18a8a}.gold{color:#e5c777}.periodNav{display:flex;align-items:center;justify-content:space-between;gap:6px;margin:9px 0;text-align:center}.periodNav b{font-size:12px}.periodNav button{flex:none;padding:5px 8px}.gymStat,.gymFoot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 4px;border-bottom:1px solid #40535c}.gymName{min-width:0;display:flex;flex-direction:column;gap:5px}.gymStat strong{font-size:18px;white-space:nowrap}.gymFoot{margin:8px 0}.panelNote{margin:7px 0;line-height:1.4}.armouryCard{display:flex;align-items:center;gap:8px;padding:10px;margin:5px 0;border-radius:5px;background:#29343b}.itemSymbol{width:24px;flex:none;color:#e5c777;font-weight:700;text-align:center}.armouryText{flex:1;min-width:0;overflow-wrap:anywhere;display:flex;flex-direction:column;gap:4px}.emptyState{padding:14px 4px;color:#b5c6cc;text-align:center}.leaderboardRow{width:100%;display:flex;align-items:center;gap:10px;padding:9px 3px;border:0;border-bottom:1px solid #40535c;background:transparent;text-align:left}.rankNumber{width:30px;flex:none;font-size:17px;color:#b5c6cc}.rank1{color:#e5c777}.rank2{color:#c5ccd3}.rank3{color:#c08c68}.rankDetail{flex:1;min-width:0}.rankDetail .rankingRow{border:0;padding:0 0 6px}.rankingTrack{height:5px;border-radius:3px;background:#39464d;overflow:hidden}.rankingFill{height:100%;background:#7897a4}.rank1+.rankDetail .rankingFill{background:#c5a85b}.memberIdentity{flex:1;min-width:0;overflow-wrap:anywhere}.rankTag{display:inline-block;font-size:9px;color:#e5c777;margin-left:3px}.memberRight{display:grid;grid-template-columns:minmax(45px,1fr) minmax(42px,65px);align-items:center;gap:4px;width:55%;flex:none}.presenceMember .memberRight .onlineHealth{width:100%;max-width:none;min-width:0;margin:0}.presenceMember .memberRight .memberPage{max-width:none;width:100%;margin:0}.rankingRow{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px;border-bottom:1px solid #40535c}.gain{color:#86cf92}.energyRow[role=button]{cursor:pointer}.titleLabel{display:inline;overflow-wrap:anywhere}.shortcuts{float:right;display:inline-flex;gap:4px;margin-left:5px}.shortcut{display:inline-block;text-decoration:none;color:#d7e9f0;background:#26363d;border:1px solid #536873;border-radius:3px;font-size:10px;padding:2px 5px;line-height:1.3}.offlineGrace{opacity:.48;position:relative;filter:grayscale(1)}.offlineCountdown{display:block;color:#ddd;font-size:10px;padding-left:20px}.logoOrder{box-sizing:border-box;padding:3px 5px;white-space:normal!important;overflow-wrap:anywhere;line-height:1.12;text-align:center;font-weight:800;border:1px solid currentColor;text-overflow:clip;pointer-events:none}.logoOrder.severity-danger{background:#692d32;color:#ffe0e0}.logoOrder.severity-warning{background:#66451f;color:#ffe1ad}.logoOrder.severity-safe{background:#284c37;color:#e0ffe7}.logoOrder.severity-neutral{background:#39454d;color:#edf3f6}.presenceMember .memberMetrics{display:flex!important;visibility:visible!important;opacity:1!important;font-size:11px;line-height:1.4;padding:3px 4px 5px 20px}.chainUrgent{color:#ff6868;font-weight:800}.memberMetrics,.watchMetrics{display:flex;gap:3px 9px;flex-wrap:wrap;font-size:10px;color:#b5c6cc}.memberMetrics{padding:1px 4px 4px 20px}.watchMetrics{width:100%}.resign{color:#efb1b1!important}.presenceDot{display:inline-block;margin-right:5px}.presenceDot.online{color:#86cf92}.presenceDot.idle{color:#efc269}.presenceDot.offline{color:#a2a8ae}.presenceMember:before{display:none}.presenceMember .member{display:flex;align-items:center;width:100%;gap:5px;text-align:left;min-width:0}.presenceMember .member>b{flex:0 1 auto;min-width:0;max-width:38%;overflow-wrap:anywhere}.presenceMember .onlineHealth{flex:1 1 88px;min-width:38px;max-width:145px;margin:0 3px;text-align:center}.onlineHealth .hplabel{font-size:9px;line-height:1.15;overflow-wrap:anywhere}.onlineHealth .hpbar{height:5px}.presenceMember .memberPage{flex:0 1 auto;min-width:0;max-width:34%;text-align:right}.memberPage{margin-left:auto;font-size:11px;color:#a9c2cd;overflow-wrap:anywhere}.watchPage{width:100%;font-size:10px;color:#a9c2cd;overflow-wrap:anywhere}.personalOrder{color:#a6dcff!important}.signal.personalOrder{background:#203b50}.activityDialog{position:fixed;z-index:2147483646;top:15%;left:5%;width:90%;max-height:70vh;overflow:auto;background:#202b31;border:1px solid #6c858f;border-radius:7px;box-shadow:0 8px 32px #0009;padding:8px;color:white}.activityNav{flex-wrap:wrap}.activityNav button{flex:1 1 24%;min-width:60px}.activityPreference{display:flex;justify-content:space-between;padding:8px}.activityHeading{display:flex;justify-content:space-between;align-items:center}.activityRow{display:flex;flex-direction:column;padding:6px;border-bottom:1px solid #40535c}.activityRow small,.energyFoot{font-size:10px;color:#b5c6cc}.memberEnergy .energyRow{grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) minmax(0,1fr)}.connectionNote{padding:5px 8px;margin:0;color:#efcc79;font-size:11px}';
    style.textContent+='\n.banner{padding:7px 10px}.banner .command{font-size:17px}.banner .issued{font-size:11px;color:inherit}.severity-danger{background:#692d32;color:#ffe0e0;border-color:#e05c60}.severity-warning{background:#66451f;color:#ffe1ad;border-color:#e9a04a}.severity-safe{background:#284c37;color:#e0ffe7;border-color:#68bf83}.severity-neutral{background:#39454d;color:#edf3f6;border-color:#8da2ad}.orderPulse{animation:orderPulse 1.6s ease-in-out infinite}@keyframes orderPulse{50%{box-shadow:inset 0 0 15px #ffffff45}}@media(prefers-reduced-motion:reduce){.orderPulse{animation:none}}';
    panel = document.createElement('details');
    style.textContent += '\nsummary:has(>.shortcuts){display:flex!important;flex-wrap:wrap!important;align-items:center!important;gap:4px 8px!important;min-height:0!important;height:auto!important;overflow:visible!important;padding:8px 10px!important}summary>.shortcuts{position:static!important;float:none!important;transform:none!important;display:flex!important;justify-content:flex-end!important;flex:0 0 100%!important;order:-1!important;gap:5px!important;margin:0!important}summary>.titleLabel{min-width:0;overflow-wrap:anywhere;flex:1 1 auto}summary>.relayBalance{flex:0 1 auto;overflow-wrap:anywhere}.leaderboardControls{display:grid!important;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);width:100%;gap:4px}.leaderboardControls select{width:100%!important;min-width:0!important;max-width:100%!important;font-size:12px}.progressReport{border:1px solid #46565c;border-radius:5px;padding:9px;margin:10px 0}.progressReport h4{color:#e5c777}.progressDistribution{display:flex;height:12px;border-radius:5px;overflow:hidden;margin:10px 0}.progressLine{display:grid;grid-template-columns:1fr auto 48px;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid #39464d}.progressLine i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px}.progressLine small{text-align:right;color:#a9bbc6}.progressReport .statTiles{margin-top:8px}';
    style.textContent+='\n.reportControls{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:5px}.reportControls select{min-width:0;width:100%;font-size:12px}.reportLine{display:flex;justify-content:space-between;gap:6px;padding:6px 0;border-bottom:1px solid #39464d;align-items:center}.wealthTrend{width:100%;height:auto;margin-top:8px;background:#1c282e;border-radius:4px}.compareMetric{padding:5px 0}.compareMetric .reportLine{font-size:12px}.compareBars{display:grid;grid-template-columns:1fr 1fr;gap:5px}.compareOther{color:#8ac8d2!important}';
    style.textContent+='\n.analyticsCard{border-color:var(--report-accent);background:linear-gradient(145deg,#29363c,#202a30);margin:12px 0;padding:12px}.analyticsCard>h4{color:var(--report-accent);font-size:16px;margin:0 0 12px}.analyticsCard .statTiles{gap:8px}.analyticsDonut{display:grid;grid-template-columns:minmax(90px,1fr) minmax(0,1fr);align-items:center;gap:8px;margin:12px 0}.analyticsDonut svg{width:100%;max-width:180px;color:#e4ecef}.analyticsLegend{min-width:0;font-size:11px}.analyticsLegend .reportLine{gap:3px}.analyticsLegend i{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:4px}.analyticsTrack{border-top:1px solid #46565c;padding:8px 0}.analyticsTrack h4{color:#83c5d2;margin:4px 0}';
    title = document.createElement('summary');titleLabel=element('span','titleLabel');const shortcuts=element('span','shortcuts');for(const [label,url] of [['Chain','https://www.torn.com/factions.php?step=your&type=1#/war/chain'],['Meds','https://www.torn.com/factions.php?step=your&type=1#/tab=armoury&start=0&sub=medical'],['Fly','https://www.torn.com/page.php?sid=travel'],['War',location.origin+rankedWarPath]]){const link=element('a','shortcut',label);link.href=url;link.title=label==='Meds'?'Heal / self-hospitalize':label;link.addEventListener('click',e=>{e.stopPropagation();});shortcuts.append(link);}balanceLabel=element('span','relayBalance');balanceLabel.hidden=true;const ht=element('span','hudHeaderTop'),hb=element('span','hudHeaderBottom');ht.append(hudPulse('offline'),balanceLabel,shortcuts);hb.append(titleLabel,element('small','hudVersion','v0.9.84'));title.append(ht,hb);void checkHudVersion();
    try{panel.open=localStorage.getItem('fw.relay.faction.open')!=='0';}catch{panel.open=true;}
    output=element('section','feed');
    owner=element('aside','banner'); owner.hidden=true; owner.setAttribute('aria-live','polite');
    flash=element('button','flash');flash.type='button';flash.hidden=true;flash.title='Dismiss new order alert';flash.setAttribute('aria-live','assertive');flash.onclick=dismissFlash;
    presence=element('section','roster');
    leaders=element('div','controls');
    leaders.hidden = true;
    directive = document.createElement('select');
    directive.setAttribute('aria-label','War direction');
    for (const name of commands) directive.add(new Option(name,name));
    target = document.createElement('select');
    target.setAttribute('aria-label','Pile-on target');
    target.hidden = true;
    directive.onchange = () => {target.hidden=directive.value !== 'EVERYONE PILE ON'; fillTargets();};
    const custom=element('input','');custom.placeholder='Custom order (letters and numbers)';custom.maxLength=100;custom.hidden=true;directive.add(new Option('Custom order','Custom order'));const severity=element('select','');for(const v of ['neutral','danger','warning','safe'])severity.add(new Option(v,v));const pulse=element('input','');pulse.type='checkbox';const pulseLabel=element('label','','Pulse order ');pulseLabel.append(pulse);const coverLogo=element('input','');coverLogo.type='checkbox';coverLogo.checked=true;const logoLabel=element('label','','Cover Torn logo ');logoLabel.append(coverLogo);const allPages=element('input','');allPages.type='checkbox';allPages.checked=true;const pagesLabel=element('label','','Show banner on all pages ');pagesLabel.append(allPages);directive.onchange=()=>{target.hidden=directive.value!=='EVERYONE PILE ON';custom.hidden=directive.value!=='Custom order';severity.value=directive.value==='EVERYONE TURTLE'?'danger':directive.value==='INSIDE HITS ONLY'?'warning':directive.value==='BUILD CHAIN'?'safe':'neutral';pulse.checked=directive.value==='EVERYONE TURTLE';fillTargets();};directive.onchange();
    const send = document.createElement('button');
    send.textContent = 'Send order';
    notice = document.createElement('span');
    send.onclick=async()=>{send.disabled=true;try{await sendAction('global',directive.value,directive.value==='EVERYONE PILE ON'?target.value:'',undefined,{custom:custom.value.trim().replace(/[^\p{L}\p{N} ]/gu,'').replace(/ +/g,' '),severity:severity.value,pulse:pulse.checked,coverLogo:coverLogo.checked,allPages:allPages.checked});}finally{send.disabled=false;}};
    leaders.append(element('h4','','Global orders'),directive,target,custom,severity,pulseLabel,logoLabel,pagesLabel,send,notice);
    const news = document.createElement('button');
    news.className='news';
    fillTargets();
    panel.ontoggle = () => {if(location.pathname==='/factions.php')try{localStorage.setItem('fw.relay.faction.open',panel.open?'1':'0');}catch{}if(panel.open) fillTargets(); render();};
    const onlineTab=element('details','');onlineTab.append(element('summary','','👥 Members & energy'));rosterTabs=element('div','rosterTabs');const tabs=element('div','tabrow');const peopleButton=element('button','','👥 Online');const energyButton=element('button','','⚡ Energy');peopleButton.onclick=()=>{presence.hidden=false;opsBox.hidden=true;};energyButton.onclick=()=>{if(me?.leader){presence.hidden=true;opsBox.hidden=false;opsBox.open=true;}};tabs.append(peopleButton,energyButton);rosterTabs.append(tabs,presence);onlineTab.append(rosterTabs);
    const globalTab=element('details','');globalTab.append(element('summary','','Global orders'),leaders);
    connectionNote=element('p','connectionNote',status);panel.append(title,connectionNote,onlineTab,globalTab,output,news);
    {
      const form = loginForm=document.createElement('form');form.hidden=!!key;
      const input = document.createElement('input');
      input.type = 'password';
      input.placeholder = 'Limited Torn API key';
      input.setAttribute('aria-label',input.placeholder);
      input.required = true;
      input.pattern = '[a-zA-Z0-9]{16}';
      const submit = document.createElement('button');
      submit.textContent = 'Sign in';
      
      const sharing=element('p','panelNote','Relay uses your Limited Torn API key for faction planning and stores the latest equipment and clothing snapshot server-side. Faction members can see gear, bonuses, mods and ammo. Racing shares enlisted cars with the faction. Faction bank balances are visible to the account owner and Relay leaders. Relay sends your key to its server for Torn API requests and stores it in your userscript on this device.');
      form.append(input,submit,sharing);
      panel.append(form);
      form.onsubmit = async event => {
        event.preventDefault();
        if (!validKey(input.value.trim())) return;
        key = input.value.trim();
        keyRejected=false;await writeStored(rejectedSlot,'');const persisted=await writeStored(keySlot,key);if(!persisted)console.warn('[War Relay] Persistent userscript storage unavailable; key will only survive this tab. Check Tampermonkey storage permissions.');else console.info('[War Relay] Persistent key storage verified');sessionToken=null;signedIn=false;
        input.value = '';form.hidden=true;
        if (socket) {socket.onclose = null; socket.close();}
        authenticated = false;
        connect();
      };
    }
    attackAlert=element('button','fightAlert');attackAlert.hidden=true;attackAlert.onclick=()=>{if(selectedFight?.live)dismissedFights.set(selectedFight.id,Date.now());fightUntil=0;attackAlert.hidden=true;positionFlow();};
    extras=element('div','signals');
    buildOps();
    guard=element('aside','banner','CHAIN BONUS WARNING · Outside target. Return to the faction war and select an enemy.');guard.hidden=true;guard.setAttribute('role','alert');
    roomTabs=element('div','roomTabs');const pages=[['Online',presence],['Energy',opsBox],['Orders',leaders,assignments],['Watch',watchSection]];const bar=element('div','roomNav');const content=element('div','roomContent');let active='Online';function choose(name){active=name;for(const [label,...nodes] of pages){for(const n of nodes)n.hidden=label!==name;const b=bar.querySelector('[data-tab="'+label+'"]');if(b)b.classList.toggle('selected',label===name);}if(name==='Energy')opsBox.open=true;if(name==='Orders')assignments.open=true;if(name==='Watch')watchSection.open=true;render();}for(const [label,...nodes] of pages){const b=element('button','',label);b.dataset.tab=label;b.onclick=()=>choose(label);bar.append(b);for(const n of nodes)content.append(n);}roomTabs.append(bar,content);panel.insertBefore(roomTabs,news);onlineTab.remove();globalTab.remove();output.remove();
    style.textContent+="\n.hudHeaderTop,.hudHeaderBottom{display:flex;align-items:center;gap:5px;width:100%;min-width:0}.hudHeaderTop .shortcuts{float:none!important;margin:0 0 0 auto!important;display:flex;gap:3px;flex:none}.hudHeaderTop .shortcut{font-size:10px;padding:4px 5px}.hudHeaderTop .relayBalance{margin:0;font-size:10px;overflow-wrap:anywhere;min-width:0}.hudHeaderBottom .titleLabel{font-size:12px;flex:1;min-width:0}.hudVersion{font-size:9px;color:#a8b9bf;white-space:nowrap}.hudVersion.hudOld{color:#e9a754}.hudVersion.hudCurrent{color:#85ce92}details:not([open])>summary .hudHeaderBottom{display:none}summary:has(>.hudHeaderTop){display:grid!important;gap:4px;padding:5px 7px!important;min-height:0!important;height:auto!important}.hudPulse{width:24px;height:13px;flex:none;fill:none;stroke:currentColor;stroke-width:1.6;color:#85ce92}.hudPulse.online{animation:hudBeat 1.8s ease-in-out infinite}.hudPulse.idle{color:#e5c777}.hudPulse.offline{color:#89979e}@keyframes hudBeat{50%{opacity:.5}}@media(prefers-reduced-motion:reduce){.hudPulse{animation:none!important}}\n.hudRoster{display:grid;gap:4px}.hudMember{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:\"identity energy\" \"state state\" \"hp hp\" \"cd cd\" \"medals medals\";gap:3px 7px;padding:5px 7px;background:#253137;border:1px solid #39474e;border-radius:4px;cursor:pointer;font-size:11px;line-height:1.2;font-variant-numeric:tabular-nums}.hudIdentity{grid-area:identity;min-width:0}.hudName{display:flex;align-items:center;gap:4px;font-size:12px;overflow-wrap:anywhere}.hudLocation{color:#aabdc5;font-size:10px;overflow-wrap:anywhere}.hudLocation .flightLine{padding:0;gap:4px}.hudSay{color:#e5c777;overflow-wrap:anywhere}.hudEnergy{grid-area:energy;display:flex;align-items:baseline;gap:4px;white-space:nowrap}.hudEnergy b{font-size:15px}.hudEnergy small{color:#aabdc5;font-size:10px}.hudState{grid-area:state;font-size:10px;font-weight:650;color:#aabdc5;padding:0!important}.hudState.online{color:#8ed49d}.hudState.idle{color:#e5c777}.hudState.flight{color:#9ed7f6}.hudState.hospital{color:#f18a8a}.hudOffline{opacity:.72}.hudHP{grid-area:hp;display:grid!important;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:6px;min-width:0;margin:0!important;width:100%!important;max-width:none!important}.hudHP .hplabel{font-size:10px;white-space:nowrap;margin:0}.hudHP .hpbar{height:5px;margin:0}.hudCooldowns{grid-area:cd;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;color:#c1cdd1;font-size:10px}.hudMedals{grid-area:medals;justify-content:flex-start!important;gap:2px 6px!important;padding:0!important}.hudMedal{border:0!important;background:transparent!important;padding:1px 0!important;font-size:10px;white-space:nowrap;color:#d9e3e7!important}.hudDesktop .hudMember{grid-template-columns:minmax(0,1.3fr) auto minmax(0,.7fr) minmax(0,1.4fr);grid-template-areas:\"identity energy state hp\" \"cd cd cd cd\" \"medals medals medals medals\"}.hudDesktop .hudMedals{justify-content:flex-start!important}\n.watchers{padding:3px 5px!important}.watchers .watchTitle{font-size:9px!important;line-height:12px!important}.watchers .watchMember{padding:3px!important;gap:2px!important;font-size:9px!important;min-height:0!important}.watchers .watchName,.watchers .watchEnergy,.watchers .watchPage,.watchers .watchMetrics,.watchers .watchProblem,.watchers .hplabel{font-size:9px!important;line-height:1.15!important}.watchers .watchHealth .hpbar{height:3px}.watchers .claim{font-size:10px!important;min-height:22px}\n.hudProfile{background:#192326;border:1px solid #43545b;border-radius:5px;padding:10px;display:grid;gap:12px;font-variant-numeric:tabular-nums}.hudHero{display:grid;grid-template-columns:90px minmax(0,1fr);gap:14px;align-items:center}.hudDial{width:90px;aspect-ratio:1;border-radius:50%;background:conic-gradient(#e4c36b var(--energy),#3b4b50 0);padding:5px}.hudDialInner{height:100%;border-radius:50%;background:#222f33;display:flex;flex-direction:column;align-items:center;justify-content:center}.hudDialInner b{font-size:24px;color:#e4c36b}.hudDialInner small{font-size:9px;color:#c1cdd1}.hudHeroInfo{min-width:0;display:grid;gap:3px}.hudHeroInfo .hudState{display:flex;align-items:center;gap:4px;font-size:12px}.hudHeroHits{font-size:25px;line-height:1.05}.hudHeroInfo small,.hudFact small{color:#aabdc5;font-size:11px}.hudProfileCD,.hudFacts{display:grid;gap:8px;border-top:1px solid #40535c;padding-top:10px}.hudProfileCD{grid-template-columns:repeat(3,minmax(0,1fr));text-align:center}.hudFacts{grid-template-columns:repeat(2,minmax(0,1fr))}.hudFact{display:flex;flex-direction:column;gap:4px;min-width:0;background:transparent!important;border:0!important;padding:0!important;text-align:inherit;overflow-wrap:anywhere}.hudFact b,.hudFact [data-metric]{font-size:12px;font-weight:650}.hudProfileCD .hudFact [data-metric]{font-size:16px}.hudCabinet{border-top:1px solid #40535c;padding-top:10px;display:grid;gap:7px}.hudCabinetHead{display:flex;align-items:center;justify-content:space-between;gap:5px}.hudCabinetHead button{font-size:10px}.hudMedalGroup{display:grid;grid-template-columns:57px minmax(0,1fr);gap:5px;border-top:1px solid #35464e;padding-top:6px}.hudRank1{color:#e5c777}.hudRank2{color:#c3d1db}.hudRank3{color:#c88e65}.hudMedalItems{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}.hudMedalDetail{display:flex;align-items:flex-start;gap:4px;text-align:left;background:transparent!important;border:0!important;padding:3px!important;min-width:0}.hudMedalIcon{font-size:19px;flex:none}.hudMedalText{display:grid;gap:3px;min-width:0;overflow-wrap:anywhere}.hudMedalText b{font-size:11px;text-transform:capitalize}.hudMedalText small{font-size:10px;color:#aabdc5}.hudMedalText .positive{color:#86cf92}.hudCabinet .resetCounter{margin:0}.memberDialog .activityNav{display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}.memberDialog .activityNav button{min-width:0;font-size:11px;padding:6px 3px}.memberDialog .activityBody .activityNav{display:flex!important}.memberDialog .activityBody{font-family:system-ui,sans-serif}\n";
    style.textContent+="\n/* HUD grid containment: roster named areas must never create implicit profile columns. */\n.hudProfile{display:grid!important;grid-template-columns:minmax(0,1fr)!important;grid-template-areas:none!important;grid-auto-flow:row!important;min-width:0;width:100%;gap:10px!important}\n.hudProfile>*,.hudHeroInfo>*{grid-area:auto!important;min-width:0;max-width:100%}\n.hudHeroInfo{grid-template-columns:minmax(0,1fr)!important;grid-auto-flow:row!important;align-content:center}\n.hudHero{grid-template-columns:90px minmax(0,1fr)!important}\n.hudHeroHits{white-space:nowrap;line-height:1.1}\n.hudProfile>.hudHP{grid-template-columns:auto minmax(0,1fr)!important;width:100%!important}\n.hudProfileCD{grid-template-columns:repeat(3,minmax(0,1fr))!important;gap:4px!important}\n.hudProfileCD .hudFact small,.hudProfileCD .hudFact [data-metric]{white-space:nowrap;overflow-wrap:normal!important;word-break:normal!important}\n.hudProfileCD .hudFact [data-metric]{font-size:clamp(11px,3.8vw,16px)!important}\n.hudCabinetHead b{font-size:13px;white-space:normal}\n.hudCabinetHead button{flex:none}\n.hudMedalGroup{grid-template-columns:minmax(0,1fr)!important;gap:3px!important}\n.hudMedalItems{grid-template-columns:repeat(2,minmax(0,1fr))!important}\n.hudMedalText{word-break:normal!important;overflow-wrap:normal!important}\n.hudMedalText b{line-height:1.2}\n.hudMedalDetail{min-height:36px}\n.hudFallbackMember{display:block;width:100%;text-align:left;margin:3px 0}\n.hudMember .hudIdentity,.hudMember .hudEnergy,.hudMember .hudState,.hudMember .hudHP,.hudMember .hudCooldowns,.hudMember .hudMedals{min-width:0}\n@media(max-width:360px){.hudProfile{padding:7px!important}.hudHero{grid-template-columns:76px minmax(0,1fr)!important;gap:8px}.hudDial{width:76px}.hudMedalItems{grid-template-columns:minmax(0,1fr)!important}}\n";
    personalHeader=element('div','personalHeader');personalHeader.hidden=true;logoOverlayHost=document.createElement('span');logoOverlayHost.style.cssText='position:absolute!important;inset:0!important;display:block!important;overflow:hidden!important;z-index:2;pointer-events:none!important;margin:0!important;padding:0!important;border:0!important;box-sizing:border-box!important';const overlayRoot=logoOverlayHost.attachShadow({mode:'closed'});const logoStyle=document.createElement('style');logoStyle.textContent='.personalHeader{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;margin:0!important;pointer-events:none!important}.personalHeader[hidden]{display:none!important}';overlayRoot.append(style.cloneNode(true),logoStyle,personalHeader);activityDialog=element('section','activityDialog memberDialog');activityDialog.hidden=true;
    takeoverDialog=element('section','activityDialog');takeoverDialog.hidden=true;orderHistoryBox=element('section','activityDialog');orderHistoryBox.hidden=true;const historyButton=element('button','','Order history');historyButton.onclick=()=>{const close=element('button','','Close');close.onclick=()=>orderHistoryBox.hidden=true;orderHistoryBox.replaceChildren(element('h4','','Order history'),close,...orderHistory.map(o=>{const r=element('div','activityRow');r.append(element('b','',o.text),element('small','',o.by+' · '+new Date(o.at).toLocaleString()));return r;}));orderHistoryBox.hidden=false;};panel.append(historyButton);root.append(style,owner,panel,takeoverDialog,orderHistoryBox);const dialogHost=document.createElement('div');dialogHost.id='fw-dialog-portal';dialogHost.style.cssText='position:fixed!important;inset:0!important;width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;overflow:visible!important;pointer-events:none!important;z-index:2147483647!important;margin:0!important;padding:0!important;border:0!important;transform:none!important';const dialogRoot=dialogHost.attachShadow({mode:'closed'});const dialogStyle=document.createElement('style');dialogStyle.textContent='.activityDialog{pointer-events:auto;box-sizing:border-box!important}.activityDialog[hidden]{display:none!important}.activityDialog.memberDialog{position:fixed!important;left:50%!important;right:auto!important;margin:0!important;transform:translateX(-50%)!important;width:min(820px,calc(100vw - 24px))!important;max-width:calc(100vw - 24px)!important;top:clamp(8px,5vh,48px)!important}.memberDialog .activityBody{min-width:0}.memberDialog .roomNav{min-width:0;flex-wrap:wrap}.memberDialog .roomNav>*{min-width:0;max-width:100%}';dialogStyle.textContent+='\n.modernToggle{display:flex;align-items:center;gap:10px;padding:12px 4px;margin-top:12px;border-top:1px solid #52636c;font-size:13px;cursor:pointer}.modernToggle input{width:18px;height:18px;flex:none}.modernTheme{background:linear-gradient(150deg,#253840,#172228)!important}.modernTheme .statTile{background:linear-gradient(145deg,#30454f,#23333c);border:1px solid #435964;border-radius:9px;box-shadow:0 3px 9px #0002}.modernTheme .analyticsCard{background:linear-gradient(155deg,#293c45,#1b282e);border-radius:12px}.modernTheme .activityNav button{display:flex;align-items:center;justify-content:center;gap:4px;min-width:0}.themeIcon{width:15px;height:15px;object-fit:contain;flex:none;border-radius:3px}.modernChart{position:relative;min-width:0;width:100%;height:190px}.analyticsDonut .modernChart{max-width:190px;height:150px}.wealthGraph svg[hidden],.analyticsDonut svg[hidden]{display:none!important}.wealthGraph{min-width:0}.modernTheme .reportControls select{min-width:0;max-width:100%;flex:1 1 0}.modernTheme .activityBody{min-height:0}.modernTheme .historyCard{border:1px solid #41535c;border-radius:9px}@media(max-width:480px){.modernTheme .activityNav button{font-size:11px;padding:6px 3px}.themeIcon{width:12px;height:12px}.modernChart{height:165px}}';dialogStyle.textContent+='\n.chainAlarmSettings{min-width:0;margin:12px 0 0;padding:10px;border:1px solid #52636c;border-radius:6px}.chainAlarmSettings legend{font-weight:bold;padding:0 6px}.alarmCheck,.alarmField{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:10px 0;font-size:13px}.alarmCheck input{width:18px;height:18px;flex:none}.alarmCheck span{flex:1}.alarmField select,.alarmField input{min-width:0;max-width:55%}.chainAlarmSettings button{width:100%;margin-bottom:6px}';dialogRoot.append(style.cloneNode(true),dialogStyle,activityDialog);document.documentElement.append(dialogHost);roomHost=host;flowHost=document.createElement('div');flowHost.id='fw-inline-status';flowHost.style.cssText='display:block;position:static;width:100%;min-width:0;min-height:0;height:auto;flex:none;box-sizing:border-box;clear:both;overflow:visible';flowRoot=flowHost.attachShadow({mode:'closed'});flowRoot.append(style.cloneNode(true),flash,attackAlert,guard,extras);
    if(location.pathname==='/factions.php')layout(host,news);else {news.hidden=true;panel.open=false;mountRoom();}choose('Online');positionFlow();
    let scheduled=false;const observer=new MutationObserver(()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;positionFlow();});});observer.observe(document.body,{childList:true,subtree:true});window.addEventListener('hashchange',()=>{positionFlow();renderOps();});
    window.addEventListener('resize',()=>{headerRect=null;placePersonal(ops.personal);});
    // Logo overlay follows native header scrolling; no scroll handler needed.
    setInterval(()=>{if(document.hidden)return;if(activityDialog&&!activityDialog.hidden)refreshMetrics(activityDialog);if(activityDialog&&!activityDialog.hidden)for(const n of activityDialog.querySelectorAll('[data-reset-at]')){const end=Number(n.dataset.resetAt);n.textContent=resetText(end);n.classList.toggle('resetEnded',end<=Date.now());}positionFight();renderOps();for(const time of [...root.querySelectorAll('time[data-stamp]'),...flowRoot.querySelectorAll('time[data-stamp]')]) {if(time.getClientRects().length) time.textContent=elapsed(Number(time.dataset.stamp))+' ago';}},1000);
    render();
  }
  async function initialize(){try{await Promise.all([restoreKey(),restoreCombatHair(),restoreWarColumns()]);mount();mountRankedWar();document.addEventListener('pointerup',cacheCombatHair,true);document.addEventListener('keyup',cacheCombatHair,true);connect();}catch(err){console.error('[War Relay] Initialization failed',err);const warning=document.createElement('div');warning.textContent='War Relay failed to initialize. Check the console and reload.';warning.style.cssText='padding:8px;background:#633;color:white;font:12px system-ui';(safeContent()||document.body).prepend(warning);}}
  if (document.body) initialize(); else document.addEventListener('DOMContentLoaded',initialize,{once:true});
})();
