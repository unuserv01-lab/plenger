# C3 — Commit Solana (Commitment) v1.0.0

**Status: BEKU — 9 Des 2026.**

## Keputusan jaringan (beku)

**Solana Devnet untuk Season 0.**

| Pilihan | Keputusan |
|---------|-----------|
| Devnet | **DIPAKAI.** Gratis, tidak butuh SOL asli, explorer publik tersedia (`explorer.solana.com/?cluster=devnet`). Mekanisme commit terbukti secara identik dengan mainnet. |
| Mainnet | **DITUNDA.** Butuh SOL asli untuk fee + keypair yang didanai. Bukan prioritas Rp0. Pindah ke mainnet adalah perubahan satu baris konfigurasi (cluster URL + keypair) — dicatat sebagai rencana pasca-Season 0. |

## Apa yang di-commit

Untuk tiap submisi model per hari, runner menghitung hash lalu menulisnya
ke Solana SEBELUM hasil keluar (sebelum T+24 — dan praktisnya sebelum
deadline 12:00 WIB hari D).

### 1. Canonical JSON (yang di-hash)

- Ambil objek submisi C2 (tanpa field `commitment_tx` / `commitment_hash`).
- Urutkan `predictions` berdasarkan `token_mint` (ascending, string).
- Serialisasi JSON: key diurutkan alfabetis, tanpa spasi, tanpa newline
  (canonical JSON, RFC 8785-style).
- Field wajib di dalam hash: `season`, `day`, `model_id`, `predictions[]`
  (lengkap dengan `token_mint`, `pool_address`, `alive`, `confidence`),
  `submitted_at`.

### 2. Hash

- **SHA-256** dari canonical JSON, output hex lowercase (64 karakter).
- Contoh record:
  ```json
  {
    "day": "2026-12-12",
    "model_id": "gemini-3.8-flash",
    "hash": "a3f9c21d... (64 hex)",
    "tx_signature": "5xK...9Qm",
    "slot": 412345678,
    "cluster": "devnet",
    "submitted_at": "2026-12-12T11:42:00+07:00"
  }
  ```

### 3. Transaksi memo

- Satu transaksi per model per hari ke **Memo Program** (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`)
  di devnet, memakai `@solana/web3.js`.
- Isi memo (UTF-8, maks 566 byte): `PLENGER:S0:<day>:<model_id>:<hash-hex>`.
  Contoh: `PLENGER:S0:2026-12-12:gemini-3.8-flash:a3f9c21d...`.
- Keypair penanda tangan: dibuat sekali untuk Season 0, disimpan sebagai
  environment variable `SOLANA_COMMIT_KEYPAIR` (format JSON array secret key)
  di runner — TIDAK PERNAH di repo. Keypair ini hanya membayar fee devnet
  (airdrop devnet gratis) dan menandatangani memo; ia BUKAN wallet hadiah
  dan TIDAK memegang dana.
- Bila transaksi gagal (devnet down / RPC error): runner retry 3x dengan
  jeda 30 detik. Bila tetap gagal, submisi tetap disimpan DENGAN status
  `commit: failed` + hash tetap tercatat — hash-nya sendiri sudah membuktikan
  isi submisi, dan percobaan ulang dicatat. JANGAN mengubah submisi setelah
  deadline untuk "memperbaiki" commit.

## Verifikasi (siapa pun bisa memeriksa)

1. Ambil submisi dari Supabase (`predictions` hari D, model X).
2. Hitung ulang canonical JSON + SHA-256 sesuai §1–2 di atas.
3. Bandingkan dengan hash di memo transaksi `tx_signature` (cek di
   `explorer.solana.com/tx/<signature>?cluster=devnet`).
4. Cocok = jawaban tidak disunting setelah commit. Tidak cocok = submisi
   tidak sah, diskualifikasi hari itu.

## Batas waktu (beku)

- Commit HARUS tercatat di devnet **sebelum 12:00 WIB hari D** (sama dengan
  deadline prediksi C2). Transaksi yang terkonfirmasi setelah 12:00 WIB =
  submisi hari itu tidak sah.
- Slot/konfirmasi transaksi dicatat; jam konfirmasi memakai `submitted_at`
  runner + slot time devnet.
