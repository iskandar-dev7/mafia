const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const CODE_CHARACTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_LENGTH = 6;
const MIN_PLAYERS = 4;
const MAX_PLAYERS = 10;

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

const rooms = new Map();

function createHttpServer() {
  return http.createServer((request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" });
      response.end("Method not allowed");
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    } catch {
      response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Bad request");
      return;
    }
    if (pathname === "/healthz") {
      response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("ok");
      return;
    }

    const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const filePath = path.resolve(PUBLIC_DIR, relativePath);
    if (filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
      response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Forbidden");
      return;
    }
    fs.readFile(filePath, (error, contents) => {
      if (error) {
        response.writeHead(error.code === "ENOENT" ? 404 : 500, { "Content-Type": "text/plain; charset=utf-8" });
        response.end(error.code === "ENOENT" ? "Not found" : "Unable to read file");
        return;
      }
      const extension = path.extname(filePath).toLowerCase();
      const contentType = {
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
      }[extension] || "application/octet-stream";
      response.writeHead(200, { "Content-Type": contentType, "X-Content-Type-Options": "nosniff" });
      response.end(request.method === "HEAD" ? undefined : contents);
    });
  });
}

const server = createHttpServer();
const io = new Server(server, { maxHttpBufferSize: 64 * 1024 });

function sendResult(acknowledge, result) {
  if (typeof acknowledge === "function") acknowledge(result);
}

function cleanName(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, "").trim().normalize("NFC").slice(0, 20);
}

function cleanRoomCode(value) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function createRoomCode() {
  let code;
  do {
    code = Array.from({ length: ROOM_CODE_LENGTH }, () =>
      CODE_CHARACTERS[crypto.randomInt(CODE_CHARACTERS.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function newPlayer(name, socket) {
  return {
    id: crypto.randomUUID(),
    name,
    socketId: socket.id,
    connected: true,
    alive: true,
    role: null,
    used: false,
  };
}

function addMessage(room, name, text, system) {
  room.messages.push({ name, text, system: Boolean(system), time: Date.now() });
  if (room.messages.length > 80) room.messages.shift();
}

function shuffle(items) {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swapIndex = crypto.randomInt(index + 1);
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

function playerById(room, playerId) {
  return room.players.find((player) => player.id === playerId);
}

function getRoomForSocket(socket, acknowledge) {
  const room = rooms.get(socket.data.roomCode);
  const player = room && playerById(room, socket.data.playerId);
  if (!room || !player || !player.connected || player.socketId !== socket.id) {
    sendResult(acknowledge, { ok: false, error: "Xona topilmadi yoki ulanish uzilgan." });
    return null;
  }
  return { room, player };
}

function livingPlayers(room) {
  return room.players.filter((player) => player.alive);
}

function getTargets(room, actor, action) {
  return livingPlayers(room).filter((player) =>
    player.id !== actor.id && !(action === "kill" && roles[player.role].team === "mafia"));
}

function getWinner(room) {
  const alive = livingPlayers(room);
  const mafiaCount = alive.filter((player) => roles[player.role].team === "mafia").length;
  const otherCount = alive.length - mafiaCount;
  if (mafiaCount === 0) return "town";
  if (mafiaCount >= otherCount) return "mafia";
  return null;
}

function getPersonalRole(room, player) {
  if (!player.role || room.phase === "lobby") return null;
  const role = roles[player.role];
  const allies = role.team === "mafia"
    ? room.players.filter((other) => other.id !== player.id && other.role && roles[other.role].team === "mafia").map((other) => other.name)
    : [];
  return {
    name: role.name,
    icon: role.icon,
    team: role.team,
    action: role.action,
    description: role.description,
    allies,
  };
}

function getPersonalAction(room, player) {
  if (room.phase !== "night" || !player.alive || !player.connected || !player.role) return null;
  const role = roles[player.role];
  if (!role.action || room.nightActions.has(player.id) || (role.action === "shoot" && player.used)) return null;
  return {
    type: role.action,
    roleName: role.name,
    targets: getTargets(room, player, role.action).map(({ id, name }) => ({ id, name })),
    canSkip: role.action === "shoot",
  };
}

function getState(room, viewer) {
  const eligibleVoters = room.players.filter((player) => player.alive && player.connected);
  const messages = room.messages.slice(-80);
  const players = room.players.map((player) => ({
    id: player.id,
    name: player.name,
    alive: player.alive,
    connected: player.connected,
    roleName: player.role && (!player.alive || room.phase === "ended") ? roles[player.role].name : null,
  }));
  return {
    code: room.code,
    phase: room.phase,
    day: room.day,
    round: room.round,
    hostId: room.hostId,
    yourId: viewer.id,
    alive: viewer.alive,
    yourRole: getPersonalRole(room, viewer),
    yourAction: getPersonalAction(room, viewer),
    yourNotice: room.pendingNotices.get(viewer.id) || null,
    hasVoted: room.votes.has(viewer.id),
    playerCount: room.players.length,
    aliveCount: livingPlayers(room).length,
    voterCount: eligibleVoters.length,
    voteCount: room.votes.size,
    players,
    messages,
    deadline: room.deadline,
    winner: room.winner,
    resultMessage: room.resultMessage,
    canStart: room.phase === "lobby" && viewer.id === room.hostId && room.players.length >= MIN_PLAYERS,
    isHost: viewer.id === room.hostId,
  };
}

function sendState(room) {
  room.players.forEach((player) => {
    if (!player.connected || !player.socketId) return;
    const socket = io.sockets.sockets.get(player.socketId);
    if (socket) socket.emit("room-state", getState(room, player));
  });
}

function clearRoomTimer(room) {
  if (room.timer) {
    clearTimeout(room.timer);
    room.timer = null;
  }
}

function setRoomTimer(room, delay, callback) {
  clearRoomTimer(room);
  room.timer = setTimeout(callback, delay);
  if (typeof room.timer.unref === "function") room.timer.unref();
}

function sendRoomClosed(room, message) {
  clearRoomTimer(room);
  room.players.forEach((player) => {
    const socket = player.socketId && io.sockets.sockets.get(player.socketId);
    if (socket) {
      socket.emit("room-closed", { message });
      socket.leave(room.code);
      socket.data.roomCode = null;
      socket.data.playerId = null;
    }
  });
  rooms.delete(room.code);
}

function endGame(room, winner) {
  clearRoomTimer(room);
  room.phase = "ended";
  room.deadline = null;
  room.winner = winner;
  room.resultMessage = winner === "jester"
    ? "Masxaraboz ovoz bilan chiqarildi va alohida g‘alaba qildi!"
    : winner === "mafia"
      ? "Mafiya shaharda ustunlikni qo‘lga kiritdi."
      : "Shahar mafiyani topib, g‘alaba qildi!";
  addMessage(room, "O‘YIN YAKUNI", room.resultMessage, true);
  sendState(room);
}

function nightActorsPending(room) {
  return room.players.some((player) => {
    if (!player.alive || !player.connected || !player.role) return false;
    const action = roles[player.role].action;
    return action && !(action === "shoot" && player.used) && !room.nightActions.has(player.id);
  });
}

function beginDiscussion(room) {
  room.phase = "discussion";
  room.deadline = Date.now() + 30_000;
  sendState(room);
  setRoomTimer(room, 30_000, () => {
    if (room.phase === "discussion") beginVoting(room);
  });
}

function resolveNight(room) {
  clearRoomTimer(room);
  const mafiaTally = new Map();
  const protectedPlayers = new Set();
  const sniperTargets = [];
  room.pendingNotices.clear();

  room.players.filter((player) => player.alive).forEach((player) => {
    const chosen = room.nightActions.get(player.id);
    if (!chosen || !chosen.targetId || !player.role) return;
    const role = roles[player.role];
    const target = playerById(room, chosen.targetId);
    if (!target || !target.alive) return;
    if (role.action === "kill") mafiaTally.set(target.id, (mafiaTally.get(target.id) || 0) + 1);
    if (role.action === "save" || role.action === "protect") protectedPlayers.add(target.id);
    if (role.action === "shoot") sniperTargets.push(target.id);
    if (role.action === "inspect") room.pendingNotices.set(player.id, `${target.name} — ${roles[target.role].name}.`);
    if (role.action === "sheriff") {
      room.pendingNotices.set(player.id, `${target.name} ${roles[target.role].team === "mafia" ? "mafiya jamoasida" : "mafiya emas"}.`);
    }
    if (role.action === "watch") {
      const acted = room.nightActions.has(target.id) && Boolean(room.nightActions.get(target.id).targetId);
      room.pendingNotices.set(player.id, `${target.name} bu tunda ${acted ? "maxfiy vazifa bajardi" : "maxfiy vazifa bajarmadi"}.`);
    }
  });

  const rankedTargets = Array.from(mafiaTally.entries()).sort((left, right) => right[1] - left[1]);
  const mafiaTarget = rankedTargets.length && (!rankedTargets[1] || rankedTargets[0][1] !== rankedTargets[1][1])
    ? rankedTargets[0][0]
    : null;
  const eliminatedIds = new Set();
  if (mafiaTarget && !protectedPlayers.has(mafiaTarget)) eliminatedIds.add(mafiaTarget);
  sniperTargets.forEach((targetId) => {
    if (!protectedPlayers.has(targetId)) eliminatedIds.add(targetId);
  });

  const fallen = [];
  eliminatedIds.forEach((playerId) => {
    const player = playerById(room, playerId);
    if (player && player.alive) {
      player.alive = false;
      fallen.push(player);
    }
  });
  if (fallen.length) {
    fallen.forEach((player) => addMessage(room, "TONG", `${player.name} halok bo‘ldi. Roli: ${roles[player.role].name}.`, true));
  } else {
    addMessage(room, "TONG", "Bu kecha hech kim halok bo‘lmadi.", true);
  }

  const winner = getWinner(room);
  if (winner) return endGame(room, winner);
  beginDiscussion(room);
}

function beginNight(room) {
  clearRoomTimer(room);
  room.phase = "night";
  room.deadline = Date.now() + 45_000;
  room.nightActions = new Map();
  room.votes = new Map();
  if (!nightActorsPending(room)) return resolveNight(room);
  sendState(room);
  setRoomTimer(room, 45_000, () => {
    if (room.phase !== "night") return;
    room.players.forEach((player) => {
      if (player.alive && player.connected && player.role && roles[player.role].action &&
          !(roles[player.role].action === "shoot" && player.used) && !room.nightActions.has(player.id)) {
        room.nightActions.set(player.id, { targetId: null });
      }
    });
    resolveNight(room);
  });
}

function beginVoting(room) {
  if (room.phase !== "discussion") return;
  clearRoomTimer(room);
  room.phase = "voting";
  room.deadline = Date.now() + 30_000;
  room.votes = new Map();
  sendState(room);
  setRoomTimer(room, 30_000, () => {
    if (room.phase !== "voting") return;
    room.players.filter((player) => player.alive && player.connected).forEach((player) => {
      if (!room.votes.has(player.id)) room.votes.set(player.id, null);
    });
    resolveDay(room);
  });
}

function allConnectedPlayersVoted(room) {
  const voters = room.players.filter((player) => player.alive && player.connected);
  return voters.every((player) => room.votes.has(player.id));
}

function resolveDay(room) {
  clearRoomTimer(room);
  if (room.phase !== "voting") return;
  const tally = new Map();
  room.votes.forEach((targetId) => {
    if (targetId) tally.set(targetId, (tally.get(targetId) || 0) + 1);
  });
  const rankedTargets = Array.from(tally.entries()).sort((left, right) => right[1] - left[1]);
  const eliminatedId = rankedTargets.length && (!rankedTargets[1] || rankedTargets[0][1] !== rankedTargets[1][1])
    ? rankedTargets[0][0]
    : null;
  const eliminated = eliminatedId && playerById(room, eliminatedId);
  if (!eliminated || !eliminated.alive) {
    addMessage(room, "OVOZ NATIJASI", "Ovozlar teng bo‘ldi. Hech kim chiqarilmadi.", true);
  } else {
    eliminated.alive = false;
    addMessage(room, "OVOZ NATIJASI", `${eliminated.name} chiqarildi. Roli: ${roles[eliminated.role].name}.`, true);
    if (eliminated.role === "jester") return endGame(room, "jester");
  }
  const winner = getWinner(room);
  if (winner) return endGame(room, winner);
  room.day += 1;
  beginNight(room);
}

function startGame(room) {
  if (room.phase !== "lobby" || room.players.length < MIN_PLAYERS || room.players.length > MAX_PLAYERS) return false;
  clearRoomTimer(room);
  shuffle(room.players);
  const deck = makeDeck(room.players.length);
  room.players.forEach((player, index) => {
    player.role = deck[index];
    player.alive = true;
    player.used = false;
  });
  room.round += 1;
  room.day = 1;
  room.phase = "night";
  room.winner = null;
  room.resultMessage = "";
  room.pendingNotices.clear();
  room.messages = [];
  addMessage(room, "SHAHAR", "O‘yin boshlandi. Rollaringizni hech kimga oshkor qilmang.", true);
  beginNight(room);
  return true;
}

function detachPlayer(socket, room, player) {
  if (!room || !player) return;
  player.connected = false;
  player.socketId = null;
  if (room.phase === "lobby") {
    room.players = room.players.filter((candidate) => candidate.id !== player.id);
  } else if (room.phase !== "ended") {
    player.alive = false;
    if (room.phase === "night" && player.role && roles[player.role].action && !room.nightActions.has(player.id)) {
      room.nightActions.set(player.id, { targetId: null });
    }
    if (room.phase === "voting" && !room.votes.has(player.id)) room.votes.set(player.id, null);
  }
  if (room.hostId === player.id) {
    const nextHost = room.players.find((candidate) => candidate.connected);
    room.hostId = nextHost ? nextHost.id : null;
  }
  if (socket) {
    socket.data.roomCode = null;
    socket.data.playerId = null;
    socket.leave(room.code);
  }
  if (!room.players.some((candidate) => candidate.connected)) {
    clearRoomTimer(room);
    rooms.delete(room.code);
    return;
  }
  addMessage(room, "SHAHAR", `${player.name} aloqani tark etdi.`, true);
  if (room.phase !== "lobby" && room.phase !== "ended") {
    const winner = getWinner(room);
    if (winner) return endGame(room, winner);
    if (room.phase === "night" && !nightActorsPending(room)) return resolveNight(room);
    if (room.phase === "voting" && allConnectedPlayersVoted(room)) return resolveDay(room);
  }
  sendState(room);
}

function closeForInsufficientPlayers(room) {
  sendRoomClosed(room, "Bir daqiqada kamida 4 o‘yinchi qo‘shilmadi. Xona yopildi.");
}

io.on("connection", (socket) => {
  socket.on("create-room", (payload, acknowledge) => {
    const name = cleanName(payload && payload.name);
    if (!name) return sendResult(acknowledge, { ok: false, error: "Ismingizni kiriting." });
    const code = createRoomCode();
    const player = newPlayer(name, socket);
    const room = {
      code,
      hostId: player.id,
      players: [player],
      phase: "lobby",
      day: 1,
      round: 0,
      deadline: Date.now() + 60_000,
      timer: null,
      nightActions: new Map(),
      votes: new Map(),
      pendingNotices: new Map(),
      messages: [],
      winner: null,
      resultMessage: "",
    };
    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;
    socket.data.playerId = player.id;
    addMessage(room, "SHAHAR", "Xona yaratildi. Do‘stlaringizga kodni yuboring.", true);
    sendResult(acknowledge, { ok: true, code });
    sendState(room);
    setRoomTimer(room, 60_000, () => {
      if (room.phase !== "lobby") return;
      if (room.players.length >= MIN_PLAYERS) startGame(room);
      else closeForInsufficientPlayers(room);
    });
  });

  socket.on("join-room", (payload, acknowledge) => {
    const name = cleanName(payload && payload.name);
    const code = cleanRoomCode(payload && payload.code);
    if (!name) return sendResult(acknowledge, { ok: false, error: "Ismingizni kiriting." });
    if (!new RegExp(`^[${CODE_CHARACTERS}]{${ROOM_CODE_LENGTH}}$`).test(code)) {
      return sendResult(acknowledge, { ok: false, error: "Xona kodi 6 ta harfdan yoki raqamdan iborat." });
    }
    const room = rooms.get(code);
    if (!room || room.phase !== "lobby") {
      return sendResult(acknowledge, { ok: false, error: "Bunday kutish xonasi topilmadi yoki o‘yin boshlangan." });
    }
    if (room.players.length >= MAX_PLAYERS) return sendResult(acknowledge, { ok: false, error: "Xona 10 o‘yinchiga to‘lgan." });
    if (room.players.some((player) => player.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      return sendResult(acknowledge, { ok: false, error: "Bu ism xonada band. Boshqa ism tanlang." });
    }
    const player = newPlayer(name, socket);
    room.players.push(player);
    socket.join(code);
    socket.data.roomCode = code;
    socket.data.playerId = player.id;
    addMessage(room, "SHAHAR", `${name} xonaga qo‘shildi.`, true);
    sendResult(acknowledge, { ok: true, code });
    sendState(room);
  });

  socket.on("start-game", (acknowledge) => {
    const context = getRoomForSocket(socket, acknowledge);
    if (!context) return;
    const { room, player } = context;
    if (player.id !== room.hostId) return sendResult(acknowledge, { ok: false, error: "O‘yinni faqat xona egasi boshlaydi." });
    if (room.players.length < MIN_PLAYERS) return sendResult(acknowledge, { ok: false, error: "Boshlash uchun kamida 4 o‘yinchi kerak." });
    if (!startGame(room)) return sendResult(acknowledge, { ok: false, error: "O‘yinni hozir boshlash mumkin emas." });
    sendResult(acknowledge, { ok: true });
  });

  socket.on("submit-action", (payload, acknowledge) => {
    const context = getRoomForSocket(socket, acknowledge);
    if (!context) return;
    const { room, player } = context;
    if (room.phase !== "night" || !player.alive || !player.role) {
      return sendResult(acknowledge, { ok: false, error: "Hozir tungi harakatni bajarib bo‘lmaydi." });
    }
    const action = roles[player.role].action;
    if (!action || room.nightActions.has(player.id) || (action === "shoot" && player.used)) {
      return sendResult(acknowledge, { ok: false, error: "Bu tunda harakat qilish navbati sizda emas." });
    }
    const targetId = payload && payload.targetId;
    if (targetId === null && action === "shoot") {
      room.nightActions.set(player.id, { targetId: null });
    } else {
      const target = playerById(room, targetId);
      if (!target || !getTargets(room, player, action).some((candidate) => candidate.id === target.id)) {
        return sendResult(acknowledge, { ok: false, error: "Tanlangan nishon yaroqsiz." });
      }
      room.nightActions.set(player.id, { targetId: target.id });
      if (action === "shoot") player.used = true;
    }
    sendResult(acknowledge, { ok: true });
    if (nightActorsPending(room)) sendState(room);
    else resolveNight(room);
  });

  socket.on("start-voting", (acknowledge) => {
    const context = getRoomForSocket(socket, acknowledge);
    if (!context) return;
    if (context.player.id !== context.room.hostId) {
      return sendResult(acknowledge, { ok: false, error: "Ovoz berishni faqat xona egasi boshlashi mumkin." });
    }
    if (context.room.phase !== "discussion") {
      return sendResult(acknowledge, { ok: false, error: "Muhokama bosqichi tugagan." });
    }
    beginVoting(context.room);
    sendResult(acknowledge, { ok: true });
  });

  socket.on("submit-vote", (payload, acknowledge) => {
    const context = getRoomForSocket(socket, acknowledge);
    if (!context) return;
    const { room, player } = context;
    const targetId = payload && payload.targetId;
    const target = playerById(room, targetId);
    if (room.phase !== "voting" || !player.alive || !player.connected || room.votes.has(player.id)) {
      return sendResult(acknowledge, { ok: false, error: "Hozir ovoz berish mumkin emas." });
    }
    if (!target || !target.alive || target.id === player.id) {
      return sendResult(acknowledge, { ok: false, error: "Tanlangan ovoz nishoni yaroqsiz." });
    }
    room.votes.set(player.id, target.id);
    sendResult(acknowledge, { ok: true });
    if (allConnectedPlayersVoted(room)) resolveDay(room);
    else sendState(room);
  });

  socket.on("ack-notice", (acknowledge) => {
    const context = getRoomForSocket(socket, acknowledge);
    if (!context) return;
    context.room.pendingNotices.delete(context.player.id);
    sendResult(acknowledge, { ok: true });
    sendState(context.room);
  });

  socket.on("chat-message", (payload, acknowledge) => {
    const context = getRoomForSocket(socket, acknowledge);
    if (!context) return;
    const text = typeof (payload && payload.text) === "string"
      ? payload.text.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 180)
      : "";
    if (!text) return sendResult(acknowledge, { ok: false, error: "Xabar bo‘sh bo‘lmasin." });
    addMessage(context.room, context.player.name, text, false);
    sendResult(acknowledge, { ok: true });
    sendState(context.room);
  });

  socket.on("rematch", (acknowledge) => {
    const context = getRoomForSocket(socket, acknowledge);
    if (!context) return;
    const { room, player } = context;
    if (player.id !== room.hostId) return sendResult(acknowledge, { ok: false, error: "Yangi o‘yinni xona egasi boshlaydi." });
    if (room.phase !== "ended") return sendResult(acknowledge, { ok: false, error: "Avval joriy o‘yin yakunlansin." });
    room.players.forEach((participant) => {
      participant.alive = true;
      participant.role = null;
      participant.used = false;
    });
    room.pendingNotices.clear();
    room.messages = [];
    room.phase = "lobby";
    room.day = 1;
    room.winner = null;
    room.resultMessage = "";
    room.deadline = Date.now() + 60_000;
    addMessage(room, "SHAHAR", "Yangi raund uchun xona ochiq. O‘yinni boshlashga tayyormisiz?", true);
    sendResult(acknowledge, { ok: true });
    sendState(room);
    setRoomTimer(room, 60_000, () => {
      if (room.phase === "lobby") {
        if (room.players.filter((participant) => participant.connected).length >= MIN_PLAYERS) startGame(room);
        else closeForInsufficientPlayers(room);
      }
    });
  });

  socket.on("leave-room", (acknowledge) => {
    const context = getRoomForSocket(socket, acknowledge);
    if (!context) return;
    detachPlayer(socket, context.room, context.player);
    sendResult(acknowledge, { ok: true });
  });

  socket.on("disconnect", () => {
    const room = rooms.get(socket.data.roomCode);
    const player = room && playerById(room, socket.data.playerId);
    if (room && player && player.socketId === socket.id) detachPlayer(socket, room, player);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Mafia server listening on port ${PORT}`);
});
