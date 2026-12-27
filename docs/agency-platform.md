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

## AI calling

Everything below is done by the platform's owner under Agency, Calling models.
Agencies and clients never see which company makes the voice; do not write it
into a model's name either.

1. In the Sarvam account make an agent. Paste the text from "Instructions to
   paste" in the model's form. Add the input variables `customer_name`,
   `business_name`, `script`, `knowledge` and the output variables `summary`,
   `interest`, `do_not_call`. Set the longest call to the same minutes as in
   the CRM: only that many are held from the balance.
2. Get a phone number and its connection there (needs KYC). Calls made by an AI
   must be declared to the telecom company, and sales calls to people who did
   not ask need a 140 number.
3. In the CRM: connect the account (organisation, workspace, API key, calls at
   once), add the model with your cost and price, add the number and give it to
   an agency. The agency gives it to a client under Agency, Calling.
4. The client chooses the model and writes what the AI says under AI Agent, AI
   calling. Then every lead has an "AI call" button.

**Before a client or another agency may use a model** you need Sarvam's written
permission to resell. Until "allowed me in writing" is ticked, a model works
only in your own CRM.

**Balance.** Every call is paid from the client's balance, and for other
agencies also from the agency's balance with you. Clients of your own agency
and other agencies pay online through a Razorpay payment page: the same keys as
above, and `payment_link.paid` ticked in the webhook. Without Razorpay, money is
added by hand. Prices are before tax: GST and invoices are not made by the CRM.

A result that never comes is given up after a while and its money is free
again. A model that is switched off stops new calls; the client must choose
another one, because another one may cost more.
