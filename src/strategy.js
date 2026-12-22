import { SUITS, RANKS, deck, legalCards, winningPlay, label } from "./engine.js";

// Strategy identifiers are stable UI-facing IDs, not changes to legal play.
export const STRATEGIES = Object.freeze([
  ["01", "Ace preservation"], ["02", "Honor-chain extraction"],
  ["03", "King / Queen promotion"], ["04", "Cheapest compulsory beat"],
  ["05", "Force opponent cuts"], ["06", "Overtrump traps"],
  ["07", "Trump seniority promotion"], ["08", "Controlled trump flushing"],
  ["09", "Engineered voids"], ["10", "Discard expensive cards"],
  ["11", "Lead control"], ["12", "Targeted call-breaking"],
  ["13", "Opponent hand reconstruction"], ["14", "Total-bid pressure"],
  ["15", "Multi-trick planning"]
]);
const STRATEGY_NAME = Object.fromEntries(STRATEGIES);
const others = (player) => [0, 1, 2, 3].filter((p) => p !== player);
const remainingNeed = (view, p) => Math.max(0, (view.bids[p] ?? 0) - view.wins[p]);
const inSuit = (cards, suit) => cards.filter((card) => card.suit === suit);
const rankAbove = (card, pool) => pool.filter((id) => Number(id.slice(1)) > card.rank).length;
const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));

function viewTricks(view) {
  return [...(view.history || []).map((t) => t.plays || t), ...(view.trick?.length ? [view.trick] : [])];
}
function allVisiblePlays(view) {
  return viewTricks(view).flat();
}
function randomFrom(seed) {
  let value = (seed | 0) || 0x1234abcd;
  return () => {
    value ^= value << 13; value ^= value >>> 17; value ^= value << 5;
    return (value >>> 0) / 4294967296;
  };
}
function publicSeed(view) {
  let h = 2166136261;
  const keys = [
    "p" + view.player, "n" + view.completedCount,
    ...(view.bids || []).map((x) => "b" + x),
    ...view.hand.map((c) => c.id).sort(),
    ...allVisiblePlays(view).map((p) => p.player + ":" + p.card.id)
  ];
  for (const key of keys) for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}
function shuffle(items, random) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/**
 * Only the hand of the player making the decision and publicly observed plays
 * are permitted. All inferences are necessary consequences of forced beating.
 *
 * ceiling[p][suit] means no *remaining* rank above that value can be in p's
 * hand. An unfulfilled compulsory overtaking opportunity proves this fact.
 */
export function derivePublicConstraints(view) {
  const voids = [0, 1, 2, 3].map(() => new Set());
  const ceiling = [0, 1, 2, 3].map(() => Object.fromEntries(SUITS.map((s) => [s, 14])));
  const playedPerPlayer = [0, 0, 0, 0];
  const revelations = [];
  for (const trick of viewTricks(view)) {
    const led = trick[0]?.card.suit;
    if (!led) continue;
    const prior = [];
    for (const play of trick) {
      const p = play.player, c = play.card;
      playedPerPlayer[p]++;
      if (prior.length) {
        const top = winningPlay(prior).card;
        if (c.suit !== led) {
          voids[p].add(led);
          revelations.push({ player:p, kind:"void", suit:led });
          if (top.suit === "S") {
            // Could not overtrump: no higher surviving spade in this hand.
            if (c.suit !== "S" || c.rank <= top.rank) {
              ceiling[p].S = Math.min(ceiling[p].S, top.rank);
            }
          } else if (c.suit !== "S") {
            // If void in the lead and no spade is currently winning, a spade
            // would have been mandatory. This player has no spades left.
            voids[p].add("S");
          }
        } else if (top.suit === led && c.rank < top.rank) {
          // Followed below the winning rank, so had no card above it.
          ceiling[p][led] = Math.min(ceiling[p][led], top.rank);
          revelations.push({ player:p, kind:"cannotOvertake", suit:led, above:top.rank });
        }
      }
      prior.push(play);
    }
  }
  // A confirmed void is permanent because no cards can be acquired mid-deal.
  for (const p of [0, 1, 2, 3]) {
    for (const s of voids[p]) ceiling[p][s] = 0;
  }
  return { voids, ceiling, playedPerPlayer, revelations };
}

export function sampleConsistentHands(view, requested = 12) {
  const sampleCount = clamp(Math.trunc(requested), 0, 100);
  if (!sampleCount) return [];
  const constraints = derivePublicConstraints(view);
  const known = new Set([...view.hand.map((c) => c.id), ...allVisiblePlays(view).map((play) => play.card.id)]);
  const pool = deck().filter((c) => !known.has(c.id));
  const slots = [0, 1, 2, 3].map((p) => p === view.player ? 0 : 13 - constraints.playedPerPlayer[p]);
  if (slots.reduce((a, b) => a + b, 0) !== pool.length) return [];
  const players = others(view.player);
  const options = pool.map((card) => ({
    card,
    allowed: players.filter((p) =>
      !constraints.voids[p].has(card.suit) && card.rank <= constraints.ceiling[p][card.suit])
  }));
  if (options.some((item) => !item.allowed.length)) return [];
  const random = randomFrom(publicSeed(view));
  const worlds = [];
  for (let sample = 0; sample < sampleCount; sample++) {
    // Tie-breaking randomness changes across worlds; hard constraints do not.
    const ordered = shuffle([...options], random)
      .sort((a, b) => a.allowed.length - b.allowed.length);
    const capacities = [...slots];
    const hands = [[], [], [], []];
    hands[view.player] = [...view.hand];
    let visits = 0;
    const allocate = (index) => {
      if (index === ordered.length) return true;
      if (++visits > 18000) return false;
      const { card, allowed } = ordered[index];
      const choices = shuffle(allowed.filter((p) => capacities[p] > 0), random);
      // Prefer distributing toward a full remaining capacity. No actual
      // opponent cards are consulted while choosing these assignments.
      choices.sort((a,b) => (capacities[b] + random() * .75) - (capacities[a] + random() * .75));
      for (const player of choices) {
        capacities[player]--;
        hands[player].push(card);
        if (allocate(index + 1)) return true;
        hands[player].pop();
        capacities[player]++;
      }
      return false;
    };
    if (allocate(0)) worlds.push(hands);
  }
  return worlds;
}

// Approximate conditional distributions: these samples are plausible worlds,
// not calibrated probabilities and never the actual opponent hands.
export function inferOpponentShapes(view, samples = 20) {
  const constraints = derivePublicConstraints(view);
  const worlds = sampleConsistentHands(view, samples);
  return others(view.player).map((p) => {
    const suits = Object.fromEntries(SUITS.map((s) => {
      const counts = worlds.map((hands) => inSuit(hands[p], s).length);
      return [s, {
        expected: counts.length ? counts.reduce((a,b) => a+b,0) / counts.length : null,
        voidChance: constraints.voids[p].has(s) ? 1 :
          counts.length ? counts.filter((x) => x === 0).length / counts.length : null
      }];
    }));
    return { player:p, suits, confirmedVoids:[...constraints.voids[p]], samples:worlds.length };
  });
}

function addFeature(out, id, value, reason) {
  if (value) out.push({ id, name:STRATEGY_NAME[id], weight:value, reason });
}
export function assessMoveTactics(view, card, constraints = derivePublicConstraints(view)) {
  const legal = legalCards(view.hand, view.trick);
  if (!legal.some((item) => item.id === card.id)) return { score:-Infinity, tactics:[] };
  const tactics = [];
  const leading = view.trick.length === 0;
  const suitCards = inSuit(view.hand, card.suit);
  const spades = inSuit(view.hand, "S");
  const unknown = view.knowledge.bySuit[card.suit].unseen;
  const higher = rankAbove(card, unknown);
  const ownNeed = remainingNeed(view, view.player);
  const bidsTotal = view.bids.reduce((sum,n) => sum + (n ?? 0),0);
  const dangerous = others(view.player).filter((p) => remainingNeed(view,p) === 1);
  const voidOpponents = others(view.player).filter((p) => constraints.voids[p].has(card.suit));
  const hasAce = suitCards.some((c) => c.rank === 14);
  const hasKing = suitCards.some((c) => c.rank === 13);
  const highCardRisk = voidOpponents.length ? 1 : 0;
  const urgency = ownNeed >= 13 - view.completedCount ? 1 : ownNeed > 0 ? .6 : 0;

  // 01 / 02: a medium lead forces legal overtaking without spending our ace.
  if (leading && card.suit !== "S" && hasAce && suitCards.length > 1 && highCardRisk === 0) {
    if (card.rank === 14) addFeature(tactics,"01",-(1.9 - urgency),
      "Leading the sure ace can spare rivals from compulsory honors; consider holding it.");
    else addFeature(tactics,"01",2.0 - urgency,
      "Keep the ace in reserve and make the next player answer a smaller lead.");
  }
  if (leading && card.suit !== "S" && card.rank >= 8 && card.rank <= 12 && higher >= 2) {
    addFeature(tactics,"02",1.1 + Math.min(.6,(higher-2)*.2),
      "A middle honor may oblige later players to spend multiple higher cards in one trick.");
  }
  // 03: make a guarded K/Q become senior once higher ranks have been used.
  const promotedCard = suitCards.some((c) => c.rank >= 12 && c.rank <= 13 &&
    view.knowledge.bySuit[card.suit].unseen.some((id) => Number(id.slice(1)) > c.rank));
  if (leading && card.suit !== "S" && promotedCard && card.rank < 12) {
    addFeature(tactics,"03",1.45, "A lower lead may remove the card outranking your king or queen.");
  } else if (leading && card.suit !== "S" && higher > 0 && card.rank >= 12 && !hasAce) {
    addFeature(tactics,"03",-1.0,"An unseen higher honor can capture this card; consider developing the suit first.");
  }
  // 04: choose the cheapest card satisfying must beat.
  if (!leading) {
    const top = winningPlay(view.trick).card;
    const beating = legal.filter((c) =>
      winningPlay([...view.trick, {player:view.player,card:c}]).player === view.player);
    if (beating.length > 1 && beating.some((c) => c.suit === top.suit)) {
      const cheapest = Math.min(...beating.map((c) => c.rank));
      if (beating.some((c) => c.id === card.id)) {
        addFeature(tactics,"04",card.rank === cheapest ? 1.75 : -Math.min(2, (card.rank-cheapest)*.28),
          card.rank === cheapest ? "The cheapest winning card satisfies the forced overtaking requirement." :
            "A lower legal winner would save this honor for later.");
      }
    }
  }
  // 05 / 06: pressure already-confirmed void players to spend their trumps.
  if (leading && card.suit !== "S" && voidOpponents.length) {
    const pressure = voidOpponents.some((p) => remainingNeed(view,p) === 0);
    addFeature(tactics,"05",pressure ? 1.55 : -0.5,
      "Known void opponents may be forced to trump; avoid gifting their final required trick.");
    if (voidOpponents.length >= 2) {
      addFeature(tactics,"06",1.4,
        "Two confirmed voids can create a compulsory overtrump chain in seat order.");
    }
  }
  // 07: advancing the highest remaining trump can turn a small trump into a winner.
  if (card.suit === "S" && higher > 0) {
    const holdHigher = spades.some((c) => c.rank > card.rank);
    addFeature(tactics,"07",leading && holdHigher && spades.length >= 3 ? .95 : -.7,
      leading && holdHigher ? "Draw higher outstanding trumps while retaining your top trump." :
        "This spade is not senior yet; its value may rise as higher spades disappear.");
  } else if (card.suit === "S" && higher === 0 && ownNeed > 0) {
    addFeature(tactics,"07",1.0,"This is a senior surviving trump capable of securing a needed trick.");
  }
  // 08: a long strong trump suit can draw cuts that threaten your outside honors.
  if (leading && card.suit === "S" && spades.length >= 5 && spades.some((c) => c.rank >= 12)) {
    addFeature(tactics,"08",1.65, "A long, strong trump suit can flush rival spades before outside winners.");
  }
  // 09: shedding a short suit makes future small-trump cuts possible.
  if (card.suit !== "S" && spades.length >= 2 && suitCards.length <= 2 && card.rank <= 11) {
    addFeature(tactics,"09",suitCards.length === 1 ? 1.3 : .55,
      "Shortening this suit may create a void and later cheap trumping opportunities.");
  }
  // 10: a trumped trick means the led suit's honors cannot win it.
  if (!leading && card.suit === view.trick[0].card.suit &&
      winningPlay(view.trick).card.suit === "S" && card.rank >= 11) {
    addFeature(tactics,"10",ownNeed === 0 ? 1.2 : .25,
      "The trick is already trumped; a high card of the led suit cannot beat that spade.");
  }
  // 11: choose who gains the next lead when our own contract is made.
  if (!leading && ownNeed === 0) {
    const current = winningPlay(view.trick);
    const after = winningPlay([...view.trick,{player:view.player,card}]);
    if (after.player !== view.player && remainingNeed(view,current.player) !== 1) {
      addFeature(tactics,"11",.9,"Letting someone else take the lead may control the next suit.");
    }
  }
  // 12 / 14: deny a contract-completing trick, especially with overbid pressure.
  if (!leading && dangerous.length) {
    const current = winningPlay(view.trick);
    const after = winningPlay([...view.trick,{player:view.player,card}]);
    if (dangerous.includes(current.player) && after.player === view.player) {
      addFeature(tactics,"12",ownNeed === 0 ? 4.0 : 2.0,
        "Intercept a rival's potential final required trick.");
      if (bidsTotal > 13) addFeature(tactics,"14",1.3,
        "Total calls exceed 13: at least one player must fail.");
    }
  }
  if (leading && bidsTotal > 13 && ownNeed === 0) {
    addFeature(tactics,"14",.35,"Overbid deal: protect your completed call while putting rivals under pressure.");
  }
  // 13: inference influences risk; never identifies an actual hidden hand.
  if (voidOpponents.length || constraints.revelations.some((r) => r.kind === "cannotOvertake")) {
    addFeature(tactics,"13",.25,
      "Confirmed voids and forced-card inferences constrain the remaining possible hands.");
  }
  return { score:tactics.reduce((sum,t) => sum + t.weight,0), tactics };
}

function rolloutPolicy(hand, trick, player, bids, wins) {
  const legal = legalCards(hand, trick);
  if (legal.length === 1) return legal[0];
  const need = Math.max(0, (bids[player] ?? 1) - wins[player]);
  if (!trick.length) {
    return [...legal].sort((a,b) => {
      const score = (c) => {
        const suitLength = inSuit(hand,c.suit).length;
        const top = c.rank >= 13 ? 2 : c.rank >= 10 ? 1 : 0;
        return need ? top * 2 - (c.rank === 14 && suitLength > 1 ? 1.9 : 0) +
          (c.suit === "S" ? -.35 : .6) : -c.rank * .15 + (c.suit === "S" ? -1 : .7);
      };
      return score(b)-score(a) || a.rank-b.rank;
    })[0];
  }
  const best = winningPlay(trick);
  const winners = legal.filter((card) =>
    winningPlay([...trick,{player,card}]).player === player);
  const enemyNeedsLast = best.player !== player &&
    Math.max(0,(bids[best.player] ?? 0)-wins[best.player]) === 1;
  const chooseCheap = (arr) => [...arr].sort((a,b) => a.rank-b.rank || (a.suit==="S"?1:-1))[0];
  if (winners.length && (need > 0 || enemyNeedsLast)) return chooseCheap(winners);
  const losers = legal.filter((card) =>
    winningPlay([...trick,{player,card}]).player !== player);
  return chooseCheap(losers.length ? losers : legal);
}

// A sampled continuation never chooses for an opponent with knowledge of the
// other three sampled hands. Each playout participant sees only its own hand,
// the public trick, current calls and current wins.
export function rolloutCandidate(view, card, sampleHands, depth = 2) {
  const hands = sampleHands.map((hand) => [...hand]);
  const wins = [...view.wins];
  const trick = view.trick.map((play) => ({ player:play.player, card:play.card }));
  const completed = [];
  let turn = view.player;
  const startWins = [...wins];
  const horizon = Math.min(clamp(depth,1,3), 13-view.completedCount);
  let moves = 0;
  while (completed.length < horizon && moves < 12) {
    const selected = moves === 0 ? card : rolloutPolicy(hands[turn],trick,turn,view.bids,wins);
    const valid = legalCards(hands[turn], trick);
    if (!selected || !valid.some((c) => c.id === selected.id)) return -1000;
    hands[turn].splice(hands[turn].findIndex((c) => c.id === selected.id),1);
    trick.push({ player:turn, card:selected });
    moves++;
    if (trick.length === 4) {
      const winner = winningPlay(trick).player;
      wins[winner]++;
      completed.push({ winner, plays:[...trick] });
      trick.length = 0;
      turn = winner;
    } else turn = (turn+1)%4;
  }
  const p = view.player;
  const myNeed = Math.max(0,(view.bids[p] ?? 1)-startWins[p]);
  const gained = wins[p]-startWins[p];
  const covered = Math.min(myNeed,gained);
  let value = covered * 7.7 + Math.max(0,gained-covered)*.22;
  const remaining = 13 - view.completedCount - completed.length;
  if (Math.max(0,(view.bids[p] ?? 1)-wins[p]) > remaining) value -= 15;
  const myPressure = clamp((view.bids[p] ?? 1)-wins[p],0,8);
  // Keep power for future needed tricks. Never consult the real opponent cards.
  if (myPressure) {
    for (const own of hands[p]) {
      const unseenHigher = hands.flatMap((h,index)=>index===p?[]:h)
        .filter((other)=>other.suit===own.suit && other.rank>own.rank).length;
      if (!unseenHigher) value += own.suit === "S" ? .75 : .4;
      if (own.rank===14 && own.suit==="S") value += .55;
    }
  }
  const totalBid = view.bids.reduce((sum,x)=>sum+(x??0),0);
  for (const opponent of others(p)) {
    const before = Math.max(0,(view.bids[opponent]??0)-startWins[opponent]);
    const after = Math.max(0,(view.bids[opponent]??0)-wins[opponent]);
    if (!before) continue;
    const priority = 1 + (totalBid > 13 ? .4 : 0) +
      ((view.totals?.[opponent] ?? 0) >= (view.totals?.[p] ?? 0) ? .2 : 0);
    // Giving a rival their final trick secures their contract.
    if (after === 0) value -= 3.7 * priority;
    else value -= Math.min(1,before-after)*.65;
    if (after > remaining) value += 4.4 * priority;
  }
  for (const event of completed) {
    for (const play of event.plays) {
      if (play.player !== event.winner && play.player !== p && play.card.rank >= 11) {
        // An opponent's high card did not earn that opponent a trick.
        value += .13 + (play.card.rank-10)*.12;
      }
    }
  }
  return value;
}

export function analyzeDecision(view, options = {}) {
  const legal = legalCards(view.hand,view.trick);
  if (!legal.length) throw Error("No legal cards");
  const sampleTarget = options.samples ?? (view.completedCount >= 8 ? 18 : 12);
  const worlds = sampleConsistentHands(view,sampleTarget);
  const constraints = derivePublicConstraints(view);
  const horizon = options.depth ?? (view.completedCount >= 10 ? 3 : 2);
  const choices = legal.map((card) => {
    const signals = assessMoveTactics(view,card,constraints);
    const futures = worlds.map((world) => rolloutCandidate(view,card,world,horizon));
    const forecast = futures.length ? futures.reduce((a,b)=>a+b,0)/futures.length : 0;
    const score = signals.score + forecast;
    return { card, score, forecast, tactics:signals.tactics };
  }).sort((a,b)=>b.score-a.score || a.card.rank-b.card.rank ||
      SUITS.indexOf(a.card.suit)-SUITS.indexOf(b.card.suit));
  const best = choices[0];
  const ranked = [...best.tactics].filter((t) => t.weight > 0)
    .sort((a,b) => b.weight-a.weight);
  if (worlds.length) ranked.push({
    id:"15", name:STRATEGY_NAME["15"], weight:0,
    reason:"Compared " + legal.length + " legal plays across " + worlds.length +
      " plausible hidden deals, " + horizon + " trick(s) ahead."
  });
  const reason = ranked[0]?.reason || (
    remainingNeed(view,view.player) ?
      "Prioritizing the contract while conserving scarce winners." :
      "With the call secured, this line balances denying opponents and saving future control."
  );
  return {
    card:best.card, legal, score:best.score, forecast:best.forecast,
    reason, tactics:ranked, samples:worlds.length, depth:horizon,
    alternatives:choices.slice(0,3).map((c) => ({
      card:c.card, score:c.score, tactics:c.tactics.filter((t)=>t.weight>0).slice(0,2).map((t)=>t.id)
    })),
    constraints
  };
}
