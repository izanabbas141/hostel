# Model card: the hostel assistant

## What it does

It reads one question in English, Urdu or Roman Urdu and chooses one of 21 subjects, such as "my fees" or "free rooms". That is all. It writes no text and knows no facts. Ordinary code then reads the facts from the database, with the asker's own permissions, and fills in a fixed sentence.

Dates, months, room types and amounts are found by tested rules in `server/assistant/text.ts`, not by the model.

## Parts and licences

Checked on their public pages on 26 December 2026.

| Part | Version | Licence |
|---|---|---|
| Base model `intfloat/multilingual-e5-small` | `614241f622f53c4eeff9890bdc4f31cfecc418b3` | MIT |
| Runtime `onnxruntime-web` | 1.31.1 | MIT |
| Simple model | TF-IDF of 2 to 5 letters with logistic regression, scikit-learn 1.9.1 | Own work |
| Optional wording model `Qwen/Qwen3-1.7B` | `70d244cc86ccca08cf5af4e1e306ecf908b1ad5e` | Apache-2.0. **Not used, not downloaded, not trained** |

## How it was made

1. **Examples.** 3,468 for training, 728 for validation and 315 for the test. The smallest subject has 177, without the test. They are in `data/`. **All of them were written by a machine (Claude). No person has reviewed the Urdu.** No real resident's name, number, payment or chat was used.
2. **Three parts.** Similar phrases stay in the same part. The test questions were written first and were never trained on. A script leaves out training phrases that look like a test question. Examples were added twice after looking at mistakes on the validation part only, and once more after the first test run.
3. **Training.** `train.py`, seed 20261226, 10 rounds, the best one kept, batch 32, learning rate 5e-5, label smoothing 0.1. The word list of the base model was not changed. Roman Urdu examples were also used with other common spellings. It ran on this computer's processor, not on a GPU. The full settings are in `results/training.json`.
4. **Making it small.** Word pieces that Urdu and English text cannot contain were removed, and numbers are stored in 8 bits.
5. **Two models together.** The final answer combines the fine-tuned model with the simple one, because they make different mistakes. The shares were chosen on the validation part and are in `model/choice.json`.

## Scores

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

On the validation part the final model reaches 0.934. That number is too kind, because the examples were improved by looking at its mistakes.


Which subjects are mixed up: [results/CONFUSION.md](results/CONFUSION.md).

**Read these scores with care.** One writer made both the training and the test questions, so real people will write in ways the model has not seen. Expect lower results in real use until real, checked questions are added.

## Limits and safety

- Below the confidence limit it does not answer. It offers two likely subjects and the office's contact.
- It can still be wrong above the limit. It then answers a different question, but with true facts that the person may see.
- "kal" means both tomorrow and yesterday. For visits it is read as tomorrow.
- A name in a message never opens another account. The resident comes from the sign-in only.
- It cannot record payments, approve expenses or change anything. Forms are sent by the person.
- It does not understand voice, pictures, or a question that depends on the one before.

## Train it again

1. On the dashboard, open Assistant. Keep useful questions, without personal details, and download them.
2. Open `train.ipynb` in Google Colab with a free GPU and follow the steps.
3. Put the new files into `assistant/model`, then run `npm run assistant:evaluate -- --choose`.
4. Write new test questions first if anybody has looked at the old ones. Then run `npm run assistant:evaluate -- --test --save` once.
5. If the simple model is as good, delete `meaning.onnx`. The server then uses the simple model by itself.
