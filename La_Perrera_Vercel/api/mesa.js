import { applyHoldem, holdemView } from "../lib/holdem.js";
import { get, put, BlobPreconditionFailedError, BlobServiceRateLimited } from "@vercel/blob";
import { createHash, randomBytes } from "node:crypto";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const cookieName = "mesa_jugador";
const hash = value => createHash("sha256").update(value).digest();
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

async function readRoom(path) {
  const data = await get(path, {access:"private", useCache:false, headers:{"Accept-Encoding":"identity"}});
  if (!data) return null;
  return {room:await new Response(data.stream).json(), etag:data.blob.etag.replace(/^W\//, "")};
}

function writeRoom(path, room, etag) {
  return put(path, JSON.stringify(room), {
    access:"private", addRandomSuffix:false, contentType:"application/json",
    allowOverwrite:Boolean(etag), ...(etag ? {ifMatch:etag} : {})
  });
}

function enter(room, id, cmd) {
  const name = typeof cmd.name === "string" ? cmd.name.trim() : "";
  if (!name || [...name].length > 24) throw new InputError("Escribe un nombre de hasta 24 caracteres.");
  if (!integer(cmd.amount,0,100000000)) throw new InputError("Revisa el saldo inicial.");
  if (room.players.some(p => p.name.toLowerCase() === name.toLowerCase()))
    throw new InputError("Ese nombre ya está en la mesa.");
  room.players.push({id, name, balance:cmd.amount});
}

function turnState(room) {
  return {turn:room.turn === undefined ? room.host : room.turn, turnVersion:room.turnVersion ?? 0};
}

function advanceTurn(room, from) {
  const index = room.players.findIndex(p => p.id === from);
  room.turn = null;
  for (let step = 1; step <= room.players.length; step++) {
    const next = room.players[(index + step) % room.players.length];
    if (next.outRound !== room.round) {
      room.turn = next.id;
      break;
    }
  }
  room.turnVersion = (room.turnVersion ?? 0) + 1;
}

function nextHand(room) {
  room.round++;
  advanceTurn(room, room.opener ?? room.host);
  room.opener = room.turn;
}

function checkTurn(room, cmd) {
  if (cmd.turnVersion !== turnState(room).turnVersion || cmd.round !== room.round)
    throw new InputError("El turno cambió. Revisa a quién le toca.");
}

function apply(room, id, cmd) {
  const player = room.players.find(p => p.id === id);
  if (cmd.action === "join") {
    if (!player) {
      enter(room,id,cmd);
      if (!room.texas && room.turn === null) advanceTurn(room, id);
    }
    return;
  }
  if (!player) throw new InputError("Únete a la mesa para continuar.",403);
  if (applyHoldem(room, id, cmd, InputError)) return;
  switch (cmd.action) {
    case "seats": {
      if (id !== room.host) throw new InputError("Solo el anfitrión puede ordenar los asientos.",403);
      const seats = cmd.seats;
      if ((room.seatVersion ?? 0) !== cmd.seatVersion || !Array.isArray(seats) ||
          seats.length !== room.players.length || new Set(seats).size !== seats.length)
        throw new InputError("La lista de asientos cambió. Vuelve a abrirla.");
      const people = new Map(room.players.map(p => [p.id, p]));
      if (seats.some(seat => !people.has(seat))) throw new InputError("Revisa los asientos.");
      room.players = seats.map(seat => people.get(seat));
      room.seatVersion = (room.seatVersion ?? 0) + 1;
      room.turnVersion = (room.turnVersion ?? 0) + 1;
      break;
    }
    case "out": {
      if (cmd.round !== room.round) throw new InputError("La mano ya terminó.");
      if (player.outRound === room.round) return;
      if (room.pot && !room.players.some(p => p.id !== id && p.outRound !== room.round))
        throw new InputError("Eres el último jugador. El anfitrión debe entregar el pozo.");
      player.outRound = room.round;
      if (turnState(room).turn === id) advanceTurn(room,id);
      break;
    }
    case "next": {
      if (id !== room.host) throw new InputError("Solo el anfitrión puede iniciar otra mano.",403);
      checkTurn(room,cmd);
      if (room.pot) throw new InputError("Entrega el pozo antes de iniciar otra mano.");
      nextHand(room);
      break;
    }
    case "add":
      if (!integer(cmd.amount,1,100000000)) throw new InputError("Revisa el importe de la recarga.");
      player.balance += cmd.amount;
      break;
    case "pass": {
      checkTurn(room, cmd);
      const {turn} = turnState(room);
      if (id !== turn && id !== room.host) throw new InputError("Espera tu turno.",403);
      if (room.players.filter(p => p.outRound !== room.round).length < 2) throw new InputError("Espera a otro jugador.");
      advanceTurn(room, turn);
      break;
    }
    case "bet": {
      if (player.outRound === room.round) throw new InputError("Estás fuera de esta mano.");
      if (turnState(room).turn !== id) throw new InputError("Espera tu turno.",403);
      if (cmd.turnVersion !== undefined) checkTurn(room, cmd);
      if (room.round !== cmd.round) throw new InputError("La mano cambió. Revisa el pozo.");
      // Older tabs and pending bets still send counts for the original five chips.
      const values = cmd.chips?.length === 5 ? [10,20,25,50,100] : [5,10,15,20,25,50,100];
      if (!Array.isArray(cmd.chips) || cmd.chips.length !== values.length ||
          !cmd.chips.every(n => integer(n,0,1000000))) throw new InputError("Selección de fichas inválida.");
      const total = cmd.chips.reduce((acc,n,i) => acc + n * values[i],0);
      if (!total || total > player.balance) throw new InputError("Revisa las fichas y tu saldo.");
      player.balance -= total;
      room.pot += total;
      if (id === turnState(room).turn) advanceTurn(room, id);
      break;
    }
    case "award": {
      if (id !== room.host) throw new InputError("Solo quien creó la mesa puede entregar el pozo.",403);
      const winner = room.players.find(p => p.id === cmd.target);
      if (!winner || winner.outRound === room.round || !room.pot || room.pot !== cmd.amount || cmd.round !== room.round)
        throw new InputError("Revisa la mano y el ganador seleccionado.");
      winner.balance += room.pot;
      room.pot = 0;
      nextHand(room);
      break;
    }
    default: throw new InputError("Acción desconocida.");
  }
}

function view(room, id) {
  if (!room.players.some(p => p.id === id)) throw new InputError("Únete a la mesa para continuar.",403);
  const {code,players,pot,round,host} = room;
  return {code,players,pot,round,host,me:id,seatVersion:room.seatVersion ?? 0,...turnState(room),
    texas:room.texas ? holdemView(room,id) : null, lastResult:room.lastResult ?? null, lastBlinds:room.lastBlinds ?? null};
}

async function move(cmd, key) {
  const id = hash(key).toString("hex");
  if (cmd.action !== "state" && (typeof cmd.request !== "string" || !integer(cmd.request.length,16,80)))
    throw new InputError("Falta el identificador del movimiento.");
  const tag = id + "/" + cmd.request;
  if (cmd.action === "create") {
    // A retry follows the same candidate codes. Create-only writes reserve each code for a single host.
    for (let i=0; i<8; i++) {
      const bytes = hash(key + "/" + cmd.request + "/" + i);
      const code = Array.from(bytes.subarray(0,6), b => alphabet[b % alphabet.length]).join("");
      const room = {code,host:id,players:[],pot:0,round:1,seen:{[tag]:true}};
      enter(room,id,cmd);
      const path = "mesas/" + code + ".json";
      try {
        await writeRoom(path, room);
        return view(room,id);
      } catch (error) {
        const existing = await readRoom(path);
        if (!existing) throw error;
        if (existing.room.host === id && existing.room.seen[tag]) return view(existing.room,id);
      }
    }
    throw Error("No se pudo reservar una mesa.");
  }
  const code = typeof cmd.code === "string" ? cmd.code.trim().toUpperCase() : "";
  if (!/^[A-Z2-9]{6}$/.test(code)) throw new InputError("Revisa el código de la mesa.");
  const path = "mesas/" + code + ".json";
  for (let retry=0; retry<8; retry++) {
    const stored = await readRoom(path);
    if (!stored) throw new InputError("No encontramos esa mesa.",404);
    const {room, etag} = stored;
    if (cmd.action === "state" || room.seen[tag] ||
        (cmd.action === "join" && room.players.some(p => p.id === id))) {
      return view(room,id);
    }
    apply(room,id,cmd);
    room.seen[tag] = true;
    if (!etag) throw Error("missing_etag");
    try {
      await writeRoom(path, room, etag);
      return view(room,id);
    } catch (error) {
      if (!(error instanceof BlobPreconditionFailedError)) throw error;
      await new Promise(resolve => setTimeout(resolve, 40 + Math.random() * 160));
    }
  }
  throw Error("La mesa está ocupada.");
}

export default async function handler(req,res) {
  res.setHeader("Cache-Control","private, no-store");
  const key = (req.headers.cookie || "").match(/(?:^|;\s*)mesa_jugador=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (req.method === "GET") {
    if (!key) res.setHeader("Set-Cookie",cookieName + "=" + randomBytes(32).toString("hex") +
      "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=31536000");
    return res.status(204).end();
  }
  if (req.method !== "POST") return res.status(405).json({error:"Método inválido."});
  if (!key) return res.status(403).json({reason:"session",error:"Vuelve a abrir la mesa para iniciar tu sesión."});
  if ((req.headers["content-type"] || "").split(";")[0] !== "application/json")
    return res.status(415).json({error:"Se esperaba una solicitud JSON."});
  try {
    const cmd = req.body;
    if (!cmd || typeof cmd !== "object" || Buffer.byteLength(JSON.stringify(cmd)) > 8192)
      throw new InputError("Datos inválidos.");
    const result = await move(cmd,key);
    return res.status(200).json(result);
  } catch (error) {
    if (error instanceof InputError) return res.status(error.status).json({error:error.message});
    console.warn("mesa: fallo temporal", {action:String(req.body?.action).slice(0,12), type:error.constructor.name});
    if (error instanceof BlobServiceRateLimited) {
      res.setHeader("Retry-After", String(Math.max(2, error.retryAfter || 5)));
      return res.status(429).json({error:"Hay varios movimientos a la vez."});
    }
    return res.status(503).json({error:"No se pudo confirmar el movimiento. Reintenta en un momento."});
  }
}
