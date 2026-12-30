# Scores

| Run | Answerable | Unanswerable | Median first word | What changed |
|---|---|---|---|---|
| [1](2026-12-30-run-1.md) | 13 of 20 | 5 of 5 | 6.7 s | First score |
| [2](2026-12-30-run-2.md) | 15 of 20 | 5 of 5 | Do not use | A missing location was added to `defects-common-standard`. The app is the same |

**The app did not improve between the runs.** One point came from the corrected test question. The other came from `gas-seized-documents`, which got a more complete answer the second time.

**Use the times of run 1.** In run 2, 14 of the 25 first words came in under 1 second, probably because Ollama still had the same prompts from run 1.

## Who marked the answers

The [guide](../README.md) says that only a person marks. This was not fully done, so the marks still need a check by a person:

- A person looked at the answers of run 1 and reported no errors. We did not record how many they compared with the documents.
- With their permission, Claude wrote the marks. It marked `defects-flooring`, `build-time-and-liability` and, only in run 1, `gas-seized-documents` as wrong, because they did not match the documents.
- Run 1 was 14 of 20 at first. It became 13 when Claude saw that `gas-seized-documents` left out an exception.
- The other answers of run 2 are the same as in run 1, so their marks were used again. **No person has checked the new answer to `gas-seized-documents`**, which Claude marked as right.

## The setup

The chat model ran in Ollama on the Mac itself, on its graphics chip, and not in Docker as [issue #42](https://github.com/56bar56/hydra-ai-poc/issues/42) asked. This entry in `localModels` of `agent/agent.config.json` was not committed:

```json
{
  "label": "Qwen3 4B (Mac GPU)",
  "baseUrl": "http://127.0.0.1:11434/v1",
  "name": "knowledge-ai",
  "options": { "temperature": 0, "max_tokens": 3000 }
}
```

Ollama on the Mac needs a model with the name `knowledge-ai`. [Issue #53](https://github.com/56bar56/hydra-ai-poc/issues/53) is about making this a normal setting. "With local changes" in the scores is about the folder of the scripts: the new test questions and the notes about them.

## Why questions failed

| Cause | Run 1 | Run 2 | Questions | Evidence |
|---|---|---|---|---|
| Search did not give the passage to the model | 2 | 2 | `where-published`, `control-institute-height` | The first search passes on 4 passages. The needed ones were 5th and 7th in the search results |
| The model answered wrongly although it had the page | 3 | 2 | `defects-flooring`, `build-time-and-liability`, and `gas-seized-documents` in run 1 | It took a number from the wrong column, took the weighted average, and left out an exception |
| The citation was wrong | 1 | 1 | `aviation-investigation-evidence` | It cited page 48, which is about an exception for the police. Page 43 was first in the search |
| The test question was wrong | 1 | 0 | `defects-common-standard` in run 1 | Page 31 has the answer too. Corrected before run 2 |

**Proposed for [issue #43](https://github.com/56bar56/hydra-ai-poc/issues/43):** start with search, for example by passing on more than 4 passages. This makes the wait longer, so measure both. Then [read tables with their columns](https://github.com/56bar56/hydra-ai-poc/issues/61), for `defects-flooring`.

## A limit of the location check

The Knesset protocol has one heading over most of its text. So for `control-hour-cost` and `control-institute-height`, almost any citation of the protocol counts as the right location.
