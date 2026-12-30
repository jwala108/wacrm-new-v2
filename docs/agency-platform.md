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
   the CRM.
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

**Paying.** Calls go on the monthly bill, see below. A result that never comes
is given up after a while and costs nothing.

A model that is switched off stops new calls; the client must choose
another one, because another one may cost more.

## AI models for chat and Exam

Under Agency, AI models, by the platform's owner:

1. New key: the company and its API key. The key is checked first.
2. Add models: your own name for each, what it costs you and what clients pay,
   per million tokens, for text read and text written apart. Clients and
   agencies see only your name and your price.
3. Tick "Checks the answers in Exam and Lab" on one model; it also plays the test
   customers in Lab. A strong one checks best.

A client then picks one of these models under AI Agent. Clients who have a key
of their own keep it, and are not billed for it.

**Own keys.** "Let agencies use their own AI key" is the switch for the whole
platform, and each agency has one of its own below it. When both are on, the agency adds its own keys and models under Agency,
AI models; its clients move to them and get no chatbot bill from the platform.

## Exam

AI Agent, Test, Exam, for owners and admins. Questions are written from the
knowledge base. While the agent answers customers, changes to "How it talks",
the knowledge base and the model are kept as a draft; Go live opens when an exam
on exactly that draft has 90% right. Exams run on the server every minute, so
the page may be closed.

## Lab

AI Agent, Test, Lab, for owners and admins. Six ready customers, fitted to the
knowledge base, and up to 10 of the client's own each chat with the AI agent;
nothing is sent on WhatsApp. One model judges each chat out of 100: right
answers 40, moving the customer on 30, manner 20, handing over 10. An invented
fact caps a chat at 50. The draft is tested when there is one; a fix goes into
the draft. Lab does not decide whether Go live opens, Exam does.

Test customers and scores run on the model ticked above and are on the monthly
AI bill, also for a client whose agent has a key of its own.

In the inbox, "Make a test customer" in the menu of a chat turns it into one,
without the name, numbers and links of the real customer.

## Monthly bills

Chatbot, Exam, Lab and calling in one month (India time) make one bill, written on
the 1st after 3 in the morning. Clients of your own agency, and other agencies
for all of their clients, get theirs from you; an agency's clients get theirs
from that agency. Money left on an old calling balance is taken off first.

- Paying online uses the Razorpay keys from above, with `payment_link.paid`
  ticked in the webhook. An agency marks its clients' bills as paid by hand.
- "Stop the AI of a client who does not pay" is under Agency, AI models. It is on
  Never until you choose a number of days.
- Prices are before tax: GST and invoices are not made by the CRM.
