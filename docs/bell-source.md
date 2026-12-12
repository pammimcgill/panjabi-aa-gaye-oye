# Bell Performing Arts Centre collector
Bell's former TheatreManager address returns HTTP 530. The collector uses Bell's public Spektrix events, instances, and instance price-list endpoints. It filters the venue's catalog through the normal site rules, retains a distinct ID for each performance, and skips all-day passes and bundles. It follows up to five event records and reads up to five price lists per normal refresh, within the shared request budget.

Prices are the published CAD default Standard ticket tiers, not confirmed seat availability. The event page shows a single price or a range when present, without generating structured-data offers. No price is shown for unknown data or past events. Performance times use the box office's UTC timestamp, displayed in Surrey's time zone on the detail page.

## Approved rollout only
Apply the additive `0006_bell_ticket_prices.sql` migration to D1 from this revision **before merging**. A push to main deploys automatically, but push-triggered deploys do not apply migrations. Existing collectors and reads are unaffected before the migration; the Bell collector needs it to store entries. Do not use a branch workflow dispatch solely for migration, since that workflow also deploys.

After deployment, allow a Vancouver-venues collection run and check `/api/sources` and `/api/events?q=Colours%20of%20Punjab`. Verify the two December 19 performances (noon and 6:30 p.m. in Surrey, CAD 35 each) and no third listing for the all-day pass. The box office is the time source; the presenter has advertised different times. Qawwali Maestros on January 10 is a second price-range check (CAD 40.95–317.60 at development time). Listings and price tiers can change.
