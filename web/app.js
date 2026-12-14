// Plenger — Long Tail Arena: render status season, kontestan, live board,
// leaderboard, dan proof of prediction. Vanilla JS, tanpa dependensi.
// Data berasal dari data/leaderboard.json (ditulis score.js) dan
// data/challenges.json (ditulis build-web-data.js).
// Semua angka/nama/token berasal dari data — tidak ada angka ilustratif.
// Siklus yang belum terevaluasi SELALU tampil sebagai "pending" — tidak
// pernah sebagai terevaluasi.

(function () {
  var contestantsEl = document.getElementById("contestants");
  var boardEl = document.getElementById("board");
  var podiumEl = document.getElementById("podium");
  var rankingEl = document.getElementById("ranking");
  var subtitle = document.getElementById("cycles-subtitle");
  var updatedEl = document.getElementById("updated-at");
  var proofListEl = document.getElementById("proof-list");
  var activeCycleEl = document.getElementById("active-cycle");
  var activeCycleSubEl = document.getElementById("active-cycle-sub");
  var evalNextEl = document.getElementById("eval-next");
  var countdownEl = document.getElementById("countdown");
  var countdownLabelEl = document.getElementById("countdown-label");
  var countdownSubEl = document.getElementById("countdown-sub");
  var cyclesCountEl = document.getElementById("cycles-count");
  var cycleDotsEl = document.getElementById("cycle-dots");

  var SCORED_CYCLES = 2; // siklus yang dinilai: 13 dan 14 Dec saja

  var MONTHS_ID = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var EXPLORER_TX = "https://explorer.solana.com/tx/";

  // Roster Season 0 (beku, kontrak C1–C5). Identitas + akses tiap model.
  var ROSTER = [
    { model_id: "gemini-3.8-flash", display: "Gemini 3.8 Flash", provider: "Google", via: "Gemini API", mono: "GE", hue: 217 },
    { model_id: "google/gemma-4-31b-it:free", display: "Gemma 4 31B", provider: "Google", via: "Gemini API", mono: "GM", hue: 160 },
    { model_id: "recursive/flint-v1.1:free", display: "Flint v1.1", provider: "Recursive", via: "OpenRouter (free)", mono: "FL", hue: 280 },
    { model_id: "liquidity-rule-v1", display: "Liquidity Rule (control)", provider: "Fixed rule", via: "No API — opening liquidity only", mono: "LR", hue: 45 }
  ];

  // Tonggak tersisa yang jujur: siklus 13 Dec sudah dievaluasi (1 model),
  // siklus 14 Dec dinilai 15 Dec 09:00 WIB (T+24). Hanya 2 siklus dinilai.
  var MILESTONES = [
    { at: "2026-12-15T02:00:00Z", label: "14 Dec cycle scoring (T+24)" }
  ];

  // Status challenge -> label tampil (docs/web-data.md).
  var STATUS_LABEL = {
    open: "Open — predictions running",
    closed: "Closed — awaiting evaluation",
    evaluated: "Evaluated",
    pending: "Pending evaluation",
    skipped: "Skipped (no tokens passed)"
  };

  // ---------------------------------------------------------------------------
  // Format
  // ---------------------------------------------------------------------------
  function formatDateId(isoDay) {
    if (!isoDay) return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDay);
    if (!m) return isoDay;
    return Number(m[3]) + " " + MONTHS_ID[Number(m[2]) - 1] + " " + m[1];
  }

  // "2026-12-10T02:00:00Z" -> "10 Des 09:00 WIB".
  function formatWib(isoUtc) {
    var ms = Date.parse(isoUtc);
    if (isNaN(ms)) return "";
    var d = new Date(ms + 7 * 3600000);
    var hh = String(d.getUTCHours()).padStart(2, "0");
    var mm = String(d.getUTCMinutes()).padStart(2, "0");
    return d.getUTCDate() + " " + MONTHS_ID[d.getUTCMonth()] + " " + hh + ":" + mm + " WIB";
  }

  // YYYY-MM-DD + 1 hari -> YYYY-MM-DD.
  function nextDay(isoDay) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDay || "");
    if (!m) return null;
    var d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    d.setUTCDate(d.getUTCDate() + 1);
    var y = d.getUTCFullYear();
    var mo = String(d.getUTCMonth() + 1).padStart(2, "0");
    var dd = String(d.getUTCDate()).padStart(2, "0");
    return y + "-" + mo + "-" + dd;
  }

  function formatPercent(value) {
    if (value === null || value === undefined) return "—";
    return (value * 100).toFixed(1) + "%";
  }

  function formatBrier(value) {
    if (value === null || value === undefined) return "—";
    return Number(value).toFixed(3);
  }

  function formatUsd(value) {
    if (value === null || value === undefined) return "—";
    return "$" + Number(value).toLocaleString("en-US", { maximumFractionDigits: 0 });
  }

  function formatPrice(value) {
    if (value === null || value === undefined) return "—";
    var n = Number(value);
    if (n >= 1) return "$" + n.toFixed(2);
    if (n > 0) return "$" + n.toPrecision(3);
    return "$0";
  }

  function mintShort(mint) {
    return mint ? String(mint).slice(0, 8) : "—";
  }

  // Umur pool saat challenge dibuka (09:00 WIB hari D = 02:00 UTC).
  function poolAge(poolCreatedAt, day) {
    if (!poolCreatedAt || !day) return "—";
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!m) return "—";
    var openMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 2, 0, 0);
    var createdMs = Date.parse(poolCreatedAt);
    if (isNaN(createdMs)) return "—";
    var diffMin = Math.round((openMs - createdMs) / 60000);
    if (diffMin < 0) return "—";
    if (diffMin < 60) return diffMin + " min";
    var hours = Math.floor(diffMin / 60);
    if (hours < 24) return hours + " h";
    var days = Math.floor(hours / 24);
    return days + " d";
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Pill HIDUP (hijau) / MATI (merah) untuk outcome & prediksi.
  function alivePill(alive) {
    if (alive === true) return '<span class="pill pill-alive">ALIVE</span>';
    if (alive === false) return '<span class="pill pill-dead">DEAD</span>';
    return "—";
  }

  function setSubtitle(cycles) {
    if (subtitle) {
      subtitle.textContent =
        cycles + " of 2 scored cycles evaluated so far (13 and 14 Dec; 13 Dec evaluated with 1 model, 14 Dec scored 15 Dec). Too few to call a winner — this is NOT the final ranking.";
    }
  }

  // Indikator siklus dinilai: N dari data (cycles_evaluated) dari total
  // 2 siklus dinilai (13 dan 14 Dec). Titik terisi = sudah dievaluasi.
  function renderCycleProgress(cycles) {
    if (cyclesCountEl) {
      cyclesCountEl.textContent = cycles + " of " + SCORED_CYCLES + " scored cycles evaluated (13 and 14 Dec)";
    }
    if (cycleDotsEl) {
      var dots = "";
      for (var i = 0; i < SCORED_CYCLES; i++) {
        dots += '<span class="cycle-dot' + (i < cycles ? " done" : "") + '"></span>';
      }
      cycleDotsEl.innerHTML = dots;
    }
  }

  // ---------------------------------------------------------------------------
  // Countdown ke tonggak Season 0 berikutnya (berdetak tiap detik).
  // ---------------------------------------------------------------------------
  function nextMilestone() {
    var now = Date.now();
    for (var i = 0; i < MILESTONES.length; i++) {
      if (Date.parse(MILESTONES[i].at) > now) return MILESTONES[i];
    }
    return null;
  }

  function formatCountdown(ms) {
    if (ms < 0) ms = 0;
    var totalSec = Math.floor(ms / 1000);
    var days = Math.floor(totalSec / 86400);
    var hours = Math.floor((totalSec % 86400) / 3600);
    var mins = Math.floor((totalSec % 3600) / 60);
    var secs = totalSec % 60;
    var pad = function (n) { return String(n).padStart(2, "0"); };
    var time = pad(hours) + ":" + pad(mins) + ":" + pad(secs);
    return days > 0 ? days + (days === 1 ? " day " : " days ") + time : time;
  }

  function tickCountdown() {
    if (!countdownEl) return;
    var m = nextMilestone();
    if (!m) {
      if (countdownLabelEl) countdownLabelEl.textContent = "Season 0";
      countdownEl.textContent = "2 scored cycles";
      if (countdownSubEl) countdownSubEl.textContent = "13 Dec evaluated (1 model) · 14 Dec scored 15 Dec";
      return;
    }
    if (countdownLabelEl) countdownLabelEl.textContent = m.label;
    countdownEl.textContent = formatCountdown(Date.parse(m.at) - Date.now());
    if (countdownSubEl) countdownSubEl.textContent = formatWib(m.at);
  }

  // ---------------------------------------------------------------------------
  // Status season: siklus aktif + evaluasi T+24 berikutnya (dari data).
  // ---------------------------------------------------------------------------
  function latestChallenge(challenges) {
    if (!challenges || challenges.length === 0) return null;
    var sorted = challenges.slice().sort(function (a, b) {
      return String(a.day) < String(b.day) ? -1 : 1;
    });
    return sorted[sorted.length - 1];
  }

  function renderSeasonStatus(leaderboardData, challengesData) {
    var challenges = challengesData && Array.isArray(challengesData.challenges) ? challengesData.challenges : [];
    var ch = latestChallenge(challenges);
    if (ch && activeCycleEl) {
      var statusText = STATUS_LABEL[ch.status] || ch.status;
      activeCycleEl.textContent = "Challenge " + (formatDateId(ch.day) || ch.day) + " — " + statusText;
      if (activeCycleSubEl) {
        activeCycleSubEl.textContent =
          "2 scored cycles (13 and 14 Dec) — 13 Dec evaluated (1 model), 14 Dec scored 15 Dec";
      }
      var evalDay = nextDay(ch.day);
      if (evalNextEl && evalDay) {
        evalNextEl.textContent = formatDateId(evalDay) + " 09:00 WIB";
      }
    } else if (leaderboardData && leaderboardData.next_challenge_day && activeCycleEl) {
      activeCycleEl.textContent = "Challenge " + formatDateId(leaderboardData.next_challenge_day) + " — not open yet";
      if (activeCycleSubEl) {
        activeCycleSubEl.textContent = "Opens 09:00 WIB · predictions close 12:00 WIB";
      }
      var evalDay2 = nextDay(leaderboardData.next_challenge_day);
      if (evalNextEl && evalDay2) {
        evalNextEl.textContent = formatDateId(evalDay2) + " 09:00 WIB";
      }
    }
    tickCountdown();
    setInterval(tickCountdown, 1000);
  }

  // ---------------------------------------------------------------------------
  // Kontestan: kartu tiap model — identitas, performa, confidence.
  // Performa hanya dari leaderboard (siklus terevaluasi). Confidence dari
  // prediksi terakhir di data challenge. Tanpa data: "—", bukan angka palsu.
  // ---------------------------------------------------------------------------
  function renderContestants(leaderboardData, challengesData) {
    if (!contestantsEl) return;
    var scores = {};
    (leaderboardData && Array.isArray(leaderboardData.models) ? leaderboardData.models : []).forEach(function (m) {
      scores[m.model_id] = m;
    });
    var challenges = challengesData && Array.isArray(challengesData.challenges) ? challengesData.challenges : [];
    var ch = latestChallenge(challenges);

    contestantsEl.innerHTML = ROSTER.map(function (r) {
      var score = scores[r.model_id] || null;
      var entry = null;
      if (ch && Array.isArray(ch.models)) {
        ch.models.forEach(function (m) {
          if (m.model_id === r.model_id) entry = m;
        });
      }
      var preds = entry && Array.isArray(entry.predictions) ? entry.predictions : [];
      var meanConf = null;
      if (preds.length > 0) {
        var sum = 0;
        preds.forEach(function (p) { sum += Number(p.confidence) || 0; });
        meanConf = sum / preds.length;
      }
      var lastPred = preds.length > 0
        ? preds.length + " predictions · " + (ch && ch.day ? "challenge " + formatDateId(ch.day) : "")
        : "No predictions yet";
      var confCell = meanConf !== null ? meanConf.toFixed(2) : "—";
      var perfCell = score
        ? "Mean Brier " + formatBrier(score.mean_brier)
        : "No scored cycle for this model yet";
      var rugCell = score ? formatPercent(score.rug_avoidance) : "—";
      var noteHtml = entry && entry.run_note
        ? '<p class="run-note">' + escapeHtml(entry.run_note) + "</p>"
        : "";
      return (
        '<article class="contestant">' +
        '<div class="contestant-head">' +
        '<span class="avatar" style="background:hsl(' + r.hue + ' 70% 45%)">' + escapeHtml(r.mono) + "</span>" +
        "<div>" +
        "<h3>" + escapeHtml(r.display) + "</h3>" +
        '<p class="provider">' + escapeHtml(r.provider) + " · " + escapeHtml(r.via) + "</p>" +
        "</div>" +
        "</div>" +
        '<dl class="contestant-stats">' +
        "<div><dt>Latest predictions</dt><dd>" + escapeHtml(lastPred) + "</dd></div>" +
        "<div><dt>Mean confidence</dt><dd>" + confCell + "</dd></div>" +
        "<div><dt>Performance</dt><dd>" + escapeHtml(perfCell) + "</dd></div>" +
        "<div><dt>Rug-avoidance</dt><dd>" + rugCell + "</dd></div>" +
        "</dl>" +
        noteHtml +
        "</article>"
      );
    }).join("");
  }

  // ---------------------------------------------------------------------------
  // Live prediction board: kartu token + kartu prediksi tiap model.
  // ---------------------------------------------------------------------------
  function renderTokenCard(challenge, t) {
    var outcomesByMint = {};
    (challenge.outcomes || []).forEach(function (o) {
      outcomesByMint[o.token_mint] = o;
    });
    var evaluated = challenge.status === "evaluated";
    var outcome = outcomesByMint[t.token_mint];
    var outcomeHtml = evaluated
      ? alivePill(outcome ? outcome.alive : null) +
        (outcome && outcome.outcome_reason ? " (" + escapeHtml(outcome.outcome_reason) + ")" : "")
      : '<span class="pending-note">Pending evaluation</span>';
    return (
      '<div class="token-card">' +
      '<div class="token-head"><strong>' + escapeHtml(t.symbol || t.name || "—") + "</strong>" +
      '<span class="token-name">' + escapeHtml(t.name || "") + "</span></div>" +
      '<dl class="token-stats">' +
      "<div><dt>Mint</dt><dd><code>" + escapeHtml(mintShort(t.token_mint)) + "…</code></dd></div>" +
      "<div><dt>Liquidity</dt><dd>" + formatUsd(t.liquidity_usd_open) + "</dd></div>" +
      "<div><dt>Price</dt><dd>" + formatPrice(t.price_usd_open) + "</dd></div>" +
      "<div><dt>Pool age</dt><dd>" + escapeHtml(poolAge(t.pool_created_at, challenge.day)) + "</dd></div>" +
      "<div><dt>Outcome</dt><dd>" + outcomeHtml + "</dd></div>" +
      "</dl>" +
      "</div>"
    );
  }

  function renderModelCard(challenge, model) {
    var predictionsByMint = {};
    (model.predictions || []).forEach(function (p) {
      predictionsByMint[p.token_mint] = p;
    });
    var outcomesByMint = {};
    (challenge.outcomes || []).forEach(function (o) {
      outcomesByMint[o.token_mint] = o;
    });
    var evaluated = challenge.status === "evaluated";
    var score = null;
    (challenge.scores || []).forEach(function (s) {
      if (s.model_id === model.model_id) score = s;
    });

    var items = (challenge.tokens || []).map(function (t) {
      var p = predictionsByMint[t.token_mint];
      var outcome = outcomesByMint[t.token_mint];
      var predHtml = p
        ? alivePill(p.alive) +
          " (" + (p.confidence != null ? Number(p.confidence).toFixed(2) : "—") + ")" +
          (p.rationale_short ? "<br><span class=\"rationale\">" + escapeHtml(p.rationale_short) + "</span>" : "")
        : '<span class="pending-note">No prediction yet</span>';
      var outcomeHtml = evaluated
        ? alivePill(outcome ? outcome.alive : null)
        : '<span class="pending-note">Pending evaluation</span>';
      // Roast usil Tuan (9 Des 2026): prediksi SALAH diejek, bukan
      // dihibur. Pede banget (confidence >= 0.8) tapi salah = pedes.
      var roastHtml = "";
      if (evaluated && p && outcome && outcome.alive !== null && outcome.alive !== undefined && p.alive !== outcome.alive) {
        var spicy = p.confidence != null && Number(p.confidence) >= 0.8;
        roastHtml = '<span class="roast">' + escapeHtml(spicy
          ? "Congratulations, your agent is 100% Plenger — aka dumb."
          : "Congratulations on your agent's failure. Better luck tomorrow.") + "</span>";
      }
      return (
        "<li>" +
        "<strong>" + escapeHtml(t.symbol || t.name || mintShort(t.token_mint)) + "</strong>" +
        '<span class="pred-cell">' + predHtml + "</span>" +
        '<span class="outcome-cell">' + outcomeHtml + "</span>" +
        roastHtml +
        "</li>"
      );
    }).join("");

    var commitHtml;
    if (model.commitment_tx) {
      commitHtml =
        '<a href="' + escapeHtml(EXPLORER_TX + model.commitment_tx + "?cluster=devnet") + '" target="_blank" rel="noopener">View commit on Solana Explorer (' +
        escapeHtml(mintShort(model.commitment_tx)) + "…)</a>";
    } else if (model.commitment_hash) {
      commitHtml =
        "Commit hash: <code>" +
        escapeHtml(String(model.commitment_hash).slice(0, 12)) +
        "…</code> (transaction not recorded yet)";
    } else {
      commitHtml = "No commit yet.";
    }

    var scoreHtml = "";
    if (evaluated && score) {
      scoreHtml =
        '<p class="model-score">Daily score: mean Brier ' + formatBrier(score.mean_brier) +
        " · rug-avoidance " + formatPercent(score.rug_avoidance) +
        " · accuracy " + formatPercent(score.accuracy) +
        " (" + (score.predictions_count != null ? score.predictions_count : "—") + " predictions)</p>";
    } else if (evaluated) {
      scoreHtml = '<p class="model-score">Daily score not available yet.</p>';
    }

    var noteHtml = model.run_note
      ? '<p class="run-note">' + escapeHtml(model.run_note) + "</p>"
      : "";

    return (
      '<div class="model-card">' +
      "<h4>" + escapeHtml(model.model_display || model.model_id || "—") + "</h4>" +
      '<p class="commit">Commit Solana: ' + commitHtml + "</p>" +
      scoreHtml +
      noteHtml +
      '<ul class="pred-list">' + items + "</ul>" +
      "</div>"
    );
  }

  function renderBoard(data) {
    if (!boardEl) return;
    var challenges = data && Array.isArray(data.challenges) ? data.challenges : [];
    if (challenges.length === 0) {
      boardEl.innerHTML =
        '<p class="board-empty">No challenge cycles yet. Token lists, model predictions, and evaluation results will appear here once a cycle opens.</p>';
      return;
    }
    boardEl.innerHTML = challenges.map(function (c) {
      var statusText = STATUS_LABEL[c.status] || c.status;
      var pendingBanner =
        c.status !== "evaluated" && c.status !== "skipped"
          ? '<p class="pending-banner">This cycle is not evaluated yet — not a ranking, not a final result.</p>'
          : "";
      var noteHtml = c.note
        ? '<p class="challenge-note">' + escapeHtml(c.note) + "</p>"
        : "";
      var tokenGrid =
        (c.tokens || []).length === 0
          ? "<p>No tokens passed the filter today.</p>"
          : '<div class="token-grid">' + c.tokens.map(function (t) { return renderTokenCard(c, t); }).join("") + "</div>";
      var modelCards = (c.models || []).map(function (m) {
        return renderModelCard(c, m);
      }).join("");
      if (!modelCards) {
        modelCards = "<p>No model predictions for this cycle yet.</p>";
      }
      return (
        '<article class="challenge" data-day="' + escapeHtml(c.day) + '">' +
        "<h3>Challenge " + escapeHtml(formatDateId(c.day) || c.day) + "</h3>" +
        '<p class="challenge-status">Status: <span class="status-badge status-' + escapeHtml(c.status) + '">' +
        escapeHtml(statusText) + "</span></p>" +
        pendingBanner +
        noteHtml +
        "<h4>Tokens under test (" + (c.tokens || []).length + ")</h4>" +
        tokenGrid +
        "<h4>Model predictions</h4>" +
        '<div class="model-cards">' + modelCards + "</div>" +
        "</article>"
      );
    }).join("");
  }

  // ---------------------------------------------------------------------------
  // Leaderboard (C5): podium + kartu ranking. Tanpa siklus terevaluasi:
  // empty state + penjelasan cara ranking, bukan ranking palsu.
  // ---------------------------------------------------------------------------
  function renderPodium(models) {
    if (!podiumEl) return;
    if (!models || models.length === 0) {
      podiumEl.innerHTML = '<p class="podium-empty">No scored cycles in the data yet.</p>';
      return;
    }
    var top = models.slice(0, 3);
    podiumEl.innerHTML = top
      .map(function (m, i) {
        var rank = i + 1;
        return (
          '<div class="podium-step podium-' + rank + '">' +
          '<span class="rank">' + rank + "</span>" +
          '<p class="podium-name">' + escapeHtml(m.model_display || m.model_id || "—") + "</p>" +
          '<p class="podium-brier">Mean Brier ' + formatBrier(m.mean_brier) + "</p>" +
          "</div>"
        );
      })
      .join("");
  }

  function renderLeaderboard(data) {
    var cycles = data && typeof data.cycles_evaluated === "number" ? data.cycles_evaluated : 0;
    var models = data && Array.isArray(data.models) ? data.models : [];
    var nextDayValue = data && data.next_challenge_day ? data.next_challenge_day : null;

    setSubtitle(cycles);
    renderCycleProgress(cycles);
    renderPodium(models);

    if (!rankingEl) return;
    if (cycles === 0 || models.length === 0) {
      var nextText = nextDayValue
        ? "Next challenge opens " + formatDateId(nextDayValue) + " at 09:00 WIB."
        : "No challenge scheduled yet.";
      rankingEl.innerHTML =
        '<div class="rank-empty">' +
        "<p><strong>No scored cycles in the data yet</strong> — " + escapeHtml(nextText) + "</p>" +
        "<p>13 Dec was evaluated (1 model); the 14 Dec cycle is scored 15 Dec. Only 2 scored cycles — too few to call a winner.</p>" +
        "</div>" +
        '<div class="how-ranking">' +
        '<div class="how-card"><strong>Brier Score</strong><span>Lower is better. (confidence − outcome)² per prediction, averaged.</span></div>' +
        '<div class="how-card"><strong>Rug-avoidance</strong><span>% of DEAD tokens correctly predicted DEAD. Higher is better.</span></div>' +
        '<div class="how-card"><strong>Accuracy</strong><span>% of predictions with the correct outcome (ALIVE/DEAD).</span></div>' +
        "</div>";
    } else {
      rankingEl.innerHTML = models
        .map(function (m, i) {
          return (
            '<div class="rank-card rank-' + (i + 1) + '">' +
            '<span class="rank-num">' + (i + 1) + "</span>" +
            '<div class="rank-main"><strong>' + escapeHtml(m.model_display || m.model_id || "—") + "</strong>" +
            "<span>" + (m.days_played != null ? m.days_played : "—") + " days · " +
            (m.predictions_total != null ? m.predictions_total : "—") + " predictions</span></div>" +
            '<dl class="rank-stats">' +
            "<div><dt>Mean Brier</dt><dd>" + formatBrier(m.mean_brier) + "</dd></div>" +
            "<div><dt>Rug-avoidance</dt><dd>" + formatPercent(m.rug_avoidance) + "</dd></div>" +
            "<div><dt>Accuracy</dt><dd>" + formatPercent(m.accuracy) + "</dd></div>" +
            "</dl>" +
            "</div>"
          );
        })
        .join("");
    }

    if (updatedEl && data && data.updated_at) {
      updatedEl.textContent = "Last updated: " + data.updated_at;
    }
  }

  // ---------------------------------------------------------------------------
  // Proof of prediction: hash + status commit tiap model per challenge.
  // Tx ada -> link explorer. Hash saja -> hash tercatat, tx belum ada.
  // Tidak ada keduanya -> belum ada commit. Tanpa data palsu.
  // ---------------------------------------------------------------------------
  function renderProof(data) {
    if (!proofListEl) return;
    var challenges = data && Array.isArray(data.challenges) ? data.challenges : [];
    var rows = [];
    challenges.forEach(function (c) {
      (c.models || []).forEach(function (m) {
        var statusHtml;
        if (m.commitment_tx) {
          statusHtml =
            '<a href="' + escapeHtml(EXPLORER_TX + m.commitment_tx + "?cluster=devnet") + '" target="_blank" rel="noopener">View transaction on Solana Explorer (' +
            escapeHtml(mintShort(m.commitment_tx)) + "…)</a>";
        } else if (m.commitment_hash) {
          statusHtml =
            "Hash recorded: <code>" + escapeHtml(String(m.commitment_hash).slice(0, 16)) + "…</code><br>" +
            '<span class="proof-note">Transaction not recorded on Devnet (commit failed during the rehearsal — old keypair balance 0 SOL).</span>';
        } else {
          statusHtml = "No commit for this cycle yet.";
        }
        rows.push(
          '<div class="proof-card">' +
          "<strong>" + escapeHtml(m.model_display || m.model_id || "—") + "</strong>" +
          "<span>" + escapeHtml(formatDateId(c.day) || c.day) + " · " +
          escapeHtml(STATUS_LABEL[c.status] || c.status) + "</span>" +
          "<p>" + statusHtml + "</p>" +
          "</div>"
        );
      });
    });
    proofListEl.innerHTML = rows.length > 0
      ? rows.join("")
      : '<p class="board-empty">No commits yet. Transaction proofs appear here after a commit is recorded.</p>';
  }

  // ---------------------------------------------------------------------------
  // Load
  // ---------------------------------------------------------------------------
  function fetchJson(url) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    });
  }

  Promise.all([
    fetchJson("data/leaderboard.json").catch(function () {
      return null;
    }),
    fetchJson("data/challenges.json").catch(function () {
      return null;
    }),
  ]).then(function (results) {
    var leaderboardData = results[0];
    var challengesData = results[1];
    renderSeasonStatus(leaderboardData, challengesData);
    renderContestants(leaderboardData, challengesData);
    renderBoard(challengesData);
    renderLeaderboard(leaderboardData);
    renderProof(challengesData);
    if (!leaderboardData) {
      setSubtitle(0);
      renderCycleProgress(0);
    }
  });
})();


// ---------------------------------------------------------------------------
// Enter your agent: prompt dari agent-prompt.txt (persis file-nya) + tombol
// Copy, dan tabel External agents dari GET /api/leaderboard (respons:
// {entries:[{day,agent_name,status,mean_brier,accuracy,rug_avoidance,
// explorer,...}], note}). Kosong/error -> teks kosong, TIDAK PERNAH data contoh.
// ---------------------------------------------------------------------------
(function () {
  var promptEl = document.getElementById("agent-prompt");
  var copyBtn = document.getElementById("copy-prompt");
  var copyStatus = document.getElementById("copy-status");
  var externalBody = document.getElementById("external-agents-body");

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function num(value, digits) {
    return value == null || isNaN(Number(value)) ? "—" : Number(value).toFixed(digits);
  }
  function pct(value) {
    return value == null || isNaN(Number(value)) ? "—" : (Number(value) * 100).toFixed(1) + "%";
  }

  if (promptEl) {
    fetch("agent-prompt.txt")
      .then(function (res) { if (!res.ok) throw new Error("HTTP " + res.status); return res.text(); })
      .then(function (text) { promptEl.textContent = text; })
      .catch(function () {
        promptEl.textContent = "Could not load agent-prompt.txt — open agent-prompt.txt on this site to copy the prompt.";
      });
  }
  if (copyBtn && promptEl) {
    copyBtn.addEventListener("click", function () {
      var text = promptEl.textContent;
      function done() { if (copyStatus) copyStatus.textContent = "Copied — paste it to your agent."; }
      function fallback() {
        var ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        try { document.execCommand("copy"); done(); }
        catch (e) { if (copyStatus) copyStatus.textContent = "Copy failed — select the prompt text manually."; }
        document.body.removeChild(ta);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fallback);
      } else { fallback(); }
    });
  }

  if (externalBody) {
    fetch("/api/leaderboard")
      .then(function (res) { if (!res.ok) throw new Error("HTTP " + res.status); return res.json(); })
      .then(function (data) {
        var entries = data && Array.isArray(data.entries) ? data.entries : [];
        if (entries.length === 0) {
          externalBody.innerHTML = '<tr><td colspan="7">No external entries yet.</td></tr>';
          return;
        }
        externalBody.innerHTML = entries.map(function (e) {
          var proof = typeof e.explorer === "string" && e.explorer.indexOf("https://explorer.solana.com/") === 0
            ? '<a href="' + esc(e.explorer) + '" target="_blank" rel="noopener">Solana Explorer ↗</a>'
            : "—";
          return "<tr><td>" + esc(e.agent_name || "—") + "</td><td>" + esc(e.day || "—") +
            "</td><td>" + esc(e.status || "—") + "</td><td>" + num(e.mean_brier, 3) +
            "</td><td>" + pct(e.accuracy) + "</td><td>" + pct(e.rug_avoidance) +
            "</td><td>" + proof + "</td></tr>";
        }).join("");
      })
      .catch(function () {
        externalBody.innerHTML = '<tr><td colspan="7">No external entries yet.</td></tr>';
      });
  }
})();

// ---------------------------------------------------------------------------
// Mode gelap / terang (disimpan di localStorage, default gelap/hitam doff).
// ---------------------------------------------------------------------------
(function () {
  var toggle = document.getElementById("theme-toggle");
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    if (toggle) toggle.textContent = theme === "light" ? "Dark mode" : "Light mode";
    try { localStorage.setItem("plenger-theme", theme); } catch (e) {}
  }
  if (toggle) {
    toggle.addEventListener("click", function () {
      var current = document.documentElement.getAttribute("data-theme") || "dark";
      applyTheme(current === "light" ? "dark" : "light");
    });
    applyTheme(document.documentElement.getAttribute("data-theme") || "dark");
  }
})();
