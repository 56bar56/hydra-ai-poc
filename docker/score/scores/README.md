# Scores

| Run | Answerable | Unanswerable | Median first word | What changed |
|---|---|---|---|---|
| [1](2026-12-30-run-1.md) | 13 of 20 | 5 of 5 | 6.7 s | First score |
| [2](2026-12-30-run-2.md) | 15 of 20 | 5 of 5 | Do not use | A missing location was added to `defects-common-standard`. The app is the same |
| [3](2026-12-30-run-3.md) | **16 of 20** | 5 of 5 | 7.8 s | Commit `a0f0b5b`. A clearer rule about citations, and a limit on the size of the prompt |

**Run 3 reaches the target of 16**, with nothing to spare. 24 of its 25 first words came within 15 seconds, and the slowest one took 15.1 s.

**The app did not improve between runs 1 and 2.** One point came from the corrected test question. The other came from `gas-seized-documents`, which got a more complete answer the second time.

**Use the times of run 1.** In run 2, 14 of the 25 first words came in under 1 second, probably because Ollama still had the same prompts from run 1.

## Who marked the answers

The [guide](../README.md) says that only a person marks. This was not fully done:

- A person looked at the answers of run 1 and reported no errors. We did not record how many they compared with the documents.
- With their permission, Claude wrote the marks. It marked `defects-flooring`, `build-time-and-liability` and, only in run 1, `gas-seized-documents` as wrong, because they did not match the documents.
- Run 1 was 14 of 20 at first. It became 13 when Claude saw that `gas-seized-documents` left out an exception.
- The other answers of run 2 are the same as in run 1, so their marks were used again. A person marked the new answer to `gas-seized-documents` as right on 2026-12-30, after comparing it with the expected facts.

For run 3, a person got a page with each of the 18 answers next to its source, where Claude had flagged `defects-flooring` and `build-time-and-liability` as probably wrong. The person agreed to mark these two as wrong and the other 16 as right, and Claude wrote the marks.

**`build-time-and-liability` is ambiguous**, as that person pointed out. Page 8 has two averages in one sentence: 32.3 months for a building, and 37.8 months weighted by the number of homes. The question does not say that there are two. The app answered 37.8 and did not say that it is the weighted one, so the mark is wrong. The question stays as it is, because it was frozen before the first score. A new question should name the average that it wants.

## The setup

In runs 1 and 2, the chat model ran in Ollama on the Mac itself, on its graphics chip, and not in Docker as [issue #42](https://github.com/56bar56/hydra-ai-poc/issues/42) asked. This entry in `localModels` of `agent/agent.config.json` was not committed:

```json
{
  "label": "Qwen3 4B (Mac GPU)",
  "baseUrl": "http://127.0.0.1:11434/v1",
  "name": "knowledge-ai",
  "options": { "temperature": 0, "max_tokens": 3000 }
}
```

Ollama on the Mac needs a model with the name `knowledge-ai`. Run 3 used [the setting for a Mac](../../README.md#use-the-graphics-chip-of-a-mac) instead, and a new library with only the 10 demo documents. "With local changes" in the scores is about the folder of the scripts: the new test questions and the notes about them.

## Why questions failed

| Cause | Run 1 | Run 2 | Questions | Evidence |
|---|---|---|---|---|
| Search did not give the passage to the model | 2 | 2 | `where-published`, `control-institute-height` | The first search passes on 4 passages. The needed ones were 5th and 7th in the search results |
| The model answered wrongly although it had the page | 3 | 2 | `defects-flooring`, `build-time-and-liability`, and `gas-seized-documents` in run 1 | It took a number from the wrong column, took the weighted average, and left out an exception |
| The citation was wrong | 1 | 1 | `aviation-investigation-evidence` | It cited page 48, which is about an exception for the police. Page 43 was first in the search |
| The test question was wrong | 1 | 0 | `defects-common-standard` in run 1 | Page 31 has the answer too. Corrected before run 2 |

**What was proposed for [issue #43](https://github.com/56bar56/hydra-ai-poc/issues/43):** start with search, for example by passing on more than 4 passages. This makes the wait longer, so measure both. Then [read tables with their columns](https://github.com/56bar56/hydra-ai-poc/issues/61), for `defects-flooring`.

## More passages did not help

Before run 3, all 25 questions were asked with more passages from the first search, on 2026-12-30 with the same model and computer. Each version was run once, and the model was unloaded before the last three. **The correct answers are Claude's count, and no person marked them.**

| Passages, at most | Citation rule | Answerable | Unanswerable | Median first word | Within 15 s |
|---|---|---|---|---|---|
| 8 | Old | 15 of 20 | 5 of 5 | 14.1 s | 20 of 25 |
| 8 | New | 16 of 20 | 5 of 5 | 14.3 s | 18 of 25 |
| 5 | New | 15 of 20 | 5 of 5 | 10.0 s | 25 of 25 |
| 4 | New | 16 of 20 | 5 of 5 | 7.6 s | 25 of 25 |

- More passages fixed `where-published` and `build-time-and-liability`. But the model then missed facts that it had before, for example in `repeat-violation` and `hitech-productivity`. So the app still passes on 4.
- With 5 or 8, the answer to `defects-flooring` had both facts, but cited page 17. In the text that the app read, the cost is only on pages 3 and 18, so this counts as wrong.
- `control-institute-height` failed with 8 too. Its passage is the 7th, and did not fit in the limit on the size of the prompt.
- The new rule in `agent/instructions.md` says to use only the numbers of the sources, and the source that has the fact. With 4 passages, `aviation-investigation-evidence` then cited the right page.
- One answer more or less is within the noise: small changes of the prompt changed answers to other questions too. Run 3 gave the same 25 answers as the run with 4 passages.

**What still fails in run 3, by the marks:** `where-published` and `control-institute-height` (search did not pass on the passage), and `defects-flooring` and `build-time-and-liability` (another number from the right page). Next is [reading tables with their columns](https://github.com/56bar56/hydra-ai-poc/issues/61), for `defects-flooring`.

**Also known:** `aviation-investigation-evidence` is a question in Hebrew, and gets the answer "No" in English. This was already so in runs 1 and 2. The score does not count it as a failure.

## A limit of the location check

The Knesset protocol has one heading over most of its text. So for `control-hour-cost` and `control-institute-height`, almost any citation of the protocol counts as the right location.
