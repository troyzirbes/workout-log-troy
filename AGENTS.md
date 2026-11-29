<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Keep standard exercise muscle recruitment in a browser-safe lookup keyed by normalized exercise name; workout details use it without changing saved muscle-group categories or workout data.
- Trainer-added exercises store Gemini-chosen primary_muscles/supporting_muscles (limited to body-map area names); queries register them into the muscle lookup as a fallback, and built-in labels always win.
- Use handle-only dnd-kit sorting for workout exercises and persist their existing position fields; isolating drag activation preserves scrolling and set-input interactions.
- Keep exercise feeling cues in a browser-safe normalized-name lookup with a safe fallback; render them alongside each sortable exercise without changing workout records.
- AI trainer: one signed-in server function (src/lib/ai-trainer.*) calls Gemini via @lovable.dev/ai-gateway, saves the review on the reviewed week (week_reviews) and next week's workouts directly, reusing library exercises by normalized name; this keeps Gemini in charge without a review step.
- Trainer week choice: review the latest Sunday-start week containing a Done workout (all exercises completed) and refuse with a "week already exists" dialog if any workout is dated on or after the following Sunday; anchoring on Done avoids depending on today's date.
- Trainer-added exercises are marked with exercises.ai_added_at and show a pulsing "New" label for a fixed window; no separate flag to clear.
- Trainer spend guardrail: each Gemini run logs token usage and estimated credits (trainer_runs); past 1 estimated credit per Sunday-start week the server requires explicit confirmation.
