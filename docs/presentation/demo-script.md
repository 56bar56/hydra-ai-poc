# Demo script

For the person who gives the demo. It takes 5 minutes, in the middle of the [presentation](slides.md) of 15 to 20 minutes. This is [issue #44](https://github.com/56bar56/hydra-ai-poc/issues/44).

**Status: the questions work, but nobody has rehearsed the demo yet.** The expected answers were taken from the documents themselves. On 2026-12-30 the running app was asked the questions [through its API](#what-the-app-answered), with internet on. A script then went through [the whole demo in the interface](#the-whole-demo-in-the-interface), also with internet on. No person has done it with a timer and without internet. Run it from start to finish without internet, and fill in [the rehearsals](#rehearsals), before you rely on it.

## Before the demo

The day before:

1. Start the app from the version that you will show, and [load the demo documents](../../docker/README.md#load-the-demo-documents). Do this with internet, and wait until all 10 are `מוכן`.
2. Look at the whole library on the **מסמכים** screen. It must have only the demo documents, because everything in it is on the screen and in the recording. Removing a document cannot be undone, so first check that you still have the original.
3. Download `התחלות וגמר בנייה 2025.pdf` from that screen, with the arrow in its row. Then remove it from the library, because step 1 of the demo adds it live. Finish all scoring first: the score needs all 10 documents.
4. Rehearse the whole demo.

Every rehearsal adds the document again. **Remove it from the library after each one**, or the app says that it is already there.

10 minutes before:

1. Turn off Wi-Fi, and close everything else that shows on the screen, also notifications.
2. Log in as `dana`, in Hebrew. Delete old chats.
3. The button at the top must show the model that was scored, `Qwen3 4B (Mac GPU)`. It does when the app uses [the setting for a Mac](../../docker/README.md#use-the-graphics-chip-of-a-mac).
4. Ask one question that is not in the demo, because the first one also waits for the model to load. Then delete that chat. Do this again right before the talk: Ollama on the Mac removes the model from memory after 5 minutes without questions.
5. Check that `התחלות וגמר בנייה 2025.pdf` is not in the library.
6. Open the folder with the downloaded PDF, and the slides.

**Do not run `docker compose --profile demo up -d` after step 3 of the day before.** It brings the removed document back.

## The demo

Copy the questions from here. Leave the search on **כל המסמכים**.

| Time | What to do | What must happen |
|---|---|---|
| 0:00 | **Add a document.** On **מסמכים**, press **העלאת קבצים** and choose `התחלות וגמר בנייה 2025.pdf` | The row goes from `בעיבוד` to `מוכן`. Measure the wait in a rehearsal. Its own part of the work was [15 seconds](../../MCP-server/docs/hebrew-pdf-check.md#how-long-they-take) when all 10 were loaded |
| 0:45 | **Open a citation at the right page.** Press **שיחה חדשה** and ask question 1. Press the source number in the answer, and then **פתיחת המסמך** | The source is `חוק הטיס.pdf`, `עמוד 38`. The app opens the text that it read, at that passage, and not the PDF itself. Say that the law has 88 pages |
| 2:00 | **Ask a follow-up.** In the same chat, ask question 2 | The answer is about the same law, although the question does not name it |
| 3:00 | **Ask about a presentation.** Press **שיחה חדשה** and ask question 3. Press the citation | The answer is in Hebrew, and the source is slide 8 of an English presentation |
| 4:00 | **Ask what the documents cannot answer.** Press **שיחה חדשה** and ask question 4 | `לא מצאתי את זה במסמכים.` |

Wait up to a minute for `מוכן` before question 1, because the upload and the answer slow each other down. After that, go on. Only the spare question needs the new document.

### Question 1

```
תוך כמה זמן צריך להודיע על אירוע בטיחותי לפי חוק הטיס?
```

- **Must have:** within 24 hours. The law counts from the event or from the landing of the aircraft, the later of the two (section 106(א)). The app says only "from the event", so say the rest when the source is open.
- **Source:** `חוק הטיס.pdf`, page 38. The printed page number is 866.

### Question 2

```
ואיך מודיעים אם האירוע חמור?
```

- **Must have:** the person reports it orally, in person and without delay, to the chief investigator (section 106(ב)(1)).
- **Source:** `חוק הטיס.pdf`, page 38.
- **Do not shorten it** to `ומה אם האירוע חמור?`. That answer is also right, but it adds an unclear sentence from page 40.

### Question 3

```
איזה פילוסוף מזוהה עם Duty Ethics, ומתי הוא נולד ומת?
```

- **Must have:** Immanuel Kant, 1724 to 1804. The app writes the name with a dot on the capital I, `İmmanuel`.
- **Source:** `Introduction to engineering ethics.pptx`, slide 8.
- **Keep `Duty Ethics` in English**, as on the slide. With `אתיקת החובה` the app says that it did not find an answer, because the search puts the slide too low. If somebody asks, say so: it is a real limit of the search.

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

- **Must have:** about 80,010. The page also says that this is 14.6% more than in 2024, but the app leaves that out.
- **Source:** `התחלות וגמר בנייה 2025.pdf`, page 3. The table on page 7 has the same number.

## If something goes wrong

| Problem | What to do |
|---|---|
| No first word after 60 seconds | Show the screenshot on the demo slide, and go on. Do not repair on stage |
| The answer is wrong or has the wrong source | Say so and open the source. That is why it is there |
| `מודל השפה לא זמין כרגע` | Ask once more. If it fails again, go on with the slides |
| The new document is not ready after a minute | Go on, and leave out the spare question |

**With the built-in model in Docker on the Mac, this does not fit in 5 minutes.** The first words of the 3 sample questions took 67, 10 and 84 seconds ([issue #53](https://github.com/56bar56/hydra-ai-poc/issues/53)), and a follow-up searches twice. Use a model on the graphics chip.

## What the app answered

**The newest test** was on 2026-12-30, on commit `a0f0b5b`, with `Qwen3 4B (Mac GPU)`. Each question was asked once through the app's API, with internet on, and the new document was already in the library. All five had the expected facts and sources, and question 4 got "not found".

| Question | First word | Whole answer |
|---|---|---|
| 1 | 9.7 s | 9.9 s |
| 2 | 13.0 s | 14.6 s |
| 3 | 2.0 s | 3.0 s |
| 4 | - | 6.6 s |
| Spare | 4.9 s | 5.6 s |

The tests below are older, from before the rule about citations and the limit on the size of the prompt changed.


Earlier on 2026-12-30, the questions above were asked twice through the app's API, with `Qwen3 4B (Mac GPU)`. Internet was on, the new document was already in the library, and so were documents that are not part of the demo. All five passed both times, with the sources above, and question 4 got "not found".

| Question | First word, asked for the first time | Asked again |
|---|---|---|
| 1 | 7.8 s | 0.4 to 0.5 s |
| 2 | 5.5 s | 0.4 to 0.6 s |
| 3 | 1.6 s, right after a similar question. An earlier wording took 9.8 s | 0.3 to 1.1 s |
| 4 | 4.6 s | 0.3 to 0.4 s |
| Spare | 3.9 s | 0.2 to 0.3 s |

In the demo, expect up to about 13 seconds, as in the newest test. A question is only fast again while the model still remembers it.

### The whole demo in the interface

On 2026-12-30, on commit `51dafa9`, a script did every step in a real browser: the upload, the questions and the citations. The library had only the demo documents. All steps worked, with 66 seconds of waiting together:

| Step | Wait |
|---|---|
| Upload, until `מוכן` | 17 s |
| Question 1, the whole answer | 8 s |
| Question 2 | **27 s**. Talk about the follow-up while you wait |
| Question 3 | 3 s |
| Question 4 | 6 s |
| Spare question | 5 s |

The browser asked for nothing outside the computer. This is not a test with Wi-Fi off.

## Rehearsals

Each run is without internet, on the demo computer, with a timer. Write what the app really did.

| Date | Commit | Model, and where it runs | Q1 | Q2 | Q3 | Q4 | Demo | Whole talk |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |
