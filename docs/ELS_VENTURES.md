# ELS Ventures and Etsy: how it works

For the owner see section 29 of `USER_GUIDE.md`. This file is for bots and for whoever changes the code.

## Storefronts

Each storefront is a provider in `src/main/ventures/registry.ts` with the same read methods (`VentureProvider` in `src/shared/ventures.ts`). Etsy registers a `CacheProvider` in `src/main/index.ts`. The pages in `src/renderer/src/ventures/` only know the contract, so a second storefront needs one provider, one registration line, and (for a real shop) a syncer that fills the `venture_*` tables with its own `storefront` id.

## Data

- A syncer fills `venture_*` tables every 20 minutes. The pages read only those tables.
- Money is cents. Times are UTC. Buyers are stored as `buyer_<id>` only (Etsy gives no username on a receipt). No email, address or name is stored.
- Fees come from payment ledger entries whose description contains "fee". Fees tied to a receipt count on that order. Other fees (listing fees) count on the dashboard for the day they happened.

## Phone page

`/m/<secret>/ventures/` on the existing phone server. GET only, and only the reads listed in `src/main/ventures/phoneRoutes.ts`. Everything else is 404 or 405. The page is built from the same React screens as the Mac (`ventures.html`).

## B.E.T.H.: draft listings

Both routes need the beth token (or the owner token). Create and change are drafts only: there is no `state` field and a listing that is not a draft is refused with 403 `drafts_only`. Publishing is its own route, below.

- `POST /v1/ventures/etsy/drafts` (MCP tool `create_etsy_draft`)
  - Body: `title` (up to 140 characters), `description`, `tags` (up to 13, each up to 20 characters, letters, numbers, spaces, hyphens and apostrophes only), `priceCents` (at least 20), `images` (up to 10), optional `digitalFile`, optional `quantity`, optional `taxonomyId` (the Etsy category), optional `shippingProfileId` (needed for a physical item).
  - Files: local paths must be inside the Media Root or ELO's `ventures-uploads` folder (symlinks are followed first, so a link out of those folders is refused). Pictures must be .jpg, .jpeg, .png, .gif or .webp. Links must be public https. Every file is at most 20 MB. A bad file is refused with 400 before anything is sent to Etsy.
  - Answer: `{ "id": "...", "state": "draft", "pending": false }`. `pending: true` means no shop is connected yet and the draft is waiting in ELO (id starts with `pending-`).
- `PATCH /v1/ventures/etsy/drafts/{id}` (MCP tool `update_etsy_draft`): any of `title`, `description`, `tags`, `priceCents`, `quantity`, `taxonomyId`, `shippingProfileId`. Pictures and the digital file cannot be changed after the draft is made. ELO asks Etsy for the listing's state first and refuses (403 `drafts_only`) unless it is still a draft.

Send `taxonomyId` on a new draft, or save a default category (and shipping profile) in ELS Ventures, Etsy, Drafts from beth. Without one the draft stays pending and the reason shows in that same box.

If the draft was made on Etsy but a picture did not upload, ELO keeps the Etsy listing id and a retry only finishes the pictures. It never makes a second listing.

- `POST /v1/ventures/etsy/listings/{id}/activate` (MCP tool `activate_etsy_listing`): publishes a draft (sets the state to active on Etsy, which charges the $0.20 listing fee). Allowed for beth and the owner. It only works on a listing that was made through the draft route (ELO remembers those ids) and that Etsy says is still a draft right now. Anything else is refused with 403 `drafts_only`; a draft still waiting for the shop is refused with 409. If Etsy refuses (for example a payment or billing problem) the answer is 502 with Etsy's own message so beth can report it. Answer: `{ "id": "...", "state": "active", "url": "https://www.etsy.com/listing/..." }`. Logged as `ventures.listing.activate`.

Every call, allowed or refused (including a body that fails the schema), is written to the audit log (`ventures.draft.create`, `ventures.draft.update`, `api.denied`) with who, what and when. File paths and file contents are never logged.

## Sharing listings on Facebook Pages (0.22.0)

Code in `src/main/ventures/facebook/` (`rules.ts` safety gates, link and caption; `poster.ts` queue, review, pacing, retries; `publisher.ts` Graph photo post; `store.ts`). Table `venture_facebook_posts` (one row per listing and Page) and `venture_facebook_intents` (what beth asked for on the draft). Settings live in `venture_state` key `facebook_settings`. It never touches the video Queue, Calendar or the Reels adapter.

- Any brand with a Facebook Page connected can be a target. A draft names `facebook.brandIds`, otherwise the default Pages in settings are used. On the Mac, ticking Pages on a listing adds it to the review list.
- Beth sends `postToFacebook`, `mature`, `product`, `aiDisclosure` and a `facebook` block on `create_etsy_draft` or `update_etsy_draft`. They are kept in ELO and not sent to Etsy.
- After a successful `activate_etsy_listing`, ELO queues one photo post per target Page. Facebook can fail without changing the activate answer.
- Gates (cannot be overridden): mature true, mature missing on beth's path, a word on the profanity list (title, tags, description, slug, caption), held slugs `05-iphone-safety-sheets` and `06-iphone-everyday-sheets`. A product outside the usual family safe types is allowed with a warning.
- Defaults: switch off, practice mode on, approve first on, 1 post per Page per day, 4 hours apart, 14 day repeat block, 11:00 to 17:00 Eastern. Retries 5, 15, 60 minutes, then failed and an alert. A dead Meta login stops at once.
- Link: `https://<shop name>.etsy.com/listing/<id>` (Share & Save). Never the www address. No UTM.
- Audit actions: `ventures.facebook.enqueue`, `.approve`, `.skip`, `.post`, `.block`, `.fail`, `.setting`.
- Phase 2a (0.23.0): carousels (up to 4 pictures; Graph: each picture uploaded unpublished with `temporary=true`, then one `/feed` post with `attached_media`) and shop posts (`post_kind` roundup, sale, countdown, tip; `listing_id` is `shop-<kind>-<time>-<brand>`, `refs_json` holds the listings a roundup names). Shop posts use the same review, gates (words, mature, held products, re-checked at posting time), switch, hours and daily limit. Migration 054 adds `images_json`, `title`, `refs_json`. Only the Mac UI creates shop posts so far, there is no agent route yet.
- Phase 2b (0.24.0), all in `src/main/ventures/facebook/`:
  - Agent route `POST /v1/ventures/etsy/facebook/shop-posts` (MCP `create_facebook_shop_post`, beth or owner only). It only queues a post for Josh's review, with web pictures only. It cannot change the switch or the Pages. Audited.
  - Instagram (`publisher.ts` `instagramPublisher`): rows with `platform = 'instagram'`, one per brand that has an Instagram account. Photo or carousel through containers (`/{ig}/media`, poll `status_code`, `/media_publish`). Instagram only takes web pictures, so it uses the Etsy picture addresses (falls back to the listing's cached pictures at posting time). Daily limit is counted per brand and platform.
  - Reels from listing pictures (`slideshow.ts`, `facebookReelPublisher`): ffmpeg builds a 1080x1920 slideshow (3 s per picture, 5 s for one), then start, upload, finish on `/{page}/video_reels`, the same steps as video Reels but on its own. It does not touch the video Queue or `FacebookAdapter`, and the temporary video is always removed.
  - Auto-suggest (`autoSuggest`): a listing that goes live with `mature: false` and no flag is put in the review list for the default Pages.
  - Seasonal countdowns (`calendar.ts`, `autoCountdowns`, `countdownLeadDays` default 14 and 7): once a day, a countdown post is written for any holiday that many days away, using covers of listings whose titles match the holiday words. Each event, year and lead is written once. Holidays are built in (New Year, Valentine's, St. Patrick's, Easter, Mother's Day, Father's Day, Back to school, Halloween, Thanksgiving, Christmas).
- Phase 2c (0.25.0): Instagram Reels from pictures (`publishInstagramReel`, resumable upload to `/{ig}/media` with `media_type=REELS`, same slideshow); link budget mode (`linkBudgetMode` off by default, `monthlyLinkBudget` default 2; posts whose `share_url` is not empty are counted per brand and platform per Eastern calendar month, posts without a link are never limited); read route `GET /v1/ventures/etsy/facebook/posts` (MCP `list_facebook_posts`, beth or owner) with counts by status for the weekly performance note, no captions or tokens.
- Deliberately not built: scheduling inside Meta (`scheduled_publish_time`). ELO posts at the time itself. Meta rejects scheduling a post that uses temporary photos (carousels), a scheduled post cannot be cancelled by ELO once handed off, and the daily pacing already lives in ELO. Revisit only if the Mac is often asleep at posting time. Share & Save refund detection in the Etsy ledger is also unverified and not built.

## Etsy facts the code relies on (checked against Etsy's published OpenAPI)

- `x-api-key` is `keystring:shared_secret`.
- OAuth 2.0 with PKCE (S256). Scopes `listings_r listings_w transactions_r shops_r profile_r`. The redirect address must be registered on the app: `http://localhost:38487/callback`.
- Access tokens last 1 hour. ELO refreshes five minutes early. Refresh tokens last 90 days, so ELO shows "sign in again" if it is idle longer than that.
- Listing objects have no view count in the published schema. If Etsy sends `views` ELO shows it, otherwise 0.
