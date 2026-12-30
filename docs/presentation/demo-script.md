# Demo script

For the person who gives the demo. It takes 5 minutes, in the middle of the 20-minute [presentation](#the-slides). This is [issue #44](https://github.com/56bar56/hydra-ai-poc/issues/44).

**Status: a draft that nobody has tried yet.** The expected answers were taken from the documents themselves on 2026-12-30, and not from the app. Run it from start to finish without internet, and fill in [the rehearsals](#rehearsals), before you rely on it.

## Before the demo

The day before:

1. Start the app from the version that you will show, and [load the demo documents](../../docker/README.md#load-the-demo-documents). Do this with internet, and wait until all 10 are `מוכן`.
2. Look at the whole library on the **מסמכים** screen. It must have only the demo documents, because everything in it is on the screen and in the recording. Removing a document cannot be undone, so first check that you still have the original.
3. Download `התחלות וגמר בנייה 2025.pdf` from that screen, with the arrow in its row. Then remove it from the library, because step 1 of the demo adds it live. Finish all scoring first: the score needs all 10 documents.
4. Record the backup video, with the same questions.

10 minutes before:

1. Turn off Wi-Fi, and close everything else that shows on the screen, also notifications.
2. Log in as `dana`, in Hebrew. Delete old chats.
3. Choose the model that was scored, with the button at the top. The built-in model comes back after each restart of the agent.
4. Ask one question that is not in the demo, because the first one also waits for the model to load. Then delete that chat.
5. Open the folder with the downloaded PDF, the slides and the backup video.

**Do not run `docker compose --profile demo up -d` after step 3 of the day before.** It brings the removed document back.

## The demo

Copy the questions from here. Leave the search on **כל המסמכים**.

| Time | What to do | What must happen |
|---|---|---|
| 0:00 | **Add a document.** On **מסמכים**, press **העלאת קבצים** and choose `התחלות וגמר בנייה 2025.pdf` | The row goes from `בעיבוד` to `מוכן`. Its own processing took 15 seconds when nothing else was running |
| 0:45 | **Open a citation at the right page.** Press **שיחה חדשה** and ask question 1. Press `[1]`, and then **פתיחת המסמך** | The source is `חוק הטיס.pdf`, page 38 of 88, and the document opens at that page |
| 2:00 | **Ask a follow-up.** In the same chat, ask question 2 | The answer is about the same law, although the question does not name it |
| 3:00 | **Ask about a presentation.** Press **שיחה חדשה** and ask question 3. Press the citation | The answer is in Hebrew, and the source is slide 8 of an English presentation |
| 4:00 | **Ask what the documents cannot answer.** Press **שיחה חדשה** and ask question 4 | `לא מצאתי את זה במסמכים.` |

Wait for `מוכן` before question 1. The upload and the answer use the same computer, so together both are slower.

### Question 1

```
תוך כמה זמן צריך להודיע על אירוע בטיחותי לפי חוק הטיס?
```

- **Must have:** within 24 hours. The law counts from the event or from the landing of the aircraft, the later of the two (section 106(א)).
- **Source:** `חוק הטיס.pdf`, page 38. The printed page number is 866.

### Question 2

```
ומה אם האירוע חמור?
```

- **Must have:** the person reports it orally, in person and without delay, to the chief investigator (section 106(ב)(1)).
- **Source:** `חוק הטיס.pdf`, page 38.

### Question 3

```
איזה פילוסוף מזוהה עם אתיקת החובה, ומתי הוא נולד ומת?
```

- **Must have:** Immanuel Kant, 1724 to 1804.
- **Source:** `Introduction to engineering ethics.pptx`, slide 8.

### Question 4

```
כמה דירות צפוי שיתחילו לבנות בישראל בשנת 2027?
```

- **Must have:** "not found". The new document has only the numbers of 2025 and earlier.
- **If it answers with a number of 2025:** say that this is a failure, open the source and show how it was found out. Do not ask again until it works.

### Spare question

It shows that the new document can already be used. Ask it if there is time:

```
כמה דירות החלה בנייתן בשנת 2025?
```

- **Must have:** about 80,010, which is 14.6% more than in 2024.
- **Source:** `התחלות וגמר בנייה 2025.pdf`, page 3. The table on page 7 has the same number.

## If something goes wrong

| Problem | What to do |
|---|---|
| No first word after 60 seconds | Go to the backup video at that step. Do not repair on stage |
| The answer is wrong or has the wrong source | Say so and open the source. That is why it is there |
| `מודל השפה לא זמין כרגע` | Ask once more. If it fails again, go to the video |
| The new document is not ready after a minute | Go on. No other step needs it |

**With the built-in model in Docker on the Mac, this does not fit in 5 minutes.** The first words of the 3 sample questions took 67, 11 and 86 seconds, and a follow-up searches twice. Use a model on the graphics chip ([issue #53](https://github.com/56bar56/hydra-ai-poc/issues/53)), or show the video.

## Rehearsals

Each run is without internet, on the demo computer, with a timer. Write what the app really did.

| Date | Commit | Model, and where it runs | Q1 | Q2 | Q3 | Q4 | Demo | Whole talk |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |

## The slides

12 slides in Hebrew, with what to say in the notes of each one. They are not in this repo. Planned times, 17 minutes and a half together:

| Slides | Minutes |
|---|---|
| 1 to 4: the problem, the idea and the source | 4.5 |
| 5: the demo | 5 |
| 6 and 7: how it works, and how we tested | 2.5 |
| 8 to 10: the score, the failures and the limits | 3 |
| 11 and 12: larger models, and what is next | 2.5 |

Before presenting:

- Fill in every `[__]` and `[…]` on slides 8 and 9 from the `score.md` of the [final run](../../docker/score/README.md), and delete the two yellow lines. The score must be from the same model and setup as the demo.
- Slide 7 says that the questions were set before the run and that a person checks the facts. Keep that only if it is true.
- Slide 6 names the model. Change it if the demo uses another one.
- Check the figures on slide 11 again on the pages below.
- Export the slides to a file on the demo computer, and open it once without internet.

### Where the figures of slide 11 are from

Read on 2026-12-30. Nobody has tested these models with the app.

| Model | Parameters | Memory for the model | Licence |
|---|---|---|---|
| [Qwen4-35B-A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B) | 35B with 3B active, plus 20B n-gram embedding and 2B MTP | 37 GB, the size of the [Ollama download](https://ollama.com/library/qwen4/tags) | Apache 2.0 |
| [GLM-5.3-Flash](https://huggingface.co/zai-org/GLM-5.3-Flash) | 320B with 18B active | About 160 GB at 4-bit, our estimate. Ready-made 4-bit files have 157 to 200 GB | MIT |
| [GLM-5.3](https://huggingface.co/zai-org/GLM-5.3) | 753B in its files. The issue said 744B. About 40B active, from [NVIDIA's page](https://docs.api.nvidia.com/nim/reference/z-ai-glm-5-3), because the model page does not say | About 370 GB at 4-bit, our estimate. Ready-made 4-bit files have 365 to 467 GB | Its own. Very large companies that sell access to models need a review by Z.AI first |

The context and the other parts of the app need memory too.
