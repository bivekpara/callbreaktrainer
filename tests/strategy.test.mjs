import test from "node:test";
import assert from "node:assert/strict";
import {
  createDeal, placeBid, playCard, advanceTrick, legalCards, deck, SUITS,
  publicKnowledge
} from "../src/engine.js";
import { makeBotView, chooseMove, moveAdvice, estimateBid } from "../src/ai.js";
import {
  STRATEGIES, assessMoveTactics, derivePublicConstraints, sampleConsistentHands,
  inferOpponentShapes, analyzeDecision, rolloutCandidate
} from "../src/strategy.js";

const card = (suit,rank)=>({suit,rank,id:suit+rank});
const play = (player,suit,rank)=>({player,card:card(suit,rank)});
const ids = (cards)=>cards.map((c)=>c.id).sort();
const suitPool = (cards,s)=>cards.filter((c)=>c.suit===s);
function viewFor({hand, trick=[], history=[], bids=[3,3,3,3], wins=[0,0,0,0]}) {
  const gone = new Set([...hand, ...history.flatMap((x)=>x.plays.map((p)=>p.card)), ...trick.map((p)=>p.card)].map((c)=>c.id));
  const knowledge = {
    bySuit:Object.fromEntries(SUITS.map((s)=>[s, {
      unseen:deck().filter((c)=>c.suit===s&&!gone.has(c.id)).map((c)=>c.id)
    }])),
    voids:[[],[],[],[]]
  };
  return {
    player:0,hand,trick,history,bids,wins,totals:[0,0,0,0],
    completedCount:history.length,knowledge
  };
}
function tactics(v,cardToPlay) {
  return assessMoveTactics(v,cardToPlay).tactics.map((t)=>t.id);
}

test("all 15 training strategy identifiers are registered",()=>{
  assert.deepEqual(STRATEGIES.map((item)=>item[0]),
    Array.from({length:15},(_,i)=>String(i+1).padStart(2,"0")));
});
test("ace preservation and honor-chain extraction are observable strategic cues",()=>{
  const v=viewFor({hand:[card("H",14),card("H",10),card("H",4)]});
  assert.ok(tactics(v,card("H",10)).includes("01"));
  assert.ok(tactics(v,card("H",10)).includes("02"));
  const ace=assessMoveTactics(v,card("H",14));
  assert.ok(ace.tactics.some((t)=>t.id==="01"&&t.weight<0));
});
test("K/Q promotion is considered when the higher honor is still unseen",()=>{
  const v=viewFor({hand:[card("C",13),card("C",11),card("C",5)]});
  assert.ok(tactics(v,card("C",5)).includes("03"));
});
test("minimum legal winner is preferred to burning the ace",()=>{
  const v=viewFor({hand:[card("H",14),card("H",12),card("H",10)],
    trick:[play(3,"H",9)]});
  assert.deepEqual(ids(legalCards(v.hand,v.trick)),["H10","H12","H14"]);
  const cheap=assessMoveTactics(v,card("H",10));
  const expensive=assessMoveTactics(v,card("H",14));
  assert.ok(cheap.tactics.some((t)=>t.id==="04"&&t.weight>0));
  assert.ok(expensive.tactics.some((t)=>t.id==="04"&&t.weight<0));
});
test("known voids enable forced cuts and overtrump-chain tactics",()=>{
  const hist=[{plays:[play(0,"H",9),play(1,"S",3),play(2,"S",8),play(3,"H",10)]}];
  const v=viewFor({hand:[card("H",5),card("H",14),card("S",14)],history:hist,
    bids:[2,2,3,3],wins:[2,2,1,1]});
  const inferred=derivePublicConstraints(v);
  assert.ok(inferred.voids[1].has("H"));
  assert.ok(inferred.voids[2].has("H"));
  assert.ok(tactics(v,card("H",5)).includes("05"));
  assert.ok(tactics(v,card("H",5)).includes("06"));
});
test("senior trump promotion and long-spade flushing are distinct behaviors",()=>{
  const v=viewFor({hand:[card("S",14),card("S",13),card("S",9),card("S",7),card("S",3),card("H",7)]});
  assert.ok(tactics(v,card("S",3)).includes("07"));
  assert.ok(tactics(v,card("S",3)).includes("08"));
});
test("shortening suit, discarding on cut trick, and lead control are modeled",()=>{
  const short=viewFor({hand:[card("D",2),card("S",9),card("S",3)]});
  assert.ok(tactics(short,card("D",2)).includes("09"));
  const cut=viewFor({hand:[card("H",13),card("H",11),card("C",2)],
    trick:[play(2,"H",8),play(3,"S",4)],wins:[3,1,1,1]});
  assert.ok(tactics(cut,card("H",13)).includes("10"));
  const control=viewFor({hand:[card("H",3),card("C",2)],
    trick:[play(2,"H",10)],bids:[2,3,3,3],wins:[2,1,1,1]});
  assert.ok(tactics(control,card("H",3)).includes("11"));
});
test("interception and total-bid pressure explicitly seek to break a rival's call",()=>{
  const v=viewFor({hand:[card("H",12),card("H",14)],
    trick:[play(2,"H",10)],bids:[2,4,4,4],wins:[2,1,3,0]});
  assert.ok(tactics(v,card("H",12)).includes("12"));
  assert.ok(tactics(v,card("H",12)).includes("14"));
});
test("forced underbeat deductively excludes higher unseen cards",()=>{
  const history=[{plays:[
    play(0,"H",10),play(1,"H",7),play(2,"H",13),play(3,"H",14)
  ]}];
  const v=viewFor({hand:[card("H",4)],history});
  const constraints=derivePublicConstraints(v);
  assert.equal(constraints.ceiling[1].H,10);
  assert.ok(tactics(v,card("H",4)).includes("13"));
});
test("actual hidden hands are never placed inside the AI view",()=>{
  const original=createDeal(14536);
  let state=original;
  for(let i=0;i<4;i++)state=placeBid(state,state.turn,estimateBid(state.hands[state.turn]));
  const view=makeBotView(state,1);
  assert.ok(!("hands" in view));
  assert.ok(!("seed" in view));
  assert.equal(view.hand.length,13);
  assert.deepEqual(view.history,[]);
  assert.deepEqual(Object.keys(view).sort(),[
    "bids","completedCount","hand","history","knowledge","player","totals","trick","wins"
  ].sort());
  const shuffled=structuredClone(state);
  [shuffled.hands[0],shuffled.hands[2]]=[shuffled.hands[2],shuffled.hands[0]];
  const v2=makeBotView(shuffled,1);
  assert.deepEqual(v2,view);
  assert.equal(chooseMove(view,{samples:4,depth:2}).id,
    chooseMove(v2,{samples:4,depth:2}).id);
});
test("sampled worlds are consistent with public cards, hand sizes and confirmed voids",()=>{
  let state=createDeal(4305);
  for(let i=0;i<4;i++)state=placeBid(state,state.turn,2);
  for(let turn=0;turn<18;turn++) {
    const player=state.turn;
    const cardToPlay=legalCards(state.hands[player],state.trick)[0];
    state=playCard(state,player,cardToPlay);
    if(state.phase==="trickEnd")state=advanceTrick(state);
  }
  const view=makeBotView(state,0);
  const worlds=sampleConsistentHands(view,8);
  assert.ok(worlds.length>=1,"at least one public-consistent world");
  const constraints=derivePublicConstraints(view);
  const visible=new Set([...view.hand.map((c)=>c.id),...view.history.flatMap((t)=>t.plays.map((p)=>p.card.id)),
    ...view.trick.map((p)=>p.card.id)]);
  for(const hands of worlds) {
    assert.deepEqual(ids(hands[0]),ids(view.hand));
    assert.equal(hands.flat().length,52 - view.history.flatMap((t)=>t.plays).length - view.trick.length);
    assert.equal(new Set(hands.flat().map((c)=>c.id)).size,hands.flat().length);
    for(let p=1;p<=3;p++){
      assert.equal(hands[p].length,13-constraints.playedPerPlayer[p]);
      for(const c of hands[p]){
        assert.ok(!constraints.voids[p].has(c.suit));
        assert.ok(c.rank<=constraints.ceiling[p][c.suit]);
      }
    }
  }
  const shapes=inferOpponentShapes(view,8);
  assert.equal(shapes.length,3);
  assert.ok(shapes.every((op)=>op.suits.S.expected===null||op.suits.S.expected>=0));
});
test("multi-trick planning returns legal ranked alternatives, deterministic output, and tactic 15",()=>{
  let state=createDeal(212121);
  for(let i=0;i<4;i++)state=placeBid(state,state.turn,3);
  const view=makeBotView(state,0);
  const a=analyzeDecision(view,{samples:5,depth:2});
  const b=analyzeDecision(view,{samples:5,depth:2});
  assert.ok(legalCards(view.hand,view.trick).some((c)=>c.id===a.card.id));
  assert.equal(a.card.id,b.card.id);
  assert.ok(a.samples>0);
  assert.ok(a.tactics.some((t)=>t.id==="15"));
  assert.ok(a.alternatives.every((o)=>Number.isFinite(o.score)));
  const advice=moveAdvice(view,{samples:5,depth:2});
  assert.ok(typeof advice.reason==="string"&&advice.reason.length>15);
});
test("sampled multi-trick rollout never changes actual game state",()=>{
  let state=createDeal(910);
  for(let i=0;i<4;i++)state=placeBid(state,state.turn,2);
  const view=makeBotView(state,state.turn);
  const snapshot=JSON.stringify(state);
  const sample=sampleConsistentHands(view,1)[0];
  const cardToPlay=legalCards(view.hand,view.trick)[0];
  assert.ok(Number.isFinite(rolloutCandidate(view,cardToPlay,sample,2)));
  assert.equal(JSON.stringify(state),snapshot);
});

test("inferred constraints never exclude real surviving hands in legal games",()=>{
  for(const seed of [1,7,31,203,905,2026]){
    let game=createDeal(seed);
    for(let p=0;p<4;p++)game=placeBid(game,game.turn,3);
    for(let move=0;move<48;move++){
      const actor=game.turn;
      const cardToPlay=legalCards(game.hands[actor],game.trick)[0];
      game=playCard(game,actor,cardToPlay);
      if(game.phase==="trickEnd")game=advanceTrick(game);
      if(![7,19,31,43].includes(move))continue;
      for(let viewer=0;viewer<4;viewer++){
        const view=makeBotView(game,viewer);
        const known=derivePublicConstraints(view);
        for(let p=0;p<4;p++){
          if(p===viewer)continue;
          for(const card of game.hands[p]){
            assert.ok(!known.voids[p].has(card.suit),
              "seed="+seed+" viewer="+viewer+" wrongly marked "+p+" void in "+card.suit);
            assert.ok(card.rank<=known.ceiling[p][card.suit],
              "seed="+seed+" viewer="+viewer+" wrongly excluded "+card.id+" from "+p);
          }
        }
      }
    }
  }
});
test("conditional ace preservation leads a smaller card when not forced to secure a trick",()=>{
  const view=viewFor({hand:[card("H",14),card("H",10),card("H",4)],bids:[1,3,3,3],wins:[1,0,0,0]});
  const result=analyzeDecision(view,{samples:0,depth:2});
  assert.notEqual(result.card.id,"H14");
  assert.ok(result.tactics.some((t)=>t.id==="01"||t.id==="02"));
});
