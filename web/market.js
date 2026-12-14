// Plenger prediction market UI (devnet only). Phantom signs; the server
// screens the wallet and co-signs place_bet as gatekeeper.
'use strict';
const $ = (id) => document.getElementById(id);
let wallet = null;
const sol = (lamports) => (lamports / 1e9).toFixed(4) + ' SOL';
const fmtOdds = (o) => (o === null ? '—' : o.toFixed(2) + 'x');

function setStatus(msg) { $('status').textContent = msg; }

async function api(path, body) {
  const res = await fetch(path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  } : {});
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

async function signAndSend(base64Tx) {
  const tx = solanaWeb3.Transaction.from(
    Uint8Array.from(atob(base64Tx), (c) => c.charCodeAt(0)));
  const { signature } = await window.solana.signAndSendTransaction(tx);
  return signature;
}

async function bet(day, isDemo, tokenMint, side) {
  if (!wallet) return setStatus('Connect Phantom first (devnet).');
  const input = document.getElementById(`amt-${isDemo ? 'demo' : 'live'}-${tokenMint}`);
  const amount = Number(input.value);
  try {
    setStatus('Screening wallet and preparing transaction…');
    const r = await api('/api/market/bet', {
      wallet, token_mint: tokenMint, day, side, amount_sol: amount, is_demo: isDemo,
    });
    const sig = await signAndSend(r.transaction);
    setStatus(`Bet sent: https://explorer.solana.com/tx/${sig}?cluster=devnet`);
    load();
  } catch (err) { setStatus('Bet failed: ' + err.message); }
}

async function claim(day, isDemo, tokenMint, refund) {
  if (!wallet) return setStatus('Connect Phantom first (devnet).');
  try {
    const r = await api('/api/market/claim', {
      wallet, token_mint: tokenMint, day, is_demo: isDemo, refund,
    });
    const sig = await signAndSend(r.transaction);
    setStatus(`Claim sent: https://explorer.solana.com/tx/${sig}?cluster=devnet`);
    load();
  } catch (err) { setStatus('Claim failed: ' + err.message); }
}

function render(el, data) {
  const tag = data.is_demo ? 'demo' : 'live';
  if (!data.markets.length) { el.textContent = 'No markets for this day yet.'; return; }
  el.innerHTML = data.markets.map((m) => `
    <div style="border:1px solid #8884;padding:12px;margin:8px 0">
      <strong>${data.is_demo ? 'DEMO · ' : ''}${m.symbol || m.token_mint.slice(0, 8)}</strong>
      ${m.created ? '' : '· market not created yet'}
      ${m.resolved ? `· resolved: ${m.outcome}` : ''}
      ${data.is_demo && m.public_outcome ? `· public outcome: ${m.public_outcome}` : ''}
      <br>ALIVE pool ${sol(m.pool_alive_lamports)} (odds ${fmtOdds(m.odds.alive)}) ·
      DEAD pool ${sol(m.pool_dead_lamports)} (odds ${fmtOdds(m.odds.dead)})
      ${m.position ? `<br>Your position: ${m.position.side} ${sol(m.position.amount_lamports)}${m.position.claimed ? ' (claimed)' : ''}` : ''}
      <br><label>Stake (devnet SOL, max 0.1)
        <input id="amt-${tag}-${m.token_mint}" type="number" min="0.001" max="0.1" step="0.001" value="0.01">
      </label>
      <button data-bet="alive" data-mint="${m.token_mint}">Bet ALIVE</button>
      <button data-bet="dead" data-mint="${m.token_mint}">Bet DEAD</button>
      <button data-claim="claim" data-mint="${m.token_mint}">Claim</button>
      <button data-claim="refund" data-mint="${m.token_mint}">Refund</button>
    </div>`).join('');
  el.querySelectorAll('[data-bet]').forEach((b) => b.onclick = () =>
    bet(data.day, data.is_demo, b.dataset.mint, b.dataset.bet));
  el.querySelectorAll('[data-claim]').forEach((b) => b.onclick = () =>
    claim(data.day, data.is_demo, b.dataset.mint, b.dataset.claim === 'refund'));
}

async function load() {
  const q = wallet ? `&wallet=${wallet}` : '';
  try {
    render($('markets'), await api(`/api/market/list?x=1${q}`));
    render($('demo-markets'), await api(`/api/market/list?demo=1${q}`));
  } catch (err) { setStatus('Load failed: ' + err.message); }
}

$('connect').onclick = async () => {
  if (!window.solana || !window.solana.isPhantom) {
    return setStatus('Phantom wallet not found. Install Phantom and switch it to devnet.');
  }
  const res = await window.solana.connect();
  wallet = res.publicKey.toString();
  $('wallet').textContent = wallet;
  setStatus('Connected. Make sure Phantom is set to Solana devnet.');
  load();
};

load();
