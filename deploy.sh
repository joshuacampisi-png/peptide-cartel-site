#!/usr/bin/env bash
# One-command deploy: rebuild all generators, ship to Railway, auto-notify IndexNow.
set -e
node build-commerce.js                                                                                                       # catalogue -> shop-data.js (search index) + shop grid + PDPs + homepage featured
node build-equipment.js                                                                                                      # catalogue -> equipment.html static grid (so a new equipment item shows on its own page too)
node build-blogs.js && node build-pages.js && node build-articles.js && node build-citypeptide.js && node build-locations.js  # sitemap LAST
node build-version-sync.js                                                                                                   # align every page's ?v= to the catalogue hash so a new product reaches EVERY search bar (never stale)
railway up --ci
node submit-indexnow.js
