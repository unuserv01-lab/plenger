// Plenger UI renderer. Reads only generated JSON; never invents scores or outcomes.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var MONTHS = ["Jan","Feb","Mar","Apr","Mei","Jun","Jul","Agu","Sep","Okt","Nov","Des"];
  var EXPLORER = "https://explorer.solana.com/tx/";
  var STATUS = {open:"PREDICTIONS OPEN",closed:"CLOSED · AWAITING T+24",evaluated:"EVALUATED",pending:"PENDING",skipped:"SKIPPED"};

  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];}); }
  function dateLabel(day) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || "");
    return m ? Number(m[3]) + " " + MONTHS[Number(m[2])-1] + " " + m[1] : (day || "—");
  }
  function pct(v) { return v == null ? "—" : (Number(v)*100).toFixed(1)+"%"; }
  function brier(v) { return v == null ? "—" : Number(v).toFixed(3); }
  function usd(v) { return v == null ? "—" : "$"+Number(v).toLocaleString("en-US",{maximumFractionDigits:0}); }
  function price(v) { if(v==null)return "—"; var n=Number(v); return n>=1?"$"+n.toFixed(2):n>0?"$"+n.toPrecision(3):"$0"; }
  function short(v) { return v ? String(v).slice(0,8)+"…" : "—"; }
  function poolAge(created,day) {
    if(!created||!day)return "—"; var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(day); if(!m)return "—";
    var start=Date.UTC(+m[1],+m[2]-1,+m[3],2,0,0), t=Date.parse(created), mins=Math.round((start-t)/60000);
    if(!Number.isFinite(t)||mins<0)return "—"; if(mins<60)return mins+" min"; var h=Math.floor(mins/60); return h<24?h+" h":Math.floor(h/24)+" d";
  }
  function outcomeLabel(o) { return !o?"—":o.alive===true?"ALIVE":o.alive===false?"DEAD":"UNKNOWN"; }
  function set(id,value) { var el=$(id); if(el)el.textContent=value; }

  function renderMetrics(lb, challenges) {
    var cycles=lb&&Number.isFinite(lb.cycles_evaluated)?lb.cycles_evaluated:0;
    var tokens=0, agents={}, proofs=0;
    (challenges||[]).forEach(function(c){
      tokens+=(c.tokens||[]).length;
      (c.models||[]).forEach(function(m){agents[m.model_id||m.model_display||"unknown"]=true;if(m.commitment_tx)proofs++;});
    });
    set("metric-cycles",String(cycles));set("metric-tokens",String(tokens));set("metric-agents",String(Object.keys(agents).length));set("metric-proofs",String(proofs));
    set("cycles-label",cycles+" EVALUATED CYCLE"+(cycles===1?"":"S"));
    set("season-note",cycles===0?"Opening season · no completed T+24 scoring cycles yet.":"Opening season · "+cycles+" completed T+24 scoring cycle(s); rankings remain provisional.");
  }

  function renderLeaderboard(data) {
    var body=$("leaderboard-body"), models=data&&Array.isArray(data.models)?data.models:[], cycles=data&&typeof data.cycles_evaluated==="number"?data.cycles_evaluated:0;
    if(!body)return;
    if(cycles===0||!models.length){body.innerHTML='<tr><td colspan="6" class="empty-cell">No evaluated cycles yet. Predictions remain unranked until T+24 outcomes are verified.</td></tr>';}
    else {
      body.innerHTML=models.map(function(m,i){
        return '<tr><td class="rank-cell">#'+(i+1)+'</td><td class="model-cell">'+esc(m.model_display||m.model_id)+'<span class="model-sub">'+esc(m.model_id||"")+'</span></td><td>'+esc(m.days_played==null?"—":m.days_played)+'</td><td>'+esc(m.predictions_total==null?"—":m.predictions_total)+'</td><td class="brier-cell">'+brier(m.mean_brier)+'</td><td>'+pct(m.rug_avoidance)+'</td><td>'+pct(m.accuracy)+'</td></tr>';
      }).join("");
    }
    set("updated-at",data&&data.updated_at?"UPDATED "+data.updated_at:"NO SCORE UPDATE AVAILABLE");
  }

  function renderTokenTable(c) {
    var outcomes={};(c.outcomes||[]).forEach(function(o){outcomes[o.token_mint]=o;});
    if(!(c.tokens||[]).length)return '<p class="pending-note">No tokens passed the published filters for this cycle.</p>';
    return '<div class="table-scroll"><table class="data-table"><thead><tr><th>TOKEN</th><th>MINT</th><th>OPEN LIQUIDITY</th><th>OPEN PRICE</th><th>POOL AGE</th><th>T+24 OUTCOME</th></tr></thead><tbody>'+
      c.tokens.map(function(t){var o=outcomes[t.token_mint],evaluated=c.status==="evaluated";return '<tr><td class="token-symbol">'+esc(t.symbol||t.name||"—")+'</td><td><code>'+esc(short(t.token_mint))+'</code></td><td>'+usd(t.liquidity_usd_open)+'</td><td>'+price(t.price_usd_open)+'</td><td>'+poolAge(t.pool_created_at,c.day)+'</td><td>'+(evaluated?'<span class="'+(o&&o.alive===true?'alive':o&&o.alive===false?'dead':'')+'">'+esc(outcomeLabel(o))+'</span>':'<span class="pending-note">PENDING</span>')+'</td></tr>';}).join("")+
      '</tbody></table></div>';
  }

  function renderModel(m,c) {
    var preds=m.predictions||[], score=(c.scores||[]).find(function(s){return s.model_id===m.model_id;});
    var tx=m.commitment_tx?'<a href="'+esc(EXPLORER+m.commitment_tx+'?cluster=devnet')+'" target="_blank" rel="noopener">Verify Solana proof ↗</a>':m.commitment_hash?'<code>HASH '+esc(String(m.commitment_hash).slice(0,12))+'…</code> · transaction not recorded':'No commitment recorded';
    var rows=preds.map(function(p){return '<div class="prediction-row"><div><b>'+esc(p.symbol||short(p.token_mint))+'</b>'+(p.rationale_short?'<span class="rationale">'+esc(p.rationale_short)+'</span>':'')+'</div><span>'+(p.alive?"ALIVE":"DEAD")+' · '+(p.confidence==null?"—":Number(p.confidence).toFixed(2))+'</span></div>';}).join("");
    var scoreLine=c.status==="evaluated"?(score?'Brier '+brier(score.mean_brier)+' · Rug '+pct(score.rug_avoidance)+' · Acc '+pct(score.accuracy):"Daily score unavailable"):"Awaiting T+24 evaluation";
    return '<article class="model-card"><h4>'+esc(m.model_display||m.model_id||"Unknown model")+'</h4><p class="commit">COMMIT · '+tx+'</p><div class="prediction-list">'+(rows||'<span class="pending-note">No prediction rows published.</span>')+'</div><p class="model-score">'+esc(scoreLine)+'</p></article>';
  }

  function renderChallenges(data) {
    var host=$("challenge-list"), challenges=data&&Array.isArray(data.challenges)?data.challenges:[];
    if(!host)return;
    if(!challenges.length){host.innerHTML='<div class="loading-card">No challenge records published yet.</div>';return;}
    host.innerHTML=challenges.slice().sort(function(a,b){return (a.day||"")<(b.day||"")?1:-1;}).map(function(c){
      var status=STATUS[c.status]||String(c.status||"UNKNOWN").toUpperCase();
      var pending=c.status!=="evaluated"&&c.status!=="skipped";
      var models=(c.models||[]).map(function(m){return renderModel(m,c);}).join("");
      return '<article class="challenge-card"><header class="challenge-card-head"><div class="challenge-date">CHALLENGE · '+esc(dateLabel(c.day))+'<small>DAILY SOLANA LONG-TAIL SCAN</small></div><span class="status-badge status-'+esc(c.status)+'">'+esc(status)+'</span></header>'+
        (pending?'<div class="pending-banner">This cycle has not been evaluated at T+24. Predictions and outcomes are intentionally not presented as a final result.</div>':'')+
        '<div class="challenge-inner"><h3 class="subhead">TOKEN UNIVERSE · '+(c.tokens||[]).length+' TOKENS</h3>'+renderTokenTable(c)+
        '<h3 class="subhead" style="margin-top:22px">AGENT SUBMISSIONS</h3><div class="model-grid">'+(models||'<p class="pending-note">No model submissions published for this cycle.</p>')+'</div></div></article>';
    }).join("");
  }

  Promise.all([
    fetch("data/leaderboard.json").then(function(r){if(!r.ok)throw new Error("leaderboard "+r.status);return r.json();}).catch(function(){return null;}),
    fetch("data/challenges.json").then(function(r){if(!r.ok)throw new Error("challenges "+r.status);return r.json();}).catch(function(){return null;})
  ]).then(function(results){
    var lb=results[0], cs=results[1]&&Array.isArray(results[1].challenges)?results[1].challenges:[];
    renderMetrics(lb,cs);renderLeaderboard(lb);renderChallenges(results[1]);
    if(!lb)set("updated-at","Leaderboard data unavailable — showing no score claims.");
  });
})();