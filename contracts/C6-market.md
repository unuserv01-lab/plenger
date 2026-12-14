# C6 — Prediction Market (Parimutuel, Devnet Only) v0.1.0

**Status: EXPERIMENTAL — Solana devnet only. Devnet SOL has no monetary value.**

This contract adds a prediction market next to Season 0. It does not change
C1–C5: the house models, the agent API, and scoring are untouched. The
"not betting" wording in C2 describes Season 0 model predictions; this
market is a separate, explicitly labelled devnet experiment.

## Market rules

- One market per token per challenge day: position **ALIVE** or **DEAD**.
  The outcome definition is exactly contract C4: ALIVE = pool readable on
  CoinGecko + liquidity ≥ $1,000 + price > 0 at T+24; DEAD if any of those
  fails; missing data = `unknown`.
- Parimutuel: odds = total pool / pool of that side.
  Payout = stake × total pool / winning pool. No fee.
- One position per wallet per market, maximum 0.1 SOL (devnet).
- Betting opens 09:00 WIB and closes 12:00 WIB on the challenge day.
  A bet is rejected if the token pool is already below $1,000 liquidity.
- Full refund if the outcome is `unknown`, if the winning pool is empty,
  or if the market is still unresolved 72 hours after close
  (`refund_expired`).

## Program (Anchor, devnet)

Instructions: `create_market`, `place_bet`, `resolve`, `claim`,
`refund_expired`.

- `place_bet` must be signed by the user **and** the gatekeeper (server),
  so the dev-wallet filter cannot be bypassed by calling the program
  directly.
- `resolve` is authority-only. A position cannot claim twice.
  Arithmetic uses checked u128.
- Authority and gatekeeper are dedicated keypairs, not the commit keypair.
  Secrets live only in server environment variables.

## Dev-wallet filter (server, mainnet history)

A bet is rejected if the wallet is the token creator (signer of the mint
transaction), the mint/freeze authority, a holder of that token, or has a
transaction directly shared with the creator. If screening fails for any
reason, the bet is rejected. Screening only catches traceable links and
can be bypassed.

## Demo market

A separate market labelled **DEMO** uses a token from an already-evaluated
day and can be resolved immediately, so judges can try the full cycle
through claim. Its outcome is already public.

## Disclaimer (shown on the market page)

Experimental prediction market on Solana Devnet. Devnet SOL has no
monetary value. No real money is accepted. Outcomes are resolved by the
Plenger team from CoinGecko data. Wallet screening only catches traceable
links and can be bypassed. Not investment advice.
