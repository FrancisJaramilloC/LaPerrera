"use strict";

const el = id => document.getElementById(id);
const values = [5, 10, 15, 20, 25, 50, 100];
const names = values.map(value => value === 100 ? "$1" : value + "¢");
const money = cents => "$" + (cents / 100).toFixed(2).replace(".", ",");
const key = "perrera-movimiento";
let current = null, selected = values.map(() => 0), joining = false;
let busy = false, revision = 0, reading = false, noticeTimer;
const total = () => selected.reduce((sum, n, i) => sum + n * values[i], 0);
const mine = () => current.players.find(p => p.id === current.me);

function notice(message) {
  clearTimeout(noticeTimer);
  el("notice").textContent = message;
  el("notice").hidden = false;
  noticeTimer = setTimeout(() => { el("notice").hidden = true; }, 5500);
}
function readAmount(id) {
  const raw = el(id).value.trim().replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(raw)) throw Error("Ingresa un importe con hasta dos decimales.");
  const [units, fraction = ""] = raw.split(".");
  const cents = Number(units) * 100 + Number(fraction.padEnd(2, "0"));
  if (cents > 100000000) throw Error("El máximo por movimiento es $1.000.000.");
  return cents;
}
function mode(join) {
  joining = join;
  el("createTab").setAttribute("aria-pressed", String(!join));
  el("joinTab").setAttribute("aria-pressed", String(join));
  el("codeLabel").hidden = !join;
  el("code").required = join;
  el("enter").textContent = join ? "Entrar a la mesa" : "Crear mesa";
}
let session, retryAt = 0, attempts = 0;
async function ensureSession() {
  if (!session) {
    session = fetch("/api/mesa", {cache:"no-store", signal:AbortSignal.timeout(20000)}).then(response => {
      if (!response.ok) throw Error("No se pudo abrir la sesión.");
    }).catch(error => { session = null; throw error; });
  }
  await session;
}
async function call(data) {
  await ensureSession();
  const response = await fetch("/api/mesa", {method:"POST", headers:{"Content-Type":"application/json"},
    signal:AbortSignal.timeout(20000), body:JSON.stringify(data)});
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = Error(result?.error || "La mesa no respondió. Volveremos a intentar.");
    // Only an explicit application rejection settles a pending move.
    if (result?.error && response.status >= 400 && response.status < 500 &&
        ![408,425,429].includes(response.status)) error.status = response.status;
    if (result?.reason === "session") session = null;
    error.retryAfter = Number(response.headers.get("Retry-After")) || 0;
    throw error;
  }
  return result;
}
const streetNames = {Preflop:"Preflop", Flop:"Flop", Turn:"Turn", River:"River", Showdown:"Mostrar cartas"};
const playerName = id => current.players.find(p => p.id === id)?.name ?? "";
const versionedMove = (action, fields = {}) =>
  move({action, ...fields, round:current.round, turnVersion:current.turnVersion});

function drawHoldControls() {
  const h = current.texas;
  const acting = h && h.street !== "Showdown" && current.turn === current.me;
  const raising = acting && h.options.canRaise;
  el("holdActions").hidden = !acting;
  el("raiseForm").hidden = !raising;
  el("chipPicker").hidden = Boolean(h && !raising);
  el("chipHeading").textContent = h ? "Añadir fichas para la subida" : "Elige tus fichas";
  el("bet").hidden = Boolean(h);
  el("holdStart").disabled = busy || current.players.filter(p => p.balance > 0 && p.outRound !== current.round).length < 2;
  if (acting) {
    const {toCall,minTo} = h.options;
    const balance = mine().balance;
    el("holdCall").textContent = !toCall ? "Pasar" : toCall > balance ? "Igualar con todo · " + money(balance) : "Igualar " + money(toCall);
    el("holdCall").disabled = el("holdFold").disabled = busy;
    el("holdAll").textContent = "All-in · " + money(balance);
    el("holdAll").disabled = busy || (!raising && balance > toCall);
    if (raising) {
      const paid = h.stakes[current.me].streetPaid;
      const maximum = paid + balance;
      const minimum = Math.min(minTo,maximum);
      const input = el("raiseTo");
      el("raiseMin").textContent = "Mínima · " + money(minimum);
      el("raiseMax").textContent = "Máxima · " + money(maximum);
      el("raiseMin").disabled = el("raiseMax").disabled = busy;
      input.min = minimum;
      input.max = maximum;
      input.placeholder = String(minimum);
      const to = input.valueAsNumber;
      el("holdRaise").disabled = busy || !Number.isSafeInteger(to) || to < minimum || to > maximum;
      el("raiseHint").textContent = "Ya pusiste " + money(paid) + " en esta calle. " +
        (maximum < minTo ? "Solo puedes subir con todo hasta " + money(maximum) + "." :
        "Total mínimo " + money(minTo) + " · Máximo " + money(maximum) + ".");
    }
  }
  el("raiseTo").disabled = busy;
  if (h?.street === "Showdown" && current.me === current.host) {
    const groups = [...el("potList").querySelectorAll("fieldset")];
    for (const group of groups) group.disabled = busy;
    el("holdAward").disabled = busy || !groups.length || groups.some(group => !group.querySelector(":checked"));
  }
}

let awardKey = "";
function awardChoices() {
  return [...el("potList").querySelectorAll("fieldset")].map(group =>
    [...group.querySelectorAll(":checked")].map(input => input.value));
}

function drawHoldPots(data) {
  const h = data.texas;
  const showdown = h?.street === "Showdown";
  el("holdAwardBox").hidden = !showdown;
  if (!showdown) {
    if (awardKey) sessionStorage.removeItem(awardKey);
    awardKey = "";
    return;
  }
  const host = data.host === data.me;
  const draftKey = "perrera-reparto/" + data.code + "/" + data.round + "/" + data.me;
  if (draftKey === awardKey) return;
  awardKey = draftKey;
  let saved = [];
  try { saved = JSON.parse(sessionStorage.getItem(awardKey)) ?? []; } catch {}
  el("potList").replaceChildren();
  el("holdAward").hidden = !host;
  el("awardHint").textContent = host ? "Compara las cartas y marca a quien gane cada pozo. Si hay empate, marca a todos los ganadores." :
    "El anfitrión compara las cartas y confirma el reparto.";
  h.pots.forEach(({amount,eligible}, i) => {
    const group = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = (i ? "Pozo lateral " + i : "Pozo principal") + " · " + money(amount);
    group.append(legend);
    if (host) {
      for (const id of eligible) {
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.value = id;
        input.checked = Array.isArray(saved[i]) ? saved[i].includes(id) : eligible.length === 1;
        label.append(input,playerName(id));
        group.append(label);
      }
    } else {
      const names = document.createElement("p");
      names.textContent = eligible.map(playerName).join(", ");
      group.append(names);
    }
    el("potList").append(group);
  });
}

function drawSelection() {
  drawHoldControls();
  const canBet = current.turn === current.me && mine().outRound !== current.round;
  el("pass").disabled = el("out").disabled = el("next").disabled = busy;
  el("chosen").textContent = total() ? "Seleccionado: " + money(total()) : "Sin fichas seleccionadas";
  el("clear").disabled = busy || !total();
  el("bet").disabled = !canBet || busy || !total() || total() > mine().balance;
  el("bet").textContent = total() ? "Aportar " + money(total()) + " al pozo" : "Aportar al pozo";
  [...el("chips").children].forEach((button,i) => {
    button.disabled = !canBet || busy || total() + values[i] > mine().balance;
    button.setAttribute("aria-label", "Agregar ficha de " + names[i] + ". Seleccionadas: " + selected[i]);
  });
}
function render(data) {
  if (!current || current.round !== data.round || current.turnVersion !== data.turnVersion ||
      current.turn !== data.turn || current.code !== data.code) {
    selected.fill(0);
    el("raiseTo").value = "";
  }
  if (!current || current.code !== data.code || current.round !== data.round) {
    el("smallBlind").value = data.lastBlinds?.small ?? 5;
    el("bigBlind").value = data.lastBlinds?.big ?? 10;
  }
  current = data;
  el("lobby").hidden = true;
  el("game").hidden = false;
  el("roomCode").textContent = data.code;
  el("round").textContent = "Mano " + data.round;
  el("balance").textContent = money(mine().balance);
  el("pot").textContent = money(data.pot);
  el("count").textContent = String(data.players.length);
  const actor = data.players.find(p => p.id === data.turn);
  const sittingOut = mine().outRound === data.round;
  const h = data.texas;
  const host = data.me === data.host;
  el("holdSetup").hidden = Boolean(h) || !host || data.pot !== 0;
  el("blindHint").textContent = data.players.filter(p => p.balance > 0 && p.outRound !== data.round).length < 2 ?
    "Se necesitan dos jugadores con saldo que entren en la mano." : "Juegan los asientos con saldo que entran en esta mano.";
  el("openAdd").hidden = Boolean(h);
  el("out").hidden = Boolean(h) || sittingOut;
  if (h) {
    for (const id of ["addDialog","seatDialog"]) if (el(id).open) el(id).close();
    el("holdSetup").open = false;
  }
  el("seats").hidden = Boolean(h) || data.me !== data.host || data.players.length < 2;
  el("next").hidden = Boolean(h) || data.me !== data.host || data.pot !== 0;
  el("turn").textContent = actor ? (actor.id === data.me ? "Es tu turno" : "Turno de " + actor.name) : "Todos están fuera de esta mano";
  if (h) {
    const message = h.street === "Showdown" ? "Reparto a cargo de " + playerName(data.host) : el("turn").textContent;
    el("turn").textContent = streetNames[h.street] + " · " + message;
    el("round").textContent += " · Texas Hold’em";
  }
  const last = data.lastResult;
  el("lastResult").hidden = !last || last.round !== data.round - 1 || Boolean(h);
  if (!el("lastResult").hidden) el("lastResult").textContent = "Reparto de la mano " + last.round + " · " +
    Object.entries(last.payouts).map(([id,amount]) => playerName(id) + " " + money(amount)).join(" · ");
  el("pass").hidden = Boolean(h) || !actor || data.players.filter(p => p.outRound !== data.round).length < 2 || (data.me !== data.turn && data.me !== data.host);
  el("pass").textContent = data.me === data.turn ? "Pasar turno" : "Avanzar turno";
  const oldWinner = el("winner").value;
  el("people").replaceChildren();
  el("winner").replaceChildren(new Option("Elige un jugador", ""));
  for (const p of data.players) {
    const row = document.createElement("li"), who = document.createElement("span"), amount = document.createElement("strong");
    who.textContent = p.name;
    if (p.id === data.me) {
      const you = document.createElement("small"); you.textContent = " · Tú"; who.append(you);
    }
    if (h) {
      const stake = h.stakes[p.id];
      const detail = document.createElement("span");
      detail.className = "stakeLine";
      const status = [];
      if (p.id === h.button) status.push("Botón");
      if (p.id === h.smallSeat) status.push("Ciega chica " + money(h.small));
      if (p.id === h.bigSeat) status.push("Ciega grande " + money(h.big));
      if (stake) {
        if (stake.folded) status.push("Se retiró");
        else if (!p.balance) status.push("Con todo");
        status.push("Calle " + money(stake.streetPaid), "Mano " + money(stake.paid));
      } else status.push("Espectador");
      detail.textContent = status.join(" · ");
      who.append(detail);
    } else if (p.outRound === data.round) who.append(" · Fuera de esta mano");
    amount.textContent = money(p.balance);
    row.append(who, amount); el("people").append(row);
    if (p.outRound !== data.round) el("winner").add(new Option(p.name, p.id));
  }
  el("winner").value = oldWinner;
  drawHoldPots(data);
  el("awardBox").hidden = Boolean(h) || data.me !== data.host || data.pot === 0;
  drawSelection();
}
async function refresh(code = current?.code) {
  if (busy || reading || !code) return;
  const before = revision;
  reading = true;
  try {
    const data = await call({action:"state", code});
    if (before === revision && !busy) render(data);
  } catch (error) {
    if (before === revision) {
      notice(error.message || "Conexión interrumpida.");
      if (!current && [403,404].includes(error.status)) {
        localStorage.removeItem("perrera-mesa");
        mode(true); el("code").value = code;
      }
    }
  } finally { reading = false; }
}
function requestID() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,"0")).join("");
}
async function move(data, recovering = false) {
  if (busy) return;
  const pending = sessionStorage.getItem(key);
  // An uncertain response must be reconciled using its original identifier.
  if (pending && !recovering) {
    await move(JSON.parse(pending), true);
    return;
  }
  busy = true; revision++;
  if (!recovering) {
    data = {...data, code:data.code || current?.code || "", request:requestID()};
    sessionStorage.setItem(key, JSON.stringify(data));
  }
  if (current) drawSelection();
  let result;
  try {
    // A lost join response may belong to a player already seated.
    if (recovering && data.action === "join") {
      try { result = await call({action:"state", code:data.code}); }
      catch (error) { if (error.status !== 403) throw error; }
    }
    result ??= await call(data);
  } catch (error) {
    if (error.status && error.status < 500) {
      sessionStorage.removeItem(key);
      if (el("addDialog").open) el("addDialog").close();
      notice(error.message);
    } else {
      if (el("addDialog").open) el("addDialog").close();
      const delay = Math.max(error.retryAfter || 0, Math.min(30, 2 ** Math.min(++attempts, 5)));
      retryAt = Date.now() + delay * 1000;
      const waiting = data.action === "join" ? "Comprobando tu entrada a la mesa." : "Comprobando el movimiento.";
      notice(navigator.onLine ? waiting + " Volveremos a intentar automáticamente." : "Sin conexión. Continuaremos cuando vuelvas a tener internet.");
    }
  } finally {
    busy = false;
    if (current) drawSelection();
  }
  if (!result) return;
  retryAt = attempts = 0;
  sessionStorage.removeItem(key);
  try { localStorage.setItem("perrera-mesa", result.code); } catch {}
  if (data.action === "bet") selected.fill(0);
  if (data.action === "add") { el("amount").value = ""; el("addDialog").close(); }
  render(result);
  if (recovering) notice(data.action === "join" ? "Ya estás en la mesa." : "Movimiento confirmado.");
  else if (data.action === "add") notice("Agregaste " + money(data.amount) + " en fichas.");
  else if (data.action === "award") notice("Pozo entregado. Comienza otra mano.");
}
function tick() {
  if (busy || document.hidden) return;
  const pending = sessionStorage.getItem(key);
  if (pending && Date.now() < retryAt) return;
  if (pending) { void move(JSON.parse(pending), true); return; }
  void refresh(current?.code || localStorage.getItem("perrera-mesa"));
}
el("createTab").onclick = () => mode(false);
el("joinTab").onclick = () => mode(true);
el("entry").onsubmit = event => {
  event.preventDefault();
  try {
    void move({action: joining ? "join" : "create", name:el("name").value.trim(),
      code:joining ? el("code").value.trim().toUpperCase() : "", amount:readAmount("initial")});
  } catch (error) { notice(error.message); }
};
values.forEach((value,i) => {
  const b = document.createElement("button"), label = document.createElement("span");
  b.className = "chip"; label.textContent = names[i]; b.append(label);
  b.onclick = () => {
    if (busy || total() + value > mine().balance) return;
    selected[i]++;
    if (current.texas) el("raiseTo").value = current.texas.stakes[current.me].streetPaid + total();
    drawSelection();
  };
  el("chips").append(b);
});
el("clear").onclick = () => { selected.fill(0); el("raiseTo").value = ""; drawSelection(); };
el("raiseTo").oninput = () => { selected.fill(0); drawSelection(); };
for (const [id, bound] of [["raiseMin","min"],["raiseMax","max"]]) {
  el(id).onclick = () => {
    const input = el("raiseTo");
    input.value = input[bound];
    selected.fill(0);
    drawSelection();
  };
}
el("blindForm").onsubmit = event => {
  event.preventDefault();
  const small = el("smallBlind").valueAsNumber, big = el("bigBlind").valueAsNumber;
  if (big < small) { notice("La ciega grande debe ser igual o mayor que la chica."); return; }
  void versionedMove("holdStart",{small,big});
};
el("raiseForm").onsubmit = event => {
  event.preventDefault();
  void versionedMove("holdRaise",{to:el("raiseTo").valueAsNumber});
};
el("holdCall").onclick = () => void versionedMove("holdCall");
el("holdAll").onclick = () => {
  if (confirm("¿Poner todo tu saldo en esta mano?")) void versionedMove("holdAll");
};
el("holdFold").onclick = () => {
  if (confirm("¿Retirarte de esta mano?")) void versionedMove("holdFold");
};
el("potList").onchange = () => {
  sessionStorage.setItem(awardKey,JSON.stringify(awardChoices()));
  drawHoldControls();
};
el("holdAwardForm").onsubmit = event => {
  event.preventDefault();
  const winners = awardChoices();
  if (winners.every(ids => ids.length) && confirm("¿Confirmar el reparto de " + money(current.pot) + "?"))
    void versionedMove("holdAward",{winners});
};
el("bet").onclick = () => void move({action:"bet",chips:[...selected],round:current.round,turnVersion:current.turnVersion});
el("pass").onclick = () => void move({action:"pass",round:current.round,turnVersion:current.turnVersion});
let seatDraft, seatVersion;
function drawSeats() {
  const list = el("seatList");
  list.replaceChildren();
  seatDraft.forEach((player, index) => {
    const item = document.createElement("li");
    item.append(player.name);
    for (const [label, offset] of [["Subir", -1], ["Bajar", 1]]) {
      const button = document.createElement("button");
      button.className = "outline";
      button.textContent = label;
      const to = index + offset;
      button.disabled = index === 0 || to <= 0 || to >= seatDraft.length;
      button.onclick = () => {
        [seatDraft[index], seatDraft[to]] = [seatDraft[to], seatDraft[index]];
        drawSeats();
      };
      item.append(button);
    }
    list.append(item);
  });
}
el("seats").onclick = () => {
  const start = current.players.findIndex(p => p.id === current.host);
  seatDraft = current.players.slice(start).concat(current.players.slice(0,start));
  seatVersion = current.seatVersion;
  drawSeats();
  el("seatDialog").showModal();
};
el("cancelSeats").onclick = () => el("seatDialog").close();
el("saveSeats").onclick = () => {
  el("seatDialog").close();
  void move({action:"seats", seats:seatDraft.map(p => p.id), seatVersion});
};
el("out").onclick = () => {
  if (confirm("¿Quedarte fuera hasta la próxima mano? Las fichas ya aportadas siguen en el pozo."))
    void move({action:"out",round:current.round});
};
el("next").onclick = () => {
  if (confirm("¿Terminar esta mano sin pozo y empezar otra con todos los jugadores?"))
    void move({action:"next",round:current.round,turnVersion:current.turnVersion});
};
el("openAdd").onclick = () => el("addDialog").showModal();
el("cancel").onclick = () => el("addDialog").close();
el("addForm").onsubmit = event => {
  event.preventDefault();
  try {
    const amount = readAmount("amount");
    if (!amount) throw Error("Ingresa un importe mayor que cero.");
    void move({action:"add",amount});
  } catch (error) { el("amount").setCustomValidity(error.message); el("amount").reportValidity(); }
};
el("amount").oninput = () => el("amount").setCustomValidity("");
el("awardForm").onsubmit = event => {
  event.preventDefault();
  const target = el("winner").value;
  const winner = current.players.find(p => p.id === target);
  if (winner && confirm("¿Entregar " + money(current.pot) + " a " + winner.name + "?")) {
    void move({action:"award",target,round:current.round,amount:current.pot});
  }
};
el("copy").onclick = async () => {
  try { await navigator.clipboard.writeText(current.code); notice("Código copiado."); }
  catch { window.prompt("Comparte este código de mesa",current.code); }
};
el("back").onclick = () => {
  if (busy || sessionStorage.getItem(key)) return;
  revision++; localStorage.removeItem("perrera-mesa");
  el("code").value = current.code; mode(true);
  current = null; el("game").hidden = true; el("lobby").hidden = false;
};
document.addEventListener("visibilitychange", tick);
window.addEventListener("online", () => { retryAt = 0; tick(); });
tick();
setInterval(tick, 5000);
