// Pure, testable Nepali Call Break engine. No UI or hidden-hand inference.
export const SUITS = ["S", "H", "D", "C"];
export const SYMBOL = { S: "♠", H: "♥", D: "♦", C: "♣" };
export const RANK_LABEL = { 14: "A", 13: "K", 12: "Q", 11: "J" };
export const RANKS = Array.from({ length: 13 }, (_, i) => 14 - i);
export const TOTAL_DEALS = 5;
export const label = (card) => (RANK_LABEL[card.rank] || card.rank) + SYMBOL[card.suit];
export const cardId = (suit, rank) => suit + rank;
export const deck = () => SUITS.flatMap((suit) => RANKS.map((rank) => ({ suit, rank, id: cardId(suit, rank) })));
export const sortHand = (cards) => [...cards].sort((a, b) => SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit) || b.rank - a.rank);

function randomGenerator(seed) {
  let n = seed >>> 0;
  return () => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n / 4294967296; };
}
export function createDeal(seed = Math.floor(Math.random() * 4294967295), dealNo = 0, totals = [0, 0, 0, 0]) {
  const shuffled = deck();
  const random = randomGenerator(seed);
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const hands = [[], [], [], []];
  shuffled.forEach((card, i) => hands[i % 4].push(card));
  return {
    seed, dealNo, totals: [...totals], hands: hands.map(sortHand),
    bids: [null, null, null, null], wins: [0, 0, 0, 0],
    leader: dealNo % 4, turn: dealNo % 4, phase: "bidding",
    trick: [], completed: [], roundScores: null
  };
}
export const nextDeal = (state, seed) => {
  if (state.dealNo + 1 >= TOTAL_DEALS || state.phase !== "roundEnd") throw Error("No next deal");
  return createDeal(seed, state.dealNo + 1, state.totals);
};
export function placeBid(state, player, amount) {
  if (state.phase !== "bidding" || state.turn !== player || !Number.isInteger(amount) || amount < 1 || amount > 8) {
    throw Error("Invalid bid");
  }
  const next = structuredClone(state);
  next.bids[player] = amount;
  if (next.bids.every((bid) => bid !== null)) {
    next.phase = "playing";
    next.turn = next.leader;
  } else {
    next.turn = (player + 1) % 4;
  }
  return next;
}
export function winningPlay(trick) {
  if (!trick.length) return null;
  const led = trick[0].card.suit;
  return trick.reduce((best, play) => {
    const a = best.card, b = play.card;
    if (b.suit === "S" && a.suit !== "S") return play;
    if (b.suit === a.suit && b.rank > a.rank) return play;
    if (a.suit !== "S" && b.suit === led && a.suit !== led) return play;
    return best;
  }, trick[0]);
}
export function legalCards(hand, trick) {
  if (!trick.length) return hand;
  const led = trick[0].card.suit;
  const follow = hand.filter((c) => c.suit === led);
  const top = winningPlay(trick).card;
  if (follow.length) {
    // Must follow. Must overtake the current winning card of led suit if possible;
    // once trump is winning a non-spade lead, following cards cannot beat it.
    const beating = top.suit === led ? follow.filter((c) => c.rank > top.rank) : [];
    return beating.length ? beating : follow;
  }
  const spades = hand.filter((c) => c.suit === "S");
  if (!spades.length) return hand;
  if (top.suit === "S") {
    const overtrumps = spades.filter((c) => c.rank > top.rank);
    return overtrumps.length ? overtrumps : hand; // Cannot overtrump: may discard.
  }
  return spades; // Must cut the led suit if possible.
}
export function legalExplanation(hand, trick, selected) {
  if (legalCards(hand, trick).some((c) => c.id === selected.id)) return "Legal play";
  if (!trick.length) return "Any card can lead.";
  const led = trick[0].card.suit, top = winningPlay(trick).card;
  const follow = hand.filter((c) => c.suit === led);
  if (follow.length) {
    if (selected.suit !== led) return "Follow the led suit (" + SYMBOL[led] + ").";
    return "You must overtake the winning " + SYMBOL[led] + " when able.";
  }
  if (hand.some((c) => c.suit === "S")) {
    if (top.suit === "S") return "You must overtrump the winning spade if able.";
    return "Out of the led suit: you must play spades.";
  }
  return "Play any card.";
}
export function playCard(state, player, card) {
  if (state.phase !== "playing" || state.turn !== player) throw Error("Not this player's turn");
  const found = state.hands[player].find((c) => c.id === card.id);
  if (!found || !legalCards(state.hands[player], state.trick).some((c) => c.id === card.id)) throw Error("Illegal card");
  const next = structuredClone(state);
  next.hands[player] = next.hands[player].filter((c) => c.id !== card.id);
  next.trick.push({ player, card: found });
  if (next.trick.length === 4) {
    const winner = winningPlay(next.trick).player;
    next.wins[winner]++;
    next.completed.push({ number: next.completed.length + 1, plays: [...next.trick], winner });
    next.phase = "trickEnd";
    next.turn = winner;
  } else next.turn = (player + 1) % 4;
  return next;
}
export function scoreFor(bid, wins) {
  if (wins < bid) return -bid;
  return Math.round((bid + (wins - bid) * 0.1) * 10) / 10;
}
export function advanceTrick(state) {
  if (state.phase !== "trickEnd") throw Error("No finished trick");
  const next = structuredClone(state);
  next.trick = [];
  if (next.completed.length === 13) {
    next.roundScores = next.bids.map((bid, player) => scoreFor(bid, next.wins[player]));
    next.totals = next.totals.map((total, i) => Math.round((total + next.roundScores[i]) * 10) / 10);
    next.phase = "roundEnd";
  } else {
    next.phase = "playing";
    next.leader = next.turn;
  }
  return next;
}
export function playedCards(state) {
  return [...state.completed.flatMap((t) => t.plays), ...state.trick];
}
export function publicKnowledge(state, viewer = 0) {
  const played = playedCards(state), seen = new Set(played.map((p) => p.card.id));
  const own = new Set(state.hands[viewer].map((c) => c.id));
  const remaining = deck().filter((c) => !seen.has(c.id));
  const voids = [[], [], [], []];
  const allTricks = [...state.completed.map((t) => t.plays), ...(state.trick.length ? [state.trick] : [])];
  for (const trick of allTricks) {
    const led = trick[0].card.suit;
    for (const play of trick) if (play.card.suit !== led && !voids[play.player].includes(led)) voids[play.player].push(led);
  }
  const bySuit = Object.fromEntries(SUITS.map((suit) => {
    const alive = remaining.filter((c) => c.suit === suit);
    const unseen = alive.filter((c) => !own.has(c.id));
    return [suit, {
      played: 13 - alive.length,
      live: alive.length,
      unknown: unseen.length,
      senior: alive.length ? alive[0] : null,
      opponentSenior: unseen.length ? unseen[0] : null,
      unseen: unseen.map((c) => c.id)
    }];
  }));
  return { bySuit, voids, seen, own };
}
export const seatName = (i) => ["You", "East", "North", "West"][i];
