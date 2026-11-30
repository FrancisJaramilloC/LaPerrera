// The caller persists the mutated room and deduplicates request IDs.
const streets = ["Preflop", "Flop", "Turn", "River"];
const actions = new Set(["holdStart", "holdCall", "holdRaise", "holdAll", "holdFold", "holdAward"]);

function clockwise(players, after) {
  const start = players.findIndex(player => player.id === after) + 1;
  return players.slice(start).concat(players.slice(0, start));
}

function participants(room) {
  return room.players.filter(player => Object.hasOwn(room.texas.stakes, player.id));
}

function canBet(hand, player) {
  return !hand.stakes[player.id].folded && player.balance > 0;
}

function pay(room, player, amount) {
  const stake = room.texas.stakes[player.id];
  player.balance -= amount;
  stake.streetPaid += amount;
  stake.paid += amount;
  room.pot += amount;
}

// The nominal big blind is live even when posted short. Once only one stack
// can act, it can only be asked to match an actual live opponent's wager.
function priceToMatch(hand, seats) {
  if (seats.filter(player => canBet(hand, player)).length >= 2) return hand.price;
  return seats.reduce((price, {id}) => {
    const stake = hand.stakes[id];
    return stake.folded ? price : Math.max(price, stake.streetPaid);
  }, 0);
}

function optionsFor(room, id, seats) {
  const hand = room.texas;
  const player = seats.find(player => player.id === id);
  if (hand.street === "Showdown") return {toCall: 0, minTo: 0, canRaise: false};
  const price = priceToMatch(hand, seats);
  const minTo = price + hand.raiseSize;
  if (!player || !canBet(hand, player)) return {toCall: 0, minTo, canRaise: false};
  const toCall = Math.max(0, price - hand.stakes[id].streetPaid);
  const acted = hand.actedAt[id];
  const reopened = acted === undefined || price - acted >= hand.raiseSize;
  const opponent = seats.some(other => other.id !== id && canBet(hand, other));
  return {toCall, minTo, canRaise: room.turn === id && opponent && reopened && player.balance > toCall};
}

function refundUncalled(room, seats) {
  const stakes = room.texas.stakes;
  const byWager = seats.slice().sort((a, b) => stakes[b.id].streetPaid - stakes[a.id].streetPaid);
  const [first, second] = byWager;
  const excess = stakes[first.id].streetPaid - stakes[second.id].streetPaid;
  if (excess) pay(room, first, -excess);
}

function buildPots(hand, seats) {
  // Order each eligibility list clockwise from the button for odd-chip awards.
  const order = clockwise(seats, hand.button).map(player => player.id);
  const levels = [...new Set(order.map(id => hand.stakes[id].paid))].sort((a, b) => a - b);
  const pots = [];
  let previous = 0;
  for (const level of levels) {
    if (level === 0) continue;
    const contributors = order.filter(id => hand.stakes[id].paid >= level);
    const eligible = contributors.filter(id => !hand.stakes[id].folded);
    const amount = (level - previous) * contributors.length;
    const last = pots.at(-1);
    // A folded stack creates no new eligibility boundary. Dead money above
    // all surviving stacks belongs to the highest pot still contested.
    if (last && (eligible.length === 0 || eligible.length === last.eligible.length)) {
      last.amount += amount;
    } else {
      pots.push({amount, eligible});
    }
    previous = level;
  }
  return pots;
}

function finish(room, awards) {
  room.lastResult = {round: room.round, payouts: Object.fromEntries(awards)};
  for (const player of room.players) {
    const amount = awards.get(player.id);
    if (amount > 0) {
      player.balance += amount;
    }
  }
  room.pot = 0;
  room.round++;
  const next = clockwise(room.players, room.texas.button).find(player => player.outRound !== room.round);
  room.turn = next?.id ?? null;
  room.opener = room.turn;
  delete room.texas;
}

function advance(room, seats, after) {
  const hand = room.texas;
  const live = seats.filter(player => !hand.stakes[player.id].folded);
  if (live.length === 1) {
    refundUncalled(room, seats);
    finish(room, new Map([[live[0].id, room.pot]]));
    return;
  }

  const betting = live.filter(player => canBet(hand, player));
  const price = priceToMatch(hand, seats);
  const next = clockwise(seats, after).find(player => canBet(hand, player) && (
    hand.stakes[player.id].streetPaid < price ||
    (betting.length >= 2 && !Object.hasOwn(hand.actedAt, player.id))
  ));
  if (next) {
    room.turn = next.id;
    return;
  }

  refundUncalled(room, seats);
  if (hand.street === "River" || live.filter(player => canBet(hand, player)).length < 2) {
    hand.street = "Showdown";
    hand.pots = buildPots(hand, seats);
    room.turn = room.host;
    return;
  }
  hand.street = streets[streets.indexOf(hand.street) + 1];
  hand.price = 0;
  hand.raiseSize = hand.big;
  hand.actedAt = {};
  for (const player of seats) hand.stakes[player.id].streetPaid = 0;
  room.turn = clockwise(seats, hand.button).find(player => canBet(hand, player)).id;
}

function start(room, cmd, InputError) {
  if (room.texas || room.pot !== 0) throw new InputError("Termina la mano actual antes de repartir.");
  const {small = 5, big = 10} = cmd;
  if (!Number.isSafeInteger(small) || !Number.isSafeInteger(big) || small < 1 || big < small || big > 100000000)
    throw new InputError("Revisa los importes de las ciegas.");

  const seats = room.players.filter(player => player.outRound !== room.round && player.balance > 0);
  if (seats.length < 2) throw new InputError("Se necesitan dos jugadores con fichas.");
  if (!seats.every(player => Number.isSafeInteger(player.balance)) ||
      !Number.isSafeInteger(seats.reduce((total, player) => total + player.balance, 0)))
    throw new InputError("El saldo de la mesa supera el límite de fichas.");

  const opener = room.opener ?? room.host;
  const button = seats.find(player => player.id === opener) ??
    clockwise(room.players, opener).find(player => seats.includes(player));
  const left = clockwise(seats, button.id);
  const smallSeat = seats.length === 2 ? button : left[0];
  const bigSeat = seats.length === 2 ? left[0] : left[1];
  room.texas = {
    street: "Preflop", button: button.id, smallSeat: smallSeat.id, bigSeat: bigSeat.id, small, big,
    stakes: Object.fromEntries(seats.map(({id}) => [id, {paid: 0, streetPaid: 0, folded: false}])),
    price: big, raiseSize: big, actedAt: {}
  };
  room.lastBlinds = {small, big};
  pay(room, smallSeat, Math.min(small, smallSeat.balance));
  pay(room, bigSeat, Math.min(big, bigSeat.balance));
  advance(room, seats, bigSeat.id);
}

function award(room, winners, InputError) {
  const hand = room.texas;
  if (hand.street !== "Showdown") throw new InputError("Todavía hay apuestas pendientes.");
  if (!Array.isArray(winners) || winners.length !== hand.pots.length)
    throw new InputError("Elige los ganadores de cada pozo.");

  const awards = new Map();
  for (const [index, pot] of hand.pots.entries()) {
    const group = winners[index];
    if (!Array.isArray(group) || group.length === 0 || new Set(group).size !== group.length ||
        !group.every(id => pot.eligible.includes(id)))
      throw new InputError("Revisa los ganadores seleccionados.");
    const share = Math.floor(pot.amount / group.length);
    let odd = pot.amount % group.length;
    for (const id of pot.eligible) {
      if (!group.includes(id)) continue;
      const extra = odd > 0 ? 1 : 0;
      awards.set(id, (awards.get(id) ?? 0) + share + extra);
      odd -= extra;
    }
  }
  finish(room, awards);
}

function act(room, id, cmd, InputError) {
  const hand = room.texas;
  if (hand.street === "Showdown") throw new InputError("El anfitrión debe entregar los pozos.");
  const seats = participants(room);
  const player = seats.find(player => player.id === id);
  if (room.turn !== id || !player || !canBet(hand, player)) throw new InputError("Espera tu turno.", 403);

  const stake = hand.stakes[id];
  const {toCall, minTo, canRaise} = optionsFor(room, id, seats);
  if (cmd.action === "holdFold") {
    stake.folded = true;
  } else if (cmd.action === "holdCall" || (cmd.action === "holdAll" && player.balance <= toCall)) {
    pay(room, player, Math.min(toCall, player.balance));
    hand.actedAt[id] = stake.streetPaid;
  } else {
    const allIn = stake.streetPaid + player.balance;
    const to = cmd.action === "holdAll" ? allIn : cmd.to;
    if (!canRaise || !Number.isSafeInteger(to) || to <= hand.price || to > allIn ||
        (to < minTo && to !== allIn)) throw new InputError("La subida no es válida.");
    hand.raiseSize = Math.max(hand.raiseSize, to - hand.price);
    hand.price = to;
    pay(room, player, to - stake.streetPaid);
    hand.actedAt[id] = to;
  }
  advance(room, seats, id);
}

// Dispatch before legacy actions. A join falls through to the caller's existing
// registration path. Only players with a stake can participate in this hand.
export function applyHoldem(room, id, cmd, InputError) {
  if (!actions.has(cmd.action)) {
    if (room.texas && cmd.action !== "join" && cmd.action !== "state")
      throw new InputError("Esta acción no está disponible durante la mano de Hold’em.");
    return false;
  }
  if (cmd.round !== room.round || cmd.turnVersion !== (room.turnVersion ?? 0))
    throw new InputError("El turno cambió. Revisa a quién le toca.");
  if ((cmd.action === "holdStart" || cmd.action === "holdAward") && id !== room.host)
    throw new InputError("Solo el anfitrión puede realizar esta acción.", 403);
  if (cmd.action === "holdStart") start(room, cmd, InputError);
  else if (!room.texas) throw new InputError("No hay una mano de Hold’em en curso.");
  else if (cmd.action === "holdAward") award(room, cmd.winners, InputError);
  else act(room, id, cmd, InputError);
  room.turnVersion = (room.turnVersion ?? 0) + 1;
  return true;
}

// Value for the caller's room view under the "texas" key.
export function holdemView(room, id) {
  const hand = room.texas;
  if (!hand) return null;
  const {street, button, smallSeat, bigSeat, small, big} = hand;
  const stakes = Object.fromEntries(Object.entries(hand.stakes).map(([seat, stake]) => [seat, {...stake}]));
  const view = {street, button, smallSeat, bigSeat, small, big, stakes, options: optionsFor(room, id, participants(room))};
  if (street === "Showdown") view.pots = hand.pots.map(({amount, eligible}) => ({amount, eligible: [...eligible]}));
  return view;
}
