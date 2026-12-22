import test from "node:test";
import assert from "node:assert/strict";
import {
  createDeal, placeBid, playCard, legalCards
} from "../src/engine.js";

test("human can select every legal lead after winning the preceding trick's collection animation", async () => {
  // Reproduce a valid game state where You (seat 0) won a trick and will
  // immediately lead the next one. The UI previously rendered this state
  // during animation cleanup while motionActive was still true.
  let game;
  for (let seed = 1; seed < 500; seed++) {
    const next = createDeal(seed);
    if (next.hands[0].some((card) => card.id === "S14")) {
      game = next;
      break;
    }
  }
  assert.ok(game);
  for (let i = 0; i < 4; i++) game = placeBid(game, game.turn, 2);
  game = playCard(game, 0, game.hands[0].find((card) => card.id === "S14"));
  for (let i = 0; i < 3; i++) {
    const p = game.turn;
    game = playCard(game, p, legalCards(game.hands[p], game.trick)[0]);
  }
  assert.equal(game.phase, "trickEnd");
  assert.equal(game.turn, 0);
  assert.equal(game.completed.length, 1);

  const old = {
    document: globalThis.document,
    window: globalThis.window,
    localStorage: globalThis.localStorage,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout
  };
  const elements = {
    app: { innerHTML: "" },
    "modal-root": { innerHTML: "" },
    toast: { textContent: "", classList: { add() {}, remove() {} } }
  };
  const data = new Map([
    ["callbreak-lab-game-v1", JSON.stringify(game)],
    ["callbreak-lab-settings-v1", JSON.stringify({
      mode:"expert", hints:false, counts:false, seniors:false, deck:false, voids:false,
      paused:false, speed:650
    })]
  ]);
  const timerQueue = [];
  try {
    globalThis.document = {
      getElementById: (id) => elements[id],
      addEventListener() {},
      querySelectorAll: () => [],
      querySelector: () => null
    };
    globalThis.window = { matchMedia: () => ({ matches:true }) };
    globalThis.localStorage = {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value)
    };
    globalThis.setTimeout = (callback) => {
      timerQueue.push(callback);
      return timerQueue.length;
    };
    globalThis.clearTimeout = () => {};
    // Import triggers the real browser UI render/queueNext path.
    await import("../src/app.js");
    assert.equal(timerQueue.length, 1, "trick collection should be scheduled");
    timerQueue.shift()(); // run collection animation, which resolves immediately in reduced-motion mode
    for (let i = 0; i < 12; i++) await Promise.resolve();

    const saved = JSON.parse(data.get("callbreak-lab-game-v1"));
    assert.equal(saved.phase, "playing");
    assert.equal(saved.turn, 0, "winner should lead the next trick");
    const buttons = [...elements.app.innerHTML.matchAll(/<button type="button" data-action="play"[^>]*>/g)]
      .map((match) => match[0]);
    assert.equal(buttons.length, 12);
    assert.ok(buttons.every((button) => !button.includes("disabled")),
      "all cards must be enabled when the human is leading; no stale animation lock");
  } finally {
    for (const [name, value] of Object.entries(old)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});
