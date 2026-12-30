# Score the app with test questions

One command asks the running app the [test questions](questions.json), with the real login, search and model. A person then marks the facts, and a second command gives the score.

## Run it

It needs Node 24 on the computer, and the app with the [demo documents](../README.md#load-the-demo-documents). Run everything in the main folder of the project:

1. Start the app from the code that you want to score:

   ```
   docker compose --profile demo up -d --build
   ```

2. Ask the questions. This can take a few minutes for each question:

   ```
   node --env-file=.env docker/score/ask.mjs
   ```

3. Open `marks.md` in the folder that the command names. After each `Mark:`, write `right` or `wrong`. **Only a person does this.**

4. Get the score. It is shown, and saved as `score.md` in the same folder:

   ```
   node docker/score/score.mjs docker/score/results/<run>
   ```

During a run, do not use the app, change its model or change its documents. Otherwise the times and the answers are not comparable. The score has a warning if the model or the documents were different at the end.

A run that was stopped cannot continue or be scored, so start it again. Its answers so far are in `answers.json`.

## What counts as correct

| Question | Correct when |
|---|---|
| Answerable | At least one citation is an accepted location, **and** a person marked the facts as right |
| Unanswerable | The app says "not found" |

- "Not found" fails an answerable question, and an answer fails an unanswerable one.
- An error is counted apart from the failures, and is never correct. A question ends with an error after 10 minutes, or after 5 minutes in which nothing arrives. The other questions still run.
- The error `model_unavailable` can mean that Docker has too little memory, see [the problems](../README.md#problems). With 8 GB, do not run other containers during a run.
- A person can also see a text before "not found". For an unanswerable question this is still correct, and the score says so.
- The time to the first word is what a person waits for. For "not found" without a text, it is the time until the app says so. The median leaves out questions with an error. The number of questions with a first word within 15 seconds counts them as slow.
- The first question can be slower, because the model may have to load.
- The prompt tokens are the text that the model got, for all its calls about one question together. Without a graphics card, reading them is most of the wait. A question with an error has no number.

Each question is asked in a new chat, one at a time, and searches only the demo documents. The run stops before the first question when a demo document is missing or has other content, when the model in use is an online one, or when a test question has a mistake.

## The results

Each run has its own folder in `docker/score/results/`, which Git ignores, because answers can have quotes from the documents.

| File | What it has |
|---|---|
| `answers.json` | For each question: the answer, the citations, the check of the location, the times and the prompt tokens. Also the date, commit, model, computer and versions of the documents |
| `marks.md` | The sheet for the person |
| `score.md` | The final score. It has no answers, so it can be copied into the repo |

The commit is the one of this folder. The script cannot see which code the app was built from, so step 1 matters.

## Write test questions

The 25 questions were checked by a person against the documents on 2026-12-30, before the first score. They are frozen: change one only if it is wrong, and write the reason here.

- **2026-12-30, `defects-common-standard`:** page 31 was added to the accepted locations after the first score. Its table has the full answer too, and the first list missed it.

`questions.json` is a list. The names of the documents are the ones in [documents.json](../demo/documents.json).

```json
[
  {
    "id": "vacation-days",
    "kind": "answerable",
    "question": "How many vacation days does a new employee get?",
    "facts": ["18 days a year"],
    "locations": [
      { "document": "Rules.pdf", "page": 7 },
      { "document": "Training.pptx", "slide": 3 }
    ]
  },
  { "id": "parking", "kind": "unanswerable", "question": "Where can visitors park?" }
]
```

| Field | Value |
|---|---|
| `id` | A short name with a-z, 0-9 and hyphens. Each one is there once |
| `facts` | Every fact that the answer must have. They are for the person who marks |
| `locations` | Every accepted location. One of them must be cited |

Each type of document has its own kind of location, with the same value that the app shows in a citation:

| Document | Location |
|---|---|
| `.pdf` | `"page": 7`, counted from the first page of the file, not the printed number |
| `.pptx` | `"slide": 3` |
| `.xlsx` | `"sheet": "Prices"` |
| `.docx`, `.md` | `"heading": "Travel > Overview"`, with the headings above it. Text without a heading has the name of the document in the library |

## Test the script

```
node --test "docker/score/*.test.mjs"
```

This needs no model and no Docker.
