# Decision update 2026-11-15 — N-2 amended (deploy after Phase 8)

Owner decision (2026-11-15 02:58, option a): the owner will not test now. He will test everything once after Phase 8.

- N-2 amended: the single production deploy moves from "after Phase 7 approval" to **after Phase 8 + owner testing + approval** (15 credits, owner permission, credit reminder first).
- 7B stays unapproved and unmerged. `main` stays at `e7b6424`.
- Phase 8 branches from `phase-7b` (`d84220f`), not from `main`. All pushes to `main` keep `[skip netlify]` until the deploy.
- At the end of Phase 8: the owner tests 7A + 7B + 8 (and earlier phases) on `staging`, then approves. Then fast-forward `main` with backups, then the single deploy.
- V-1 unchanged: the repo stays private. The owner makes it public only for test/db-apply windows, then closes it immediately.
