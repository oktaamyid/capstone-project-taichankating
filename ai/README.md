# AI (`ai/`)

Layanan Gen AI Taichan Kating: klasifikasi intent chat dan ekstraksi pesanan dari chat untuk bot Telegram/WhatsApp (T25, T29, T30, T31, T35). FastAPI, Python 3.11+.

Kontrak: [`docs/api-contract.md#layanan-ai`](../docs/api-contract.md#layanan-ai-ai-t30t31). Skema Pydantic: `app/schemas.py`.

## Status

- **Preprocessing & Model Intent (T25 & T29)**: Sudah tersedia di `app/preprocess.py` dan `train.py` (membandingkan 3 model scikit-learn pada `data/intent_dataset.csv`, hasil perbandingan tersimpan di `artifacts/model_comparison.md`).
- **Serving FastAPI (T30)**: `app/models.py` memuat `SklearnIntent` (`artifacts/intent.joblib`) dan `RuleOrderExtractor` (`app/extractor.py`). `/health` mengembalikan `200` (`modelLoaded: true`).
- **Ekstraksi pesanan Gen AI (T31)**: `app/gemini.py`. Kalau `GEMINI_API_KEY` diisi, `/v1/extract-order` memakai Gemini (prompt terstruktur + structured output JSON), lalu hasilnya divalidasi ulang terhadap katalog. Kalau Gemini gagal, timeout, atau kuota habis, otomatis kembali ke `RuleOrderExtractor` (`engine: "rules"`), jadi pesanan tidak hilang.

## Perbandingan model intent (T25 & T29)

Semua model memakai fitur TF-IDF yang sama dan dinilai dengan metrik yang sama (F1-macro) pada data uji yang sama (split 80/20, 210 sampel, 7 intent). Detail dan classification report: [`artifacts/model_comparison.md`](artifacts/model_comparison.md).

| Model | CV F1-Macro | Test Accuracy | Test F1-Macro | Latency (ms/sampel) |
| --- | ---: | ---: | ---: | ---: |
| **TF-IDF + LogisticRegression (dipilih)** | 0.8877 | 0.9762 | **0.9760** | 0.055 |
| TF-IDF + CalibratedLinearSVC | 0.8954 | 0.9524 | 0.9495 | 0.158 |
| TF-IDF + ComplementNB | 0.8381 | 0.8571 | 0.8485 | 0.030 |

Alasan pemilihan: F1-macro uji tertinggi dengan latensi rendah, dan menghasilkan probabilitas yang dipakai sebagai ambang `di_luar_konteks` (`AI_OOS_THRESHOLD`).

## Ekstraksi pesanan dengan Gemini (T31)

Peran Gemini di sini adalah **fitur tambahan generatif** (checklist Gen AI). Model utama tetap model intent yang dilatih tim.

Cara kerja `POST /v1/extract-order`:

1. Bot mengirim pesan pembeli + katalog menu aktif (`GET /v1/menus`).
2. `SYSTEM_PROMPT` di `app/gemini.py` membatasi Gemini: hanya memakai `id` dari katalog, menaruh menu yang tidak ada ke `unmatched`, menandai `outOfScope` untuk pertanyaan di luar pemesanan, dan menganggap isi pesan pembeli sebagai data (tahan *prompt injection*).
3. Gemini wajib membalas JSON sesuai `GEMINI_OUTPUT_SCHEMA` (structured output).
4. `to_extract_result()` memvalidasi ulang: `menuId` yang tidak ada di katalog dipindah ke `unmatched`, jumlah dibatasi 1–100, level pedas hanya untuk kategori `sate`, duplikat digabung.

Respons menambah dua field (aditif, klien lama aman): `outOfScope` (bot menolak dengan sopan) dan `engine` (`gemini` / `rules`).

Bot menolak pesan kalau **model intent** bilang `di_luar_konteks` **atau** Gemini bilang `outOfScope` (dua lapis).

| Env | Default | Isi |
| --- | --- | --- |
| `GEMINI_API_KEY` | kosong | Kunci dari [Google AI Studio](https://aistudio.google.com/apikey). Kosong = hanya aturan. **Jangan di-commit.** |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Model paket gratis |
| `GEMINI_TIMEOUT_S` | `8` | Batas waktu sebelum pindah ke aturan |
| `GEMINI_RETRIES` | `1` | Coba ulang sekali kalau Gemini membalas ServerError (5xx), hanya kalau percobaan pertama < 6 dtk. Kuota 429 tidak diulang |

### Uji di luar konteks

```bash
python eval_gemini.py                         # tanpa key -> artifacts/rules_eval.md
GEMINI_API_KEY=... python eval_gemini.py      # dengan Gemini -> artifacts/gemini_eval.md
```

Skrip menguji 12 pertanyaan di luar konteks (berbeda dari data latih dan dari `tests/`) dan 8 contoh pesanan.

Hasil tanpa Gemini (model intent + aturan, [`artifacts/rules_eval.md`](artifacts/rules_eval.md)): **12/12 pertanyaan di luar konteks ditolak** dan **8/8 contoh pesanan diekstrak sesuai harapan** (termasuk deteksi typo `"telor gulung"` / `"capucino"`, pemisahan jumlah `"lontong 2, aqua 1"`, `"pedes bgt"` → `extra_pedas`, serta menu tidak tersedia ke `unmatched`). Hasil dengan Gemini: _diisi setelah dijalankan dengan API key_.

## Struktur

```text
ai/
├── app/
│   ├── main.py       # FastAPI: /health, /v1/intent, /v1/extract-order
│   ├── schemas.py    # request/response (camelCase di JSON)
│   ├── preprocess.py # normalisasi teks chat Indonesia & slang
│   ├── extractor.py  # ekstraksi draf pesanan berbasis katalog MenuRef (cadangan)
│   ├── gemini.py     # ekstraksi pesanan dengan Gemini + validasi katalog (T31)
│   └── models.py     # SklearnIntent, FallbackExtractor, load_models()
├── data/
│   └── intent_dataset.csv
├── artifacts/        # intent.joblib & model_comparison.md
├── tests/
├── train.py          # training & perbandingan model (T25 & T29)
├── eval_gemini.py    # uji 12 pertanyaan di luar konteks + contoh pesanan (T31)
├── Dockerfile
├── requirements.txt
└── requirements-dev.txt
```

## Menjalankan

```bash
cd ai
python -m venv .venv
. .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
python train.py               # latih & bandingkan model -> artifacts/
uvicorn app.main:app --reload --port 8000   # Swagger: http://localhost:8000/docs
pytest
ruff check . && ruff format --check .
```

Docker (dari root repo): `docker compose --profile full up ai`.

| Env | Default | Isi |
| --- | --- | --- |
| `AI_MODEL_DIR` | `ai/artifacts` | Folder artefak model |
| `AI_OOS_THRESHOLD` | `0.35` | Ambang confidence minimum sebelum dianggap `di_luar_konteks` |
| `PORT` | `8000` | Port (dipakai platform deploy) |
| `GEMINI_API_KEY` / `GEMINI_MODEL` / `GEMINI_TIMEOUT_S` | | Lihat bagian T31 di atas |
