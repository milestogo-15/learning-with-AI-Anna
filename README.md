# Alar dictionary API

FastAPI serves English, Kannada-script, and Roman Kannada dictionary lookups from a read-only Supabase Postgres connection. The service preserves Alar’s original entry IDs and attributes its data to V. Krishna.

## Vercel deployment

1. Import the repository into Vercel. Set the project root to this folder and select the FastAPI framework if prompted. Vercel loads `app` from `main.py`.
2. In Vercel, set the server-side environment variable `ALAR_DATABASE_URL` to the Supabase Transaction pooler connection string for the read-only `alar_api` role. Use port `6543` and `sslmode=require`. Store the actual value in Vercel’s environment variables.
3. After deploying, open `/health` and expect `{"status":"ok"}`. Open `/docs` for Swagger, or search `/api/v1/dictionary/search?query=water&language=en&limit=1` and expect `ನೀರು` (`neeru`).

The Alar schema and lookup indexes are loaded separately into the target Supabase project. See the official platform guides for connection and deployment details. [Supabase database connections](https://supabase.com/docs/guides/database/connecting-to-postgres) · [FastAPI on Vercel](https://vercel.com/docs/frameworks/backend/fastapi)

## Local development

With Python 3.12, install `requirements.txt`, set `ALAR_DATABASE_URL` in your local environment, then run `python -m uvicorn main:app`. To test against a configured database, run `python -m unittest -v test_dictionary`.

## Data attribution

Alar dictionary data is by V. Krishna and is available under the Open Database License 1.0. Review the notice and data-offer obligations before sharing a public deployment. [Original Alar corpus](https://github.com/alar-dict/data) · [Bundled data license](ALAR-DATA-LICENSE.txt)
