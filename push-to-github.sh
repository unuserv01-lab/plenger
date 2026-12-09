#!/usr/bin/env bash
# push-to-github.sh — dorong scaffold lokal Plenger ke repo GitHub.
# Dipakai SETELAH repo publik unuserv01-lab/plenger dibuat lewat web UI
# GitHub (https://github.com/new) — konektor GitHub tidak bisa membuat repo
# (403 "Resource not accessible by integration", 9 Des 2026).
# JANGAN jalankan sebelum repo ada. TIDAK mengandung kunci apa pun.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d .git ]; then
  git init -b main
fi

# Pastikan tidak ada file rahasia ikut ter-commit
if [ -f .env ]; then
  echo "BATAL: file .env ada di direktori ini — hapus dulu sebelum push."
  exit 1
fi

git add -A
git commit -m "Plenger Fase 0: kontrak beku C1-C5, stack, rencana build, README skeleton" || echo "(tidak ada perubahan baru untuk di-commit)"
git remote remove origin 2>/dev/null || true
git remote add origin https://github.com/unuserv01-lab/plenger.git
git push -u origin main
echo "Selesai. Cek https://github.com/unuserv01-lab/plenger"
