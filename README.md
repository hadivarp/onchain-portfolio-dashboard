# Ledger Window

Paste an Ethereum or Solana address and read what it holds — balances, holdings and recent
activity — straight from public RPCs. No keys, no login, no server, no build step.

**Live: https://hadivarp.github.io/onchain-portfolio-dashboard/**

![The dashboard reading a real Ethereum wallet: portfolio value, what it is made of, holdings and recent activity](docs/screenshot.png)

## What it does

- **Detects the chain from the address.** `0x…` reads as Ethereum, base58 as Solana.
- **Filters the dust.** A busy Ethereum wallet carries thousands of unsolicited airdrops. The
  example wallet holds 3,982 tokens and only 18 are worth a dollar or more, so the table shows
  the 18 and tells you plainly how many it hid and what they were worth together.
- **Totals that reconcile.** The portfolio value is the sum of the rows as displayed, dust
  included; the composition percentages are computed from those same figures, so the parts add
  up to the whole.
- **Honest states.** A real zero prints as a zero, a missing price as a grey dash, a failed
  block says what failed and offers a retry, and loading shows flat bars at the size of the
  value they replace, so nothing shifts when the data lands.

## Where the data comes from

| | Source | Key needed |
|---|---|---|
| Ethereum balances, tokens, transactions | [Blockscout](https://eth.blockscout.com/api-docs) REST v2 | no |
| Solana native balance | `solana-rpc.publicnode.com`, falling back to `api.mainnet-beta.solana.com` | no |
| Prices | Blockscout for ETH and ERC-20s, CoinGecko for SOL | no |

## What it cannot do, and why

Solana shows the **native balance only**. SPL token balances and signature history are *indexed*
RPC calls: `api.mainnet-beta.solana.com` answers a browser origin with `403`, and publicnode
replies `Indexed requests require a personal token`. Rather than present a native balance as if
it were the whole wallet, the page says what it could not read.

Put a keyed endpoint first in `SOL_RPCS` in `assets/app.js` and the holdings and history fill in
by themselves — the code for both is already there.

## Run it locally

```bash
python3 -m http.server 8000     # any static server; there is no build
open http://localhost:8000
```

Three files do the work: `index.html`, `assets/style.css`, `assets/app.js`.

## Safety

This page is read-only. It never asks for a private key, a seed phrase or a signature, and it
could not use one if you gave it: it only makes public `GET`/`POST` queries for public data and
stores nothing. The address you type goes to the public RPCs named above and nowhere else.

MIT licensed.
