# AI Anna voice-first Kannada tutor

AI Anna serves three course modules and a spoken course check. The Node app uses the existing Alar-backed Supabase project for curriculum and authenticated learner progress. The separate dictionary API continues to provide the Alar corpus.

## Run locally

Use Node.js 22. From this folder, run `npm ci --ignore-scripts`, `npm run build`, and `npm start`. Open `http://localhost:3000`. For a preview, leave the Supabase settings blank. For synced curriculum and progress, copy `.env.example` to `.env.local` and fill `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Use your project's publishable key and email/password sign-in provider. Configure Supabase Auth Site URL and redirect allowlist for the local and deployed origins if using email confirmation.

## Apply the curriculum to Supabase

1. In Supabase SQL Editor, run `supabase/migrations/001_voice_course.sql` in the intended project. It creates four course tables and a learner progress table with ownership policies. The dictionary schema is separate.
2. Run `node scripts/seed-course.mjs course-seed.sql` to generate UTF-8 SQL, then run the file in SQL Editor or with authenticated `psql`. The seed upserts stable IDs in one transaction. Run it again to repeat the import.
3. Check `/api/course?action=curriculum`. It should return 50 phrases, 100 numbers, five decks, and 250 distinct cards with `storage` set to `supabase`.

The committed `course-seed.json` is generated from the authored phrase and usage files and the pinned Alar SQLite corpus. To reconcile it, run `node scripts/build-course.mjs <alar.sqlite3> <alar_search.sqlite3>`. Add `--write` to regenerate the checked-in seed. The five decks include 250 authored examples, and each card has an Alar entry and definition ID. All pronunciation and contextual usage fields remain pending Kannada instructor review.

## Enable Sarvam Voice Agents

In the intended Voice Agents workspace, reuse AI Anna if it exists. Apply [the agent instructions](VOICE_AGENT_INSTRUCTIONS.md) and create the four named string variables. Set Kannada as an allowed language. The Web SDK requires a committed agent version for signed sessions. Add `SARVAM_API_KEY`, `SARVAM_ORG_ID`, `SARVAM_WORKSPACE_ID`, and `SARVAM_AGENT_ID` to the server environment. `SARVAM_AGENT_VERSION` optionally pins a committed version. The Voice Agents key must be scoped to the intended workspace. A separate `SARVAM_MODEL_API_KEY` is optional for the one-shot Bulbul **Listen in Kannada** buttons when the Voice Agents key lacks Model API access.

The browser receives a short-lived signed URL through `/api/sarvam/`. Progress and voice routes use an authenticated Supabase session. Repeat and Slower replay audio in the current session. The app releases the microphone on exit. Voice calls may consume Sarvam credits. The app sends a pseudonymous ID, selected practice context, and live speech to Sarvam when the learner launches a session. Review workspace retention configuration before a student pilot.

## Deploy the tutor to Vercel

Use the existing Alar Vercel project. Deploy from the repository root with the [combined Vercel configuration](../vercel.json) and follow the [root deployment instructions](../README.md). The tutor builds with Node.js 22 in `tutor/` and serves the static app and Node functions on the same domain as the dictionary API. Add the server variables in Vercel and redeploy after changes. The official SDK’s Node `speaker` dependency stays outside the browser bundle and server.

## Verify

Run `npm test` for dataset, progress, auth, and provider contract tests. The local PostgreSQL migration and repeated seed test should yield `50 / 100 / 5 / 250` with 250 unique headwords. For a live test, sign in as a test learner, make and repeat a voice turn, mute and unmute, then end the session. Verify flashcard progress after signing out and back in. Use a Kannada instructor to review the lesson language, legacy or compound number forms, and generated audio before launch.

Dictionary by V. Krishna. [Alar source and license](https://github.com/alar-dict/data) · [Sarvam Voice Agents Web SDK](https://docs.sarvam.ai/voice-agents/deploy/sdks/web)
