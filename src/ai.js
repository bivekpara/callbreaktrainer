import { SUITS, legalCards, winningPlay, publicKnowledge, label } from "./engine.js";

// AI receives only its own cards, bids/wins, and public trick history; no other hidden hand.
export function makeBotView(state, player) {
  return {
    player, hand: state.hands[player], trick: state.trick,
    bids: state.bids, wins: state.wins, completedCount: state.completed.length,
    knowledge: publicKnowledge(state, player)
  };
}
export function estimateBid(hand) {
  const have = (s, r) => hand.some((c) => c.suit === s && c.rank === r);
  let expected = 0;
  if (have("S", 14)) expected += 0.98;
  if (have("S", 13)) expected += have("S", 14) ? 0.94 : 0.62;
  if (have("S", 12)) expected += have("S", 14) && have("S", 13) ? 0.85 : 0.35;
  if (have("S", 11)) expected += have("S", 14) && have("S", 13) && have("S", 12) ? 0.72 : 0.17;
  const spades = hand.filter((c) => c.suit === "S");
  expected += Math.max(0, spades.length - 4) * 0.3;
  for (const suit of SUITS.filter((s) => s !== "S")) {
    const cards = hand.filter((c) => c.suit === suit);
    if (have(suit, 14)) expected += 0.84;
    if (have(suit, 13)) expected += have(suit, 14) ? 0.67 : 0.31;
    if (have(suit, 12)) expected += have(suit, 14) && have(suit, 13) ? 0.45 : 0.12;
    if (cards.length <= 1 && spades.length >= 3) expected += 0.3;
  }
  return Math.max(1, Math.min(8, Math.floor(expected + 0.3)));
}
function remainingHigher(card, knowledge) {
  return knowledge.bySuit[card.suit].unseen.filter((id) => Number(id.slice(1)) > card.rank).length;
}
function risks(view, card) {
  const suit = view.knowledge.bySuit[card.suit];
  return { higher: remainingHigher(card, view.knowledge), unknown: suit.unknown };
}
export function chooseMove(view) {
  const legal = legalCards(view.hand, view.trick);
  if (legal.length === 1) return legal[0];
  const mine = view.wins[view.player], need = Math.max(0, view.bids[view.player] - mine);
  const remainingTricks = 13 - view.completedCount;
  const mustFight = need > 0;
  const currentWinner = winningPlay(view.trick);
  const bestRival = currentWinner && currentWinner.player !== view.player
    ? Math.max(0, view.bids[currentWinner.player] - view.wins[currentWinner.player]) : 0;
  function score(card) {
    const info = risks(view, card);
    const isSpade = card.suit === "S";
    const potential = (14 - card.rank) * 0.04;
    if (!view.trick.length) {
      const high = info.higher === 0 ? 12 : info.higher === 1 ? 3 : -info.higher * 0.8;
      const voidEnemy = [0, 1, 2, 3].some((p) => p !== view.player && view.knowledge.voids[p].includes(card.suit));
      if (mustFight) return high + (isSpade ? -2.5 : 2.5) + (voidEnemy && !isSpade ? -5 : 0) + potential;
      // Once safe, seek low leads that might force a desperate rival to burn winning cards.
      return (isSpade ? -2 : 2) - card.rank * 0.4 + (voidEnemy ? -3 : 0);
    }
    const newWinner = winningPlay([...view.trick, { player: view.player, card }]);
    const winsNow = newWinner.player === view.player;
    const cheapness = (14 - card.rank) * 0.16;
    if (mustFight) {
      if (winsNow) return 10 + cheapness - (isSpade ? 1 : 0);
      return -5 + cheapness + (card.suit === "S" ? -2 : 0);
    }
    // If an opponent is desperate for one last trick, a forced win can deny it.
    if (winsNow && bestRival === 1) return 6 + cheapness;
    if (!winsNow) return 4 + cheapness + (card.suit === "S" ? -3 : 0);
    return -3 + cheapness - (isSpade ? 1 : 0);
  }
  return [...legal].sort((a, b) => score(b) - score(a) || a.rank - b.rank)[0];
}
export function moveAdvice(view) {
  const card = chooseMove(view), legal = legalCards(view.hand, view.trick);
  const need = Math.max(0, view.bids[view.player] - view.wins[view.player]);
  let reason;
  if (!view.trick.length) {
    const h = remainingHigher(card, view.knowledge);
    reason = h === 0 ? "No unseen card is higher in this suit. Watch for a trump cut from a void opponent."
      : "This lead balances preserving control with developing your suit. " + h + " higher unseen card(s) remain.";
  } else {
    const winner = winningPlay([...view.trick, { player: view.player, card }]).player;
    reason = winner === view.player
      ? "This beats the current trick. A later player can still overtake or trump."
      : "This does not currently win; conserve stronger cards when legal.";
  }
  return { card, legal, reason: (need ? "You need " + need + " more trick(s). " : "Your call is made; consider breaking another player's call. ") + reason };
}
