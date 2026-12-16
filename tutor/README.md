# AI Anna voice-first Kannada tutor

AI Anna serves three course modules and a spoken course check. The Node app reads its curriculum from the existing Alar-backed Supabase project. Learners can start immediately and progress saves in the current browser. The separate dictionary API continues to provide the Alar corpus.

## Conversations and letters

`public/index.html` is the live, self-contained course page. In **Conversations**, learners read a dialogue, then practise it with AI Anna. He speaks the partner's lines with the bundled SYSPIN (IISc) audio, and the learner answers from an English prompt. Replies are checked in the page against the scripted line, accepted variants and loose Roman spelling. Spoken replies use the browser's speech recognition, and typed replies work everywhere. **Letters** covers the vowels and consonants. `course-page.test.mjs` fails if any dialogue word has no Word help meaning.

## Run locally

Use Node.js 22. From this folder, run `npm ci --ignore-scripts`, `npm run build`, and `npm start`. Open `http://localhost:3000`. Local development uses the bundled curriculum when the Supabase settings are empty. To read the hosted curriculum, set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `.env.local`.

## Apply the curriculum to Supabase

1. In Supabase SQL Editor, run `supabase/migrations/001_voice_course.sql` in the intended project. It creates the four course tables. The migration also contains the original learner progress table and ownership policies for existing installations.
2. Run `node scripts/seed-course.mjs course-seed.sql` to generate UTF-8 SQL, then run the file in SQL Editor or with authenticated `psql`. The seed upserts stable IDs in one transaction. Run it again to repeat the import.
3. Check `/api/course?action=curriculum`. It should return 50 phrases, 100 numbers, five decks, and 250 distinct cards with `storage` set to `supabase`.

The committed `course-seed.json` is generated from the authored phrase and usage files and the pinned Alar SQLite corpus. To reconcile it, run `node scripts/build-course.mjs <alar.sqlite3> <alar_search.sqlite3>`. Add `--write` to regenerate the checked-in seed. The five decks include 250 authored examples, and each card has an Alar entry and definition ID. All pronunciation and contextual usage fields remain pending Kannada instructor review.

## Enable Sarvam Voice Agents

In the intended Voice Agents workspace, reuse AI Anna if it exists. Apply [the agent instructions](VOICE_AGENT_INSTRUCTIONS.md) and create the four named string variables. Set Kannada as an allowed language. The Web SDK requires a committed agent version for signed sessions. Add `SARVAM_API_KEY` for the Voice Agents workspace key, plus `SARVAM_ORG_ID`, `SARVAM_WORKSPACE_ID`, and `SARVAM_AGENT_ID`. `SARVAM_AGENT_VERSION` optionally pins a committed version. For the Bulbul **Listen in Kannada** buttons, the app reads `SARVAM_MODEL_API_KEY`, then the existing `Sarvam_API` setting, then `SARVAM_API_KEY`.

The browser receives a short-lived signed URL through `/api/sarvam/`. Repeat and Slower replay audio in the current session. The app releases the microphone on exit. Voice calls may consume Sarvam credits. The app sends a random session ID, selected practice context, and live speech to Sarvam when the learner launches a session. Review workspace retention configuration before a student pilot.

## Deploy the tutor to Vercel

Use the existing Alar Vercel project. Deploy from the repository root with the [combined Vercel configuration](../vercel.json) and follow the [root deployment instructions](../README.md). The tutor builds with Node.js 22 in `tutor/` and serves the static app and Node functions on the same domain as the dictionary API. Add the server variables in Vercel and redeploy after changes. The official SDK’s Node `speaker` dependency stays outside the browser bundle and server.

## Verify

Run `npm test` for curriculum, progress, and guest audio API tests. The local PostgreSQL migration and repeated seed test should yield `50 / 100 / 5 / 250` with 250 unique headwords. Check `/api/course?action=config` for pronunciation configuration and missing Voice Agents settings. Verify flashcard progress by reloading the same browser. With live voice configured, make and repeat a voice turn, mute and unmute, then end the session. Use a Kannada instructor to review the lesson language, legacy or compound number forms, and generated audio before launch.

Dictionary by V. Krishna. [Alar source and license](https://github.com/alar-dict/data) · [Sarvam Voice Agents Web SDK](https://docs.sarvam.ai/voice-agents/deploy/sdks/web)