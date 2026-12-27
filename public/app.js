const roles = {
  mafia: { name: "Mafiya", icon: "♟", team: "mafia", action: "kill", description: "Har kecha bir kishini yo‘q qilish uchun tanlaydi." },
  don: { name: "Don", icon: "♛", team: "mafia", action: "kill", description: "Mafiya boshlig‘i. Tunda nishon tanlashda qatnashadi." },
  detective: { name: "Detektiv", icon: "⌕", team: "town", action: "inspect", description: "Bir o‘yinchining haqiqiy rolini yashirin tekshiradi." },
  doctor: { name: "Shifokor", icon: "✚", team: "town", action: "save", description: "Tanlagan o‘yinchisini mafiya hujumidan qutqaradi." },
  bodyguard: { name: "Qo‘riqchi", icon: "⬡", team: "town", action: "protect", description: "Bir o‘yinchini tun hujumidan himoya qiladi." },
  sheriff: { name: "Sherif", icon: "★", team: "town", action: "sheriff", description: "Tekshirgan kishisi mafiya jamoasida yoki yo‘qligini biladi." },
  sniper: { name: "Snayper", icon: "◎", team: "town", action: "shoot", description: "O‘yinda bir marta tunda nishonni yo‘q qilishi mumkin." },
  jester: { name: "Masxaraboz", icon: "☻", team: "solo", action: null, description: "Kunduzgi ovozda shahardan chiqarilsa, o‘zi g‘alaba qiladi." },
  informant: { name: "Xabarchi", icon: "✉", team: "town", action: "watch", description: "Tanlagan kishisi tunda maxfiy vazifa bajarganini aniqlaydi." },
  citizen: { name: "Tinch aholi", icon: "♙", team: "town", action: null, description: "Maxsus kuchi yo‘q, lekin ovozi shaharning taqdirini hal qiladi." },
};

const homeScreen = document.querySelector("#home-screen");
const gameScreen = document.querySelector("#game-screen");
const playerForm = document.querySelector("#player-form");
const playerNameInput = document.querySelector("#player-name");
const addBotButton = document.querySelector("#add-bot");
const startButton = document.querySelector("#start-game");
const homeError = document.querySelector("#home-error");
const roleReveal = document.querySelector("#role-reveal");
const revealCardBack = document.querySelector(".reveal-card-back");
const revealCardFront = document.querySelector("#reveal-card-front");
const revealCardButton = document.querySelector("#reveal-card-button");
const actionArea = document.querySelector("#action-area");

let players = [];
let nextPlayerId = 1;
let phase = "setup";
let day = 1;
let revealQueue = [];
let revealIndex = 0;
let cardIsOpen = false;
let actionQueue = [];
let actionIndex = 0;
let nightActions = new Map();
let privateNotices = [];
let noticeIndex = 0;
let noticeStage = "handoff";
let votes = new Map();
let voteQueue = [];
let voteIndex = 0;
let dayStage = "discussion";
let discussionEndsAt = 0;
let discussionInterval = null;
let resultMessage = "";

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function shuffle(items) {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [items[index], items[swapIndex]] = [items[swapIndex], items[index]];
  }
  return items;
}

function makeDeck(count) {
  const deck = ["mafia"];
  if (count >= 7) deck.push("don");
  const availableRoles = [
    ["doctor", 4],
    ["detective", 4],
    ["bodyguard", 6],
    ["sheriff", 7],
    ["sniper", 8],
    ["jester", 9],
    ["informant", 10],
  ];
  availableRoles.forEach(([role, minimum]) => {
    if (deck.length < count && count >= minimum) deck.push(role);
  });
  while (deck.length < count) deck.push("citizen");
  return shuffle(deck);
}

function showError(message) {
  homeError.textContent = message || "";
}

function addPlayer(name, bot) {
  const cleanName = name.trim().slice(0, 20);
  if (!cleanName) return showError("Avval o‘yinchi ismini kiriting.");
  if (players.length >= 10) return showError("Bir o‘yinda ko‘pi bilan 10 o‘yinchi bo‘ladi.");
  if (players.some((player) => player.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase())) {
    return showError("Bu ism ro‘yxatda bor. Boshqa ism tanlang.");
  }
  players.push({
    id: `player-${nextPlayerId++}`,
    name: cleanName,
    bot,
    role: null,
    alive: true,
    used: false,
  });
  showError("");
  renderSetup();
  return true;
}

function renderSetup() {
  document.querySelector("#setup-count").textContent = `${players.length} / 10 o‘yinchi`;
  document.querySelector("#setup-hint").textContent = players.length < 4
    ? `O‘yinni boshlash uchun yana ${4 - players.length} kishi kerak`
    : "Tayyor — o‘yin istalgan payt boshlanishi mumkin";
  startButton.disabled = players.length < 4 || !players.some((player) => !player.bot);
  addBotButton.disabled = players.length >= 10 || !players.some((player) => !player.bot);
  const list = document.querySelector("#setup-players");
  list.innerHTML = players.length ? players.map((player) => `
    <div class="setup-player">
      <span class="player-avatar">${player.bot ? "♟" : escapeHtml(player.name.slice(0, 1).toUpperCase())}</span>
      <span class="setup-player-name">${escapeHtml(player.name)}${player.bot ? " <small>BOT</small>" : ""}</span>
      <button class="remove-player" type="button" data-remove="${escapeHtml(player.id)}" aria-label="${escapeHtml(player.name)}ni o‘chirish">×</button>
    </div>`).join("") : '<p class="setup-empty">Hali o‘yinchi qo‘shilmadi.</p>';
  list.querySelectorAll("[data-remove]").forEach((button) => {
    button.addEventListener("click", () => {
      players = players.filter((player) => player.id !== button.dataset.remove);
      renderSetup();
    });
  });
}

function clearDiscussionTimer() {
  if (discussionInterval) {
    clearInterval(discussionInterval);
    discussionInterval = null;
  }
}

function beginGame() {
  if (players.length < 4) return showError("Kamida 4 o‘yinchi qo‘shing.");
  if (players.length > 10) return showError("Ko‘pi bilan 10 o‘yinchi qatnasha oladi.");
  if (!players.some((player) => !player.bot)) return showError("Kamida bitta haqiqiy o‘yinchi kerak.");

  const deck = makeDeck(players.length);
  shuffle(players).forEach((player, index) => {
    player.role = deck[index];
    player.alive = true;
    player.used = false;
  });
  revealQueue = players.filter((player) => !player.bot);
  revealIndex = 0;
  day = 1;
  phase = "reveal";
  homeScreen.classList.add("hidden");
  document.querySelector("#roles").classList.add("hidden");
  gameScreen.classList.remove("hidden");
  document.querySelector("#chat-messages").innerHTML = '<p class="chat-system">Kartalar tarqatildi. Sirlaringizni saqlang.</p>';
  showNextRole();
  renderGame();
}

function showNextRole() {
  const player = revealQueue[revealIndex];
  if (!player) {
    roleReveal.classList.add("hidden");
    beginNight();
    return;
  }
  cardIsOpen = false;
  revealCardBack.classList.remove("hidden");
  revealCardFront.classList.add("hidden");
  document.querySelector("#reveal-recipient").textContent = `${player.name}, qurilmani sizga uzating`;
  const role = roles[player.role];
  document.querySelector("#reveal-icon").textContent = role.icon;
  document.querySelector("#reveal-name").textContent = role.name;
  document.querySelector("#reveal-description").textContent = role.description;
  const teamLabel = role.team === "mafia" ? "MAFIYA" : role.team === "solo" ? "YAKKA" : "SHAHAR";
  const teamElement = document.querySelector("#reveal-team");
  teamElement.textContent = teamLabel;
  teamElement.className = `role-team ${role.team === "mafia" ? "mafia-team" : role.team === "solo" ? "solo-team" : "town-team"}`;
  const mafiaFriends = role.team === "mafia"
    ? players.filter((other) => other.id !== player.id && roles[other.role].team === "mafia")
    : [];
  const allies = document.querySelector("#reveal-allies");
  allies.textContent = mafiaFriends.length ? `Mafiyadagi hamkorlar: ${mafiaFriends.map((friend) => friend.name).join(", ")}` : "";
  allies.classList.toggle("hidden", !mafiaFriends.length);
  revealCardButton.innerHTML = 'Kartani ochish <span>↗</span>';
  roleReveal.classList.remove("hidden");
  revealCardButton.focus();
}

function livingPlayers() {
  return players.filter((player) => player.alive);
}

function getTargets(actor, action) {
  return livingPlayers().filter((player) =>
    player.id !== actor.id && !(action === "kill" && roles[player.role].team === "mafia"));
}

function chooseRandom(items) {
  return items.length ? items[Math.floor(Math.random() * items.length)] : null;
}

function chooseBotTarget(bot, action) {
  return chooseRandom(getTargets(bot, action));
}

function beginNight() {
  clearDiscussionTimer();
  phase = "night";
  nightActions = new Map();
  privateNotices = [];
  players.filter((player) => player.bot && player.alive).forEach((bot) => {
    const action = roles[bot.role].action;
    if (!action || (action === "shoot" && bot.used)) return;
    const target = chooseBotTarget(bot, action);
    if (target) {
      nightActions.set(bot.id, target.id);
      if (action === "shoot") bot.used = true;
    }
  });
  actionQueue = players.filter((player) =>
    !player.bot && player.alive && roles[player.role].action &&
    !(roles[player.role].action === "shoot" && player.used));
  actionIndex = 0;
  renderGame();
  if (!actionQueue.length) resolveNight();
}

function beginDay() {
  phase = "day";
  dayStage = "discussion";
  votes = new Map();
  discussionEndsAt = Date.now() + 30 * 1000;
  renderGame();
  updateDiscussionTimer();
  discussionInterval = setInterval(updateDiscussionTimer, 1000);
}

function updateDiscussionTimer() {
  if (phase !== "day" || dayStage !== "discussion") return clearDiscussionTimer();
  const remaining = Math.max(0, Math.ceil((discussionEndsAt - Date.now()) / 1000));
  document.querySelector("#banner-text").textContent =
    `KUN ${day} · Muhokama vaqti: 00:${String(remaining).padStart(2, "0")}`;
  const output = document.querySelector("#discussion-time");
  if (output) output.textContent = `${remaining} soniya`;
  if (remaining === 0) beginVoting();
}

function beginVoting() {
  clearDiscussionTimer();
  if (phase !== "day" || dayStage !== "discussion") return;
  dayStage = "handoff";
  voteQueue = livingPlayers().filter((player) => !player.bot);
  voteIndex = 0;
  livingPlayers().filter((player) => player.bot).forEach((bot) => {
    const candidates = livingPlayers().filter((player) =>
      player.id !== bot.id && !(roles[bot.role].team === "mafia" && roles[player.role].team === "mafia"));
    const target = chooseRandom(candidates);
    if (target) votes.set(bot.id, target.id);
  });
  renderGame();
  if (!voteQueue.length) resolveDay();
}

function uniqueVoteWinner(tally) {
  const ranked = Array.from(tally.entries()).sort((left, right) => right[1] - left[1]);
  if (!ranked.length || (ranked[1] && ranked[0][1] === ranked[1][1])) return null;
  return ranked[0][0];
}

function findWinner() {
  const alive = livingPlayers();
  const mafiaCount = alive.filter((player) => roles[player.role].team === "mafia").length;
  const otherCount = alive.length - mafiaCount;
  if (mafiaCount === 0) return "town";
  if (mafiaCount >= otherCount) return "mafia";
  return null;
}

function endGame(winner) {
  clearDiscussionTimer();
  phase = "ended";
  resultMessage = winner === "jester"
    ? "Masxaraboz ovoz bilan chiqarildi va alohida g‘alaba qildi!"
    : winner === "mafia"
      ? "Mafiya shaharda ustunlikni qo‘lga kiritdi."
      : "Shahar mafiyani topib, g‘alaba qildi!";
  addChat("O‘YIN YAKUNI", resultMessage);
  renderGame();
}

function resolveNight() {
  const mafiaTally = new Map();
  const protectedPlayers = new Set();
  const sniperTargets = [];
  privateNotices = [];

  players.filter((player) => player.alive).forEach((player) => {
    const targetId = nightActions.get(player.id);
    if (!targetId) return;
    const role = roles[player.role];
    const target = players.find((candidate) => candidate.id === targetId);
    if (!target) return;
    if (role.action === "kill") mafiaTally.set(targetId, (mafiaTally.get(targetId) || 0) + 1);
    if (role.action === "save" || role.action === "protect") protectedPlayers.add(targetId);
    if (role.action === "shoot") sniperTargets.push(targetId);
    if (role.action === "inspect" && !player.bot) {
      privateNotices.push({
        player,
        message: `${target.name} — ${roles[target.role].name}.`,
      });
    }
    if (role.action === "sheriff" && !player.bot) {
      privateNotices.push({
        player,
        message: `${target.name} ${roles[target.role].team === "mafia" ? "mafiya jamoasida" : "mafiya emas"}.`,
      });
    }
    if (role.action === "watch" && !player.bot) {
      const acted = nightActions.has(target.id) && nightActions.get(target.id) !== null;
      privateNotices.push({
        player,
        message: `${target.name} bu tunda ${acted ? "maxfiy vazifa bajardi" : "maxfiy vazifa bajarmadi"}.`,
      });
    }
  });

  const mafiaTarget = uniqueVoteWinner(mafiaTally);
  const eliminatedIds = new Set();
  if (mafiaTarget && !protectedPlayers.has(mafiaTarget)) eliminatedIds.add(mafiaTarget);
  sniperTargets.forEach((targetId) => {
    if (!protectedPlayers.has(targetId)) eliminatedIds.add(targetId);
  });
  const fallen = [];
  eliminatedIds.forEach((id) => {
    const player = players.find((candidate) => candidate.id === id);
    if (player && player.alive) {
      player.alive = false;
      fallen.push(player);
    }
  });

  if (fallen.length) {
    fallen.forEach((player) => addChat("TONG", `${player.name} halok bo‘ldi. Roli: ${roles[player.role].name}.`));
  } else {
    addChat("TONG", "Bu kecha hech kim halok bo‘lmadi.");
  }
  const winner = findWinner();
  if (winner) return endGame(winner);
  if (privateNotices.length) {
    phase = "private";
    noticeIndex = 0;
    noticeStage = "handoff";
    renderGame();
    return;
  }
  beginDay();
}

function resolveDay() {
  const tally = new Map();
  votes.forEach((targetId) => tally.set(targetId, (tally.get(targetId) || 0) + 1));
  const eliminatedId = uniqueVoteWinner(tally);
  const eliminated = players.find((player) => player.id === eliminatedId);
  if (!eliminated) {
    addChat("OVOZ NATIJASI", "Ovozlar teng bo‘ldi. Hech kim chiqarilmadi.");
  } else {
    eliminated.alive = false;
    addChat("OVOZ NATIJASI", `${eliminated.name} chiqarildi. Roli: ${roles[eliminated.role].name}.`);
    if (eliminated.role === "jester") return endGame("jester");
  }
  const winner = findWinner();
  if (winner) return endGame(winner);
  day += 1;
  beginNight();
}

function showPrivateNotice() {
  const notice = privateNotices[noticeIndex];
  if (!notice) return beginDay();
  const message = noticeStage === "handoff"
    ? `Qurilmani ${notice.player.name}ga bering. Maxfiy xabarni boshqalar ko‘rmasin.`
    : notice.message;
  actionArea.innerHTML = `
    <div class="turn-card private-turn">
      <span class="turn-icon">${noticeStage === "handoff" ? "✉" : "⌕"}</span>
      <p class="action-title">${noticeStage === "handoff" ? "MAXFIY XABAR" : "FAQAT SIZ UCHUN"}</p>
      <p class="turn-message">${escapeHtml(message)}</p>
      <button id="private-next" class="button button-primary action-next" type="button">
        ${noticeStage === "handoff" ? "Xabarni ochish" : "Yashirib davom etish"} <span>→</span>
      </button>
    </div>`;
  document.querySelector("#private-next").addEventListener("click", () => {
    if (noticeStage === "handoff") noticeStage = "read";
    else {
      noticeIndex += 1;
      noticeStage = "handoff";
    }
    renderGame();
  });
}

function renderActionArea() {
  if (phase === "reveal") {
    actionArea.innerHTML = '<p class="action-title">Maxfiy kartalar o‘yinchilarga navbat bilan berilmoqda.</p>';
    return;
  }
  if (phase === "night") {
    const actor = actionQueue[actionIndex];
    if (!actor) {
      actionArea.innerHTML = '<p class="action-title">Tun yakunlanmoqda...</p>';
      return;
    }
    const role = roles[actor.role];
    if (actor.turnStage !== "select") {
      actionArea.innerHTML = `
        <div class="turn-card">
          <span class="turn-icon">☾</span>
          <p class="action-title">MAXFIY TUNGI NAVBAT</p>
          <p class="turn-message">Qurilmani <strong>${escapeHtml(actor.name)}</strong>ga bering. Boshqalar ekranga qaramasin.</p>
          <button id="turn-ready" class="button button-primary action-next" type="button">Men tayyorman <span>→</span></button>
        </div>`;
      document.querySelector("#turn-ready").addEventListener("click", () => {
        actor.turnStage = "select";
        renderGame();
      });
      return;
    }
    const prompt = role.action === "kill" ? "Mafiya uchun nishonni tanlang:" :
      role.action === "save" ? "Qutqariladigan o‘yinchini tanlang:" :
      role.action === "protect" ? "Himoya qilinadigan o‘yinchini tanlang:" :
      role.action === "shoot" ? "Nishonni tanlang yoki bu kecha o‘tkazib yuboring:" :
      role.action === "watch" ? "Tungi faoliyatini kuzatadigan o‘yinchini tanlang:" :
      role.action === "sheriff" ? "Tekshirmoqchi bo‘lgan o‘yinchini tanlang:" :
      "Rolini aniqlamoqchi bo‘lgan o‘yinchini tanlang:";
    const targets = getTargets(actor, role.action);
    actionArea.innerHTML = `
      <div class="turn-card">
        <p class="action-title">${escapeHtml(actor.name)} · ${escapeHtml(role.name)}</p>
        <p class="turn-message">${escapeHtml(prompt)}</p>
        <div class="target-buttons">${targets.map((target) =>
          `<button class="target-button" type="button" data-night-target="${escapeHtml(target.id)}">${escapeHtml(target.name)}</button>`).join("")}
          ${role.action === "shoot" ? '<button class="target-button" type="button" data-night-skip>Bu kecha o‘tkazib yuborish</button>' : ""}
        </div>
      </div>`;
    actionArea.querySelectorAll("[data-night-target]").forEach((button) => {
      button.addEventListener("click", () => {
        nightActions.set(actor.id, button.dataset.nightTarget);
        if (role.action === "shoot") actor.used = true;
        actionIndex += 1;
        renderGame();
        if (actionIndex >= actionQueue.length) resolveNight();
      });
    });
    const skipButton = actionArea.querySelector("[data-night-skip]");
    if (skipButton) {
      skipButton.addEventListener("click", () => {
        nightActions.set(actor.id, null);
        actionIndex += 1;
        renderGame();
        if (actionIndex >= actionQueue.length) resolveNight();
      });
    }
    return;
  }
  if (phase === "private") {
    showPrivateNotice();
    return;
  }
  if (phase === "day") {
    if (dayStage === "discussion") {
      actionArea.innerHTML = `
        <div class="turn-card discussion-card">
          <p class="action-title">SHAHAR MUHOKAMASI</p>
          <p class="turn-message">Kim shubhali? Bir-biringiz bilan gaplashing, keyin ovoz berishni boshlang.</p>
          <p id="discussion-time" class="discussion-time">30 soniya</p>
          <button id="start-voting" class="button button-primary action-next" type="button">Ovoz berishga o‘tish <span>→</span></button>
        </div>`;
      document.querySelector("#start-voting").addEventListener("click", beginVoting);
      return;
    }
    const voter = voteQueue[voteIndex];
    if (!voter) {
      actionArea.innerHTML = '<p class="action-title">Ovozlar hisoblanmoqda...</p>';
      return;
    }
    if (voter.turnStage !== "select") {
      actionArea.innerHTML = `
        <div class="turn-card">
          <span class="turn-icon">⚖</span>
          <p class="action-title">KUNDUZGI OVOZ</p>
          <p class="turn-message">Qurilmani <strong>${escapeHtml(voter.name)}</strong>ga bering. Boshqalar tanlovni ko‘rmasin.</p>
          <button id="vote-ready" class="button button-primary action-next" type="button">Ovoz berishga tayyorman <span>→</span></button>
        </div>`;
      document.querySelector("#vote-ready").addEventListener("click", () => {
        voter.turnStage = "select";
        renderGame();
      });
      return;
    }
    const targets = livingPlayers().filter((player) => player.id !== voter.id);
    actionArea.innerHTML = `
      <div class="turn-card">
        <p class="action-title">${escapeHtml(voter.name)} · OVOZINGIZNI BERING</p>
        <p class="turn-message">Kimni shahardan chiqarishni taklif qilasiz?</p>
        <div class="target-buttons">${targets.map((target) =>
          `<button class="target-button" type="button" data-vote-target="${escapeHtml(target.id)}">${escapeHtml(target.name)}</button>`).join("")}</div>
      </div>`;
    actionArea.querySelectorAll("[data-vote-target]").forEach((button) => {
      button.addEventListener("click", () => {
        votes.set(voter.id, button.dataset.voteTarget);
        voteIndex += 1;
        renderGame();
        if (voteIndex >= voteQueue.length) resolveDay();
      });
    });
    return;
  }
  if (phase === "ended") {
    actionArea.innerHTML = `
      <div class="turn-card result-card">
        <span class="turn-icon">✦</span>
        <p class="action-title">O‘YIN YAKUNLANDI</p>
        <p class="turn-message">${escapeHtml(resultMessage)}</p>
        <button id="play-again" class="button button-primary action-next" type="button">Yangi o‘yin <span>↗</span></button>
      </div>`;
    document.querySelector("#play-again").addEventListener("click", returnToSetup);
    return;
  }
  actionArea.innerHTML = "";
}

function renderGame() {
  const phaseNames = {
    reveal: "KARTALAR",
    night: `TUN ${day}`,
    private: "MAXFIY XABAR",
    day: `KUN ${day}`,
    ended: "O‘YIN YAKUNLANDI",
  };
  document.querySelector("#phase-label").textContent = phaseNames[phase] || "TAYYOR";
  document.querySelector("#player-count").textContent = `${players.length} / 10`;
  document.querySelector("#alive-count").textContent = `${livingPlayers().length} tirik`;
  if (phase === "reveal") document.querySelector("#banner-text").textContent = "Kartalar har bir o‘yinchiga navbat bilan maxfiy ochiladi.";
  else if (phase === "night") document.querySelector("#banner-text").textContent = `Tun ${day}: maxfiy harakatlar bajarilmoqda.`;
  else if (phase === "private") document.querySelector("#banner-text").textContent = "Yashirin tekshiruv natijasini faqat egasi o‘qisin.";
  else if (phase === "day") document.querySelector("#banner-text").textContent = `Kun ${day}: gaplashing va shubhalarni muhokama qiling.`;
  else if (phase === "ended") document.querySelector("#banner-text").textContent = resultMessage;

  const activePlayer = phase === "night" ? actionQueue[actionIndex] : phase === "day" && dayStage === "handoff" ? voteQueue[voteIndex] : null;
  document.querySelector("#players-list").innerHTML = players.map((player, index) => `
    <div class="player-row ${player.alive ? "" : "dead"} ${activePlayer && player.id === activePlayer.id ? "active-turn" : ""}">
      <span class="player-avatar">${player.bot ? "♟" : String(index + 1).padStart(2, "0")}</span>
      <span class="player-name">${escapeHtml(player.name)}${player.bot ? " <span class='player-meta'>· BOT</span>" : ""}</span>
      <span class="player-meta">${player.alive && phase !== "ended" ? "TIRIK" : `<span class="role-reveal">${escapeHtml(roles[player.role].name)}</span>`}</span>
    </div>`).join("");
  renderActionArea();
}

function addChat(name, text) {
  const messages = document.querySelector("#chat-messages");
  const item = document.createElement("p");
  item.className = "chat-message";
  item.innerHTML = `<strong>${escapeHtml(name)}:</strong> ${escapeHtml(text)}`;
  messages.appendChild(item);
  messages.scrollTop = messages.scrollHeight;
}

function returnToSetup() {
  clearDiscussionTimer();
  phase = "setup";
  day = 1;
  players = [];
  revealQueue = [];
  actionQueue = [];
  nightActions.clear();
  votes.clear();
  roleReveal.classList.add("hidden");
  gameScreen.classList.add("hidden");
  homeScreen.classList.remove("hidden");
  document.querySelector("#roles").classList.remove("hidden");
  showError("");
  document.querySelector("#chat-messages").innerHTML = '<p class="chat-system">O‘yin boshlanishi kutilmoqda.</p>';
  renderSetup();
}

playerForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (addPlayer(playerNameInput.value, false)) playerNameInput.value = "";
  playerNameInput.focus();
});

addBotButton.addEventListener("click", () => {
  if (players.length >= 10) return showError("Bir o‘yinda ko‘pi bilan 10 o‘yinchi bo‘ladi.");
  if (!players.some((player) => !player.bot)) return showError("Avval kamida bitta haqiqiy o‘yinchi qo‘shing.");
  let number = 1;
  while (players.some((player) => player.name === `Bot ${number}`)) number += 1;
  addPlayer(`Bot ${number}`, true);
});

startButton.addEventListener("click", beginGame);

revealCardButton.addEventListener("click", () => {
  if (phase !== "reveal") return;
  if (!cardIsOpen) {
    cardIsOpen = true;
    revealCardBack.classList.add("hidden");
    revealCardFront.classList.remove("hidden");
    revealCardButton.innerHTML = revealIndex + 1 < revealQueue.length
      ? 'Kartani yoping — keyingi o‘yinchiga bering <span>→</span>'
      : 'Kartani yoping — o‘yinga o‘tish <span>→</span>';
    return;
  }
  revealIndex += 1;
  showNextRole();
});

document.querySelector("#leave-room").addEventListener("click", () => {
  if (phase !== "ended" && !window.confirm("O‘yinni tugatib, boshlang‘ich oynaga qaytasizmi?")) return;
  returnToSetup();
});

document.querySelector("#chat-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = document.querySelector("#chat-input");
  const text = input.value.trim().slice(0, 180);
  if (text) addChat("Guruh", text);
  input.value = "";
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && phase === "reveal" && cardIsOpen) {
    revealIndex += 1;
    showNextRole();
  }
});

document.querySelector("#leave-room").textContent = "← O‘yindan chiqish";
renderSetup();
