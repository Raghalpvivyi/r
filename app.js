// ============================================================
//   المحيبس — اللعبة التراثية العراقية
//   app.js  |  تطوير: راغب علي  |  @xd_8z
// ============================================================

import { auth, db } from "./firebase-config.js";
import {
  signInAnonymously, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/9.22.0/firebase-auth.js";
import {
  ref, set, get, update, push, onValue, off, remove, serverTimestamp
} from "https://www.gstatic.com/firebasejs/9.22.0/firebase-database.js";

// ===================================================================
//  STATE
// ===================================================================
let state = {
  uid              : null,
  playerName       : '',
  gameMode         : 'multi',
  roomId           : null,
  myTeam           : 0,
  teams            : { 1: {}, 2: {} },
  scores           : { 1: 0, 2: 0 },
  roundScores      : { 1: 0, 2: 0 },
  round            : 1,
  hidingTeam       : 1,
  searchTeam       : 2,
  ringHolder       : null,
  selectedPlayer   : null,
  eliminatedPlayers: [],
  gameActive       : false,
  chatOpen         : false,
  activeChatTab    : 'general',   // 'general' | 'team'
  unreadGeneral    : 0,
  unreadTeam       : 0,
  seenMsgIds       : new Set(),
  listeners        : []
};

// ===================================================================
//  WebRTC VOICE STATE
// ===================================================================
let voice = {
  localStream    : null,
  peers          : {},          // uid → RTCPeerConnection
  isMuted        : false,
  inChannel      : false,
  speakDetectors : {},          // uid → AudioContext/analyser
  audioCtx       : null
};

// ===================================================================
//  FIREBASE AUTH
// ===================================================================
async function initAuth() {
  try {
    await signInAnonymously(auth);
  } catch (err) {
    console.error("Auth error:", err);
    showToast("خطأ في الاتصال بالخادم", "red");
  }
}

onAuthStateChanged(auth, (user) => {
  if (user) state.uid = user.uid;
});

// ===================================================================
//  UTILITIES
// ===================================================================
function showToast(msg, type = "gold") {
  const c = document.getElementById("toastContainer");
  const t = document.createElement("div");
  t.className   = `toast toast-${type}`;
  t.textContent = msg;
  c.appendChild(t);
  setTimeout(() => t.remove(), 3100);
}
function openModal(id)  { document.getElementById(id).classList.add("open");    }
function closeModal(id) { document.getElementById(id).classList.remove("open"); }
function showScreen(id) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
}
function showHelp() { openModal("helpModal"); }
function generateRoomId() { return Math.random().toString(36).substring(2,8).toUpperCase(); }
function clearListeners() {
  state.listeners.forEach(({ refPath, handler }) => off(refPath, "value", handler));
  state.listeners = [];
}

// ===================================================================
//  LOGIN
// ===================================================================
function selectMode(mode) {
  state.gameMode = mode;
  document.getElementById("modeMulti").classList.toggle("active", mode === "multi");
  document.getElementById("modeAI").classList.toggle("active",    mode === "ai");
}

async function enterLobby() {
  const name = document.getElementById("playerNameInput").value.trim();
  if (!name)        { showToast("يرجى إدخال اسمك أولاً", "red");           return; }
  if (!state.uid)   { showToast("جارٍ الاتصال، انتظر لحظة...", "gold");    return; }
  state.playerName = name;
  if (state.gameMode === "ai") { setupAIGame(); return; }
  await createRoom();
}

async function joinRoom() {
  const code = document.getElementById("roomCodeInput")?.value.trim().toUpperCase();
  const name = document.getElementById("playerNameInput").value.trim();
  if (!name)  { showToast("يرجى إدخال اسمك أولاً", "red"); return; }
  if (!code)  { showToast("أدخل رمز الغرفة", "red");        return; }
  if (!state.uid) { showToast("جارٍ الاتصال...", "gold");   return; }
  state.playerName = name;
  const snap = await get(ref(db, `rooms/${code}`));
  if (!snap.exists()) { showToast("الغرفة غير موجودة!", "red"); return; }
  state.roomId = code;
  document.getElementById("roomCodeDisplay").textContent = code;
  showScreen("lobbyScreen");
  listenToRoom();
  showToast(`انضممت للغرفة ${code} 🎮`, "gold");
}

// ===================================================================
//  ROOM
// ===================================================================
async function createRoom() {
  const roomId = generateRoomId();
  state.roomId = roomId;
  await set(ref(db, `rooms/${roomId}`), {
    createdAt        : serverTimestamp(),
    createdBy        : state.uid,
    status           : "lobby",
    teams            : { 1: {}, 2: {} },
    scores           : { 1: 0, 2: 0 },
    roundScores      : { 1: 0, 2: 0 },
    round            : 1,
    hidingTeam       : 1,
    searchTeam       : 2,
    ringHolder       : "",
    eliminatedPlayers: [],
    selectedPlayer   : "",
    chat             : {},
    voice            : {}
  });
  document.getElementById("roomCodeDisplay").textContent = roomId;
  showScreen("lobbyScreen");
  listenToRoom();
  showToast(`غرفتك: ${roomId} — شارك الرمز! 🎮`, "gold");
}

function listenToRoom() {
  clearListeners();
  const roomRef = ref(db, `rooms/${state.roomId}`);
  const handler = onValue(roomRef, (snap) => {
    if (!snap.exists()) return;
    const data = snap.val();
    state.teams            = { 1: data.teams?.[1] || {}, 2: data.teams?.[2] || {} };
    state.scores           = data.scores           || { 1: 0, 2: 0 };
    state.roundScores      = data.roundScores      || { 1: 0, 2: 0 };
    state.round            = data.round            || 1;
    state.hidingTeam       = data.hidingTeam       || 1;
    state.searchTeam       = data.searchTeam       || 2;
    state.ringHolder       = data.ringHolder       || null;
    state.eliminatedPlayers= data.eliminatedPlayers|| [];
    state.selectedPlayer   = data.selectedPlayer   || null;

    if (data.teams?.[1]?.[state.uid])      state.myTeam = 1;
    else if (data.teams?.[2]?.[state.uid]) state.myTeam = 2;

    if (data.status === "lobby") {
      renderLobby();
    } else if (data.status === "playing") {
      state.gameActive = true;
      showScreen("gameScreen");
      renderGame();
    } else if (data.status === "finished") {
      showWinnerFromData(data.winnerTeam);
    }

    // دردشة عامة
    if (data.chat?.general) syncChat(data.chat.general, "General");
    // دردشة الفريق
    const myKey = `team${state.myTeam}`;
    if (data.chat?.[myKey]) syncChat(data.chat[myKey], "Team");

    // إشارات WebRTC
    if (data.voice) handleVoiceSignals(data.voice);
  });
  state.listeners.push({ refPath: roomRef, handler });
}

// ===================================================================
//  LOBBY
// ===================================================================
async function joinTeam(team) {
  if (!state.roomId) return;
  const updates = {};
  updates[`rooms/${state.roomId}/teams/1/${state.uid}`] = null;
  updates[`rooms/${state.roomId}/teams/2/${state.uid}`] = null;
  await update(ref(db), updates);
  await set(ref(db, `rooms/${state.roomId}/teams/${team}/${state.uid}`), state.playerName);
  state.myTeam = team;
  showToast(team === 1 ? "انضممت لفريق المحيبس 💍" : "انضممت لفريق البات 🤲", "gold");
}

function renderLobby() {
  [1, 2].forEach(t => {
    const list  = document.getElementById(`team${t}List`);
    const count = document.getElementById(`team${t}Count`);
    if (!list) return;
    const players = Object.entries(state.teams[t] || {});
    list.innerHTML = players.map(([uid, name]) => `
      <li class="player-item">
        <div class="player-avatar">${name[0].toUpperCase()}</div>
        <span>${name}</span>
        ${uid === state.uid ? '<span class="player-you">(أنت)</span>' : ''}
      </li>
    `).join('');
    count.textContent = `${players.length}/∞`;
  });
  const t1    = Object.keys(state.teams[1]||{}).length;
  const t2    = Object.keys(state.teams[2]||{}).length;
  document.getElementById("lobbyProgress").style.width = Math.min(100,((t1+t2)/8)*100) + "%";
  const bar   = document.getElementById("statusBar");
  bar.innerHTML = "";
  for (let i=0;i<4;i++){const d=document.createElement("div");d.className="status-dot"+(i<t1?" filled-gold":"");bar.appendChild(d);}
  for (let i=0;i<4;i++){const d=document.createElement("div");d.className="status-dot"+(i<t2?" filled-blue":"");bar.appendChild(d);}
  const ready = t1>=4 && t2>=4;
  document.getElementById("startGameBtn").disabled = !ready;
  document.getElementById("lobbyStatusText").textContent = ready
    ? "✅ جميع اللاعبين جاهزون! يمكن البدء."
    : `يحتاج كل فريق 4 لاعبين على الأقل (${t1}/4 | ${t2}/4)`;
}

function shareRoom() {
  const code = state.roomId;
  if (!code) return;
  navigator.clipboard?.writeText(code).catch(()=>{});
  showToast(`رمز الغرفة: ${code} — تم النسخ! 📋`, "gold");
}

// ===================================================================
//  AI SETUP
// ===================================================================
function setupAIGame() {
  state.roomId = null; state.myTeam = 1;
  state.teams  = {
    1: { [state.uid]: state.playerName, "ai-t1":"زميل 1","ai-t2":"زميل 2","ai-t3":"زميل 3" },
    2: { "ai-b1":"كمبيوتر 1","ai-b2":"كمبيوتر 2","ai-b3":"كمبيوتر 3","ai-b4":"كمبيوتر 4" }
  };
  showToast("🤖 لعبة ضد الكمبيوتر — حظ سعيد!", "gold");
  startGame();
}

// ===================================================================
//  GAME FLOW
// ===================================================================
async function startGame() {
  state.gameActive = true;
  state.roundScores = {1:0,2:0}; state.round=1;
  state.hidingTeam=1; state.searchTeam=2;
  state.eliminatedPlayers=[]; state.selectedPlayer=null;

  if (state.gameMode==="multi" && state.roomId) {
    const ringUids   = Object.keys(state.teams[1]);
    const ringHolder = ringUids[Math.floor(Math.random()*ringUids.length)];
    await update(ref(db,`rooms/${state.roomId}`),{
      status:"playing",roundScores:{1:0,2:0},round:1,
      hidingTeam:1,searchTeam:2,ringHolder,
      eliminatedPlayers:[],selectedPlayer:""
    });
  } else {
    const hidUids    = Object.keys(state.teams[state.hidingTeam]);
    state.ringHolder = hidUids[Math.floor(Math.random()*hidUids.length)];
    showScreen("gameScreen");
    renderGame();
  }
}

// ===================================================================
//  RENDER GAME
// ===================================================================
function renderGame() {
  document.getElementById("score1").textContent   = state.roundScores[1];
  document.getElementById("score2").textContent   = state.roundScores[2];
  document.getElementById("roundNum").textContent = state.round;
  const tn = {1:"💍 المحيبس",2:"🤲 البات"};
  document.getElementById("currentTurnTeam").textContent = tn[state.searchTeam];
  document.getElementById("hidingTeam").textContent      = tn[state.hidingTeam];
  _renderPips("pips1",state.roundScores[1],"var(--gold)");
  _renderPips("pips2",state.roundScores[2],"#4c8fc9");
  document.getElementById("scoreTeam1").classList.toggle("active-team",state.searchTeam===1);
  document.getElementById("scoreTeam2").classList.toggle("active-team",state.searchTeam===2);

  const hidPlayers = Object.entries(state.teams[state.hidingTeam]||{});
  const field      = document.getElementById("hidingPlayersField");
  const myTurn     = state.myTeam===state.searchTeam;
  const teamClass  = state.hidingTeam===1?"team-m":"team-b";

  field.innerHTML = hidPlayers.map(([uid,name]) => {
    const elim    = state.eliminatedPlayers.includes(uid);
    const isSelected = state.selectedPlayer===uid;
    const clickFn = (myTurn&&!elim)
      ? `selectPlayer('${uid}','${name.replace(/'/g,"\\'")}')`:"";
    return `<div class="player-card ${teamClass} ${elim?"eliminated":""} ${!myTurn?"disabled":""} ${isSelected?"selected-card":""}"
                 id="pc_${uid}" onclick="${clickFn}">
      <div class="p-avatar">${name[0].toUpperCase()}</div>
      <div class="p-name">${name}</div>
      ${uid===state.uid?'<div class="p-you">أنت</div>':""}
      ${elim?'<div class="p-you" style="color:var(--gold)">مستبعد</div>':""}
    </div>`;
  }).join("");

  const hasSelected = !!state.selectedPlayer;
  document.getElementById("btnNotHere").disabled = !myTurn||!hasSelected;
  document.getElementById("btnHere").disabled    = !myTurn||!hasSelected;

  if (!myTurn) {
    document.getElementById("actionTitle").textContent = "⏳ دور الفريق الآخر...";
    if (state.gameMode==="ai" && state.searchTeam!==state.myTeam) setTimeout(doAITurn,1800);
  } else {
    document.getElementById("actionTitle").textContent = hasSelected
      ? `تم اختيار لاعب — ماذا تريد؟` : "اختر لاعباً من الخصم";
  }
  document.getElementById("aiIndicator").style.display =
    (state.gameMode==="ai"&&!myTurn)?"block":"none";
}

function _renderPips(id,count,color){
  const el=document.getElementById(id); if(!el)return;
  el.innerHTML="";
  for(let i=0;i<5;i++){const p=document.createElement("div");p.className="pip"+(i<count?" filled":"");p.style.color=color;el.appendChild(p);}
}

// ===================================================================
//  PLAYER SELECTION
// ===================================================================
async function selectPlayer(uid,name){
  if(state.myTeam!==state.searchTeam) return;
  if(state.eliminatedPlayers.includes(uid)) return;
  state.selectedPlayer=uid;
  if(state.gameMode==="multi"&&state.roomId)
    await update(ref(db,`rooms/${state.roomId}`),{selectedPlayer:uid});
  document.querySelectorAll(".player-card").forEach(c=>c.classList.remove("selected-card"));
  const card=document.getElementById("pc_"+uid);
  if(card) card.classList.add("selected-card");
  document.getElementById("btnNotHere").disabled=false;
  document.getElementById("btnHere").disabled=false;
  document.getElementById("actionTitle").textContent=`اخترت: ${name} — ماذا تريد؟`;
}

// ===================================================================
//  GUESSES
// ===================================================================
async function guessNotHere(){
  if(!state.selectedPlayer) return;
  const uid=state.selectedPlayer; state.selectedPlayer=null;
  const hasRing=uid===state.ringHolder;
  if(hasRing){
    _showResult("😱","وجدت المحبس!","اللاعب كان يحمل المحبس! خسر فريقك نقطة.",false);
    await _addRoundPoint(state.hidingTeam);
  } else {
    const newElim=[...state.eliminatedPlayers,uid];
    _showResult("✅","صحيح!","هذا اللاعب لا يحمل المحبس، تم استبعاده.",true);
    if(state.gameMode==="multi"&&state.roomId){
      await update(ref(db,`rooms/${state.roomId}`),{eliminatedPlayers:newElim,selectedPlayer:""});
    } else {
      state.eliminatedPlayers=newElim; renderGame();
    }
  }
}

async function guessHere(){
  if(!state.selectedPlayer) return;
  const uid=state.selectedPlayer; state.selectedPlayer=null;
  const hasRing=uid===state.ringHolder;
  if(hasRing){
    _showResult("🎉","أصبت!","نعم! هذا اللاعب كان يحمل المحبس! نقطة لفريقك!",true);
    await _addRoundPoint(state.searchTeam);
  } else {
    _showResult("❌","خطأ!","لا! هذا اللاعب لا يحمل المحبس. نقطة للخصم.",false);
    await _addRoundPoint(state.hidingTeam);
  }
}

async function _addRoundPoint(team){
  const newScore=(state.roundScores[team]||0)+1;
  if(state.gameMode==="multi"&&state.roomId){
    const u={};
    u[`rooms/${state.roomId}/roundScores/${team}`]=newScore;
    u[`rooms/${state.roomId}/selectedPlayer`]="";
    if(newScore>=5){
      u[`rooms/${state.roomId}/scores/${team}`]=(state.scores[team]||0)+1;
      u[`rooms/${state.roomId}/status`]="finished";
      u[`rooms/${state.roomId}/winnerTeam`]=team;
    }
    await update(ref(db),u);
  } else {
    state.roundScores[team]=newScore;
    if(newScore>=5){state.scores[team]++;setTimeout(()=>{closeModal("resultModal");showWinner(team);},2000);}
  }
}

function _showResult(icon,title,desc){
  document.getElementById("resultIcon").textContent =icon;
  document.getElementById("resultTitle").textContent=title;
  document.getElementById("resultDesc").textContent =desc;
  openModal("resultModal");
}

function continueGame(){
  closeModal("resultModal");
  if(state.roundScores[state.searchTeam]>=5) return;
  renderGame();
}

// ===================================================================
//  AI TURN
// ===================================================================
async function doAITurn(){
  if(!state.gameActive||state.myTeam===state.searchTeam) return;
  const hidTeam  =Object.keys(state.teams[state.hidingTeam]||{});
  const available=hidTeam.filter(u=>!state.eliminatedPlayers.includes(u));
  if(!available.length) return;
  const ringKnown=Math.random()<0.3;
  const choice=(ringKnown&&available.includes(state.ringHolder))
    ?state.ringHolder:available[Math.floor(Math.random()*available.length)];
  state.selectedPlayer=choice;
  const confidence=ringKnown?0.75:(1/available.length);
  setTimeout(async()=>{
    if(confidence>0.5||available.length<=2) await guessHere();
    else await guessNotHere();
    document.getElementById("aiIndicator").style.display="none";
  },900);
}

// ===================================================================
//  WINNER
// ===================================================================
function showWinner(team){
  closeModal("resultModal");
  const n={1:"💍 فريق المحيبس",2:"🤲 فريق البات"};
  document.getElementById("winnerTitle").textContent =`${n[team]} يفوز!`;
  document.getElementById("winnerSub").textContent   ="وصل إلى 5 نقاط! 🎊";
  document.getElementById("finalScore1").textContent =state.scores[1];
  document.getElementById("finalScore2").textContent =state.scores[2];
  showScreen("winnerScreen");
  showToast(`🏆 ${n[team]} يفوز بالصينية!`,team===1?"gold":"blue");
}
function showWinnerFromData(team){ if(team) showWinner(team); }

async function newRound(){
  const nh=state.searchTeam,ns=state.hidingTeam,nr=state.round+1;
  if(state.gameMode==="multi"&&state.roomId){
    const ru=Object.keys(state.teams[nh]||{});
    const rh=ru[Math.floor(Math.random()*ru.length)];
    await update(ref(db,`rooms/${state.roomId}`),{
      status:"playing",round:nr,hidingTeam:nh,searchTeam:ns,
      roundScores:{1:0,2:0},eliminatedPlayers:[],selectedPlayer:"",ringHolder:rh,winnerTeam:null
    });
  } else {
    state.round=nr;state.hidingTeam=nh;state.searchTeam=ns;
    state.roundScores={1:0,2:0};state.eliminatedPlayers=[];state.selectedPlayer=null;
    const hu=Object.keys(state.teams[state.hidingTeam]||{});
    state.ringHolder=hu[Math.floor(Math.random()*hu.length)];
    showScreen("gameScreen");renderGame();
  }
}

async function backToLobby(){
  clearListeners();
  state.gameActive=false;
  if(voice.inChannel) await leaveVoice();
  if(state.gameMode==="multi"&&state.roomId){
    await remove(ref(db,`rooms/${state.roomId}`));
    state.roomId=null;
  }
  state.teams={1:{},2:{}};state.scores={1:0,2:0};state.roundScores={1:0,2:0};
  showScreen("lobbyScreen");renderLobby();
}

// ===================================================================
//  CHAT — عامة + فريق
// ===================================================================

/** فتح/إغلاق منطقة الدردشة */
function toggleChat(){
  state.chatOpen=!state.chatOpen;
  document.getElementById("chatBox").classList.toggle("open",state.chatOpen);
  document.getElementById("chatArrow").textContent=state.chatOpen?"▲":"▼";
  if(state.chatOpen){
    // إعادة ضبط عداد التبويب النشط
    if(state.activeChatTab==="general") { state.unreadGeneral=0; _updateBadge("unreadGeneral",0); }
    else { state.unreadTeam=0; _updateBadge("unreadTeam",0); }
  }
}

/** تبديل التبويب */
function switchChatTab(tab){
  state.activeChatTab=tab;
  document.getElementById("tabGeneral").classList.toggle("active",tab==="general");
  document.getElementById("tabTeam").classList.toggle("active",tab==="team");
  document.getElementById("panelGeneral").classList.toggle("active",tab==="general");
  document.getElementById("panelTeam").classList.toggle("active",tab==="team");
  if(tab==="general"){ state.unreadGeneral=0; _updateBadge("unreadGeneral",0); }
  else               { state.unreadTeam=0;    _updateBadge("unreadTeam",0);    }
}

function _updateBadge(id,n){
  const b=document.getElementById(id);
  if(!b) return;
  b.style.display=n>0?"inline-flex":"none";
  b.textContent=n>9?"9+":n;
}

/**
 * إرسال رسالة
 * @param {string} channel - 'general' | 'team'
 */
async function sendChat(channel){
  const inputId=channel==="general"?"chatInputGeneral":"chatInputTeam";
  const input  =document.getElementById(inputId);
  const msg    =input.value.trim();
  if(!msg) return;
  input.value="";

  if(state.gameMode==="multi"&&state.roomId){
    const path=channel==="general"
      ?`rooms/${state.roomId}/chat/general`
      :`rooms/${state.roomId}/chat/team${state.myTeam}`;
    await push(ref(db,path),{
      sender : state.playerName,
      uid    : state.uid,
      team   : state.myTeam,
      text   : msg,
      time   : serverTimestamp()
    });
  } else {
    // AI mode: محلي
    _addMsgToUI(channel,state.playerName,msg,true,state.myTeam,"");
    if(channel==="team"&&Math.random()<0.5){
      const r=["حسناً 👍","موافق","اختر الثالث!","تمام","الخاتم عند الأول!","نحن معك!"];
      setTimeout(()=>_addMsgToUI("team","زميل 1",r[Math.floor(Math.random()*r.length)],false,state.myTeam,""),1200);
    }
  }
}

/**
 * مزامنة رسائل Firebase مع الواجهة
 */
function syncChat(chatData,suffix){
  Object.entries(chatData).forEach(([id,msg])=>{
    if(state.seenMsgIds.has(id)) return;
    state.seenMsgIds.add(id);
    const channel=suffix==="General"?"general":"team";
    const isMine =msg.uid===state.uid;
    _addMsgToUI(channel,msg.sender,msg.text,isMine,msg.team||0,id);

    // زيادة عداد التبويب غير النشط إذا كان الدردشة مفتوحة أو مغلقة
    if(!isMine){
      if(channel==="general" && (state.activeChatTab!=="general"||!state.chatOpen)){
        state.unreadGeneral++;
        _updateBadge("unreadGeneral",state.unreadGeneral);
      }
      if(channel==="team" && (state.activeChatTab!=="team"||!state.chatOpen)){
        state.unreadTeam++;
        _updateBadge("unreadTeam",state.unreadTeam);
      }
    }
  });
}

/**
 * إضافة رسالة للواجهة
 */
function _addMsgToUI(channel,sender,text,mine,team,id){
  const msgsId=channel==="general"?"chatMessagesGeneral":"chatMessagesTeam";
  const msgs  =document.getElementById(msgsId);
  if(!msgs) return;
  const div=document.createElement("div");
  div.className=`chat-msg ${mine?"mine":"other"}`;
  div.dataset.id=id;
  const teamTag=channel==="general"&&team
    ?`<span class="team-tag team-tag-${team}">${team===1?"💍":"🤲"}</span>`:"";
  div.innerHTML=`<div class="sender">${sender}${teamTag}</div>${text}`;
  msgs.appendChild(div);
  msgs.scrollTop=msgs.scrollHeight;
}

// ===================================================================
//  VOICE CHAT — WebRTC Mesh
//  يستخدم Firebase Realtime Database كـ Signaling Server
// ===================================================================

const ICE_SERVERS = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" }
  ]
};

/** الانضمام للغرفة الصوتية */
async function joinVoice(){
  try {
    voice.localStream = await navigator.mediaDevices.getUserMedia({ audio:true, video:false });
  } catch(e){
    showToast("تعذّر الوصول للميكروفون 🎤", "red");
    return;
  }

  voice.inChannel = true;
  voice.isMuted   = false;

  // تسجيل وجودنا في قناة الصوت
  await set(ref(db,`rooms/${state.roomId}/voice/members/${state.uid}`),{
    name  : state.playerName,
    team  : state.myTeam,
    muted : false,
    joined: serverTimestamp()
  });

  // الاستماع لأعضاء القناة لإنشاء اتصالات معهم
  const membersRef=ref(db,`rooms/${state.roomId}/voice/members`);
  const membHandler=onValue(membersRef,async(snap)=>{
    if(!snap.exists()) return;
    const members=snap.val();
    for(const [uid,info] of Object.entries(members)){
      if(uid===state.uid) continue;
      if(!voice.peers[uid]) await _createOffer(uid);
    }
    _renderSpeakers(members);
  });
  state.listeners.push({refPath:membersRef,handler:membHandler});

  // الاستماع للإشارات الواردة لنا
  const signalRef=ref(db,`rooms/${state.roomId}/voice/signals/${state.uid}`);
  const signHandler=onValue(signalRef,async(snap)=>{
    if(!snap.exists()) return;
    const signals=snap.val();
    for(const [fromUid,signal] of Object.entries(signals)){
      if(!signal) continue;
      if(signal.type==="offer")        await _handleOffer(fromUid,signal);
      else if(signal.type==="answer")  await _handleAnswer(fromUid,signal);
      else if(signal.candidate)        await _handleCandidate(fromUid,signal);
    }
    // مسح الإشارات بعد معالجتها
    await remove(ref(db,`rooms/${state.roomId}/voice/signals/${state.uid}`));
  });
  state.listeners.push({refPath:signalRef,handler:signHandler});

  _updateVoiceUI(true);
  showToast("انضممت للغرفة الصوتية 🎙️","gold");
}

/** مغادرة الغرفة الصوتية */
async function leaveVoice(){
  voice.inChannel=false;
  if(voice.localStream){ voice.localStream.getTracks().forEach(t=>t.stop()); voice.localStream=null; }
  Object.values(voice.peers).forEach(pc=>pc.close());
  voice.peers={};
  if(state.roomId&&state.uid)
    await remove(ref(db,`rooms/${state.roomId}/voice/members/${state.uid}`));
  document.getElementById("remoteAudios").innerHTML="";
  _updateVoiceUI(false);
  showToast("غادرت الغرفة الصوتية","gold");
}

/** كتم/تفعيل الميكروفون */
function toggleMic(){
  if(!voice.localStream) return;
  voice.isMuted=!voice.isMuted;
  voice.localStream.getAudioTracks().forEach(t=>t.enabled=!voice.isMuted);
  const btn=document.getElementById("btnMuteMic");
  btn.textContent=voice.isMuted?"🔇 إلغاء الكتم":"🎤 كتم";
  btn.classList.toggle("muted",voice.isMuted);
  if(state.roomId&&state.uid)
    update(ref(db,`rooms/${state.roomId}/voice/members/${state.uid}`),{muted:voice.isMuted});
  showToast(voice.isMuted?"🔇 الميكروفون مكتوم":"🎤 الميكروفون نشط","gold");
}

/** تحديث واجهة أزرار الصوت */
function _updateVoiceUI(active){
  document.getElementById("btnJoinVoice").style.display  = active?"none":"inline-flex";
  document.getElementById("btnLeaveVoice").style.display = active?"inline-flex":"none";
  document.getElementById("btnMuteMic").style.display    = active?"inline-flex":"none";
  const dot=document.getElementById("voiceDot");
  dot.className="voice-dot"+(active?" active":"");
  document.getElementById("voiceStatusText").textContent=active?"متصل":"غير متصل";
}

/** رسم بطاقات المتحدثين */
function _renderSpeakers(members){
  const list=document.getElementById("speakersList");
  if(!list) return;
  list.innerHTML=Object.entries(members).map(([uid,info])=>`
    <div class="speaker-card ${info.muted?"muted":""}" id="spk_${uid}">
      <div class="speaker-av">${info.name[0].toUpperCase()}</div>
      <span>${info.name}</span>
      <span class="speaker-mic">${info.muted?"🔇":"🎤"}</span>
    </div>
  `).join("");
}

// ===== WebRTC Helpers =====

async function _createOffer(toUid){
  const pc=_createPC(toUid);
  const offer=await pc.createOffer();
  await pc.setLocalDescription(offer);
  await _sendSignal(toUid,{type:"offer",sdp:offer.sdp});
}

async function _handleOffer(fromUid,signal){
  const pc=_createPC(fromUid);
  await pc.setRemoteDescription(new RTCSessionDescription({type:"offer",sdp:signal.sdp}));
  const answer=await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await _sendSignal(fromUid,{type:"answer",sdp:answer.sdp});
}

async function _handleAnswer(fromUid,signal){
  const pc=voice.peers[fromUid];
  if(!pc) return;
  if(pc.signalingState==="have-local-offer")
    await pc.setRemoteDescription(new RTCSessionDescription({type:"answer",sdp:signal.sdp}));
}

async function _handleCandidate(fromUid,signal){
  const pc=voice.peers[fromUid];
  if(!pc||!signal.candidate) return;
  try { await pc.addIceCandidate(new RTCIceCandidate({candidate:signal.candidate,sdpMid:signal.sdpMid,sdpMLineIndex:signal.sdpMLineIndex})); } catch(e){}
}

function _createPC(remoteUid){
  if(voice.peers[remoteUid]) return voice.peers[remoteUid];
  const pc=new RTCPeerConnection(ICE_SERVERS);
  voice.peers[remoteUid]=pc;

  // إضافة المسار الصوتي المحلي
  if(voice.localStream)
    voice.localStream.getTracks().forEach(t=>pc.addTrack(t,voice.localStream));

  // استقبال الصوت من الطرف الآخر
  pc.ontrack=(e)=>{
    const audio=document.createElement("audio");
    audio.autoplay=true;
    audio.srcObject=e.streams[0];
    audio.id="audio_"+remoteUid;
    const old=document.getElementById("audio_"+remoteUid);
    if(old) old.remove();
    document.getElementById("remoteAudios").appendChild(audio);
    // كشف الكلام
    _detectSpeaking(remoteUid,e.streams[0]);
  };

  // إرسال مرشحات ICE
  pc.onicecandidate=(e)=>{
    if(e.candidate)
      _sendSignal(remoteUid,{
        candidate    : e.candidate.candidate,
        sdpMid       : e.candidate.sdpMid,
        sdpMLineIndex: e.candidate.sdpMLineIndex
      });
  };

  pc.onconnectionstatechange=()=>{
    if(["disconnected","failed","closed"].includes(pc.connectionState)){
      pc.close(); delete voice.peers[remoteUid];
      const a=document.getElementById("audio_"+remoteUid);
      if(a) a.remove();
    }
  };

  return pc;
}

async function _sendSignal(toUid,data){
  if(!state.roomId) return;
  await set(ref(db,`rooms/${state.roomId}/voice/signals/${toUid}/${state.uid}`),data);
}

/** كشف الكلام بـ Web Audio API */
function _detectSpeaking(uid,stream){
  try{
    if(!voice.audioCtx) voice.audioCtx=new (window.AudioContext||window.webkitAudioContext)();
    const src      =voice.audioCtx.createMediaStreamSource(stream);
    const analyser =voice.audioCtx.createAnalyser();
    analyser.fftSize=256;
    src.connect(analyser);
    const data=new Uint8Array(analyser.frequencyBinCount);
    voice.speakDetectors[uid]=setInterval(()=>{
      analyser.getByteFrequencyData(data);
      const avg=data.reduce((a,b)=>a+b,0)/data.length;
      const card=document.getElementById("spk_"+uid);
      if(card) card.classList.toggle("speaking",avg>15);
    },200);
  }catch(e){}
}

// معالجة إشارات WebRTC الواردة من مستمع الغرفة
function handleVoiceSignals(voiceData){
  // يُعالَج في مستمع signals المنفصل — لا شيء هنا
}

// ===================================================================
//  EXPOSE GLOBALS
// ===================================================================
window.selectMode   = selectMode;
window.enterLobby   = enterLobby;
window.joinRoom     = joinRoom;
window.joinTeam     = joinTeam;
window.startGame    = startGame;
window.shareRoom    = shareRoom;
window.selectPlayer = selectPlayer;
window.guessNotHere = guessNotHere;
window.guessHere    = guessHere;
window.continueGame = continueGame;
window.newRound     = newRound;
window.backToLobby  = backToLobby;
window.toggleChat   = toggleChat;
window.switchChatTab= switchChatTab;
window.sendChat     = sendChat;
window.showHelp     = showHelp;
window.openModal    = openModal;
window.closeModal   = closeModal;
window.joinVoice    = joinVoice;
window.leaveVoice   = leaveVoice;
window.toggleMic    = toggleMic;

// ===================================================================
//  INIT
// ===================================================================
initAuth();
renderLobby();
