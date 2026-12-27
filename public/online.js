const onlineHome = document.querySelector("#home-screen");
const onlineRolesSection = document.querySelector("#roles");
const onlineGameScreen = document.querySelector("#online-screen");
const onlineGameAction = document.querySelector("#online-action");
const onlineNameInput = document.querySelector("#online-player-name");
const onlineCodeInput = document.querySelector("#join-room-code");
const onlineError = document.querySelector("#online-error");
const onlineStatus = document.querySelector("#connection-status");
const onlineRoleDialog = document.querySelector("#online-role-reveal");
const onlineRoleBack = document.querySelector("#online-reveal-back");
const onlineRoleFront = document.querySelector("#online-reveal-front");
const onlineRoleButton = document.querySelector("#online-reveal-button");
const onlineSocket = typeof window.io === "function" ? window.io() : null;

let onlineState = null;
let onlineRoleRound = 0;
let onlineRoleIsOpen = false;

function escapeOnlineText(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function showOnlineError(message) {
  onlineError.textContent = message || "";
}

function showRoomError(message) {
  if (onlineGameScreen.classList.contains("hidden")) showOnlineError(message);
  else document.querySelector("#online-banner").textContent = message;
}

function showOnlineScreen() {
  onlineHome.classList.add("hidden");
  onlineRolesSection.classList.add("hidden");
  document.querySelector("#game-screen").classList.add("hidden");
  onlineGameScreen.classList.remove("hidden");
}

function returnFromOnlineRoom(message) {
  onlineRoleDialog.classList.add("hidden");
  onlineGameScreen.classList.add("hidden");
  onlineHome.classList.remove("hidden");
  onlineRolesSection.classList.remove("hidden");
  onlineState = null;
  onlineRoleRound = 0;
  if (message) showOnlineError(message);
}

function emitOnline(eventName, payload, onSuccess) {
  if (!onlineSocket || !onlineSocket.connected) {
    showRoomError("Serverga ulanib bo‘lmadi. Sahifani server manzilidan oching va qayta urinib ko‘ring.");
    return;
  }
  const acknowledge = (result) => {
    if (!result || !result.ok) {
      showRoomError(result && result.error ? result.error : "So‘rov bajarilmadi. Qayta urinib ko‘ring.");
      return;
    }
    if (onSuccess) onSuccess(result);
  };
  if (payload === undefined) onlineSocket.emit(eventName, acknowledge);
  else onlineSocket.emit(eventName, payload, acknowledge);
}

function formatCountdown(deadline) {
  if (!deadline) return "00:00";
  const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function promptForAction(action) {
  const prompts = {
    kill: "Mafiya uchun nishonni tanlang:",
    inspect: "Rolini tekshirmoqchi bo‘lgan o‘yinchini tanlang:",
    save: "Qutqariladigan o‘yinchini tanlang:",
    protect: "Himoya qilinadigan o‘yinchini tanlang:",
    sheriff: "Tekshirmoqchi bo‘lgan o‘yinchini tanlang:",
    shoot: "Nishonni tanlang yoki bu kecha o‘tkazib yuboring:",
    watch: "Tungi faoliyatini kuzatadigan o‘yinchini tanlang:",
  };
  return prompts[action] || "Harakat uchun nishonni tanlang:";
}

function makeActionButton(label, action, targetId) {
  const targetAttribute = targetId ? ` data-target-id="${escapeOnlineText(targetId)}"` : "";
  return `<button class="target-button" type="button" data-online-action="${action}"${targetAttribute}>${escapeOnlineText(label)}</button>`;
}

function renderOnlineAction(state) {
  if (state.yourNotice) {
    onlineGameAction.innerHTML = `
      <div class="turn-card private-turn">
        <span class="turn-icon">✉</span>
        <p class="action-title">FAQAT SIZ UCHUN</p>
        <p class="turn-message">${escapeOnlineText(state.yourNotice)}</p>
        <button class="button button-primary action-next" type="button" data-online-action="ack-notice">Yashirib davom etish <span>→</span></button>
      </div>`;
    return;
  }

  if (state.phase === "lobby") {
    const body = state.isHost
      ? state.canStart
        ? `<p class="online-action-note">O‘yinchilar tayyor bo‘lsa, hozir boshlashingiz mumkin. Aks holda kutish vaqti tugaganda avtomatik boshlanadi.</p>
           <div class="online-action-buttons"><button class="button button-primary" type="button" data-online-action="start-game">O‘yinni boshlash <span>↗</span></button></div>`
        : `<p class="online-action-note">Boshlash uchun kamida 4 o‘yinchi kerak. Kutish xonasi <strong id="online-countdown" class="online-countdown"></strong> ichida yopiladi.</p>`
      : `<p class="online-action-note">Xona egasi o‘yinni boshlashini kuting. Kutish vaqti: <strong id="online-countdown" class="online-countdown"></strong></p>`;
    onlineGameAction.innerHTML = `<div class="turn-card"><p class="action-title">KUTISH XONASI · ${state.playerCount}/10</p>${body}</div>`;
    return;
  }

  if (state.phase === "night") {
    const action = state.yourAction;
    if (!state.alive) {
      onlineGameAction.innerHTML = '<div class="turn-card"><p class="action-title">SIZ TOMOSHABINSIZ</p><p class="online-action-note">O‘yin davom etmoqda. Keyingi bosqichlarni kuzatishingiz mumkin.</p></div>';
      return;
    }
    if (!action) {
      onlineGameAction.innerHTML = `<div class="turn-card"><p class="action-title">TUN ${state.day} · MAXFIY HARAKATLAR</p><p class="online-action-note">Boshqa rollarning tungi harakatlari kutilmoqda.</p><p class="online-action-note">Tugashigacha: <strong id="online-countdown" class="online-countdown"></strong></p></div>`;
      return;
    }
    const targets = action.targets.map((target) => makeActionButton(target.name, "night-target", target.id)).join("");
    const skip = action.canSkip ? makeActionButton("Bu kecha o‘tkazib yuborish", "night-skip") : "";
    onlineGameAction.innerHTML = `
      <div class="turn-card">
        <p class="action-title">${escapeOnlineText(action.roleName)} · MAXFIY TUNGI HARAKAT</p>
        <p class="turn-message">${escapeOnlineText(promptForAction(action.type))}</p>
        <div class="online-action-buttons">${targets}${skip}</div>
        <p class="online-action-note">Faqat sizning rolingiz va harakatingiz sizga ko‘rinadi.</p>
      </div>`;
    return;
  }

  if (state.phase === "discussion") {
    const hostControl = state.isHost
      ? '<div class="online-action-buttons"><button class="button button-primary" type="button" data-online-action="start-voting">Ovoz berishni boshlash <span>→</span></button></div>'
      : "";
    onlineGameAction.innerHTML = `
      <div class="turn-card discussion-card">
        <p class="action-title">SHAHAR MUHOKAMASI</p>
        <p class="turn-message">Kim shubhali? Chatda fikr almashing, keyin ovoz bering.</p>
        <p class="online-action-note">Ovoz berishgacha: <strong id="online-countdown" class="online-countdown"></strong></p>
        ${hostControl}
      </div>`;
    return;
  }

  if (state.phase === "voting") {
    const currentPlayer = state.players.find((player) => player.id === state.yourId);
    if (!currentPlayer || !currentPlayer.alive) {
      onlineGameAction.innerHTML = `<div class="turn-card"><p class="action-title">OVOZ BERISH</p><p class="online-action-note">Tirik o‘yinchilar ovozi kutilmoqda: ${state.voteCount}/${state.voterCount}.</p></div>`;
      return;
    }
    if (state.hasVoted) {
      onlineGameAction.innerHTML = `<div class="turn-card"><p class="action-title">OVOZINGIZ QABUL QILINDI</p><p class="online-action-note">Natijani kuting · ${state.voteCount}/${state.voterCount} ovoz berildi.</p><p class="online-action-note">Vaqt: <strong id="online-countdown" class="online-countdown"></strong></p></div>`;
      return;
    }
    const targets = state.players.filter((player) => player.alive && player.id !== state.yourId)
      .map((player) => makeActionButton(player.name, "vote", player.id)).join("");
    onlineGameAction.innerHTML = `
      <div class="turn-card">
        <p class="action-title">SIZNING OVOZINGIZ</p>
        <p class="turn-message">Kimni shahardan chiqarishni taklif qilasiz?</p>
        <div class="online-action-buttons">${targets}</div>
        <p class="online-action-note">Ovoz berilgan: ${state.voteCount}/${state.voterCount} · Vaqt: <strong id="online-countdown" class="online-countdown"></strong></p>
      </div>`;
    return;
  }

  if (state.phase === "ended") {
    const rematchButton = state.isHost
      ? '<div class="online-action-buttons"><button class="button button-primary" type="button" data-online-action="rematch">Yangi raund <span>↗</span></button></div>'
      : '<p class="online-action-note">Yangi raundni xona egasi boshlaydi.</p>';
    onlineGameAction.innerHTML = `
      <div class="turn-card result-card">
        <span class="turn-icon">✦</span>
        <p class="action-title">O‘YIN YAKUNLANDI</p>
        <p class="turn-message">${escapeOnlineText(state.resultMessage)}</p>
        ${rematchButton}
      </div>`;
    return;
  }

  onlineGameAction.innerHTML = "";
}

function revealOnlineRole(role, round) {
  if (!role || !round || onlineRoleRound === round) return;
  onlineRoleRound = round;
  onlineRoleIsOpen = false;
  onlineRoleBack.classList.remove("hidden");
  onlineRoleFront.classList.add("hidden");
  document.querySelector("#online-reveal-icon").textContent = role.icon;
  document.querySelector("#online-reveal-name").textContent = role.name;
  document.querySelector("#online-reveal-description").textContent = role.description;
  const teamLabel = role.team === "mafia" ? "MAFIYA" : role.team === "solo" ? "YAKKA" : "SHAHAR";
  const teamElement = document.querySelector("#online-reveal-team");
  teamElement.textContent = teamLabel;
  teamElement.className = `role-team ${role.team === "mafia" ? "mafia-team" : role.team === "solo" ? "solo-team" : "town-team"}`;
  const allies = document.querySelector("#online-reveal-allies");
  allies.textContent = role.allies.length ? `Mafiyadagi hamkorlar: ${role.allies.join(", ")}` : "";
  allies.classList.toggle("hidden", !role.allies.length);
  onlineRoleButton.innerHTML = 'Kartani ochish <span>↗</span>';
  onlineRoleDialog.classList.remove("hidden");
  onlineRoleButton.focus();
}

function renderOnlineState(state) {
  onlineState = state;
  showOnlineScreen();
  showOnlineError("");
  document.querySelector("#online-phase").textContent = {
    lobby: "KUTISH XONASI",
    night: `TUN ${state.day}`,
    discussion: `KUN ${state.day} · MUHOKAMA`,
    voting: `KUN ${state.day} · OVOZ`,
    ended: "O‘YIN YAKUNLANDI",
  }[state.phase] || "ONLAYN O‘YIN";
  document.querySelector("#online-title").textContent = state.phase === "lobby" ? "Do‘stlar kutilmoqda" : "Tun shahri";
  const roomCodeButton = document.querySelector("#online-room-code");
  roomCodeButton.textContent = state.code;
  roomCodeButton.title = "Xona kodini nusxalash";
  document.querySelector("#online-alive-count").textContent = `${state.aliveCount} tirik`;

  const banner = document.querySelector("#online-banner");
  if (state.phase === "lobby") {
    banner.innerHTML = `Kodni do‘stlaringizga yuboring. O‘yin kamida 4 kishi bo‘lganda boshlanadi · <strong id="online-countdown" class="online-countdown"></strong>`;
  } else if (state.phase === "night") {
    banner.textContent = `Tun ${state.day}: maxfiy harakatlar bajarilmoqda.`;
  } else if (state.phase === "discussion") {
    banner.innerHTML = `Kun ${state.day}: shubhalarni muhokama qiling · <strong id="online-countdown" class="online-countdown"></strong>`;
  } else if (state.phase === "voting") {
    banner.innerHTML = `Ovozlar qabul qilinmoqda: ${state.voteCount}/${state.voterCount} · <strong id="online-countdown" class="online-countdown"></strong>`;
  } else {
    banner.textContent = state.resultMessage || "O‘yin yakunlandi.";
  }

  document.querySelector("#online-players").innerHTML = state.players.map((player, index) => {
    const stateLabel = !player.connected ? "UZILGAN" : player.alive ? "TIRIK" : (player.roleName || "HALOK");
    const playerState = !player.connected ? "" : player.alive ? "connected" : "";
    return `<div class="player-row ${player.alive ? "" : "dead"}">
      <span class="player-avatar">${String(index + 1).padStart(2, "0")}</span>
      <span class="player-name">${escapeOnlineText(player.name)}${player.id === state.hostId ? " <span class='player-meta'>· EGA</span>" : ""}</span>
      <span class="online-player-status ${playerState}">${escapeOnlineText(stateLabel)}</span>
    </div>`;
  }).join("");

  document.querySelector("#online-chat-messages").innerHTML = state.messages.map((message) =>
    message.system
      ? `<p class="online-chat-system">${escapeOnlineText(message.text)}</p>`
      : `<p class="chat-message"><strong>${escapeOnlineText(message.name)}:</strong> ${escapeOnlineText(message.text)}</p>`
  ).join("");
  const chatMessages = document.querySelector("#online-chat-messages");
  chatMessages.scrollTop = chatMessages.scrollHeight;
  renderOnlineAction(state);
  if (state.yourRole) revealOnlineRole(state.yourRole, state.round);
}

document.querySelector("#create-room").addEventListener("click", () => {
  const name = onlineNameInput.value.trim();
  showOnlineError("");
  emitOnline("create-room", { name });
});

document.querySelector("#join-room").addEventListener("click", () => {
  const name = onlineNameInput.value.trim();
  const code = onlineCodeInput.value.trim().toUpperCase();
  showOnlineError("");
  emitOnline("join-room", { name, code });
});

onlineCodeInput.addEventListener("input", () => {
  onlineCodeInput.value = onlineCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
});

document.querySelector("#online-chat-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = document.querySelector("#online-chat-input");
  const text = input.value.trim().slice(0, 180);
  if (!text) return;
  emitOnline("chat-message", { text }, (result) => {
    if (result.ok) input.value = "";
  });
});

onlineGameAction.addEventListener("click", (event) => {
  const button = event.target.closest("[data-online-action]");
  if (!button) return;
  const action = button.dataset.onlineAction;
  if (action === "start-game" || action === "start-voting" || action === "rematch" || action === "ack-notice") {
    const events = {
      "start-game": "start-game",
      "start-voting": "start-voting",
      rematch: "rematch",
      "ack-notice": "ack-notice",
    };
    emitOnline(events[action]);
    return;
  }
  if (action === "night-target") emitOnline("submit-action", { targetId: button.dataset.targetId });
  else if (action === "night-skip") emitOnline("submit-action", { targetId: null });
  else if (action === "vote") emitOnline("submit-vote", { targetId: button.dataset.targetId });
});

document.querySelector("#online-leave").addEventListener("click", () => {
  if (!onlineSocket || !onlineSocket.connected) return returnFromOnlineRoom("Xonaga ulanish uzilgan.");
  if (onlineState && onlineState.phase !== "lobby" && onlineState.phase !== "ended" &&
      !window.confirm("Xonadan chiqmoqchimisiz? O‘yin sizsiz davom etadi.")) return;
  emitOnline("leave-room", undefined, () => returnFromOnlineRoom(""));
});

document.querySelector("#online-room-code").addEventListener("click", async () => {
  if (!onlineState) return;
  try {
    await navigator.clipboard.writeText(onlineState.code);
    document.querySelector("#online-banner").textContent = "Xona kodi nusxalandi. Do‘stlaringizga yuboring.";
  } catch {
    document.querySelector("#online-banner").textContent = `Xona kodi: ${onlineState.code} · Uni qo‘lda ulashing.`;
  }
});

onlineRoleButton.addEventListener("click", () => {
  if (!onlineRoleIsOpen) {
    onlineRoleIsOpen = true;
    onlineRoleBack.classList.add("hidden");
    onlineRoleFront.classList.remove("hidden");
    onlineRoleButton.innerHTML = 'Kartani yoping <span>→</span>';
    return;
  }
  onlineRoleDialog.classList.add("hidden");
});

if (onlineSocket) {
  onlineSocket.on("connect", () => {
    onlineStatus.textContent = "SERVERGA ULANDI · ONLAYN";
    document.querySelector(".top-status").classList.remove("is-offline");
  });
  onlineSocket.on("disconnect", () => {
    onlineStatus.textContent = "ALOQA UZILDI";
    document.querySelector(".top-status").classList.add("is-offline");
    if (onlineState) showRoomError("Server bilan aloqa uzildi. Qayta ulanishni kuting yoki xonaga qayta qo‘shiling.");
  });
  onlineSocket.on("connect_error", () => {
    onlineStatus.textContent = "SERVERGA ULANMADI";
    document.querySelector(".top-status").classList.add("is-offline");
  });
  onlineSocket.on("room-state", renderOnlineState);
  onlineSocket.on("room-closed", ({ message }) => {
    returnFromOnlineRoom(message || "Xona yopildi.");
  });
} else {
  onlineStatus.textContent = "ONLAYN O‘YIN UCHUN SERVER KERAK";
  document.querySelector(".top-status").classList.add("is-offline");
}

setInterval(() => {
  const countdown = document.querySelector("#online-countdown");
  if (countdown && onlineState && onlineState.deadline) {
    countdown.textContent = formatCountdown(onlineState.deadline);
  }
}, 1000);
