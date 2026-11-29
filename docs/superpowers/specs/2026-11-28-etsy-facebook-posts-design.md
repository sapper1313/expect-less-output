# Etsy listings to Facebook Pages (Phase 1) design

Source spec: `~/Desktop/ELS VENTURES/ETSY_FB_ELO_INTEGRATION.md` (Josh, 28 Nov 2026). This note records the calls made on top of it.

## Decisions from Josh
- Phase 1 only. No link-limit notice appears on the Page composer, so no link budget mode is built.
- The target is NOT one fixed Page. Each listing can be ticked for ANY brand that has a Facebook Page connected (a checkbox per Page). A default set of Pages can be saved in settings.
- Everything lives in the ELS Ventures area: its own table, settings, review list and checkbox. ELO's video Queue and Calendar are untouched.

## Approach (my call)
Separate table `venture_facebook_posts` (one row per listing and Page) plus `venture_facebook_intents` (what beth asked for at draft time). A small poster service enqueues after a successful Etsy activate, never blocks it, and a timer publishes approved rows. Photo posts use a new multipart method on the existing GraphClient and the existing Page tokens. The Reels adapter is not touched.

## Rulings
- Hard blocks (never overridable): mature true or unknown on the beth path, profanity list, held slugs 05 and 06.
- Not on the family-safe niche list: goes to review with a warning, not blocked (Josh decides).
- Josh ticking a Page by hand counts as his confirmation that the listing is family-safe. Profanity and held-slug gates still apply.
- Default off (kill switch), dry run on, review first on, 1 post per Page per day, 4 hours apart, 14 day dedupe.
- Caption hook defaults to the Etsy title and first sentence of the description. Beth can send a full caption. Sale wording is only used if written into a caption by hand.
- Share link: `https://<shop subdomain>.etsy.com/listing/<id>` (subdomain is a setting, default expectlessmedia). No UTM.
- No groups, no DMs, no commerce catalog.
