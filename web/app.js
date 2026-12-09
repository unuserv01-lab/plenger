// Plenger — Long Tail Arena: render leaderboard + detail challenge.
// Vanilla JS, tanpa dependensi. Data berasal dari data/leaderboard.json
// (ditulis score.js) dan data/challenges.json (ditulis build-web-data.js).
// Semua tanggal berasal dari data — tidak ada tanggal hardcode di sini.
// Bila fetch gagal atau belum ada siklus terevaluasi, tampilkan empty
// state (bukan crash). Siklus yang belum terevaluasi SELALU tampil
// sebagai "pending" — tidak pernah sebagai terevaluasi.

(function () {
  var tbody = document.getElementById("leaderboard-body");
  var subtitle = document.getElementById("cycles-subtitle");
  var updatedEl = document.getElementById("updated-at");
  var nextEl = document.getElementById("next-challenge");
  var challengeListEl = document.getElementById("challenge-list");

  var MONTHS_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  var EXPLORER_TX = "https://explorer.solana.com/tx/";

  // Status challenge -> label tampil (docs/web-data.md).
  var STATUS_LABEL = {
    open: "Dibuka — prediksi berjalan",
    closed: "Ditutup — menunggu evaluasi",
    evaluated: "Terevaluasi",
    pending: "Pending evaluasi",
    skipped: "Dilewati (tidak ada token lolos)"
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
    if (diffMin < 60) return diffMin + " mnt";
    var hours = Math.floor(diffMin / 60);
    if (hours < 24) return hours + " jam";
    var days = Math.floor(hours / 24);
    return days + " hari";
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function setSubtitle(cycles) {
    if (subtitle) {
      subtitle.textContent =
        "Hanya " + cycles + " siklus sejauh ini (target 3 siklus terevaluasi sebelum submit). Ini BUKAN ranking final.";
    }
  }

  // ---------------------------------------------------------------------------
  // Leaderboard (C5)
  // ---------------------------------------------------------------------------
  function emptyRow(nextDay) {
    var nextText = nextDay
      ? "Challenge berikutnya dibuka " + formatDateId(nextDay) + "."
      : "Belum ada challenge terjadwal.";
    return '<tr class="empty-state"><td colspan="7">Belum ada siklus terevaluasi — ' + escapeHtml(nextText) + "</td></tr>";
  }

  function renderLeaderboard(data) {
    var cycles = data && typeof data.cycles_evaluated === "number" ? data.cycles_evaluated : 0;
    var models = data && Array.isArray(data.models) ? data.models : [];
    var nextDay = data && data.next_challenge_day ? data.next_challenge_day : null;

    setSubtitle(cycles);

    if (cycles === 0 || models.length === 0) {
      tbody.innerHTML = emptyRow(nextDay);
    } else {
      tbody.innerHTML = models
        .map(function (m, i) {
          return (
            "<tr>" +
            "<td>" + (i + 1) + "</td>" +
            "<td>" + escapeHtml(m.model_display || m.model_id || "—") + "</td>" +
            "<td>" + (m.days_played != null ? m.days_played : "—") + "</td>" +
            "<td>" + (m.predictions_total != null ? m.predictions_total : "—") + "</td>" +
            "<td>" + formatBrier(m.mean_brier) + "</td>" +
            "<td>" + formatPercent(m.rug_avoidance) + "</td>" +
            "<td>" + formatPercent(m.accuracy) + "</td>" +
            "</tr>"
          );
        })
        .join("");
    }

    if (nextEl) {
      nextEl.textContent = nextDay
        ? "Challenge berikutnya dibuka " + formatDateId(nextDay) + " pukul 09:00 WIB."
        : "Belum ada challenge terjadwal.";
    }

    if (updatedEl && data && data.updated_at) {
      updatedEl.textContent = "Terakhir diperbarui: " + data.updated_at;
    }
    return nextDay;
  }

  // ---------------------------------------------------------------------------
  // Detail challenge (C1 token, C2 prediksi, C3 commit, C4 outcome, C5 skor)
  // ---------------------------------------------------------------------------
  function outcomeLabel(outcome) {
    if (!outcome) return "—";
    if (outcome.alive === true) return "Hidup";
    if (outcome.alive === false) return "Mati";
    return "Tidak diketahui";
  }

  function renderTokenRows(challenge) {
    var outcomesByMint = {};
    (challenge.outcomes || []).forEach(function (o) {
      outcomesByMint[o.token_mint] = o;
    });
    var evaluated = challenge.status === "evaluated";
    return (challenge.tokens || [])
      .map(function (t) {
        var outcome = outcomesByMint[t.token_mint];
        var outcomeCell = evaluated
          ? escapeHtml(outcomeLabel(outcome)) +
            (outcome && outcome.outcome_reason ? " (" + escapeHtml(outcome.outcome_reason) + ")" : "")
          : '<span class="pending-note">Pending evaluasi</span>';
        return (
          "<tr>" +
          "<td>" + escapeHtml(t.symbol || t.name || "—") + "</td>" +
          "<td><code>" + escapeHtml(mintShort(t.token_mint)) + "</code></td>" +
          "<td>" + formatUsd(t.liquidity_usd_open) + "</td>" +
          "<td>" + formatPrice(t.price_usd_open) + "</td>" +
          "<td>" + escapeHtml(poolAge(t.pool_created_at, challenge.day)) + "</td>" +
          "<td>" + outcomeCell + "</td>" +
          "</tr>"
        );
      })
      .join("");
  }

  function renderModelBlock(challenge, model) {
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

    var rows = (challenge.tokens || [])
      .map(function (t) {
        var p = predictionsByMint[t.token_mint];
        var predCell = p
          ? (p.alive ? "Hidup" : "Mati") +
            " (" + (p.confidence != null ? Number(p.confidence).toFixed(2) : "—") + ")" +
            (p.rationale_short ? "<br><span class=\"rationale\">" + escapeHtml(p.rationale_short) + "</span>" : "")
          : "—";
        var outcomeCell = evaluated
          ? escapeHtml(outcomeLabel(outcomesByMint[t.token_mint]))
          : '<span class="pending-note">Pending evaluasi</span>';
        return (
          "<tr>" +
          "<td>" + escapeHtml(t.symbol || t.name || mintShort(t.token_mint)) + "</td>" +
          "<td>" + predCell + "</td>" +
          "<td>" + outcomeCell + "</td>" +
          "</tr>"
        );
      })
      .join("");

    var commitHtml;
    if (model.commitment_tx) {
      commitHtml =
        '<a href="' + escapeHtml(EXPLORER_TX + model.commitment_tx + "?cluster=devnet") + '" target="_blank" rel="noopener">Lihat commit di Solana Explorer (' +
        escapeHtml(mintShort(model.commitment_tx)) + "…)</a>";
    } else if (model.commitment_hash) {
      commitHtml =
        "Commit hash: <code>" +
        escapeHtml(String(model.commitment_hash).slice(0, 12)) +
        "…</code> (transaksi belum tercatat)";
    } else {
      commitHtml = "Belum ada commit.";
    }

    var scoreHtml = "";
    if (evaluated && score) {
      scoreHtml =
        '<p class="model-score">Skor harian: mean Brier ' + formatBrier(score.mean_brier) +
        " · rug-avoidance " + formatPercent(score.rug_avoidance) +
        " · akurasi " + formatPercent(score.accuracy) +
        " (" + (score.predictions_count != null ? score.predictions_count : "—") + " prediksi)</p>";
    } else if (evaluated) {
      scoreHtml = '<p class="model-score">Skor harian belum tersedia.</p>';
    }

    return (
      '<div class="model-block">' +
      "<h4>" + escapeHtml(model.model_display || model.model_id || "—") + "</h4>" +
      '<p class="commit">Commit Solana: ' + commitHtml + "</p>" +
      scoreHtml +
      '<div class="table-wrap"><table class="predictions-table"><thead><tr>' +
      "<th>Token</th><th>Prediksi (alive / confidence)</th><th>Outcome</th>" +
      "</tr></thead><tbody>" + rows + "</tbody></table></div>" +
      "</div>"
    );
  }

  function renderChallenges(data) {
    if (!challengeListEl) return;
    var challenges = data && Array.isArray(data.challenges) ? data.challenges : [];
    if (challenges.length === 0) {
      challengeListEl.innerHTML =
        '<p class="challenge-empty">Belum ada siklus challenge. Daftar token, prediksi model, dan hasil evaluasi akan muncul di sini begitu siklus pertama dibuka.</p>';
      return;
    }
    challengeListEl.innerHTML = challenges
      .map(function (c) {
        var statusText = STATUS_LABEL[c.status] || c.status;
        var pendingBanner =
          c.status !== "evaluated" && c.status !== "skipped"
            ? '<p class="pending-banner">Siklus ini belum terevaluasi — bukan ranking, bukan hasil akhir.</p>'
            : "";
        var tokenTable =
          (c.tokens || []).length === 0
            ? "<p>Tidak ada token lolos filter hari ini.</p>"
            : '<div class="table-wrap"><table class="tokens-table"><thead><tr>' +
              "<th>Token</th><th>Mint</th><th>Likuiditas USD</th><th>Harga USD</th><th>Umur pool</th><th>Outcome</th>" +
              "</tr></thead><tbody>" + renderTokenRows(c) + "</tbody></table></div>";
        var modelBlocks = (c.models || []).map(function (m) {
          return renderModelBlock(c, m);
        }).join("");
        if (!modelBlocks) {
          modelBlocks = "<p>Belum ada prediksi model untuk siklus ini.</p>";
        }
        return (
          '<article class="challenge" data-day="' + escapeHtml(c.day) + '">' +
          "<h3>Challenge " + escapeHtml(formatDateId(c.day) || c.day) + "</h3>" +
          '<p class="challenge-status">Status: <span class="status-badge status-' + escapeHtml(c.status) + '">' +
          escapeHtml(statusText) + "</span></p>" +
          pendingBanner +
          tokenTable +
          modelBlocks +
          "</article>"
        );
      })
      .join("");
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
    renderLeaderboard(results[0]);
    renderChallenges(results[1]);
    if (!results[0]) {
      setSubtitle(0);
      tbody.innerHTML = emptyRow(null);
    }
  });
})();
