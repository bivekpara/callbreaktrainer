import test from "node:test";
import assert from "node:assert/strict";
import {
  deck, createDeal, nextDeal, placeBid, playCard, advanceTrick,
  winningPlay, legalCards, scoreFor, publicKnowledge, playedCards
} from "../src/engine.js";
import { estimateBid, makeBotView, chooseMove } from "../src/ai.js";

const c = (suit, rank) => ({ suit, rank, id: suit + rank });
const ids = (cards) => cards.map((card) => card.id).sort();
const trick = (...arr) => arr.map(([player,suit,rank]) => ({ player, card: c(suit,rank) }));

test("deck contains 52 unique cards and each deal gives four 13-card hands", () => {
  assert.equal(new Set(deck().map((x) => x.id)).size, 52);
  const state = createDeal(123);
  assert.deepEqual(state.hands.map((h) => h.length), [13,13,13,13]);
  assert.equal(new Set(state.hands.flat().map((x) => x.id)).size, 52);
  assert.deepEqual(createDeal(123).hands, state.hands);
  assert.notDeepEqual(createDeal(124).hands, state.hands);
});
test("lead may be any card", () => {
  const hand = [c("S",3),c("H",10),c("C",12)];
  assert.deepEqual(ids(legalCards(hand, [])), ids(hand));
});
test("following suit must overtake current highest led suit when possible", () => {
  const hand = [c("H",4),c("H",10),c("H",14),c("S",14)];
  assert.deepEqual(ids(legalCards(hand, trick([1,"H",9],[2,"H",11]))), ["H14"]);
  assert.deepEqual(ids(legalCards(hand, trick([1,"H",9],[2,"H",13]))), ["H14"]);
  assert.deepEqual(ids(legalCards(hand, trick([1,"H",9],[2,"H",14]))), ["H10","H14","H4"].sort());
});
test("must follow even if a spade cuts the trick; led suit no longer can win", () => {
  const hand = [c("D",3),c("D",14),c("S",14)];
  assert.deepEqual(ids(legalCards(hand, trick([1,"D",9],[2,"S",4]))), ["D14","D3"]);
});
test("out of led suit: cut with spades; overtrump when possible", () => {
  const hand = [c("S",4),c("S",12),c("C",2)];
  assert.deepEqual(ids(legalCards(hand, trick([1,"D",10]))), ["S12","S4"]);
  assert.deepEqual(ids(legalCards(hand, trick([1,"D",10],[2,"S",9]))), ["S12"]);
});
test("cannot overtrump: discard allowed under this Nepali variant", () => {
  const hand = [c("S",4),c("S",5),c("C",2)];
  const t = trick([1,"D",10],[2,"S",9]);
  assert.deepEqual(ids(legalCards(hand, t)), ids(hand));
});
test("a spade wins over any non-spade regardless of rank", () => {
  assert.equal(winningPlay(trick([0,"H",14],[1,"H",13],[2,"S",2],[3,"H",12])).player,2);
  assert.equal(winningPlay(trick([0,"S",4],[1,"S",11],[2,"S",3],[3,"S",14])).player,3);
  assert.equal(winningPlay(trick([0,"C",11],[1,"C",14],[2,"D",14],[3,"C",12])).player,1);
});
test("scoring rewards exact bids, 0.1 for extras, and penalizes misses", () => {
  assert.equal(scoreFor(4,3),-4);
  assert.equal(scoreFor(4,4),4);
  assert.equal(scoreFor(4,6),4.2);
  assert.equal(scoreFor(1,13),2.2);
});
test("public knowledge counts only seen cards and viewer's own hand", () => {
  const s = createDeal(10);
  const know = publicKnowledge(s,0);
  assert.equal(Object.values(know.bySuit).reduce((n,x)=>n+x.unknown,0),39);
  assert.equal(Object.values(know.bySuit).reduce((n,x)=>n+x.live,0),52);
  assert.equal(know.voids.flat().length,0);
  assert.equal(know.bySuit.S.unknown + s.hands[0].filter((x)=>x.suit==="S").length,13);
});
test("AI view contains no other opponents' hand and bid is legal", () => {
  const s = createDeal(2026);
  const view = makeBotView(s,2);
  assert.ok(!("hands" in view));
  assert.equal(view.hand.length,13);
  assert.ok(estimateBid(view.hand)>=1 && estimateBid(view.hand)<=8);
  assert.ok(legalCards(view.hand,[]).some((c)=>c.id===chooseMove({...view,bids:[3,3,3,3]}).id));
});
test("simulate five complete deals with legal AI moves and consistent counts", () => {
  let s = createDeal(411);
  for (let deal = 0; deal < 5; deal++) {
    for (let bid = 0; bid < 4; bid++) {
      const p = s.turn;
      s = placeBid(s,p,estimateBid(s.hands[p]));
    }
    assert.equal(s.phase,"playing");
    let moves = 0;
    while (s.phase !== "roundEnd") {
      if (s.phase === "playing") {
        const p = s.turn;
        const hand = s.hands[p];
        const choice = chooseMove(makeBotView(s,p));
        assert.ok(legalCards(hand,s.trick).some((c)=>c.id===choice.id));
        s = playCard(s,p,choice);
        moves++;
      } else if (s.phase === "trickEnd") s = advanceTrick(s);
      else assert.fail("Unexpected phase: " + s.phase);
      assert.ok(moves<=52, "Deck should finish after 52 moves");
    }
    assert.equal(s.completed.length,13);
    assert.equal(s.wins.reduce((a,b)=>a+b,0),13);
    assert.equal(moves,52);
    assert.deepEqual(s.hands.map((h)=>h.length),[0,0,0,0]);
    assert.equal(new Set(playedCards(s).map((x)=>x.card.id)).size,52);
    assert.equal(Object.values(publicKnowledge(s,0).bySuit).reduce((n,x)=>n+x.unknown,0),0);
    assert.ok(s.roundScores.every((x)=>Number.isFinite(x)));
    if (deal < 4) {
      const oldTotals = s.totals;
      s = nextDeal(s,412+deal);
      assert.deepEqual(s.totals,oldTotals);
      assert.equal(s.leader,(deal+1)%4);
    }
  }
});
test("reject bidding out of turn and a non-legal card", () => {
  const s = createDeal(44);
  assert.throws(()=>placeBid(s,1,3),/Invalid bid/);
  assert.throws(()=>placeBid(s,0,0),/Invalid bid/);
  let next = s;
  for (let i=0;i<4;i++) next=placeBid(next,next.turn,2);
  assert.throws(()=>playCard(next,(next.turn+1)%4,next.hands[1][0]),/Not this player's turn/);
});
