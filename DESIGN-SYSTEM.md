# NovaPeptides — Clinical-Premium Design System (2026 rebuild)

Direction locked with Josh: elevate the current static stack (no framework migration), clinical-premium biotech aesthetic (benchmark Oura / Function Health / Eight Sleep / Whoop / Levels / Momentous), **green/navy anchor kept** (brand anchor is the teal-green `#12787e` + navy `#0b3b3f`), direct-checkout is the hero CTA, light-touch copy, keep Pepology, roll out in vetted waves on preview.

## Typography (the #1 premium signal)
- Display/headlines: **Fraunces** (optical serif) weights 400/500/600, negative tracking (-0.015em), line-height 1.05-1.15.
- Body/UI: **Inter** 400/500/600.
- Data/numbers: **IBM Plex Mono** + `font-variant-numeric: tabular-nums` for ALL prices, dosages, batch IDs, ratings. (The WHOOP/DINPro "instrument" move.)
- Eyebrows are the only uppercase (+0.12em). Body never tracks, never below 1.5 line-height.

## Colour (green = a verb, not decoration; <=10% of any viewport)
- Canvas: warm off-white (not pure #fff). Surface slightly brighter than canvas. Ink near-black with green undertone (not #000). Hairline lines.
- Anchor teal-green `#12787e` + navy `#0b3b3f` for primary action + dark sections only. One restrained accent (muted brass for lab/verified). Desaturated clinical semantics (error not #f00).

## Spacing / layout / radii
- 8pt scale (already in :root as --space-*). Max width 1200px; prose caps ~680px. Section rhythm consistent (don't drift). Grid `repeat(auto-fill,minmax(280px,1fr))` gap 24px.
- Radii restrained: cards 8px, panels 12px CEILING, pills only for tiny status chips. Big soft corners everywhere = the #1 AI tell.

## Buttons (restraint = premium)
- Primary: flat green fill, darken one step on hover, 1px press down. No gradients, no glow shadow, no scale(1.05). Secondary: outline on ink. Ghost: underlined text + chevron. Heights 40/48/54.

## Product cards
- 1:1 image on clean surface (never bg-remove), one trust chip (mono, e.g. COA VERIFIED / 99.2% PURITY), name (Inter 600), dosage sub (muted), price (mono tabular), real rating only, CTA (secondary at rest -> green on card hover). Flat at rest; subtle lift + hairline on hover only.

## CVR playbook (highest-impact first)
1. PDP: aggregate rating + verified-review count directly under the H1, above the fold (+15-25% ATC; verified badge +35-45% in health).
2. PDP: trust row stapled directly under Add-to-Cart (CoA on every batch / AU owned / same-day dispatch / PayID).
3. Mobile sticky add-to-cart bar (+~14% ATC mobile), 48px+ targets.
4. Checkout: transparent total + shipping shown in cart before checkout (surprise cost = 39-48% of abandonment). Guest checkout, minimal fields.
5. Homepage: one clear promise + primary "Shop peptides" CTA (WhatsApp subordinate), trust bar under hero, fast funnel to grid.
6. Shop card: price + rating + direct Add on the card; sort/filter; eager first-row images.
7. Cart: free-shipping progress bar (+12-18% AOV, -18-25% abandonment) + Stack & Save reward ladder + Full Kit value-frame upsell. Track revenue-per-visitor.
8. PDP order below fold: compound transparency -> COA block (real cert only) -> photo/video reviews (up to 10x vs text) -> shipping clarity -> FAQ -> cross-sell.
9. PayID UX: frame as instant bank-grade, show the 4 steps before commit, inline security note, keep Visa/MC/PayID/AusPost marks but never imply card checkout (ACCC).
10. Micro-copy: "Add to cart" -> "Secure checkout"; reassurance "Independent lab-tested. Ships today from Australia."; honest stock/urgency only.

## The de-AI rules (what to NEVER do)
No purple/violet gradients or multi-stop hero gradients; no emoji in UI chrome (line icons only); left-align body/cards/reviews (center only short hero lines + single CTAs); radii <=12px; no glassmorphism/frosted cards; flat at rest, one hover shadow only; warm ink on warm canvas not #000/#fff; three type faces not one; numbers in mono+tabular; desaturated semantics; no fake "as seen on"; feature rows left-aligned with hairline dividers not centered icon-in-circle grids.

## Wave rollout (preview -> ship, verify checkout + rankings + ad funnels each time)
Wave 1 foundation (type + canvas + mono numbers + colour discipline) -> Wave 2 PDP (CVR) -> Wave 3 shop grid + cards -> Wave 4 cart + checkout -> Wave 5 homepage polish + trust system -> long tail (blog, locations, footer).
