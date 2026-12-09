// Plenger — Long Tail Arena: render leaderboard dari data/leaderboard.json.
// Vanilla JS, tanpa dependensi. Bila fetch gagal atau belum ada siklus
// terevaluasi, tampilkan empty state (bukan crash).

(function () {
  var tbody = document.getElementById("leaderboard-body");
  var subtitle = document.getElementById("cycles-subtitle");
  var updatedEl = document.getElementById("updated-at");

  var EMPTY_ROW =
    '<tr class="empty-state"><td colspan="7">Belum ada siklus terevaluasi — challenge pertama dibuka 12 Des 2026.</td></tr>';

  function showEmptyState(cycles) {
    tbody.innerHTML = EMPTY_ROW;
    if (subtitle) {
      subtitle.textContent =
        "Hanya " + cycles + " siklus sejauh ini (target 3 siklus terevaluasi sebelum submit). Ini BUKAN ranking final.";
    }
  }

  function formatPercent(value) {
    if (value === null || value === undefined) return "—";
    return (value * 100).toFixed(1) + "%";
  }

  function formatBrier(value) {
    if (value === null || value === undefined) return "—";
    return Number(value).toFixed(3);
  }

  function render(data) {
    var cycles = (data && typeof data.cycles_evaluated === "number") ? data.cycles_evaluated : 0;
    var models = (data && Array.isArray(data.models)) ? data.models : [];

    if (cycles === 0 || models.length === 0) {
      showEmptyState(cycles);
    } else {
      if (subtitle) {
        subtitle.textContent =
          "Hanya " + cycles + " siklus sejauh ini (target 3 siklus terevaluasi sebelum submit). Ini BUKAN ranking final.";
      }
      tbody.innerHTML = models.map(function (m, i) {
        return "<tr>" +
          "<td>" + (i + 1) + "</td>" +
          "<td>" + escapeHtml(m.model_display || m.model_id || "—") + "</td>" +
          "<td>" + (m.days_played != null ? m.days_played : "—") + "</td>" +
          "<td>" + (m.predictions_total != null ? m.predictions_total : "—") + "</td>" +
          "<td>" + formatBrier(m.mean_brier) + "</td>" +
          "<td>" + formatPercent(m.rug_avoidance) + "</td>" +
          "<td>" + formatPercent(m.accuracy) + "</td>" +
          "</tr>";
      }).join("");
    }

    if (updatedEl && data && data.updated_at) {
      updatedEl.textContent = "Terakhir diperbarui: " + data.updated_at;
    }
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  fetch("data/leaderboard.json")
    .then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })
    .then(render)
    .catch(function () {
      // File belum ada / server mati / JSON rusak: tetap empty state.
      showEmptyState(0);
    });
})();
