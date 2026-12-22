// Smooth card motion is visual only; the rules engine remains authoritative.
// Animate a detached copy so full UI rerenders never interrupt a moving card.
const reducedMotion = () => typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const timeFor = (speed, kind) => {
  const base = speed === 250 ? 300 : speed === 1100 ? 560 : 430;
  return kind === "collect" ? Math.round(base * 0.8) : base;
};

function center(rect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}
function floatingCopy(target) {
  const bounds = target.getBoundingClientRect();
  const ghost = target.cloneNode(true);
  ghost.removeAttribute("data-play-id");
  ghost.classList.add("flight-card");
  Object.assign(ghost.style, {
    position: "fixed", left: bounds.left + "px", top: bounds.top + "px",
    width: bounds.width + "px", height: bounds.height + "px",
    transform: "none", zIndex: "200", pointerEvents: "none"
  });
  document.body.appendChild(ghost);
  return { ghost, bounds };
}
async function runAnimation(ghost, keyframes, options) {
  try {
    if (!ghost.animate) return;
    const animation = ghost.animate(keyframes, options);
    await animation.finished.catch(() => {});
  } finally {
    ghost.remove();
  }
}

// origin is a boundingClientRect captured before the played card is removed
// from its hand. Destination is its assigned seat-facing spot on the felt.
export async function animatePlayedCard(target, origin, player, speed) {
  if (!target || !origin || reducedMotion()) return;
  const { ghost, bounds } = floatingCopy(target);
  target.style.visibility = "hidden";
  const start = center(origin), end = center(bounds);
  const dx = start.x - end.x, dy = start.y - end.y;
  const arrivalAngle = [-2, 4, 1, -4][player];
  const departureAngle = [-9, 12, -7, -12][player];
  const sizeRatio = Math.max(0.52, Math.min(1.1, origin.width / bounds.width));
  try {
    await runAnimation(ghost, [
      {
        transform: `translate(${dx}px, ${dy}px) scale(${sizeRatio}) rotate(${departureAngle}deg)`,
        opacity: 0.93, offset: 0
      },
      {
        transform: `translate(${dx * 0.34}px, ${dy * 0.34 - 13}px) scale(1.035) rotate(${arrivalAngle + 2}deg)`,
        opacity: 1, offset: 0.72
      },
      {
        transform: `translate(0px, 0px) scale(1) rotate(${arrivalAngle}deg)`,
        opacity: 1, offset: 1
      }
    ], {
      duration: timeFor(speed, "play"),
      easing: "cubic-bezier(.22,.85,.30,1)",
      fill: "forwards"
    });
  } finally {
    target.style.visibility = "";
  }
}

// Gather the four visible cards toward the winner's seat before clearing the
// trick. The stagger makes the collection readable without delaying turns.
export async function animateCollectedTrick(targets, winnerSeat, speed) {
  if (!targets.length || !winnerSeat || reducedMotion()) return;
  const destination = center(winnerSeat.getBoundingClientRect());
  const duration = timeFor(speed, "collect");
  await Promise.all(targets.map(async (target, index) => {
    if (!target) return;
    const { ghost, bounds } = floatingCopy(target);
    target.style.visibility = "hidden";
    const from = center(bounds);
    const dx = destination.x - from.x;
    const dy = destination.y - from.y;
    const angle = index % 2 ? 13 : -13;
    try {
      await runAnimation(ghost, [
        { transform: "translate(0px, 0px) scale(1)", opacity: 1, offset: 0 },
        {
          transform: `translate(${dx * .65}px, ${dy * .65 - 8}px) scale(.78) rotate(${angle * .6}deg)`,
          opacity: .94, offset: .65
        },
        {
          transform: `translate(${dx}px, ${dy}px) scale(.32) rotate(${angle}deg)`,
          opacity: 0, offset: 1
        }
      ], {
        duration, delay: index * 26,
        easing: "cubic-bezier(.35,0,.67,1)",
        fill: "forwards"
      });
    } finally {
      target.style.visibility = "";
    }
  }));
}
