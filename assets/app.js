/* Ledger Window — read any public wallet from public RPCs.
   No keys, no server, no storage. Everything below runs in the visitor's browser.

   Ethereum : Blockscout REST (CORS open, no key)      https://eth.blockscout.com/api/v2
   Solana   : the mainnet JSON-RPC (CORS open, no key) https://api.mainnet-beta.solana.com
   Prices   : Blockscout carries them for ETH and ERC-20s; CoinGecko for SOL and known SPL mints.
*/
'use strict';

const ETH_API = 'https://eth.blockscout.com/api/v2';
/* api.mainnet-beta.solana.com answers curl but returns 403 to browser origins, so it is the
   last resort rather than the first choice. The list is tried in order and the first that
   answers is reused for the rest of the session. */
const SOL_RPCS = [
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
];
let solRpc = SOL_RPCS[0];
const CG = 'https://api.coingecko.com/api/v3';

const SPL_TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SPL_TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

/* The mints worth naming. Anything else is shown by its mint with a dash for value — honest about
   what a keyless client can and cannot resolve. */
const KNOWN_MINTS = {
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v': { symbol: 'USDC', name: 'USD Coin',   cg: 'usd-coin' },
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB': { symbol: 'USDT', name: 'Tether',     cg: 'tether' },
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN':  { symbol: 'JUP',  name: 'Jupiter',    cg: 'jupiter-exchange-solana' },
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263': { symbol: 'BONK', name: 'Bonk',       cg: 'bonk' },
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So':  { symbol: 'mSOL', name: 'Marinade SOL', cg: 'msol' },
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn': { symbol: 'JitoSOL', name: 'Jito Staked SOL', cg: 'jito-staked-sol' },
  'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3': { symbol: 'PYTH', name: 'Pyth Network', cg: 'pyth-network' },
  'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL':  { symbol: 'JTO',  name: 'Jito',       cg: 'jito-governance-token' },
  '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R': { symbol: 'RAY',  name: 'Raydium',    cg: 'raydium' },
  'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm': { symbol: 'WIF',  name: 'dogwifhat',  cg: 'dogwifcoin' },
  'So11111111111111111111111111111111111111112':  { symbol: 'wSOL', name: 'Wrapped SOL', cg: 'solana' },
};

const DUST_USD = 1;        // below this a holding is dust and is folded into the dust line
const COMP_PARTS = 4;      // four named parts, then "Everything else": five rows, two columns

const $ = (id) => document.getElementById(id);

/* ---------- formatting ---------- */
const usd = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usdShort = (n) =>
  n >= 1000 ? '$' + Math.round(n).toLocaleString('en-US') : usd(n);

function amount(n) {
  if (n === 0) return '0';
  if (n < 0.0001) return n.toExponential(2);
  if (n < 1) return n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  if (n < 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function ago(iso) {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '—';
  const mins = Math.floor((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + 'm ago';
  const h = Math.floor(mins / 60);
  if (h < 24) return h + 'h ago';
  const d = Math.floor(h / 24);
  if (d < 30) return d + 'd ago';
  return new Date(then).toISOString().slice(0, 10);
}

const short = (s, head = 6, tail = 4) => (s && s.length > head + tail + 2 ? s.slice(0, head) + '…' + s.slice(-tail) : s || '');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- chain detection ---------- */
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
function detectChain(a) {
  const s = (a || '').trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) return 'ethereum';
  if (B58.test(s)) return 'solana';
  return null;
}

async function getJSON(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function rpcOn(url, method, params) {
  const d = await getJSON(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (d.error) throw new Error(d.error.message || 'RPC error');
  return d.result;
}

async function rpc(method, params) {
  let lastErr;
  for (const url of [solRpc, ...SOL_RPCS.filter((u) => u !== solRpc)]) {
    try {
      const r = await rpcOn(url, method, params);
      solRpc = url;                       // stay on the endpoint that answered
      return r;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

/* ---------- loading / error states ---------- */
function bar(w, h) { return `<span class="ld" style="width:${w}px;height:${h}px"></span>`; }

function setLoading(addr) {
  $('total').innerHTML = bar(180, 30);
  $('total-sub').textContent = 'Reading the chain…';
  $('native-value').innerHTML = bar(96, 19);
  $('compbar').innerHTML = '';
  $('complegend').innerHTML = Array.from({ length: 4 }, () =>
    `<li><span class="swatch"></span><span class="comp-name">${bar(110, 13)}</span><span></span><span>${bar(44, 13)}</span></li>`).join('');
  $('comp-note').textContent = '';
  const rows = (n, cols) => Array.from({ length: n }, () =>
    `<tr>${Array.from({ length: cols }, (_, i) => `<td${i ? ' class="num"' : ''}>${bar(i ? 64 : 120, 13)}</td>`).join('')}</tr>`).join('');
  $('holdings-body').innerHTML = rows(5, 3);
  $('activity-body').innerHTML = rows(5, 3);
  $('dustline').hidden = true;
  $('hold-count').textContent = '';
  $('act-note').textContent = '';
  $('finding').textContent = `Reading ${short(addr, 10, 6)}…`;
  $('stamp').textContent = 'Loading';
}

function blockError(id, cols, what) {
  $(id).innerHTML = `<tr><td colspan="${cols}" class="cell-empty">Couldn’t load ${what}. <button type="button" class="linklike" data-retry="1">Retry</button></td></tr>`;
}

/* ---------- render ---------- */
function renderComposition(parts, total) {
  const bar = $('compbar'), legend = $('complegend');
  if (!parts.length || total <= 0) {
    bar.innerHTML = '';
    legend.innerHTML = '<li><span class="comp-name" style="color:var(--muted)">Nothing with a price to show.</span></li>';
    $('comp-note').textContent = '';
    return;
  }
  // percentages are computed from the same values the rows display, so the parts sum to the whole
  const shown = parts.slice(0, COMP_PARTS);
  const restVal = parts.slice(COMP_PARTS).reduce((s, p) => s + p.usd, 0);
  if (restVal > 0) shown.push({ symbol: 'Everything else', name: '', usd: restVal });

  bar.innerHTML = shown
    .map((p) => `<span style="flex:${(p.usd / total).toFixed(6)} 0 0" title="${esc(p.symbol)} ${((p.usd / total) * 100).toFixed(1)}%"></span>`)
    .join('');
  legend.innerHTML = shown
    .map((p) => `<li><span class="swatch"></span><span class="comp-name">${esc(p.symbol)}</span>
        <span class="comp-val">${usdShort(p.usd)}</span>
        <span class="compbar-pct">${((p.usd / total) * 100).toFixed(1)}%</span></li>`)
    .join('');
  $('comp-note').textContent = shown.length + (shown.length === 1 ? ' part' : ' parts');
}

function renderHoldings(rows, dust) {
  const body = $('holdings-body');
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="3" class="cell-empty">Nothing here worth ${usd(DUST_USD)} or more.</td></tr>`;
  } else {
    body.innerHTML = rows
      .slice(0, 5)
      .map((r) => `<tr>
          <td><span class="asset"><span class="asset-sym">${esc(r.symbol)}</span><span class="asset-name">${esc(r.name || '')}</span></span></td>
          <td class="num">${amount(r.amount)}</td>
          <td class="num">${r.usd === null ? '<span class="dash">—</span>' : usd(r.usd)}</td>
        </tr>`)
      .join('');
  }
  $('hold-count').textContent = rows.length > 5 ? `5 of ${rows.length}` : `${rows.length} held`;

  const line = $('dustline');
  if (dust.count > 0) {
    line.hidden = false;
    line.innerHTML = `Hiding <span class="dust-n">${dust.count.toLocaleString('en-US')}</span> `
      + `${dust.count === 1 ? 'token' : 'tokens'} with no price or under ${usd(DUST_USD)}`
      + (dust.usd > 0 ? `, worth <span class="dust-n">${usd(dust.usd)}</span> together.` : '.')
      + ' Most of these are unsolicited airdrops.';
  } else {
    line.hidden = true;
  }
}

function renderActivity(items, note) {
  const body = $('activity-body');
  if (!items.length) {
    body.innerHTML = '<tr><td colspan="3" class="cell-empty">No transactions in the window the public RPC returns.</td></tr>';
  } else {
    body.innerHTML = items
      .slice(0, 5)
      .map((t) => `<tr>
          <td><span class="stack"><span class="txid">${esc(short(t.hash, 10, 6))}</span>
            <span class="sub">${t.dir ? `<span class="dir">${esc(t.dir)}</span>` : ''}${esc(t.label || '')}${t.failed ? ' <span class="fail">failed</span>' : ''}</span></span></td>
          <td class="num">${t.value === null ? '<span class="dash">—</span>' : t.value}</td>
          <td class="num">${esc(ago(t.time))}</td>
        </tr>`)
      .join('');
  }
  $('act-note').textContent = note || '';
}

/* ---------- Ethereum ---------- */
async function loadEthereum(addr) {
  const meta = await getJSON(`${ETH_API}/addresses/${addr}`);
  const ethRate = parseFloat(meta.exchange_rate) || 0;
  const ethAmt = Number(BigInt(meta.coin_balance || '0')) / 1e18;
  const ethUsd = ethAmt * ethRate;

  $('native-label').textContent = 'ETH balance';
  $('native-value').textContent = amount(ethAmt) + ' ETH';

  const holdings = [{ symbol: 'ETH', name: 'Ether', amount: ethAmt, usd: ethUsd }];
  const dust = { count: 0, usd: 0 };

  // paint what is already known before the token list (several MB on a busy wallet) arrives
  $('total').textContent = usd(ethUsd);
  $('total-sub').textContent = 'ETH so far. Counting tokens, which can take a few seconds on a busy wallet…';

  try {
    // A wallet buried in airdrops returns several megabytes here, and the public endpoint's own
    // latency swings from 2s to 40s. Bound it: past the cut-off the page keeps the ETH figure it
    // already painted and says so, rather than sitting on "Counting tokens…" indefinitely.
    const tokens = await getJSON(`${ETH_API}/addresses/${addr}/token-balances`, {
      signal: AbortSignal.timeout(22000),
    });
    for (const t of tokens) {
      const ti = t.token || {};
      if (ti.type && ti.type !== 'ERC-20') continue;           // NFTs are not a balance
      const dec = parseInt(ti.decimals, 10);
      if (!Number.isFinite(dec)) continue;
      const amt = Number(t.value) / Math.pow(10, dec);
      const rate = parseFloat(ti.exchange_rate);
      const value = Number.isFinite(rate) ? amt * rate : null;
      if (value === null || value < DUST_USD) {
        dust.count += 1;
        dust.usd += value || 0;
      } else {
        holdings.push({ symbol: ti.symbol || short(ti.address_hash || '', 6, 4), name: ti.name || '', amount: amt, usd: value });
      }
    }
  } catch (e) {
    $('dustline').hidden = false;
    $('dustline').textContent = e.name === 'TimeoutError'
      ? 'Token balances took longer than 22 seconds to arrive, so the figures above count ETH only. Refresh to try again.'
      : 'Token balances did not load, so the figures above count ETH only. Refresh to try again.';
  }

  holdings.sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0));
  // the total is the sum of the rows as displayed, dust included, never a separately rounded figure
  const total = holdings.reduce((s, h) => s + (h.usd || 0), 0) + dust.usd;

  $('total').textContent = usd(total);
  renderComposition(holdings.filter((h) => h.usd > 0), total);
  renderHoldings(holdings, dust);

  let lastMoved = null;
  try {
    const tx = await getJSON(`${ETH_API}/addresses/${addr}/transactions`);
    const items = (tx.items || []).map((t) => {
      const out = (t.from?.hash || '').toLowerCase() === addr.toLowerCase();
      const v = Number(BigInt(t.value || '0')) / 1e18;
      return {
        hash: t.hash,
        dir: out ? 'out' : 'in',
        label: (t.method && !/^0x[0-9a-f]{8}$/i.test(t.method)) ? t.method : (v > 0 ? 'transfer' : 'contract call'),
        value: v > 0 ? `${out ? '-' : '+'}${amount(v)} ETH` : null,
        time: t.timestamp,
        failed: t.status && t.status !== 'ok',
      };
    });
    if (items.length) lastMoved = items[0].time;
    renderActivity(items, items.length > 5 ? `5 of the last ${items.length}` : '');
  } catch (e) {
    blockError('activity-body', 3, 'transactions');
  }

  return { total, holdings, dust, lastMoved, nativeLabel: 'ETH' };
}

/* ---------- Solana ----------
   What a keyless public RPC will actually serve is narrower than people expect.
   getBalance works everywhere. getTokenAccountsByOwner and getSignaturesForAddress are indexed
   calls: api.mainnet-beta refuses them with 403 to a browser origin, and publicnode answers
   "Indexed requests require a personal token" or returns an empty list. Rather than show a
   Solana wallet as if the native balance were the whole portfolio, this build says what it
   could not read. Put a keyed endpoint first in SOL_RPCS and the rest fills in by itself. */
async function loadSolana(addr) {
  const balRes = await rpc('getBalance', [addr]);
  const solAmt = (balRes?.value ?? 0) / 1e9;

  $('native-label').textContent = 'SOL balance';
  $('native-value').textContent = amount(solAmt) + ' SOL';

  let solRate = 0;
  try {
    const prices = await getJSON(`${CG}/simple/price?ids=solana&vs_currencies=usd`);
    solRate = prices.solana?.usd ?? 0;
  } catch (e) { /* the value falls back to a dash */ }

  const holdings = [{ symbol: 'SOL', name: 'Solana', amount: solAmt, usd: solRate ? solAmt * solRate : null }];
  const dust = { count: 0, usd: 0 };

  // SPL holdings, if the endpoint in use will serve an indexed call
  let splServed = false;
  try {
    const accs = await rpc('getTokenAccountsByOwner', [addr, { programId: SPL_TOKEN_PROGRAM }, { encoding: 'jsonParsed' }]);
    splServed = true;
    const mints = new Map();
    for (const a of accs?.value || []) {
      const info = a.account?.data?.parsed?.info;
      const amt = info?.tokenAmount?.uiAmount || 0;
      if (amt > 0) mints.set(info.mint, (mints.get(info.mint) || 0) + amt);
    }
    const ids = [...new Set([...mints.keys()].filter((m) => KNOWN_MINTS[m]).map((m) => KNOWN_MINTS[m].cg))];
    let prices = {};
    if (ids.length) { try { prices = await getJSON(`${CG}/simple/price?ids=${ids.join(',')}&vs_currencies=usd`); } catch (e) {} }
    for (const [mint, amt] of mints) {
      const known = KNOWN_MINTS[mint];
      const rate = known ? prices[known.cg]?.usd : undefined;
      const value = Number.isFinite(rate) ? amt * rate : null;
      if (value === null || value < DUST_USD) { dust.count += 1; dust.usd += value || 0; }
      else holdings.push({ symbol: known.symbol, name: known.name, amount: amt, usd: value });
    }
  } catch (e) { /* not served without a key; said plainly below */ }

  holdings.sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0));
  const total = holdings.reduce((s, h) => s + (h.usd || 0), 0) + dust.usd;

  $('total').textContent = total > 0 ? usd(total) : '—';
  renderComposition(holdings.filter((h) => h.usd > 0), total);
  renderHoldings(holdings, dust);

  if (!splServed) {
    const line = $('dustline');
    line.hidden = false;
    line.innerHTML = 'SPL token balances need an <span class="dust-n">indexed</span> RPC, which every keyless '
      + 'public endpoint refuses. This is the native balance only — not the whole wallet.';
  }

  // history, on the same terms
  let lastMoved = null;
  let sigs = [];
  try { sigs = (await rpc('getSignaturesForAddress', [addr, { limit: 10 }])) || []; } catch (e) { sigs = []; }

  if (!sigs.length) {
    $('activity-body').innerHTML = '<tr><td colspan="3" class="cell-empty">'
      + 'Signature history is an indexed call too, and no keyless endpoint serves it.</td></tr>';
    $('act-note').textContent = 'needs a key';
  } else {
    const items = sigs.map((x) => ({
      hash: x.signature, dir: '', label: 'transaction', value: null,
      time: x.blockTime ? new Date(x.blockTime * 1000).toISOString() : null, failed: !!x.err,
    }));
    lastMoved = items[0].time;
    renderActivity(items, items.length > 5 ? `5 of the last ${items.length}` : '');
    // the net SOL change for the three most recent, each allowed to fail on its own
    items.slice(0, 3).forEach(async (it, i) => {
      try {
        const t = await rpc('getTransaction', [it.hash, { maxSupportedTransactionVersion: 0, encoding: 'jsonParsed' }]);
        const keys = t?.transaction?.message?.accountKeys || [];
        const idx = keys.findIndex((k) => (typeof k === 'string' ? k : k.pubkey) === addr);
        if (idx >= 0 && t?.meta) {
          const d = (t.meta.postBalances[idx] - t.meta.preBalances[idx]) / 1e9;
          if (Math.abs(d) > 1e-9) {
            items[i].value = `${d > 0 ? '+' : '-'}${amount(Math.abs(d))} SOL`;
            items[i].dir = d > 0 ? 'in' : 'out';
            renderActivity(items, items.length > 5 ? `5 of the last ${items.length}` : '');
          }
        }
      } catch (e) { /* the dash stands */ }
    });
  }

  return { total, holdings, dust, lastMoved, nativeLabel: 'SOL', partial: !splServed };
}

/* ---------- the finding under the title ---------- */
function setFinding(res, chain) {
  const bits = [];
  const priced = res.holdings.filter((h) => h.usd > 0);
  if (priced.length && res.total > 0) {
    const top = priced[0];
    bits.push(`${top.symbol} is ${((top.usd / res.total) * 100).toFixed(1)}% of it`);
  }
  bits.push(`${priced.length} ${priced.length === 1 ? 'asset' : 'assets'} with a price`);
  if (res.dust.count > 0) bits.push(`${res.dust.count.toLocaleString('en-US')} filtered as dust`);
  if (res.lastMoved) bits.push(`last moved ${ago(res.lastMoved)}`);
  if (res.partial) bits.push('native balance only, see below');
  $('finding').textContent = bits.join(' · ') + '.';
  $('chain-pill').hidden = false;
  $('chain-pill').textContent = chain === 'ethereum' ? 'Ethereum mainnet' : 'Solana mainnet';
}

/* ---------- controller ---------- */
let current = null;

async function load(addrRaw) {
  const addr = (addrRaw || '').trim();
  if (addr === '') {
    $('finding').textContent = 'Paste a public Ethereum or Solana address to read what it holds.';
    $('detect').textContent = '';
    return;
  }
  const chain = detectChain(addr);
  if (!chain) {
    $('finding').textContent = 'That is not an Ethereum (0x…) or Solana address.';
    $('detect').textContent = '';
    return;
  }
  current = addr;
  $('addr').value = addr;
  $('detect').textContent = chain === 'ethereum' ? 'Reads as Ethereum.' : 'Reads as Solana.';
  const h1 = $('screen-title');
  h1.textContent = short(addr, 10, 8);
  h1.classList.add('is-address');
  h1.title = addr;
  document.title = `${short(addr, 6, 4)} — Ledger Window`;
  history.replaceState(null, '', '#' + addr);

  setLoading(addr);
  try {
    const res = chain === 'ethereum' ? await loadEthereum(addr) : await loadSolana(addr);
    setFinding(res, chain);
    $('stamp').textContent = 'Read ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  } catch (e) {
    $('total').textContent = '—';
    $('total-sub').textContent = '';
    $('finding').textContent = `Couldn’t read this address: ${e.message}. The public RPC may be rate-limiting; try again in a moment.`;
    $('stamp').textContent = 'Failed';
    blockError('holdings-body', 3, 'balances');
    blockError('activity-body', 3, 'transactions');
  }
  $('total-sub').textContent = 'Everything this address holds that carries a price, at the moment it was read.';
}

/* events */
$('lookup').addEventListener('submit', (e) => { e.preventDefault(); load($('addr').value); });
$('refresh').addEventListener('click', () => current && load(current));
$('addr').addEventListener('input', () => {
  const c = detectChain($('addr').value);
  $('detect').textContent = c ? (c === 'ethereum' ? 'Reads as Ethereum.' : 'Reads as Solana.') : '';
});
document.addEventListener('click', (e) => {
  const ex = e.target.closest('[data-addr]');
  if (ex) { load(ex.dataset.addr); return; }
  if (e.target.closest('[data-retry]') && current) load(current);
});
addEventListener('scroll', () => {
  document.querySelector('.topbar').classList.toggle('is-stuck', scrollY > 8);
}, { passive: true });

/* The page is never empty: it opens on a real wallet so the first screen shows
   the thing working. The hash is only an address when it looks like one; the
   page's own section links (#holdings, #activity) must not be read as one. */
const SAMPLE = '0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B';
const fromHash = decodeURIComponent(location.hash.slice(1));
load(detectChain(fromHash) ? fromHash : SAMPLE);
