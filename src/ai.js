import { SUITS, publicKnowledge } from "./engine.js";
import { analyzeDecision } from "./strategy.js";

// Strict decision boundary. No opponent hand, deal seed, or engine state is
// passed into the AI. The only private cards it receives are its own.
export function makeBotView(state, player) {
  return {
    player,
    hand: [...state.hands[player]],
    trick: state.trick.map((play)=>({player:play.player,card:play.card})),
    history: state.completed.map((t)=>({winner:t.winner,
      plays:t.plays.map((play)=>({player:play.player,card:play.card}))})),
    bids: [...state.bids],
    wins: [...state.wins],
    totals: [...state.totals],
    completedCount: state.completed.length,
    knowledge: publicKnowledge(state, player)
  };
}

// Conservative bidding remains intentionally independent of hidden hands.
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

export function chooseMove(view, options) {
  return analyzeDecision(view, options).card;
}

export function moveAdvice(view, options) {
  const result = analyzeDecision(view, options);
  const need = Math.max(0, (view.bids[view.player] ?? 0) - view.wins[view.player]);
  return {
    ...result,
    reason: (need ?
      "You still need " + need + " trick(s). " :
      "Your call is safe; focus on breaking the most dangerous rival. ") +
      result.reason
  };
}
