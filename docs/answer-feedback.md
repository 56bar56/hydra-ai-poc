# Feedback on answers

For whoever reviews this, and for whoever adds it to the database (F-15).

A user gives an answer a thumbs up or down. "Down" can have a reason and a short comment. The UI sends it to the MCP server, together with the question, the answer, the sources and the model. The agent is not involved.

**Feedback is kept in memory for now, so it is lost when the MCP server restarts.** Don't collect real feedback until it is in the database.

## Calls

| Call | Answer |
|---|---|
| `PUT /api/feedback/{id}` | `204`. Saves the feedback, or replaces the one with this ID |
| `GET /api/feedback` | All feedback, last saved first |
| `DELETE /api/feedback/{id}` | `204`, or `404` if there is none |

`PUT` takes this. The types are in [barbot/src/api/types.ts](../barbot/src/api/types.ts):

```json
{
  "rating": "down",
  "reason": "wrong_source",
  "comment": "The answer is on page 3",
  "question": "כמה ימי חופשה מגיעים לעובד?",
  "answer": "18 ימים [1]",
  "sources": [
    { "documentId": "2eb8864d-b99d-4a4a-a8e0-df78acc4756a", "documentName": "נהלים.pdf", "location": { "kind": "page", "value": "2" } }
  ],
  "model": "Qwen3 4B"
}
```

- **`id`** is a UUID that the UI makes for each answer. Sending the same feedback twice changes nothing, and a changed rating replaces the old one.
- **`reason`** is `incorrect`, `wrong_source`, `incomplete`, `other` or `null`. Only "down" can have one.
- **`comment`** has up to 1,000 characters and may be empty.
- **`model`** is the model that was chosen when the question was asked, or `null`.

To see all feedback, open `http://localhost:5173/api/feedback` while the app is running.

## Adding it to the database

The MCP server uses the interface `FeedbackStore` in [feedback.ts](../MCP-server/src/feedback/feedback.ts). It has three methods, and is separate from `LibraryStore`, so existing stores don't need to change.

1. Add a table. This is one new entry at the end of `SCHEMA_UPDATES` in [postgres-schema.ts](../MCP-server/src/stores/postgres-schema.ts):

   ```sql
   CREATE TABLE answer_feedback (
     id uuid PRIMARY KEY,
     rating text NOT NULL,
     reason text,
     comment text NOT NULL,
     question text NOT NULL,
     answer text NOT NULL,
     sources json NOT NULL,
     model text,
     saved_at timestamptz NOT NULL
   );
   CREATE INDEX answer_feedback_saved_at ON answer_feedback (saved_at DESC);
   ```

2. Add a class that implements `FeedbackStore`. `save` is an insert that updates the row when the ID exists.
3. Use it in [app.module.ts](../MCP-server/src/app.module.ts), where `FEEDBACK_STORE` is provided, when the database is on.

**Don't link `sources` to the files table.** Feedback must stay when a document is deleted or replaced, and the names in it are copies for that reason.

This SQL has not been run yet.

## Good to know

- **Feedback contains what users asked and parts of their documents.** Handle it like the documents: don't put it in git, and don't send it to others.
- **Deleting a document does not delete feedback that quotes it.** Decide with the team if it should.
- Feedback does not say who gave it, also when people log in.

## Not part of this

A screen that shows the feedback, and adding bad answers to a set of test questions, as the original spec suggests.
