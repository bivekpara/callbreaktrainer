import {
  SUITS, SYMBOL, RANKS, RANK_LABEL, TOTAL_DEALS, label, deck,
  createDeal, nextDeal, placeBid, playCard, advanceTrick, winningPlay,
  legalCards, legalExplanation, publicKnowledge, playedCards, seatName
} from "./engine.js";
import { estimateBid, makeBotView, moveAdvice } from "./ai.js";
import { STRATEGIES, inferOpponentShapes, derivePublicConstraints } from "./strategy.js";
import { animatePlayedCard, animateCollectedTrick } from "./motion.js";

const GAME_KEY = "callbreak-lab-game-v1";
const SETTINGS_KEY = "callbreak-lab-settings-v1";
const DEFAULT_SETTINGS = {
  mode: "guided", counts: true, seniors: true, deck: true,
  voids: true, hints: true, quizEvery: 3, speed: 650, paused: false
};
function safeLoad(key, fallback) {
  try { const item = JSON.parse(localStorage.getItem(key)); return item && typeof item === "object" ? item : fallback; }
  catch { return fallback; }
}
let game = safeLoad(GAME_KEY, null);
if (!game || !Array.isArray(game.hands) || game.hands.length !== 4 || !Array.isArray(game.completed)) game = createDeal();
let settings = { ...DEFAULT_SETTINGS, ...safeLoad(SETTINGS_KEY, {}) };
let tab = "intel", pending = null, quiz = null, seenQuizzes = new Set();
let motionActive = false, motionEpoch = 0;
let memory = { attempts: 0, correct: 0, perfect: 0, streak: 0 };
let coachCache = { key:null, decision:null };
let reviewRound = false;
let botDecisionLog = [];
let toastTimeout;
const app = document.getElementById("app");
const modalRoot = document.getElementById("modal-root");
const symbol = (s) => SYMBOL[s] || "—";
const rankName = (n) => n ? (RANK_LABEL[n] || n) : "—";
const colored = (s) => s === "H" || s === "D" ? "red" : "";
const statusNeed = (p) => Math.max(0, (game.bids[p] || 0) - game.wins[p]);
function store() {
  try { localStorage.setItem(GAME_KEY, JSON.stringify(game)); localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); }
  catch { /* Private browsing / full storage: the live game still works. */ }
}
function notify(message) {
  const el = document.getElementById("toast");
  el.textContent = message; el.classList.add("visible");
  clearTimeout(toastTimeout); toastTimeout = setTimeout(() => el.classList.remove("visible"), 2700);
}
function face(card, classes = "", attrs = "") {
  const red = colored(card.suit) ? "red-suit" : "";
  return '<div class="card-face ' + red + " " + classes + '" ' + attrs + '>' +
    '<span class="card-rank">' + rankName(card.rank) + '</span>' +
    '<span class="card-suit-small">' + symbol(card.suit) + '</span>' +
    '<span class="card-pip">' + symbol(card.suit) + '</span>' +
    '<span class="card-corner">' + rankName(card.rank) + symbol(card.suit) + '</span></div>';
}
function badgeText(player) {
  if (game.bids[player] === null) return "Waiting for call";
  if (game.phase === "roundEnd") return game.wins[player] >= game.bids[player] ? "Call made" : "Call broken";
  const need = statusNeed(player), left = 13 - game.completed.length;
  if (!need) return "Call made";
  if (need > left) return "Call mathematically broken";
  return "Needs " + need + " more";
}
function scoreboard() {
  return '<div class="panel"><div class="section-title"><h2>Scoreboard</h2><span class="kicker">Deal ' +
    (game.dealNo + 1) + " / " + TOTAL_DEALS + '</span></div><div class="scores">' +
    [0,1,2,3].map((p) => {
      const bid = game.bids[p], made = bid !== null && game.wins[p] >= bid;
      const pct = bid ? Math.min(100, 100 * game.wins[p] / bid) : 0;
      return '<div class="score ' + (p === 0 ? "is-you " : "") + (made ? "made" : "") + '">' +
        '<div class="score-header"><span class="score-name">' + seatName(p) +
        '</span><span class="score-points">' + game.totals[p].toFixed(1) + '</span></div>' +
        '<div class="score-meta"><span>Call <b>' + (bid ?? "—") + '</b> · Won <b>' + game.wins[p] +
        '</b></span><span>' + (bid === null ? "—" : statusNeed(p) === 0 ? "✓" : statusNeed(p) + " left") + '</span></div>' +
        '<div class="track"><div class="track-fill" style="width:' + pct + '%"></div></div></div>';
    }).join("") + '</div><div class="divider"></div><div class="fine">Keep an eye on the player who needs one last trick. Denying it can be worth more than an overtrick.</div></div>';
}
const modes = [
  { id: "guided", title: "Guided play", desc: "Counts, senior cards and tactical hints visible" },
  { id: "memory", title: "Memory challenge", desc: "Hide answers; test your recall every 3 tricks" },
  { id: "expert", title: "Expert table", desc: "No assistance until you choose to reveal it" }
];
function settingsPanel() {
  return '<div class="panel"><div class="section-title"><h2>Training mode</h2><span class="kicker">Practice</span></div>' +
    '<div class="modes">' + modes.map((m) =>
      '<button class="mode ' + (settings.mode === m.id ? "selected" : "") +
      '" data-action="mode" data-value="' + m.id + '" aria-pressed="' + (settings.mode === m.id) +
      '"><span>' + m.title + '</span><small>' + m.desc + '</small></button>'
    ).join("") + '</div>' +
    '<div class="divider"></div><div class="section-title"><h2>Memory performance</h2></div>' +
    '<div class="stat-pair"><span>Checkpoints</span><strong>' + memory.attempts + '</strong></div>' +
    '<div class="stat-pair"><span>Correct answers</span><strong>' + memory.correct + ' / ' + (memory.attempts * 8) + '</strong></div>' +
    '<div class="stat-pair"><span>Perfect streak</span><strong>' + memory.streak + '</strong></div>' +
    '<button class="btn small ghost" data-action="quiz-manual" style="width:100%;margin-top:10px">Test my memory now ↗</button>' +
    '</div>';
}
function seat(p, pos) {
  const count = game.hands[p].length, current = game.turn === p && (game.phase === "bidding" || game.phase === "playing");
  const cards = p === 0 ? "" : '<div class="back-fan" aria-label="' + count + ' hidden cards">' +
    Array.from({ length: Math.min(5, count) }, () => '<span class="back-card" aria-hidden="true"></span>').join("") + "</div>";
  return '<div class="seat ' + pos + (current ? " current" : "") + '" data-seat="' + p + '">' +
    '<div class="seat-title">' + seatName(p) + (current ? " • TURN" : "") + '</div>' +
    cards + '<small>' + count + ' cards · ' + (game.bids[p] ?? "—") + ' call · ' + game.wins[p] + ' tricks</small>' +
    (game.bids[p] !== null ? '<span class="seat-status">' + badgeText(p) + '</span>' : "") + '</div>';
}
function tableArea() {
  const winner = game.phase === "trickEnd" ? winningPlay(game.trick)?.player : null;
  const cards = game.trick.map(({ player, card }) =>
    face(card, "table-card pos-" + player + (winner === player ? " played-winner" : ""),
      'data-play-id="' + card.id + '" data-from-player="' + player + '"')).join("");
  const centerText = game.phase === "bidding" ? "MAKE YOUR CALL" :
    game.phase === "trickEnd" ? seatName(winner) + " wins trick " + game.completed.length :
    game.phase === "roundEnd" ? "DEAL COMPLETE" : "TRICK " + (game.completed.length + 1);
  const spots = [0, 1, 2, 3].map((p) =>
    '<div class="play-spot pos-' + p + '" aria-hidden="true"></div>').join("");
  return '<div class="felt-outer"><div class="felt"><div class="felt-mark">♠</div>' +
    seat(2, "top") + seat(3, "left") + seat(1, "right") + seat(0, "bottom") +
    '<div class="trick-field" aria-label="Cards played in front of each player">' + spots +
    '<div class="table-label">' + centerText + '</div>' + cards + '</div>' +
    '</div></div>';
}
function coachAdvice() {
  if (!settings.hints || game.phase !== "playing" || game.turn !== 0 || motionActive) return null;
  const key = game.dealNo + ":" + game.completed.length + ":" +
    game.trick.map((play) => play.player + play.card.id).join(",") + ":" +
    game.hands[0].map((card) => card.id).join(",");
  if (coachCache.key !== key) {
    coachCache = { key, decision:moveAdvice(makeBotView(game, 0)) };
  }
  return coachCache.decision;
}
function safeText(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[ch]);
}
function strategyBadges(tactics, count = 3) {
  return tactics.slice(0,count).map((t) =>
    '<span class="strategy-chip" title="' + safeText(t.reason) + '">' +
    t.id + ' · ' + safeText(t.name) + '</span>').join("");
}
function handArea() {
  const cards = game.hands[0];
  const playing = game.phase === "playing" && game.turn === 0 && !motionActive;
  const allowed = playing ? legalCards(cards, game.trick) : [];
  const legalIds = new Set(allowed.map((c) => c.id));
  const advice = playing ? coachAdvice() : null;
  const hand = cards.map((card, i) => {
    const legal = legalIds.has(card.id), suggested = advice && advice.card.id === card.id;
    const cls = "hand-card " + (legal ? "legal" : "disabled-card") + (suggested ? " suggested" : "");
    const alt = legal ? "Play " + label(card) : (playing ? legalExplanation(cards, game.trick, card) : "Wait for your turn");
    return '<button type="button" data-action="play" data-card="' + card.id + '" class="card-face ' +
      (colored(card.suit) ? "red-suit " : "") + cls +
      '" style="z-index:' + (i + 1) + '" ' + (!legal ? "disabled" : "") + ' title="' + alt + '" aria-label="' + alt + '">' +
      '<span class="card-rank">' + rankName(card.rank) + '</span><span class="card-suit-small">' + symbol(card.suit) +
      '</span><span class="card-pip">' + symbol(card.suit) + '</span><span class="card-corner">' +
      rankName(card.rank) + symbol(card.suit) + '</span></button>';
  }).join("");
  return '<div class="your-hand-wrap"><div class="hand-title"><h3>Your hand · ' + cards.length + ' cards</h3>' +
    '<span class="fine">' + (playing ? allowed.length + " legal cards" : "Opponent playing / waiting") + '</span></div>' +
    '<div class="hand">' + hand + '</div></div>' +
    (advice ? '<div class="play-hint"><div class="strategy-head"><strong>♛ Suggested: ' +
      label(advice.card) + '</strong><span class="tiny">' + advice.samples +
      ' plausible deals · ' + advice.depth + '-trick lookahead</span></div>' +
      '<p>' + safeText(advice.reason) + '</p><div class="strategy-chips">' +
      strategyBadges(advice.tactics,3) + '</div>' +
      '<div class="tiny">Scores are estimates, not guaranteed wins. AI sees your cards and public play only.</div>' +
      (advice.alternatives.length > 1 ?
        '<div class="coach-alts">Other evaluated plays: ' +
        advice.alternatives.slice(1,3).map((alt)=>label(alt.card)).join(' · ') + '</div>' : "") +
      '</div>' : "");
}
function controlRow() {
  return '<div class="game-title"><h2>The felt table</h2><div class="top-actions">' +
    '<span class="turn-pill">' + (game.phase === "roundEnd" ? "Deal finished" : game.phase === "trickEnd" ? "Trick finished" :
    game.phase === "bidding" ? "Calling" : game.turn === 0 ? "Your move" : seatName(game.turn) + " thinking") + '</span>' +
    '<button class="btn small ghost" data-action="pause">' + (settings.paused ? "▶ Resume AI" : "Ⅱ Pause AI") + '</button>' +
    (game.phase === "roundEnd" && reviewRound ?
      '<button class="btn small gold" data-action="' +
      (game.dealNo + 1 >= TOTAL_DEALS ? "restart" : "next-deal") + '">' +
      (game.dealNo + 1 >= TOTAL_DEALS ? "New match" : "Next deal →") + '</button>' : "") +
    '</div></div>';
}
function countArea(k) {
  if (!settings.counts) return '<div class="memory-prompt">Suit counters are hidden. Reconstruct all four totals mentally.</div>';
  return '<div class="count-grid">' + SUITS.map((s) => '<div class="count-box"><div class="suit-symbol ' +
    colored(s) + '">' + symbol(s) + '</div><div class="count-big">' + k.bySuit[s].unknown +
    '</div><div class="count-small">Unseen</div></div>').join("") + '</div>' +
    '<div class="fine" style="margin-top:8px">Ground / your hand / opponents</div>' +
    SUITS.map((s) => {
      const own = game.hands[0].filter((c) => c.suit === s).length, item = k.bySuit[s];
      return '<div class="stat-pair"><span>' + symbol(s) + ' ' + item.played + ' played</span><strong>' +
        own + ' yours · ' + item.unknown + ' unseen</strong></div>';
    }).join("");
}
function seniorArea(k) {
  if (!settings.seniors) return '<div class="memory-prompt">Seniority is hidden. Which live cards are highest?</div>';
  return '<div class="count-grid">' + SUITS.map((s) => '<div class="count-box"><div class="suit-symbol ' +
    colored(s) + '">' + symbol(s) + '</div><div class="count-big">' + rankName(k.bySuit[s].senior?.rank) +
    '</div><div class="count-small">Live senior</div><div class="count-small">Opp: ' +
    rankName(k.bySuit[s].opponentSenior?.rank) + '</div></div>').join("") + '</div>' +
    '<p class="fine" style="margin-top:8px">Live senior includes your cards. Opponent senior is the highest unplayed card outside your hand; no opponent identity is revealed.</p>';
}
function deckArea(k) {
  if (!settings.deck) return '<div class="memory-prompt">Exact deck tracker hidden.<br><br>' +
    '<button class="btn small" data-action="toggle" data-value="deck">Reveal deck grid</button></div>';
  return '<div class="fine" style="margin-bottom:8px">Gold = yours · dark = played · pale = unseen</div>' +
    '<div class="mini-matrix"><div></div>' + RANKS.map((rank) => '<div class="mini-cell header">' + rankName(rank) + '</div>').join("") + '</div>' +
    SUITS.map((s) => '<div class="mini-matrix"><div class="mini-cell suit ' + colored(s) + '">' + symbol(s) + '</div>' +
      RANKS.map((r) => {
        const id = s + r;
        const type = k.seen.has(id) ? "played" : k.own.has(id) ? "mine" : "unseen";
        return '<div class="mini-cell ' + type + '" title="' + rankName(r) + symbol(s) + ': ' + type + '">' +
          rankName(r) + '</div>';
      }).join("") + '</div>').join("");
}
function voidArea(k) {
  if (!settings.voids) return '<div class="fine">Void deductions hidden. Notice when someone cannot follow a suit.</div>';
  const known = [1,2,3].flatMap((p) => k.voids[p].map((s) =>
    '<div class="status-item"><b>' + seatName(p) + '</b> is void in <b>' + symbol(s) + '</b> — cannot follow again.</div>'));
  return '<div class="status-list">' + (known.length ? known.join("") :
    '<div class="fine">No confirmed voids yet. Watch for a player trumping or discarding off-suit.</div>') + '</div>';
}
function historyArea() {
  if (!game.completed.length) return '<div class="fine">Tricks will appear here as they are played.</div>';
  return '<div class="history-list">' + [...game.completed].reverse().map((t) =>
    '<div class="history-trick"><strong>#' + t.number + ' · ' + seatName(t.winner) + ' won</strong>' +
    '<div class="history-cards">' + t.plays.map((play) => '<span>' +
      seatName(play.player) + ': <b>' + label(play.card) + '</b></span>').join("") + '</div></div>'
  ).join("") + '</div>';
}
function togglesArea() {
  const options = [
    ["counts", "Unseen suit counters"], ["seniors", "Senior card tracker"],
    ["deck", "52-card memory grid"], ["voids", "Opponent void deductions"], ["hints", "Tactical suggestions"]
  ];
  return '<div class="toggle-list">' + options.map(([key, name]) =>
    '<button class="toggle" data-action="toggle" data-value="' + key +
    '" aria-pressed="' + settings[key] + '"><span>' + name +
    '</span><span class="switch ' + (settings[key] ? "on" : "") + '"></span></button>').join("") + '</div>';
}
function callBreakBoard() {
  const remaining = 13 - game.completed.length;
  return '<div class="break-board">' + [1,2,3].map((p) => {
    const bid = game.bids[p];
    const need = bid === null ? null : Math.max(0,bid-game.wins[p]);
    const state = need === null ? "Not called yet" : need === 0 ? "Call secured" :
      need > remaining ? "Call broken!" : need === 1 ? "One trick from safety" :
      need === remaining ? "Must win every remaining trick" : "Needs " + need + " tricks";
    return '<div class="break-item"><span><strong>' + seatName(p) + '</strong><small>' +
      (bid === null ? "Awaiting call" : game.wins[p] + " / " + bid + " won") +
      '</small></span><span class="break-risk ' + (need !== null && need > remaining ? "broken" : "") +
      '">' + state + '</span></div>';
  }).join("") + '</div>' +
  '<p class="fine" style="margin-top:8px">When a rival needs one trick, track which senior cards and trumps they might still hold. A break is guaranteed only when their remaining need exceeds the tricks left.</p>';
}
function usageMatrix(k) {
  if (!settings.voids) return "";
  const plays = playedCards(game);
  return '<div class="usage-matrix"><div class="usage-heading">Played</div>' +
    SUITS.map((s) => '<div class="usage-heading">' + symbol(s) + '</div>').join("") +
    [1,2,3].map((p) => '<div class="usage-name">' + seatName(p) + '</div>' +
      SUITS.map((s) => '<div class="usage-cell ' + (k.voids[p].includes(s) ? "confirmed-void" : "") +
        '" title="' + seatName(p) + " has played " + plays.filter((x) => x.player === p && x.card.suit === s).length +
        " " + symbol(s) + ' card(s)">' + plays.filter((x) => x.player === p && x.card.suit === s).length +
        (k.voids[p].includes(s) ? " ×" : "") + '</div>').join("")).join("") +
    '</div><div class="tiny">× indicates a confirmed void. These are publicly played counts, not hidden hand lengths.</div>';
}
function strategyArea() {
  if (!settings.hints) return '<div class="memory-prompt">Professional tactics and inferred shapes are hidden. Enable Tactical suggestions to inspect them.</div>';
  const view = makeBotView(game,0);
  const constraints = derivePublicConstraints(view);
  const coaching = coachAdvice();
  const shapes = inferOpponentShapes(view,20);
  const shapeTable = shapes.map((op) =>
    '<div class="shape-row"><strong>' + seatName(op.player) + '</strong><div class="shape-grid">' +
    SUITS.map((s) => {
      const info = op.suits[s], shown = info.expected === null ?
        "?" : info.expected.toFixed(1);
      const voidText = op.confirmedVoids.includes(s) ? "confirmed void" :
        info.voidChance === null ? "unknown" :
        "void ~" + Math.round(info.voidChance*100) + "%";
      return '<div><span>' + symbol(s) + ' ' + shown + '</span><small>' + voidText + '</small></div>';
    }).join("") + '</div></div>'
  ).join("");
  const exceptions = constraints.revelations.filter((r)=>r.kind==="cannotOvertake");
  return '<div class="strategy-panel"><h3>Public-information reading</h3>' +
    '<div class="fine">Estimated suit lengths across ' + (shapes[0]?.samples ?? 0) +
    ' hypothetical deals. These are rough sample estimates, not exact opponent cards or calibrated probabilities.</div>' +
    shapeTable + '<div class="divider"></div>' +
    '<h3>Forced-card deductions</h3>' +
    (exceptions.length ? exceptions.slice(-6).map((r)=>
      '<div class="status-item">' + seatName(r.player) + ' previously played under ' +
      rankName(r.above) + symbol(r.suit) +
      ' when beating was mandatory, so no higher card of that suit can remain in their hand.</div>'
    ).join("") : '<div class="fine">No additional rank ceilings inferred yet.</div>') +
    '<div class="divider"></div><h3>Current suggested tactic</h3>' +
    (coaching ? '<strong>' + label(coaching.card) + '</strong><p>' +
      safeText(coaching.reason) + '</p>' +
      coaching.tactics.map((t)=>'<div class="tactic-reason"><b>' + t.id +
        ' · ' + safeText(t.name) + '</b><div>' + safeText(t.reason) + '</div></div>').join("") :
      '<div class="fine">Your next coached decision appears when it is your turn.</div>') +
    '<div class="divider"></div><h3>15 available tactics</h3>' +
    STRATEGIES.map(([id,name]) =>
      '<div class="tactic-catalog"><span>' + id + '</span>' + safeText(name) + '</div>').join("") +
    (game.phase === "roundEnd" && botDecisionLog.length ?
      '<div class="divider"></div><h3>Opponent AI decisions · completed deal</h3>' +
      botDecisionLog.filter((d)=>d.dealNo===game.dealNo).slice(-14).map((d)=>
        '<div class="status-item">' + seatName(d.player) + ': ' + label(d.card) +
        ' · ' + safeText(d.tactics.map((t)=>t.id + " " + t.name).slice(0,2).join(", ") || "card conservation") +
        '</div>').join("") : "") + '</div>';
}
function intelPanel() {
  const k = publicKnowledge(game, 0);
  return '<div class="panel"><div class="section-title"><h2>Memory console</h2><span class="kicker">Optional</span></div>' +
    '<div class="tabs">' + [["intel","Intel"],["strategy","Strategy"],["deck","52 cards"],["history","History"]].map(([id,text]) =>
      '<button class="tab ' + (tab === id ? "selected" : "") + '" data-action="tab" data-value="' + id +
      '">' + text + '</button>').join("") + '</div>' +
    (tab === "intel" ? '<div class="intel-columns"><section><h3>Opponents’ remaining cards</h3>' +
      countArea(k) + '<div class="divider"></div><h3>Highest remaining cards</h3>' + seniorArea(k) +
      '</section><section><div class="divider"></div><h3>Known voids</h3>' + voidArea(k) +
      '<div class="divider"></div><h3>Who played which suit?</h3>' + usageMatrix(k) +
      '<div class="divider"></div><h3>Call-break targets</h3>' + callBreakBoard() +
      '</section></div>' : tab === "strategy" ? strategyArea() : tab === "deck" ? deckArea(k) : historyArea()) +
    '<div class="divider"></div><h3>Reveal controls</h3>' + togglesArea() + '</div>';
}
function modalMarkup() {
  if (quiz) return quizMarkup();
  if (game.phase === "bidding" && game.turn === 0) {
    return '<div class="modal-layer" role="dialog" aria-modal="true" aria-labelledby="bid-heading"><div class="modal">' +
      '<span class="kicker">Deal ' + (game.dealNo + 1) + ' / ' + TOTAL_DEALS +
      '</span><h2 id="bid-heading">Make your call.</h2><p>Predict how many tricks you can secure. You may call 1–8. Missing your call costs its entire value; each extra trick scores 0.1.</p>' +
      '<div class="bid-preview">' + game.hands[0].map((card) => face(card, "bid-preview-card")).join("") + '</div>' +
      '<div class="bid-options">' + Array.from({ length: 8 }, (_, i) => '<button class="bid-option" data-action="bid" data-value="' +
        (i + 1) + '">' + (i + 1) + '</button>').join("") + '</div>' +
      '<div class="fine">You can examine your 13 cards behind this dialog before bidding. The player to the right of the dealer leads; for your first deal, you lead.</div></div></div>';
  }
  if (game.phase === "roundEnd" && !reviewRound) {
    const finished = game.dealNo + 1 >= TOTAL_DEALS;
    const sorted = [0,1,2,3].sort((a,b) => game.totals[b] - game.totals[a]);
    return '<div class="modal-layer" role="dialog" aria-modal="true"><div class="modal">' +
      '<span class="kicker">' + (finished ? "Match complete" : "Deal " + (game.dealNo + 1) + " complete") +
      '</span><h2>' + (finished ? seatName(sorted[0]) + " wins the match" : "Calls settled.") +
      '</h2><p>Making your own bid is only half the game. Compare whose calls you broke.</p>' +
      '<table class="end-scores"><thead><tr><th>Player</th><th>Call</th><th>Won</th><th>Deal</th><th>Total</th></tr></thead><tbody>' +
      [0,1,2,3].map((p) => '<tr class="' + (finished && sorted[0] === p ? "winner-row" : "") + '"><td>' + seatName(p) +
        '</td><td>' + game.bids[p] + '</td><td>' + game.wins[p] + '</td><td>' +
        (game.roundScores[p] >= 0 ? "+" : "") + game.roundScores[p].toFixed(1) + '</td><td>' + game.totals[p].toFixed(1) +
        '</td></tr>').join("") + '</tbody></table>' +
      '<div class="modal-actions"><button class="btn ghost" data-action="review-round">Review AI tactics</button><button class="btn gold" data-action="' + (finished ? "restart" : "next-deal") + '">' +
      (finished ? "New 5-deal match" : "Play next deal →") + '</button></div></div></div>';
  }
  return "";
}
function quizMarkup() {
  const scored = Boolean(quiz.result);
  const inputSection = (kind) => '<div class="quiz-grid">' + SUITS.map((s) =>
    '<div class="quiz-cell"><label for="' + kind + s + '">' + symbol(s) + '</label>' +
    (kind === "count" ?
      '<input id="' + kind + s + '" name="' + kind + s + '" class="quiz-count" data-suit="' + s +
      '" type="number" min="0" max="13" required value="' + (quiz.answers?.counts?.[s] ?? "") + '" ' + (scored ? "disabled" : "") + ">" :
      '<select id="' + kind + s + '" name="' + kind + s + '" class="quiz-senior" data-suit="' + s +
      '" required ' + (scored ? "disabled" : "") + '><option value="">Choose</option>' +
      [0,...RANKS].map((r) => '<option value="' + r + '" ' +
        (String(quiz.answers?.seniors?.[s] ?? "") === String(r) ? "selected" : "") + '>' +
        rankName(r) + '</option>').join("") + "</select>") + "</div>").join("") + "</div>";
  return '<div class="modal-layer" role="dialog" aria-modal="true" aria-labelledby="quiz-title"><div class="modal">' +
    '<span class="kicker">Recall checkpoint · trick ' + game.completed.length + '</span>' +
    '<h2 id="quiz-title">What is still alive?</h2><p>Answer from memory. Every card already played—and every card in your own hand—is public to your reasoning.</p>' +
    '<form id="quiz-form"><h3>1. Cards unseen in opponents’ hands (per suit)</h3>' + inputSection("count") +
    '<h3>2. Highest live card in each suit (including your hand)</h3>' + inputSection("senior") +
    (scored ? '<div class="quiz-feedback"><strong>' + quiz.result.hits + '/8 correct</strong><div class="fine">' +
      quiz.result.details.join(" · ") + '</div></div>' : "") +
    '<div class="modal-actions">' + (scored ?
      '<button type="button" class="btn gold" data-action="quiz-continue">Continue deal →</button>' :
      '<button type="button" class="btn ghost" data-action="quiz-skip">Skip</button>' +
      '<button type="submit" class="btn gold">Check my memory</button>') + '</div></form></div></div>';
}
function render() {
  app.innerHTML = '<div class="app-shell"><header class="topbar"><div class="brand"><div class="logo">♠</div>' +
    '<div><small>Skill training / Nepal</small><h1>CALLBREAK <span class="goldtext">LAB</span></h1></div></div>' +
    '<div class="top-actions"><span class="pill">Deal <b>' + (game.dealNo + 1) + "/" + TOTAL_DEALS +
    '</b></span><span class="pill">Trick <b>' + (Math.min(game.completed.length + 1, 13)) + '/13</b></span>' +
    '<button class="btn small ghost" data-action="speed">' +
    (settings.speed === 250 ? "Fast" : settings.speed === 650 ? "Normal" : "Slow") + ' AI ⚙</button>' +
    '<button class="btn small" data-action="restart">↻ New match</button></div></header>' +
    '<main class="layout"><aside class="side-panel">' + scoreboard() + settingsPanel() + '</aside>' +
    '<section class="board-column">' + controlRow() + tableArea() + handArea() +
    '<div class="notice">Counterclockwise play · Must follow &amp; beat when possible · Spades are trump</div></section>' +
    '<aside class="right-panel">' + intelPanel() + '</aside></main>' +
    '<footer class="footer">A card-memory laboratory. Opponents never reveal their hands during play. All counters use public cards only.</footer></div>';
  modalRoot.innerHTML = modalMarkup();
  store();
  queueNext();
}
function setGame(next) { game = next; render(); }

// Capture the player's original card location before the state-driven UI
// replaces the old hand. Bots start from their face-down stack.
async function playWithMotion(player, card, sourceElement) {
  if (motionActive || game.phase !== "playing" || game.turn !== player) return;
  const origin = sourceElement?.getBoundingClientRect();
  const next = playCard(game, player, card); // Validate before starting motion.
  const epoch = motionEpoch;
  motionActive = true;
  setGame(next);
  try {
    const target = document.querySelector('.table-card[data-play-id="' + card.id + '"]');
    await animatePlayedCard(target, origin, player, settings.speed);
  } finally {
    if (epoch === motionEpoch) {
      motionActive = false;
      // The preceding state render happened while motionActive was true,
      // so the human cards were marked disabled. Render again *after*
      // unlocking; this also resumes any AI move through queueNext().
      render();
    }
  }
}

async function finishTrickWithMotion() {
  if (motionActive || game.phase !== "trickEnd") return;
  const epoch = motionEpoch;
  motionActive = true;
  const key = game.dealNo + ":" + game.completed.length;
  const checkpoint = settings.mode === "memory" &&
    game.completed.length % settings.quizEvery === 0 && !seenQuizzes.has(key);
  try {
    const cards = [...document.querySelectorAll(".trick-field .table-card")];
    const winner = winningPlay(game.trick)?.player;
    const seat = document.querySelector('.seat[data-seat="' + winner + '"]');
    await animateCollectedTrick(cards, seat, settings.speed);
    if (epoch !== motionEpoch) return;
    // Clear the cards after collection so the next trick begins with an empty felt.
    setGame(advanceTrick(game));
    if (checkpoint && game.phase === "playing") openQuiz();
  } finally {
    if (epoch === motionEpoch) {
      motionActive = false;
      // The preceding state render happened while motionActive was true,
      // so the human cards were marked disabled. Render again *after*
      // unlocking; this also resumes any AI move through queueNext().
      render();
    }
  }
}
function activateMode(id) {
  settings.mode = id;
  if (id === "guided") Object.assign(settings, { counts:true, seniors:true, deck:true, voids:true, hints:true });
  if (id === "memory") Object.assign(settings, { counts:false, seniors:false, deck:false, voids:false, hints:false });
  if (id === "expert") Object.assign(settings, { counts:false, seniors:false, deck:false, voids:false, hints:false });
  render();
}
function openQuiz(manual = false) {
  if (quiz) return;
  if (pending) { clearTimeout(pending); pending = null; }
  if (!manual) seenQuizzes.add(game.dealNo + ":" + game.completed.length);
  quiz = { result:null, manual };
  render();
}
function queueNext() {
  if (pending || quiz || settings.paused || motionActive) return;
  if (game.phase === "roundEnd") return;
  if (game.phase === "bidding" && game.turn !== 0) {
    pending = setTimeout(() => {
      pending = null;
      const bot = game.turn;
      setGame(placeBid(game, bot, estimateBid(game.hands[bot])));
    }, settings.speed);
  } else if (game.phase === "playing" && game.turn !== 0) {
    pending = setTimeout(() => {
      pending = null;
      const bot = game.turn;
      const decision = moveAdvice(makeBotView(game, bot));
      const choice = decision.card;
      botDecisionLog.push({
        player:bot, card:choice, dealNo:game.dealNo,
        tactics:decision.tactics.map((t)=>({id:t.id,name:t.name}))
      });
      const source = document.querySelector('.seat[data-seat="' + bot + '"] .back-card:last-child') ||
        document.querySelector('.seat[data-seat="' + bot + '"]');
      void playWithMotion(bot, choice, source).catch((error) => notify(error.message || "AI move failed."));
    }, settings.speed);
  } else if (game.phase === "trickEnd") {
    pending = setTimeout(() => {
      pending = null;
      void finishTrickWithMotion().catch((error) => notify(error.message || "Unable to complete trick."));
    }, Math.max(850, settings.speed));
  }
}
function resetMatch() {
  motionEpoch++;
  motionActive = false;
  if (pending) { clearTimeout(pending); pending = null; }
  quiz = null; seenQuizzes = new Set();
  memory = { attempts:0, correct:0, perfect:0, streak:0 };
  botDecisionLog = [];
  reviewRound = false;
  coachCache = { key:null, decision:null };
  settings.paused = false;
  tab = "intel";
  setGame(createDeal());
}
function submitQuiz(form) {
  if (!quiz || quiz.result) return;
  const knowledge = publicKnowledge(game, 0);
  const counts = {}, seniors = {}, details = [];
  let hits = 0;
  for (const s of SUITS) {
    counts[s] = Number(form.elements["count" + s].value);
    seniors[s] = Number(form.elements["senior" + s].value);
    const expectedCount = knowledge.bySuit[s].unknown;
    const expectedSenior = knowledge.bySuit[s].senior?.rank || 0;
    if (counts[s] === expectedCount) hits++;
    else details.push(symbol(s) + " unseen: " + expectedCount + " (you: " + counts[s] + ")");
    if (seniors[s] === expectedSenior) hits++;
    else details.push(symbol(s) + " senior: " + rankName(expectedSenior));
  }
  memory.attempts++; memory.correct += hits;
  if (hits === 8) { memory.perfect++; memory.streak++; details.push("Perfect reconstruction!"); }
  else memory.streak = 0;
  quiz.answers = { counts, seniors };
  quiz.result = { hits, details };
  render();
}
document.addEventListener("submit", (e) => {
  if (e.target.id === "quiz-form") { e.preventDefault(); submitQuiz(e.target); }
});
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action, value = el.dataset.value;
  try {
    if (action === "bid") setGame(placeBid(game, 0, Number(value)));
    if (action === "play" && !motionActive) {
      const card = game.hands[0].find((c) => c.id === el.dataset.card);
      if (card) void playWithMotion(0, card, el).catch((error) => notify(error.message || "Invalid play."));
    }
    if (action === "mode") activateMode(value);
    if (action === "toggle") { settings[value] = !settings[value]; render(); }
    if (action === "tab") { tab = value; render(); }
    if (action === "pause") { settings.paused = !settings.paused; if (settings.paused && pending) { clearTimeout(pending); pending = null; } render(); }
    if (action === "speed") { settings.speed = settings.speed === 650 ? 250 : settings.speed === 250 ? 1100 : 650; render(); }
    if (action === "review-round") { reviewRound = true; tab = "strategy"; settings.hints = true; render(); }
    if (action === "quiz-manual") openQuiz(true);
    if (action === "quiz-skip" || action === "quiz-continue") { quiz = null; render(); }
    if (action === "next-deal") {
      reviewRound = false;
      motionEpoch++;
      motionActive = false;
      if (pending) { clearTimeout(pending); pending = null; }
      seenQuizzes = new Set(); quiz = null;
      setGame(nextDeal(game));
    }
    if (action === "restart") {
      if (game.completed.length && !window.confirm("Start a new match? Current progress will be replaced.")) return;
      resetMatch();
    }
  } catch (error) { notify(error.message || "This move is not legal."); }
});
render();
