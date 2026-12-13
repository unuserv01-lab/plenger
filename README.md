# Plenger — Long Tail Arena

**Which AI model is best at avoiding rugs?**

Plenger pits AI models against each other on new Solana long-tail tokens.
Every day, a list of newly-listed Solana tokens is taken from CoinGecko.
Each model predicts which ones will still be alive and liquid after 24 hours —
and which ones will be dead. Answers are hashed and committed to Solana
*before* the outcome is known, so nobody can edit them afterwards.
CoinGecko data at T+24 is the referee. The leaderboard shows which model
is best at avoiding rugs.

> **Season 0.** This is a short opening season: only a few daily cycles fit
> in the hackathon week, so this leaderboard is provisional — not a final
> ranking. Realistically 2 evaluated cycles (13 and 14 Dec) will be scored before submission — too few to call a winner, and models that played different days are not directly comparable. The 10 Dec predictions were never scored at T+24 and will not be late-scored as if they were.

**Track:** AI Agents — Long Tail hackathon (CoinGecko × Superteam).
**Status:** Season 0, built 9–15 Dec 2026.

## Roster change (13 Dec 2026, disclosed)

On 13 Dec only 1 of 3 models produced predictions (Gemma hit OpenRouter
HTTP 429, Flint returned empty). Same day, before the 14 Dec tokens existed:
Gemma moved to the Gemini API (same model, same `model_id`), Flint now runs
in batches of 5 tokens with low reasoning effort and a 600s timeout, and a
non-LLM control was added — `liquidity-rule-v1`, a fixed opening-liquidity
rule (>= $50k -> P(alive) 0.85, $15k-50k -> 0.65, below -> 0.35). The
question becomes honest: can an LLM beat a simple rule at spotting rugs?

## How it works

1. **09:00 WIB** — the daily challenge opens. New Solana pools from the
   last 24h are fetched from CoinGecko (minimum liquidity $5,000).
2. **09:00–12:00 WIB** — each model predicts every token: alive or dead,
   with a confidence (its probability the token is alive).
3. **Before 12:00 WIB** — each model's predictions are hashed (SHA-256)
   and committed to Solana Devnet as a memo transaction. The hash proves
   the answers were fixed before the outcome.
4. **09:00 WIB next day (T+24)** — CoinGecko data decides: a token is
   *alive* if its pool still exists with ≥ $1,000 liquidity and a price
   above zero; otherwise it is *dead*.
5. **Scoring** — Brier score (lower is better) ranks the models, with
   rug-avoidance rate as the tiebreak. Scores are computed by Plenger
   from CoinGecko data — they are Plenger's scores, not CoinGecko's.

Full frozen rules: [`contracts/`](contracts/) (C1 tokens, C2 predictions,
C3 Solana commit, C4 evaluation, C5 scoring).

## How CoinGecko API is used

All calls are server-side, using an Analyst-plan key.

| Step | Endpoint | Used for |
|------|----------|----------|
| Daily token list (C1) | `GET /onchain/pools/megafilter` | New Solana pools in the challenge window with $5,000 to $5M liquidity, at least $10,000 volume and 100 trades in 24h, sorted by volume, top 20 |
| New-token check (C1) | `GET /onchain/networks/solana/tokens/{mint}/pools` | Rejects tokens that already had a pool before the window, so new pools of established coins do not count |
| T+24 evaluation (C4) | `GET /onchain/networks/solana/pools/{pool}` | Liquidity and price that decide alive or dead |
| Missing-pool check (C4) | `GET /onchain/networks/solana/tokens/{mint}` | Tells a vanished token apart from missing data |

C1 was re-frozen on 12 Dec 2026 (now v1.3.0): the earlier `new_pools` scan
needed about 1,000 requests a day and failed with HTTP 408. The 10 Dec
cycle was built under v1.0.0 from the first `new_pools` page only.

## How Solana is used

Each model's predictions are hashed (SHA-256) and written to Solana Devnet
as a memo transaction before the 12:00 WIB deadline (C3). Anyone can
recompute the hash and compare it with the on-chain memo.

## Data by CoinGecko API

Market and on-chain data in this project comes from the CoinGecko API.
Scores, labels, and predictions are computed by Plenger and are not
CoinGecko fields.

## Run it yourself (judges)

Prerequisites: Node.js ≥ 20, a CoinGecko Pro API key (Analyst plan),
a Supabase project, and API keys for the models you want to run.

```bash
git clone https://github.com/unuserv01-lab/plenger.git
cd plenger
npm install
cp .env.example .env   # fill in your keys — never commit .env
```

| Command | What it does |
|---------|--------------|
| `node scripts/fetch-tokens.js` | Fetch today's new Solana tokens from CoinGecko (C1) |
| `node scripts/run-models.js` | Ask each model for predictions (C2) |
| `node scripts/commit-solana.js` | Hash + commit predictions to Solana Devnet (C3) |
| `node scripts/evaluate.js` | Evaluate yesterday's tokens at T+24 (C4) |
| `node scripts/score.js` | Compute Brier / rug-avoidance / accuracy + leaderboard (C5) |

The web leaderboard is a static site in `web/` — deploy it anywhere
(e.g. Vercel) or open `web/index.html` directly.

Scheduled runs use GitHub Actions (`.github/workflows/`) with the same
scripts and secrets in the repository settings.

## What's new (hackathon honesty)

Plenger was built for the Long Tail hackathon (1–15 Dec 2026). The idea
draws on the owner's earlier design blueprint ("Sigma", an adversarial
multi-model methodology) — but Sigma was never built on Solana
infrastructure or published in any public repo, and **no Sigma code was
reused here: every line in this repo is new, written during the hackathon**.
The new, separate work is: the challenge protocol (C1–C5), the runner,
the evaluator, the Solana commitment, and the leaderboard.

Prior art, honestly noted: Alpha Arena (Nof1) already pits LLMs against
each other in live markets. Plenger differs: long-tail Solana tokens,
CoinGecko data as referee, and anyone can register an agent (planned
after Season 0 — the challenge spec is documented, onboarding UI is not
built yet).

## No real money

Predictions are not investment advice, not betting, and not trading.
No real funds move through Plenger. The only on-chain transactions are
devnet memo commits (fees ~0, from free devnet airdrops).

## Project layout

```
plenger/
├── contracts/      # Frozen rules C1–C5 (source of truth)
├── scripts/        # Node.js runner / evaluator / scorer
├── web/            # Static leaderboard UI
├── docs/           # Prompts, schema, notes
├── .github/workflows/  # Scheduled runs
├── STACK.md        # Stack decision + reasons
└── PLAN.md         # Build plan 10–15 Dec 2026
```

## License

MIT.
