# Review 02, round 1: journal client

**Verdict: FIX.** Shape, gating, rendering and the match to the backend are accepted. Nine items, sent to the builder on 2026-12-05, from `check-02-round1.md` and the supervisor's own reading of `useVoiceRecorder.ts`, `journalOutbox.ts`, `useJournal.ts` and `journalGate.ts`:

1. The microphone never runs without a visible recorder (close before the permission is granted).
2. A recording is only ever sent under the account that made it (account switch during a pass).
3. A failed write to the device is never silent and never shown as Saved.
4. Another tab never completes, uploads or removes a live recording.
5. The tail is never uploaded missing (completion after the final chunk on every ending).
6. An interrupted recording is recovered without waiting for an unrelated event.
7. One bad item does not hold every later one.
8. Copy is true (Saved before upload; readable only by you).
9. Tests for each of the above, and for the IndexedDB outbox.

Decisions: lazy-load PrivacyPage for the bundle budget; add the unsaved-text guard on the composer; leave `calendar-sync.spec.ts` alone. Accepted deviations: `chunkCount`, the `saving` state, export tag names, close saves without `cutShort`.
