# How well the demo documents are read

The 10 documents of [docker/demo/documents.json](../../docker/demo/documents.json), checked on 2026-12-29 and 2026-12-30. This is ticket 13 and [issue #39](https://github.com/56bar56/hydra-ai-poc/issues/39). The links and licences are in the list.

**A person looked at** samples next to the originals, in two rounds:

- **2026-12-29, the 6 PDFs:** the Hebrew is read well but not perfectly. They reported faults in 5 of them, and none in the Air Navigation Law.
- **2026-12-30, 7 of the pages that were fixed after that, 3 slides and the first Excel rows:** generally fine, except that the signs of bullets are missing and graphs cannot be read. So the parts with images were not really useful.

No person compared the two Word files. Their words are the same and in the same order as in a second program (`textutil`), except symbols in formulas, which that program leaves out. All words of the 15 slides and all 63 rows of the Excel file were also compared with the content of the files by a script, and they match.

| Document | Type | Length | Language | Topic | A person compared |
|---|---|---|---|---|---|
| AI and the labour market, Taub Center | PDF | 47 pages | Hebrew | Government | Yes, samples |
| Housing defects index 2026 | PDF | 47 pages | Hebrew, 2 pages in English | Engineering | Yes, samples |
| Air Navigation Law | PDF | 88 pages | Hebrew | Engineering | Yes, samples |
| Natural Gas Market Law | PDF | 33 pages | Hebrew | Engineering | Yes, samples |
| Construction in 2025, CBS | PDF | 11 pages | Hebrew | Government | Yes, samples |
| A Picture of the Nation 2025, Taub Center | PDF | 117 pages | Hebrew | Government | Yes, samples |
| Knesset protocol on building control | Word | 22 pages | Hebrew | Engineering | |
| Psychology practicum paper | Word | 24 pages | Hebrew | Coursework | |
| Introduction to engineering ethics | PowerPoint | 15 slides | English | Coursework | Yes, samples |
| Energy use and economic growth | Excel | 1 sheet, 63 rows | English | Engineering | Yes, samples |

The PDFs have 343 pages. Two have 50 pages or more. The plan asked for three, and two others have 47.

**Licences:** laws have no copyright (section 6 of the Israeli copyright law). The section also names "דברי הכנסת". We read this as including the protocols of committees, but the law does not say so in these words.

## How long they take

Measured on 2026-12-29 with `docker/check-demo.sh --real`, on a Mac with Docker on 4 processors and no graphics card. All 10 became ready, in 24 minutes together.

The app works on several documents at once, and they take turns with the embedding model. So this is the time of each document's own turns, and not the time that a person waits when all are uploaded together.

| Document | Characters | Own time | For 50 pages at this rate |
|---|---|---|---|
| AI and the labour market | 72,810 | 2 min 31 s | 2 min 41 s |
| Housing defects index 2026 | 74,549 | 2 min 22 s | 2 min 31 s |
| Air Navigation Law | 193,944 | 6 min 4 s | 3 min 27 s |
| Natural Gas Market Law | 71,173 | 2 min 15 s | 3 min 25 s |
| Construction in 2025 | 8,582 | 15 s | 1 min 8 s |
| A Picture of the Nation 2025 | 116,858 | 3 min 20 s | 1 min 25 s |
| Knesset protocol | 138,074 | 4 min 57 s | |
| Psychology practicum paper | 56,497 | 1 min 52 s | |
| Introduction to engineering ethics | 6,146 | 9 s | |
| Energy use and economic growth | 2,910 | 8 s | |

**The target of 2 minutes for a 50-page PDF is missed by 4 of the 6 PDFs.** It depends on the amount of text: 1,800 characters take 3 to 4 seconds, so 2 minutes are enough for about 60,000 characters. Reading the text out of a PDF takes less than a second. The rest is the embedding model.

## Problems that were found and fixed

The text was compared with the pages and with the output of `pdftotext`. The tests are in `test/documents.test.ts`.

- Old text under a white box was mixed into the page. In the Air Navigation Law this broke every second page.
- A footnote number became part of the year before it: 1968 with footnote 27 was `271968`.
- Brackets were the wrong way round, also around English and years.
- In a Hebrew table, `-7.1` was read as `7.1-` and `-0.67***` as `***0.67-`.
- A row with only numbers was read from the left and the Hebrew rows from the right, so values and years did not match.
- Quotes in slanted letters had no spaces between the words, on 3 pages of the housing defects index.
- Sideways labels of charts were jumbled, on 41 pages of A Picture of the Nation and 5 of the AI report.
- Numbers and vowel points that are drawn twice were doubled: 2024 was `22002244`.
- The text of a button that floats over a line was mixed into that line, on many pages of the housing defects index.

A document that was uploaded before this keeps its old text. Delete it and upload it again. The same is true for the warnings about pictures.

## Problems that are left

Do not use these parts for test questions.

- **Tables in PDFs:** each row is right, but it does not say which column a number belongs to, and a heading of several lines is far from its column. Page 40 of the AI report is an example. The app also showed the signs of a number on the wrong side in a Hebrew row (`***0.67-`), although the saved text is right. That is fixed since #58.
- **Text inside pictures:** it is not read. Page 1 and most charts of the construction report are pictures. Since #60 the document has a [warning](#warnings-about-pictures) that names the pages. OCR is out of scope in the project guide.
- **A Picture of the Nation:** the labels of a chart are read apart from its values. On page 18 some numbers of the chart are still there twice, and one axis has `66` for 6. The title on pages 1 and 117 has no spaces.
- **Natural Gas Market Law:** its text comes from a scan. A few letters are wrong, stains became dots and commas, notes from the margin come after the text or are joined to lines, and 3 footnote numbers are part of a year (pages 2 and 29).
- **Housing defects index:** a floating button is still mixed into one line on pages 21, 23 and 37.
- **Knesset protocol:** the file has internal tags, such as `<< נושא >>`, and they are in the text.
- **Charts:** the app does not know which value belongs to which label, so an answer from a chart cannot be trusted. The numbers along an axis can also be in the opposite order.
- **Lists in PowerPoint:** each item is a line of its own, without its bullet sign and without its level.
- **Lines with only numbers on a Hebrew page:** they are read from the right, so `03 1234567` or `1 234 567` with spaces comes out in the opposite order. None was seen in these documents.
- **No text:** page 33 of the Natural Gas Market Law, which is an empty scanned page. Pages 86 and 87 of the Air Navigation Law and 6 pages of A Picture of the Nation are blank, so they give no warning.

## Warnings about pictures

The app cannot know if a picture has text in it. It warns about a picture that:

- takes at least 10% of the page or slide,
- is there only once in the document, because logos and backgrounds repeat,
- and has at most 20 letters of the document lying on it. With more, it is a background, or a scan that already has its text.

In Word there are no pages, so the size is compared with the page size, and pictures behind the text are left out. PowerPoint and Word can also mark a picture as decoration.

The readers were run on the 10 demo documents on 2026-12-30, and an AI agent looked at the 14 pictures that got a warning. No person has compared them.

| Document | Warning |
|---|---|
| Construction in 2025 | 12 pictures on pages 1–5 and 8–11: charts 1 to 10, and 2 overviews with numbers on pages 1 and 2 |
| Introduction to engineering ethics | 1 picture on slide 14: a photo beside the text of an event |
| Housing defects index 2026 | 1 picture on page 1, a photo without text |
| Natural Gas Market Law | No text on page 33. The other 32 scanned pages have their text |
| The other 6 documents | None. The practicum paper has 3 charts made in Word, which are missed |

**What it misses:** charts that are drawn with lines instead of a picture, charts made in Word and PowerPoint, small pictures, a picture that is cut into strips, a picture that fills a shape, pictures in the notes of a Word document, and pictures in Excel. A large photo gives a warning although it has no text.
