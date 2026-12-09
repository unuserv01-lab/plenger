# Plenger — Catatan Deploy (H1, 9 Des 2026)

## Vercel (live)

- Proyek: `plenger` — id `prj_5acKG7D2Xdbdev3cVm86sZZ8TBAo`, tim `unuserv01-lab's projects` (`team_1Skot9HET2ZFG2KEyBmucbE9`).
- URL produksi: https://plenger-unuserv01-labs-projects.vercel.app/ (alias: https://plenger-one.vercel.app/).
- Deploy H1: `dpl_9X3TeBTLHwBVFVQCzTwQzMjizxYV` (production, static, framework null).
  Terverifikasi live 9 Des 2026 ~18:20 WIB: `GET /` HTTP 200 (2286 byte,
  berisi "Season 0 — papan peringkat sementara" dan "Data by CoinGecko API"),
  `GET /data/leaderboard.json` HTTP 200.
- Deploy memakai file inline dari `web/` (`create_deployment`, `forceNew: "1"`,
  `skipAutoDetectionConfirmation: "1"` — yang terakhir wajib untuk proyek baru,
  kalau tidak API menolak `missing_project_settings`).
- SSO protection: proyek baru Vercel aktif by default (`all_except_custom_domains`)
  dan menghalangi akses publik (redirect ke login Vercel). Sudah dimatikan via
  `update_project` (`ssoProtection: null`) — terverifikasi `enabled: false`.
  Bila membuat proyek Vercel baru lagi, matikan SSO yang sama.
- Redeploy: ulangi `create_deployment` dengan file `web/` terbaru (inline).
  Belum ada integrasi git — deploy manual dari file lokal.

## CoinGecko (live, kunci terverifikasi)

- Konektor `custom.coingecko` sudah memegang kunci Analyst (terdaftar sebelum
  H1; `credentials.list` untuk coingecko.com kosong karena kunci dipegang
  konektor, bukan sebagai login situs). Dok: `~/workspace/custom-connectors/custom.coingecko/CONNECTOR.md`,
  helper: `~/workspace/custom-connectors/custom.coingecko/bin/coingecko.py`.
- Terverifikasi 9 Des 2026: `ping` → `{"gecko_says": "(V3) To the Moon!"}`;
  `GET /onchain/networks/solana/new_pools` halaman 1 → 20 pool, bentuk respons
  sesuai asumsi C1. Halaman 1 hanya mencakup ~87 detik pool baru (~14 pool/menit),
  jadi pemindaian jendela 24 jam butuh ~1000 halaman — lihat `docs/fetch-tokens-notes.md`.
- Kunci TIDAK PERNAH ditulis di repo/log/chat. Helper memakai surrogate
  `dynamic_credentials.py`; kunci hanya ditukar saat request ke
  `pro-api.coingecko.com` yang sudah disetujui.

## Supabase (belum ada proyek)

- Skema SQL ada di `supabase/schema.sql` (H1). Proyek Supabase "plenger"
  BELUM dibuat — butuh dashboard Supabase (browser) atau parent.
  Sampai proyek ada, `fetch-tokens.js` hanya menulis file JSON lokal.
