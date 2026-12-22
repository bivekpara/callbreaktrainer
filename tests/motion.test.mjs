import test from "node:test";
import assert from "node:assert/strict";
import { animatePlayedCard, animateCollectedTrick } from "../src/motion.js";

const rect = (left, top, width = 58, height = 81) => ({ left, top, width, height });
function setup() {
  const calls = [];
  const appended = [];
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  globalThis.document = {
    body: { appendChild: (el) => appended.push(el) }
  };
  function target(bounds) {
    let ghost = null;
    return {
      style: {},
      getBoundingClientRect: () => bounds,
      cloneNode: () => {
        ghost = {
          style: {},
          classList: { add() {} },
          removeAttribute() {},
          remove() { ghost.removed = true; },
          animate(keyframes, options) {
            calls.push({ keyframes, options, ghost });
            return { finished: Promise.resolve() };
          }
        };
        return ghost;
      }
    };
  }
  return { calls, appended, target };
}
test("human play animates from original hand to assigned card slot", async () => {
  const { calls, appended, target } = setup();
  const dest = target(rect(250, 210));
  await animatePlayedCard(dest, rect(150, 420, 55, 82), 0, 650);
  assert.equal(calls.length, 1);
  assert.equal(appended.length, 1);
  assert.ok(calls[0].keyframes[0].transform.includes("translate(-101.5px, 210.5px)"));
  assert.ok(calls[0].keyframes[2].transform.includes("translate(0px, 0px)"));
  assert.equal(calls[0].options.duration, 430);
  assert.equal(dest.style.visibility, "");
  assert.equal(appended[0].removed, true);
});
test("bot play can start from a small face-down card", async () => {
  const { calls, target } = setup();
  await animatePlayedCard(target(rect(150, 170)), rect(360, 165, 30, 45), 1, 250);
  assert.equal(calls[0].options.duration, 300);
  assert.ok(calls[0].keyframes[0].transform.includes("scale(0.52)"));
});
test("trick collection gathers all played cards toward winner with stagger", async () => {
  const { calls, target } = setup();
  const cards = [target(rect(50, 90)), target(rect(140, 110)), target(rect(210, 80)), target(rect(130, 220))];
  const seat = target(rect(320, 190, 60, 90));
  await animateCollectedTrick(cards, seat, 650);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map((c) => c.options.delay), [0,26,52,78]);
  assert.ok(calls.every((c) => c.keyframes.at(-1).opacity === 0));
  assert.ok(cards.every((c) => c.style.visibility === ""));
});
test("reduced motion skips all visual animation", async () => {
  const { calls, target } = setup();
  globalThis.window.matchMedia = () => ({ matches: true });
  await animatePlayedCard(target(rect(100,100)), rect(300, 300), 0, 650);
  await animateCollectedTrick([target(rect(100,100))], target(rect(200,200)),650);
  assert.equal(calls.length,0);
});
