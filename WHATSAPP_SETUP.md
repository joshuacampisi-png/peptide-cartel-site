# Peptide Cartel — Automated WhatsApp replies

Outbound WhatsApp is handled by `api/lib/notifyWhatsapp.js` using the Meta
WhatsApp Cloud API. It is **env-gated**: with no credentials set, every call is
a safe no-op, so the backend can ship now and activate the day the retailer's
WhatsApp number goes live.

## To activate (once the number + Meta API access exist)
Set these env vars on the backend (Railway):

| Var | What |
|-----|------|
| `WHATSAPP_TOKEN` | Meta WhatsApp Cloud API permanent access token |
| `WHATSAPP_PHONE_ID` | The **Phone number ID** from Meta > WhatsApp > API Setup (not the phone number) |
| `WHATSAPP_FROM_LABEL` | Optional display name in copy (default "Peptide Cartel") |
| `WHATSAPP_USE_TEMPLATES` | `1` to route proactive messages through approved templates |

Get these from business.facebook.com → WhatsApp → API Setup (a Meta Business
account + the retailer's number registered to WhatsApp Business).

## What fires
- **Order marked Paid** → `sendOrderConfirmation(phone, {ref, firstName, totalLabel})`
- **Order marked Shipped / tracking set** → `sendShipped(phone, {ref, firstName}, {carrier, number})`
- **Dashboard reply** → `sendReply(phone, message)` (free-form, inside WhatsApp's 24h window)

## Where to wire (at backend deploy, verified live)
In the admin order route that marks an order paid and the one that sets
tracking (calls `orderStore.setTracking`), pass the customer phone (read from
the encrypted order record) into the matching function above, inside a
try/catch. Because the module never throws and is env-gated, these calls are
inert until creds are set.

## Proactive messages & the 24h rule
Meta only allows free-form text within 24h of the customer's last message.
Business-initiated confirmations/dispatch outside that window need pre-approved
templates (`order_confirmation`, `order_shipped`). Register them in Meta, set
`WHATSAPP_USE_TEMPLATES=1`, and the module sends templates automatically.
