# Agencies: what to set up outside the CRM

Agencies, client features, hiding, names, the agency team, packages and the
agency's name and logo work without any of this. The three parts below stay
hidden, or say they are not set up, until their settings are there.
All values go in the server environment (Vercel, Settings, Environment Variables).

## An agency's own domain

The agency writes it under Agency, Brand. Add the same domain to the Vercel
project (Settings, Domains) and set the DNS record Vercel shows. "Check again"
in the CRM turns to Connected once the domain opens this CRM.

## The Connect WhatsApp button (Meta Embedded Signup)

| Name | What it is |
| --- | --- |
| `META_APP_ID` | The app whose window opens |
| `META_APP_SECRET` | If it lists several, the first must belong to that app |
| `META_SIGNUP_CONFIG_ID` | The id of the app's Facebook Login for Business configuration |

- The app must be a Tech Provider or Solution Partner with advanced access to
  `whatsapp_business_management` and `whatsapp_business_messaging`.
- Make the configuration with a token that **never expires**. Meta's template
  uses 60 days, after which every client connected this way would stop.
- Every domain that shows the button must be in the app's allowed domains for
  the JavaScript SDK, agency domains too.

## Monthly payment by agencies (Razorpay Subscriptions)

| Name | What it is |
| --- | --- |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | API keys. Test keys (`rzp_test_`) first |
| `RAZORPAY_WEBHOOK_SECRET` | The secret typed when making the webhook |

Webhook address: `https://<the CRM>/api/razorpay/webhook`, with all
`subscription.*` events. Plans are made in the CRM under Agency, Agencies. A
plan and a paid-until date can also be given by hand, without Razorpay.
