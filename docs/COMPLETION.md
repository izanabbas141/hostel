# Completion report

Version 2.0.0, 27 December 2026. "Tested" means automated tests on this computer with invented records, in a temporary database, and in Microsoft Edge at five screen widths. "Not tested live" means it is built and tested here, but not with the real device, account or person it needs.

## By feature

| Feature | State | Notes |
|---|---|---|
| Sign-in, roles, authenticator, recovery codes, sessions | Working and tested | Every restricted address is tried with every role |
| Audit log | Working and tested | Leaves out passwords and full CNIC |
| Encrypted daily backups and restore | Working and tested | A restore was also proved on the live data at each upgrade |
| Second backup copy on another disk | Working, not tested live | Tested with a folder. Nobody has connected a USB drive or synced folder yet |
| Fee plans, monthly invoices, payments, late fees, reversals, deposits | Working and tested | All worked examples from the brief pass |
| Check-out prepared by staff, approved by the owner | Working and tested | |
| Receipts and invoices on A4 and thermal paper | Working, not tested live | Checked on screen and in print view. No real printer was used |
| WhatsApp reminders | Working, not tested live | The link and text are tested. No message was sent |
| Expenses, approvals, bill photos, salaries, advances, monthly bills | Working and tested | A real phone camera was not used |
| Budgets, accounts, cash count, month close, reports | Working and tested | CSV files were not opened in Excel |
| Bed map, bookings, room moves, inquiries | Working and tested | Two people cannot get the same bed, also at the same moment |
| Complaints, register, leave, visitors, mess, kitchen stock, notices | Working and tested | |
| Documents and CNIC, encrypted | Working and tested | |
| Resident portal in English and Urdu | Working and tested | The Urdu is machine-written. A person who reads Urdu well must check it |
| Public website in English and Urdu | Working and tested | It has the first website's design and words. Pictures are marked as samples until the owner adds real photos |
| Dark theme, quick search | Working and tested | |
| HTTPS deployment | Working, not tested live | The settings are tested. No public server or domain was used |
| Assistant: answers from the database, privacy and safety | Working and tested | |
| Assistant: understanding of questions | Working, **target missed** | 0.83 instead of 0.90. See below |
| Assistant: friendlier wording by a language model | Connection built, model not built | Tested with a stand-in. No language model was trained or run |
| Demo records | Working and tested | |

## The assistant's score

**The target is not met.** It was 0.90 overall and 0.85 in each language. English and Urdu reach 0.85. Roman Urdu and the overall score do not. The target was not lowered.

Macro F1 on the 315 test questions, 5 for each subject in each language:

| | All | English | Urdu | Roman Urdu |
|---|---|---|---|---|
| **Final model, second and last test run** | **0.833** | **0.860** | **0.872** | **0.762** |
| First model, first test run | 0.778 | 0.882 | 0.789 | 0.660 |
| Simple model alone, with the final examples | 0.733 | 0.723 | 0.659 | 0.810 |
| Target | 0.900 | 0.850 | 0.850 | 0.850 |

- **When it answers directly it is right 95% of the time.** It answers 56% of the test questions directly. For the others it asks a short question with two likely subjects and the office's contact.
- **Speed on this laptop's processor:** 24 ms in the middle, 34 ms for the slowest 5%, 48 ms at most. The first question after a start takes about 1 second longer. The target of 500 ms is met.
- **The test set was scored twice with a fine-tuned model.** After the first run, more examples were written, knowing only the four scores and not the questions or mistakes. So the second score may be slightly kind.

Details are in the [model card](../assistant/MODEL_CARD.md). Real questions, checked by the owner and by an Urdu speaker, are the best way to improve it.

## What the owner still has to give

Nothing here was guessed. Each one shows as "not set" or stays hidden until it is entered.

- Phone, WhatsApp, email, address and Google Maps link
- Usual due day, grace days, late fee, rounding and payment instructions
- The largest bill a manager may approve, monthly budgets and opening balances
- Rooms with building, floor and beds, and the real price of each type
- Staff and salaries
- Last time to change a meal, and how long to keep documents
- House rules, questions and answers, facilities that are true, and real photos

## What a person still has to do

- Read all Urdu text: website, portal, assistant and the owner guide
- Read the assistant's Urdu and Roman Urdu example questions, and add real ones after removing personal details
- Copy the encryption key away from this computer, and set up a second backup copy
- Print one receipt, send one WhatsApp reminder and photograph one bill with a phone
