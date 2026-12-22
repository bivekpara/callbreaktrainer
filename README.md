# ♠ CallBreak Lab

A visual, four-player **Nepali Call Break simulator and memory trainer**. Designed to develop the skill of counting all four suits, identifying live senior cards, reconstructing opponent voids, and deliberately breaking opponents' calls.

**No npm dependencies, no login, no server-side code.** All gameplay runs in your browser. The three AI opponents keep their cards concealed.

## Features

- **Complete 52-card / 13-trick game:** 4 individual players, 5 deals, rotating first player, 1–8 bids, persistent score across deals, computer opponents.
- **Nepali compulsory-play rules:** must follow led suit; if possible, beat the current winning card in that suit; when void, must trump; if a trump is already winning, must overtrump when able. If unable to overtrump, you may discard any card. Spades trump all non-spades. See [Rules](#rules-and-house-rule-note).
- **Visual table:** player at bottom with 13 face-up cards, three opponents with face-down cards, centrally shown trick, winners, legal-play highlighting.
- **Guided / Memory / Expert modes:** show or hide hint recommendations, unseen suit counts, live senior ranks, opponent senior ranks, suit voids, and the full 52-card live-memory grid.
- **Memory checkpoints:** recall 4 unseen suit counts and the 4 highest surviving ranks without assistance, with per-answer correction and a perfect streak.
- **Public-information-only AI:** a bot decides using its own cards, bids, won tricks, visible plays, and observed voids. It never accesses the other bots' hands to choose its play.
- **Trick history & scorebook:** inspect each previous trick and monitor who still needs which tricks.
- **Browser persistence:** current match, settings and cards survive a refresh in localStorage.

## Run locally

From the repository root, serve the directory with any local static server:

```bash
python3 -m http.server 8000
```

Open `http://localhost:8000`. Alternatively use `npx serve .`. Do not double-click `index.html` under `file://`, since its JavaScript ES modules need HTTP.

No installation is required to play. For tests, install Node.js 22+ and run:

```bash
npm run check
npm test
```

## Deploy

The included GitHub Actions workflow publishes this static app to GitHub Pages from `main`. In the repository's **Settings → Pages**, set **Build and deployment → Source → GitHub Actions**. Merge the feature pull request into `main` to trigger deployment, or run the Pages workflow manually from Actions.

The expected page URL, after Pages is enabled and the workflow succeeds, is `https://bivekpara.github.io/callbreaktrainer/`. This is not guaranteed to exist until the workflow has deployed.

## How to train

1. Start in **Guided play**. Learn to anticipate unseen counts and senior ranks before reading them in the memory console.
2. Use **52 cards** to see ranks classified as **your cards**, **played**, or **unseen**.
3. Switch to **Memory challenge**. The trainer hides assistance and interrupts after tricks 3, 6, 9 and 12 for an 8-answer checkpoint.
4. Switch to **Expert table** for unassisted play. Toggle individual overlays only when you want to check your reasoning.
5. Watch the scoreboard: after securing your own call, try to force an opponent to fail theirs.

Counters are derived only from your own hand and cards actually played. The tracker never reveals which unseen card belongs to which opponent, even in assisted mode.

## Rules and house-rule note

Call Break varies slightly across Nepal. This trainer uses the strict commonly played **must-beat / must-cut / must-overtrump** variant:

- Each player gets 13 cards from a standard 52-card deck. Spades (♠) are always trump.
- Each player bids 1–8 tricks. The opener and subsequent action move counterclockwise (you → East → North → West on the displayed table).
- Follow the suit of the lead if possible. If an untrumped led suit is currently winning and you can beat it, you must play a higher card of that suit.
- If the led suit has already been trumped, you still must follow suit while holding it, but need not beat the led-suit card.
- Without the led suit, trump with spades if no trump is already on the trick. If a spade is already winning, you must overtrump if possible; otherwise any card may be discarded.
- The winning player leads the next trick. Tricks always play out to the end of the deal.
- Successful bid scores its face value, plus **0.1 per overtrick**. Failed bid scores negative the bid. Highest cumulative total after 5 deals wins.

Some home tables require undertrumping rather than discarding when unable to overtrump, or restrict first spade lead / change bid limits. Those variants are **not** implemented. The AI is a lightweight heuristic opponent designed for practice, not a perfect-information or tournament-strength bot.

## Implementation

- `src/engine.js`: pure immutable state transitions, legality, scoring and public card counting
- `src/ai.js`: constrained-information bot bidding, tactical card selection and hints
- `src/app.js`: responsive UI and interaction, memory checkpoints, session persistence
- `styles.css`: card table, layout, memory console, modal and mobile styles
- `tests/engine.test.mjs`: rule tests plus a five-deal automated simulation

## Professional-play AI (15 tactical behaviors)

The opponent bot and the **Strategy** training tab now use the same decision engine, in `src/strategy.js`. These are *conditional tactics*, not guaranteed tricks or modifications to the compulsory-play rules:

| # | Tactic | Behavioral model |
|---|---|---|
| 01 | Ace preservation | Avoid an unnecessary opening non-trump ace if a lower lead could force honors. |
| 02 | Honor-chain extraction | Test medium-high leads that induce successive compulsory overtakes. |
| 03 | King / Queen promotion | Lead below a guarded honor to remove remaining superior cards. |
| 04 | Cheapest compulsory beat | When multiple legal cards win, prefer the least costly unless future play justifies more. |
| 05 | Force cuts | Exploit confirmed voids to make players expend spades; avoid gifting their last required trick. |
| 06 | Overtrump trap | Look for two or more void players in the same suit and the possibility of chained cuts. |
| 07 | Trump seniority promotion | Track remaining higher spades and preserve useful intermediate trumps. |
| 08 | Controlled trump flush | With long strong spades, draw out rival trumps to protect outside winners. |
| 09 | Engineer voids | Shorten a weak suit while keeping smaller spades for later cutting. |
| 10 | Discard expensive cards | On an already-trumped trick, consider shedding a high led-suit card that cannot win. |
| 11 | Lead control | Allow a player to win an otherwise expendable trick when that leads to a better next lead. |
| 12 | Targeted call breaking | Intercept a rival's potentially contract-completing trick. |
| 13 | Opponent reconstruction | Deduce known voids and rank ceilings using the compulsory-beating history. |
| 14 | Total-bid pressure | When all calls sum to more than 13, someone must fail; prioritize that conflict. |
| 15 | Multi-trick planning | Compare legal plays over 2 or 3 trick continuations sampled from plausible hidden deals. |

### No hidden-hand cheating

`makeBotView` does **not** include other players' actual hands, the deck seed, or the full game state. The simulator's bot receives only its own cards, observed trick history, calls, trick totals, public counts and cumulative scores.

- **Confirmed** information: a player's voids and compulsory-overtaking rank ceilings, as logically entailed by the observed legal plays.
- **Estimated** information: expected remaining suit lengths from randomized assignments of unseen cards consistent with that public evidence and known hand sizes. These are small-sample approximations, not calibrated probabilities, and don't determine who really has any unknown card.
- **Planning** uses these sampled alternative deals. Each hypothetical opponent plays according to a policy that sees its own hypothetical hand and the current trick, not other hypothetical hands. The actual live AI never receives the other players' real cards.
- **Explanations** in the Strategy panel show the chosen card, applicable tactic identifiers, reason and a summary of the sampled search. AI opponent decision reasons that might imply private hand contents are held back until the deal ends.

The engine remains heuristic: not every strategy is appropriate every turn and a rollout is not a solved perfect-information game. Test coverage includes legality, strategy triggers, inferred constraints, sampled-deal consistency, deterministic search and hidden-hand isolation.
