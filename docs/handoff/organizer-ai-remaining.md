# Organizer AI Assistant — Handoff & Remaining Work

> **Status**: `feature/organizer-ai-assistant` merged with `origin/staging` in commit `1933733cf`; merged into staging by PR #29 (`a984021`).  
> **Last verified**: Commit `17a` + `origin/staging` merge resolution (`tsc --noEmit` clean, `eslint` clean, AI & promo suites passing); verified before the staging merge, merged into staging via PR #29 (`a984021`).

---

## 1. What Is Built and Merged

- **Core Engine** (`lib/ai/organizer-assistant-engine.ts`):
  - Multi-step tool-calling loop (`MAX_TOOL_STEPS = 2`) with `TOOL_CALL_MAX_TOKENS = 2048` and `SUMMARY_MAX_TOKENS = 1500`.
  - Compacted prompt (`NOTES_PROMPT_BUDGET_CHARS = 3000`, `history.slice(-6)`, trimmed rules, unused `ORGANIZER_ASSISTANT_SYSTEM_PROMPT` removed).
  - Greeting/small-talk short-circuit (`lib/ai/greeting.ts`), deterministic store-hours shortcut (step 4b), ask-first conversational-note shortcut (step 4c), and multi-segment hours-to-model routing (Gap 30).
- **Action & Read Registry** (`lib/ai/registry/`):
  - Five write actions:
    1. `setMenuItemSoldOut` (free immediate write, `ENTITY_ROLES_CONTENT_WRITE`, `hasMenu` gated).
    2. `proposePromoCode` (approval proposal, `ENTITY_ROLES_MANAGE`, `hasProducts` gated).
    3. `proposePriceChange` (approval proposal, `menu_items` only, `ENTITY_ROLES_MANAGE`).
    4. `proposeKnowledgeNote` (approval proposal, owner-words verbatim extraction).
    5. `proposeStoreHours` (approval proposal, deterministic parser, `hasWebsite` gated).
  - Generic read tools (`list_records`, `count_records`, `sum_records`, `get_record` in `lib/ai/registry/generic-reads.ts`) using `resolveScopeIn` with `.eq()` for single-value/direct scopes and `.in()` for multi-value indirect scopes, capped by `SUM_ROW_CEILING = 10000` and `SUPABASE_EFFECTIVE_ROW_CAP = 1000` (`truncated: true` reporting).
- **Safety & Governance**:
  - Input screening (`lib/ai/input-guard.ts`), output PII/tool-leak screening (`lib/ai/output-guard.ts`), kill switches (`lib/ai/kill-switch.ts` — global, org, and writes pause), fail-closed dual-bucket rate limiting (`lib/ai/ai-rate-limit.ts` — chat + confirm), column allowlists & money denylist (`lib/ai/registry/column-policy.ts`), RBAC (`lib/entity-auth.ts`), and tenant isolation rooted in `organizers.id`.
- **EN/FR Support**:
  - Fixed-text catalog (`lib/ai/messages.ts`), locale resolution (`lib/ai/locale.ts`), and per-message owner language detection (`detectOwnerMessageLocale` in `lib/ai/conversational-note.ts`) for capacity messages, ask-first prompts/buttons, and pending-hours re-asks.
- **Ask-First Notes (Single, List, & Buttons)**:
  - Deterministic detection (`lib/ai/conversational-note.ts`, `lib/ai/note-command.ts`) for declarative statements and multi-statement lists (up to 5 candidates).
  - One-tap Save / Don't save buttons (`lib/ai/ask-first-buttons.ts` + `OrganizerAiChat.tsx`) with synchronous ref double-click guard.
  - Note-command classifier (`lib/ai/note-command.ts`) covering EN/FR directives including `Note qu'on...`, `Add a note that...` (consuming `"that"`), and `Remember we close...` (without colon, while rejecting `"Remember our policy"` and `"Remember to close at 6"`).
- **Note Retrieval**:
  - Budget-based contextual retrieval (`selectNotesForPrompt` in `lib/ai/organizer-knowledge.ts`, `NOTES_PROMPT_BUDGET_CHARS = 3000`): includes all notes when under budget, accent-insensitive keyword ranking over budget, and automatic fallback to most recent notes when nothing scores.
  - Diagnostic metadata persisted on outbound AI messages (`notes_total`, `notes_included`, `notes_included_mode`).
- **Provider Failover & Diagnostics**:
  - `classifyProviderError` (`lib/ai/provider-error-diagnostics.ts`) classifies `http_402`, `http_429`, `http_5xx` (500–599), `timeout`, and `other` (preserving `httpStatus` without leaking raw error bodies).
  - Single automatic retry on the alternate configured provider (`lib/ai/organizer-assistant-engine.ts`) for `http_402`, `http_429`, `http_5xx`, and `timeout` when `!hasSideEffects` and `!AI_PROVIDER_FAILOVER_DISABLED`.
  - Diagnostic metadata persisted (`provider_error_code`, `provider_error_status`, `provider_used`).
- **Hours Follow-Up & French Hours** (`lib/ai/organizer-hours-intent.ts`):
  - Pending hours clarification (`"What time should X be open?"`): bare `yes`/`no`/`ok`/`oui`/`non` returns a deterministic EN/FR re-ask (`kind: "ask"`), and a time-only follow-up (`"9am"`, `"6pm"`, `"9h"`) completes the instruction into a proposal.
  - French hours support: full French day names (`lundi`–`dimanche`), `18h` / `18h30` / `midi` / `minuit`, `"de 9h à 17h"`, and verbs `ferme`/`fermez`/`fermons`/`ouvre`/`ouvrez`/`ouvrons` (excluding participles).

---

## 2. Known Gaps

1. **Multi-day / multi-range hours**: An hours message with two days and two different ranges applies the first range to both days.
2. **French `"18h"` in `hasExplicitTime`**: `hasExplicitTime` in `lib/ai/conversational-note.ts` does not yet recognize French `"18h"` notation (unlike `EXPLICIT_TIME_LOCAL_RE` in `organizer-hours-intent.ts`).
3. **Bare `"no"` on pending hours question**: Replying bare `"no"` while an hours clarification is pending triggers the deterministic re-ask instead of cancelling the pending hours question.
4. **Hours replies are English-only**: Deterministic hours success/error/clarification templates in `proposeStoreHours` (`lib/ai/organizer-tools.ts`) and step 4b (`lib/ai/organizer-assistant-engine.ts`) are English-only (except the bare `oui`/`non` re-ask).
5. **Proposal cards do not persist across reload**: `OrganizerAiChat` starts with a fresh client message list on mount; previously generated `ActionProposalCard`s are not rehydrated inline into conversation history after a page reload (`additional_proposal_ids` is stored on the message row for future rehydration).
6. **Dictation without capitals**: `SEGMENT_SPLIT_RE` in `lib/ai/conversational-note.ts` requires an uppercase letter after `.!?`, so lowercase dictated multi-sentence messages do not split into separate note candidates.
7. **Knowledge tab strings are English-only**: `components/dashboard/ai/KnowledgeTab.tsx` has hardcoded English labels, placeholders, and dialogs.
8. **Model `"not on file"` menu answers**: The model can occasionally answer from memory or say `"not on file"` for menu queries instead of calling `searchMenu` first.
9. **Tool schema token overhead**: Tool schemas add ~2,700 tokens (~10,947 chars for 17 restaurant tools) on every request.

---

## 3. Deferred Hardening (Planned for 17b / Later)

1. **`price_change` existence check**: `executePriceChange` (`lib/ai/registry/actions/price-change-executor.ts`) does not yet check `.select("id")` on update, so an item deleted between propose and confirm can silently succeed (blocked on updating `organizer-ai-round1.test.cjs` mock).
2. **`price_change` `itemId` UUID check**: `PRICE_CHANGE_ACTION.fields.itemId` (`lib/ai/registry/actions/price-change.ts`) only checks non-empty string (blocked on updating `"item-1"`/`"prod-own"` fixtures in `organizer-ai-round1.test.cjs` and `confirm-registry.test.cjs`).
3. **Sold-out rate limit**: `setMenuItemSoldOut` executes immediately as a free action and is not subject to `checkConfirmRateLimit` (only `checkChatRateLimit` at turn start).

---

## 4. Not Yet Verified Live

- Live end-to-end verification is still pending for:
  - `price_change` confirm flow
  - `setMenuItemSoldOut` immediate write
  - `generic-reads` (`count_records`, `sum_records`, `list_records`)
  - Automatic provider failover (`primary` -> `fallback`)
- **Blocker on free tiers**: The free `GEMINI_API_KEY` times out at 15s, and the free `OPENROUTER_API_KEY` tier rejects the full prompt+schema size.

---

## 5. Configuration & Environment Variables

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | Gemini API key (checked for presence by failover) |
| `GEMINI_MODEL` | Model override (e.g. `GEMINI_MODEL=gemini-3.8-flash`) |
| `AI_PROVIDER_DEFAULT` | Default provider selection (`gemini` or `openrouter`) |
| `OPENROUTER_API_KEY` | OpenRouter API key (checked for presence by failover) |
| `AI_PROVIDER_FAILOVER_DISABLED` | Set `"true"` to disable automatic provider failover |

---

## 6. Roadmap (In Order)

1. **UI redesign (18a/18b/18c)**: Full-screen chat without Assistant/Knowledge tabs, settings gear -> dedicated AI settings page (searchable Knowledge notes, `"N of 100"`, read-only business settings, collapsed Business Profile), per-business-type EN/FR suggestion chips, working/stop state, mic & reserved paperclip slots, copy fixes.
2. **Voice input**: Browser speech recognition; transcribed text lands in the input box and the owner presses send.
3. **Gemini timeout setting (17b)**: Proposed configurable timeout (not yet built).
4. **Create menu item**: Action proposal + executor for adding new menu items.
5. **Events and fundraising reads**: Requires capability flags and a `ticket_orders` RLS check.
6. **Rental and fleet actions**: Write proposals for rental/fleet workflows.
7. **Clinic and travel**: Domain support for clinic appointments and travel/tour operators.
8. **French strings**: Full FR localization of Knowledge tab, hours replies, and remaining UI chrome.
9. **File upload into knowledge**: Shared pipeline for chat attach and Knowledge upload — server text extraction, OCR for scanned PDFs, input screening, notes proposed through existing confirm cards, 100-note and 1,500-char limits, private storage.
10. **Voice replies**: Optional TTS playback for assistant replies.
11. **Model classifier (15d-1, deferred)**: Lightweight classifier for ambiguous intents.
12. **Daily summary**: Scheduled/proactive daily business digest.
13. **Undo**: Reverting recently confirmed AI actions.
14. **Business selector**: Multi-business switching within an org workspace.
15. **Customer-facing assistant**: Separate WhatsApp / Facebook Messenger project.

---

## 7. Platform Items Outside the AI

- **Comms migration 273**: Pending deployment/verification.
- **Migration 276 on production**: Needs production application/verification.
- **Staff and inventory merge**: Merged `origin/staging` into `feature/organizer-ai-assistant` in commit `1933733cf`; merged into staging by PR #29 (`a984021`).
- **POS import**: Staging/import pipeline from `origin/staging` (migrations 281, 287–289).
