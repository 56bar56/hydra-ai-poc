# Members and roles API: what the server side needs to add

For Bar and amw100, and for the coding agents that build this. It belongs to [issue #20](https://github.com/56bar56/hydra-ai-poc/issues/20), which is blocked by [#19](https://github.com/56bar56/hydra-ai-poc/issues/19).

**The UI side is built. The server side is not.** Until the server sends `role` in `GET /api/me`, the UI hides the Members screen and everyone can do everything, as today. The UI only hides buttons. **The protection is the server's check on every call.**

## Format

The types are in [barbot/src/api/types.ts](../barbot/src/api/types.ts), and are the source of truth:

```ts
type Role = 'owner' | 'admin' | 'editor' | 'member'

interface Member {
  id: string            // of the membership, not of the person
  email: string         // the address the person logs in with
  role: Role
  name: string | null   // null until the first login
  isMe: boolean         // true for the person who asks
}
```

`Me` gets one new field, `role`:

| Value | Meaning |
|---|---|
| A role | The person's role in the workspace |
| `null` | The person belongs to no workspace. The UI shows only a page that says so |
| Missing | The server has no roles. Also use this on a developer's computer, where there is no login |

## Calls

| Call | Body | Success | Errors |
|---|---|---|---|
| `GET /api/members` | | `200` `Member[]`, first added first | |
| `POST /api/members` | `{ email, role }` | `201` `Member` | `400`, `403`, `409` `MEMBER_EXISTS` |
| `PATCH /api/members/{id}` | `{ role }` | `200` `Member` | `400`, `403`, `404`, `409` `LAST_OWNER` |
| `DELETE /api/members/{id}` | | `204` | `403`, `404`, `409` `LAST_OWNER` |

Errors use the server's normal form, `{ "error": { "code", "message" } }`. New codes:

| Status | Code | When |
|---|---|---|
| 403 | `NOT_ALLOWED` | The role does not allow this call |
| 403 | `NO_WORKSPACE` | The person belongs to no workspace |
| 404 | `MEMBER_NOT_FOUND` | No member has this ID |
| 409 | `MEMBER_EXISTS` | Someone with this address is already a member |
| 409 | `LAST_OWNER` | The workspace would have no Owner left |

After a `403`, the UI asks `GET /api/me` again and hides what is no longer allowed. So `/api/me` and `/api/logout` must work without a workspace.

## Who may do what

| Calls | Owner | Admin | Editor | Member |
|---|---|---|---|---|
| Read documents, passages, collections, members, usage, storage and models. Search, chat, and rate an answer | Yes | Yes | Yes | Yes |
| Add, replace, retry and delete documents | Yes | Yes | Yes | No |
| Create, change and delete collections, and `PUT /api/documents/{id}/collections` | Yes | Yes | No | No |
| `PUT /api/models` (in the agent) | Yes | Yes | No | No |
| Add, change and remove members who are not Owners | Yes | Yes | No | No |
| Make someone an Owner, and change or remove an Owner | Yes | No | No | No |
| `GET /api/feedback`, which has other people's questions | Yes | Yes | No | No |

The same table is in [barbot/src/roles.ts](../barbot/src/roles.ts), and [barbot/mock/roles.test.ts](../barbot/mock/roles.test.ts) checks the test backend against it. Tests like those are a good start for the real server.

## Rules

- **Check the role again on every request.** A change or removal works on the person's next request, without a new login.
- **The agent and the MCP tools need the same checks.** A Member must not change documents through the chat, whatever the question says.
- **Addresses:** ignore upper and lower case, and remove spaces around them. Up to 254 characters.
- **Trust an address only if the login system verified it.** Otherwise someone could log in with another person's address. After the first login, remember the person's `id` from the login, because an address can later be given to someone else.
- **Keep one Owner**, also when two Owners step down at the same moment. Check and change in one transaction.
- **The first Owner** is named in the server config.
- Removing a member keeps the documents they added.
- No email is sent, because the network is closed.

## Decisions to confirm

The issue does not settle these. The UI follows the first column:

| Built | The other option |
|---|---|
| Everyone can see the list of members, so they know whom to ask | Only Owners and Admins see it |
| Editors cannot put documents in collections, because the issue gives collections to Owners and Admins. A file that an Editor uploads from a collection's page goes into no collection | Editors may choose the collections of a document |

## Checklist

- [ ] `GET /api/me` returns `role`, and `null` for someone without a workspace
- [ ] The four calls work as described
- [ ] Every call in the table is checked for every role, in the MCP server and in the agent, with tests
- [ ] A Member cannot change documents through the chat
- [ ] There is always an Owner, also with two changes at once
- [ ] A change of role works on the next request
- [ ] Members and roles survive a restart
- [ ] Send `role` last, because the UI turns everything on as soon as it sees it
