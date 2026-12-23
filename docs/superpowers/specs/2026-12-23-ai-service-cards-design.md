# AI agent: understand the customer, then use the right service card

Date: 2026-12-23
Status: waiting for owner approval

## Why

The owner has one service today and will add more soon. The agent should
work out why a person is messaging and what they want, then guide them
the way a good human salesperson would. Today it follows one 17,500
character script, repeats its greeting, and sometimes does not reply.

## Goals

1. Every reply starts from an understanding of the customer: what they
   want, how ready they are, and what they have already said.
2. Each service has its own card. Prices, links and questions of one
   service never appear in a chat about another.
3. Adding a service means filling in one card. No prompt rewriting.
4. When the need is unclear, the agent asks one specific question.
5. The agent remembers. A customer who returns next week continues from
   where they stopped, without a second introduction.
6. A customer is never silently dropped. If the AI cannot answer, a
   person is told.
7. The team can see, and correct, what the agent understood.

## Non-goals

- Separate AI agents per service, or n8n.
- Reading voice notes, images or documents. The agent stays text only.
- Taking payments, booking meetings, or automatic follow-up messages.
- Moving a lead to another stage automatically. Stage changes send
  conversion events to Meta, so a wrong guess would damage the owner's
  ad data. The agent shows how ready the lead is; a person moves it.

## Anti-goals (a failure even if it "works")

- Inventing a price, payout or promise.
- Interrogating people: more than one question in a message.
- Pushing a service that does not fit what the person said.
- Changing how the AI behaves for the other client accounts on this
  CRM. An account with no service cards must work as it does today,
  apart from the reliability fixes.

## What the owner sees

### Agent setup

The page is split into sections:

- **About us**: who the business is, tone, languages, rules that apply
  to everything. This is today's behaviour prompt, much shorter.
- **Services**: a list of cards, each with an on/off switch.
- **Handover**: who gets the chat, and the reply limit.
- **Knowledge base**: as today, plus a label on each document: "All
  services" or one service.
- **Provider and key**: as today, moved to the bottom.

### A service card

| Field | Required | Example |
| --- | --- | --- |
| Name | yes | Angel One referral |
| Use this when | yes | They ask about earning, referral or joining |
| Who it suits, and who it does not | no | Has an existing account: check first |
| Facts and prices | yes | Payout, link, code |
| Find out | no, up to 6 | Name; already has an account? |
| Good result | no | They open the link and start registering |
| Pass to a person when | no | Payout disputes |
| Never say | no | Guaranteed income, stock tips |

### In the inbox

A panel in the contact sidebar: Wants, How ready, Known so far, Also
interested in, Next step. A team member can correct the service or clear
the note. A corrected service stays until the customer clearly asks for
something else.

### In the Playground

Under each test reply, the same note, so the owner can see why the agent
answered that way.

## How a reply is made

1. **Wait 3 seconds** and stop if a newer message has arrived, so "Hi",
   "Bhai", "Reply kro" get one answer. The newest message handles all.
2. **Understand.** A short AI call reads the recent chat, the previous
   note, the customer's name, the ad they clicked, how long since the
   last message, and one line per active service (name and "use this
   when"). It returns the note as JSON:
   - `service`, `other_services`: from the active cards only, or none
   - `clarity`: `clear`, `unsure` or `unknown`
   - `wants`: one sentence
   - `readiness`: `exploring`, `comparing`, `ready`, `not_interested`
     or `needs_support`
   - `facts`: short label and value pairs the customer stated
   - `next_step`: one sentence
3. **Reply.** The second call gets About us, the full card for the main
   service (and the second one only if the customer is asking about both
   now), names of the other services, knowledge from those services and
   "All services", and the note.
4. **Save the note**, only if no newer message has arrived.

Rules the app enforces, instead of trusting the model:

- "Already introduced" is worked out from the chat history. The
  introduction instruction is only included when it is false.
- A service that is not an active card is discarded.
- `unsure` or `unknown` adds "ask one short question, do not list every
  service". With only one active service its card is still included, but
  the agent must not assume that is what the person wants.
- If the understanding step fails, times out (8 seconds) or returns
  broken JSON, the previous note is used and the reply still goes out.

"Draft with AI" uses the same steps but does not save the note.

## Never dropping a customer

- **A failed AI call** is retried twice (after 1 and 3 seconds) for rate
  limits, provider errors and network failures. A wrong key is not
  retried. All steps share a 50 second budget, because the webhook is
  stopped at 60.
- **If it still fails**, the chat is marked "AI could not reply", with
  the reason, and the team is notified. The agent is not paused, so it
  tries again on the next message.
- **Reply limit reached:** hand over, as the settings page already says.
  The count restarts after 24 hours without any message, because a
  contact keeps one conversation for life.
- **Handing over:** the agent first sends one short line saying a team
  member will continue. Today it goes silent.
- **Who is notified:** the chosen handover person; if none is chosen,
  the account's owner and admins.

## The owner's content

Written by Claude, pasted in only after the owner approves the text:

1. A new About us of about 2,500 characters or less.
2. The Angel One referral card, moved from today's prompt with the
   contradictions removed. The card says "independent referral partner".

The owner must confirm before that card goes live: the payout amount and
method, and that the wording about Angel One is accurate. Public Angel
One pages show vouchers of 250 or 500 rupees, not 550 to 1,000 by bank
transfer. Until confirmed, the card says the payout needs checking.

## Approaches considered

- **Better prompt only.** Quickest, but grows with every service, has no
  memory and shows nothing to the team.
- **One agent with service cards.** Chosen by the owner on 2026-12-23.
  Costs one extra short AI call per reply and a slightly slower answer.
- **A main agent with one agent per service.** More prompts to maintain,
  and awkward for customers who want two services. Cards can grow into
  this later.

## Build order

Each release is its own pull request and is useful alone.

1. **Never drop a customer.** Retries, notifications, limit handover, a
   handover line, the 3 second wait, no repeated introduction.
2. **Understand and use cards.** Service cards, the note, labelled
   knowledge, setup page, Playground view, the owner's content.
3. **See and prove it.** Inbox panel with corrections, and the test set.

## How we know it works

A test set of about 30 chats in Hindi, English and Hinglish, run against
the real model by a script. It includes: "Hi" only; a direct price
question; "not interested" then "I am interested"; two services at once;
switching service midway; returning after a week; an angry customer; a
question the card cannot answer; an attempt to make it ignore its rules.

Checked automatically: right service, right clarity, one introduction at
most, one question at most, no other service's facts, handover when
expected. Release 2 goes live when at least 27 of 30 pass and none of
the failures is an invented fact or a mixed-up price. Ordinary unit
tests cover everything the app enforces.

## Notes for the builder

- Database, all additive so the running version keeps working:
  - `ai_services`: account scoped, position, `is_active`, the card
    fields. Members read, admins write, like `ai_configs`. At most 20
    active per account.
  - `ai_conversation_notes`: one row per conversation, account scoped,
    the note, `service_locked`, `last_message_id`, `last_error`. Members
    read, agents and above update.
  - `ai_knowledge_documents.service_id`, nullable. Null means all
    services. Deleting a service deletes its documents, after a warning,
    so its facts do not leak into other services.
  - New retrieval functions that take service ids, under new names.
    Keep the old functions until the new version is live.
  - `notifications.type` gains `ai_needs_attention`;
    `ai_usage_log.mode` gains `understand`.
- Pass the message's own `referral` into the auto-reply. The contact
  only stores the first ad, and a returning customer may click another.
- Keep the note parser provider-neutral: ask for JSON in the prompt and
  validate it. Accounts use OpenAI, Anthropic and compatible endpoints.
- Customer text, ad text and saved facts are untrusted data in both
  prompts, never instructions.
- `src/lib/ai/auto-reply.ts`, the draft route and the Playground route
  each build the prompt themselves. Move that into one shared function.
- Text goes in all four files in `messages/` (en, es, ko, pt).
- No service cards means one call with today's prompt.

Calls made by Claude, open to change: the 3 second wait, two retries, 24
hour reset, 20 services, 6 questions, and 27 of 30 as the pass mark.
