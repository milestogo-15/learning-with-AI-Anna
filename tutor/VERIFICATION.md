# AI Anna course verification

## Curriculum and Alar

| Check | Observed result |
| --- | --- |
| Phrases | 50 Kannada and English pairs match the supplied list in order. There are 10 lessons of five. |
| Phrase word notes | 117 notes. Of these, 90 link to a selected Alar sense and 27 use a contextual gloss pending review. |
| Numbers | Every integer from 1 through 100 is represented. Of the 100 forms, 28 have a direct Alar reference, including an Alar cross-reference for 14. The other 72 have two supporting references per compound. |
| Flashcards | Five decks of 50, with 250 distinct Kannada headwords. Every card includes an Alar entry ID and definition ID, a Roman form, and an authored usage example. |

The generator reconciled the stored dictionary references against the audited Alar Kannada–English corpus by V. Krishna, pinned to commit `8651ccf8e92184ca17e234eeb6c947d8d52dd5c4`. The upstream corpus uses ODbL 1.0. [Alar data and license](https://github.com/alar-dict/data)

## Supabase and API

- Applied the course migration to the existing project. Two hosted seed runs yielded 50 phrases, 100 numbers, five decks, 250 flashcards, and 250 distinct headwords. The same counts were observed after a repeated seed in a local PostgreSQL fixture.
- The local tutor's `/api/course?action=curriculum` returned HTTP 200 with `storage: supabase` and all 250 cards in the expected five sets. Hosted Supabase denied anonymous access to learner progress. In the local database fixture, one learner could see their own row and a second learner could see zero of the owner's rows.
- All six Node tests passed. They cover data, resume state, browser-facing auth and Sarvam request contracts with mocked upstreams, and existing tutor behavior. Sign-out and re-sign-in progress restoration still needs a live test learner.

## Mobile preview

- Checked the home screen at a 390-pixel viewport. The original illustration loaded and the page had no horizontal overflow. Checked the three module entry points and the three assessment prompts.
- Revealed meaning and the Alar link on card 1 without advancing. A right swipe showed “✓ Marked as known” before card 2. A left swipe showed “Added to your review queue” before card 3. Reload restored card 3. After switching to Travel, time, and directions, the review button advanced the card and a reload restored that deck and position. The home page displayed Continue learning.

## Sarvam and instructor review

- Created [AI Anna Kannada Tutor](https://indus.sarvam.ai/samvaad/build/update-agent/AI-Anna-Kan-d539c889-803a?edit=true) as v1 Draft. Sarvam requires at least eight characters in an agent name. The draft has a Kannada greeting, Chaitra at 0.90×, Anna’s instructions, and four input variables. The teaching prompt uses the `practice_context` variable. Kannada was selected in the draft test panel. The separate Kannada Teacher agent was left intact.
- The local app still needs `SARVAM_API_KEY`, `SARVAM_ORG_ID`, `SARVAM_WORKSPACE_ID`, and `SARVAM_AGENT_ID`. A committed version is required for the app’s signed session. Live audio, microphone release, Repeat, Slower, Mute, and the three-part spoken assessment still need a real Kannada call. [Sarvam Web SDK](https://docs.sarvam.ai/voice-agents/deploy/sdks/web)
- A Kannada instructor still needs to review the 27 contextual glosses and the 72 compound spoken forms. Also review usage, politeness, transliteration, and the flashcard examples. Listen to Anna’s pronunciation and assess whether her advice is specific and her feedback accepts natural Kannada variants.
- The tutor is running locally. Its Vercel deployment has not been verified.

## Hero illustration

Generated with the built-in ImageGen tool. The app serves the optimized image at [public/bengaluru-neighbourhood.jpg](public/bengaluru-neighbourhood.jpg).

> Use case: illustration-story. Original wide 3:2 editorial hero illustration for a university Kannada-learning app, realistic warm contemporary Bengaluru neighborhood; broad rain-tree canopy arching across the composition, dense leafy greens, warm late-afternoon daylight dappling a quiet paved lane and low Bengaluru houses. In the foreground a few South Indian children play beneath the large tree in colourful pattu pavadai and kurta, lively yet naturally posed. A prominently visible authentic green-and-yellow Bengaluru auto-rickshaw is parked on the right. Painterly lifelike illustration with believable faces and anatomy, tactile fine brushwork, layered leaf shadows, rich greens, warm golden sunlight, subtle cream building facades; cheerful, sophisticated, suitable for young adult learners. Main subjects centered with a little breathing room for responsive crops. Artwork only, absolutely no typography, logos, UI, cards or lettering.
