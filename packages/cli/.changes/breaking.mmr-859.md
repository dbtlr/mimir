- **Add the packed page (MMR-859).** Engine clients can read one Markdown page with the project's direction, recent work, queues, seeds, decisions, and deliveries.

### Migration

**Affected surface.** Engine clients that call `packedPage`.

**Why.** The host now serves a project's packed page through a new Engine query.

**Before and after.** No Engine query returned a packed page before. Clients can now call `packedPage` with a project key and the caller's IANA time zone, which is required: a call without one, or with an unknown zone, is refused.

**Steps.**

1. Update the host before updating its clients.
2. Call `packedPage` with the caller's time zone from clients that need the Markdown board.

**Validation.** Call `packedPage` for an active project and check that it returns Markdown, its UTF-8 byte count, and a shortening flag.
