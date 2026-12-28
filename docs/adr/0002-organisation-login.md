# Log in with OpenID Connect, checked by a proxy and by both servers

People log in with their organisation's login system, through OpenID Connect. A login proxy, oauth2-proxy, stands in front of the app. It sends people to the login page, keeps the login in an encrypted cookie, and adds the person's ID token to every call. The MCP server and the agent each check that token themselves: the signature, the login system, the app it was made for, and the end time. The agent uses the token of the person who asked when it calls the MCP server.

So one mistake in the proxy or in the network does not open the library, and we do not write our own handling of passwords, cookies or login codes.

## Considered options

- **Only the proxy checks, and passes the name in a header**: less code, but everyone who can reach a server directly could write any name in the header.
- **Our servers do the whole login**: one part less to run, but we would have to write and maintain security code that exists and is tested.
- **Access tokens instead of ID tokens**: the usual choice for APIs of others. But some login systems give access tokens that only they can read, and the servers belong to the app the ID token is made for.

## Consequences

- With Docker there is always a login. For development on one computer, both servers still accept the shared `LIBRARY_API_TOKEN` instead, and everyone is the same "Local user". A server that other computers can reach refuses to start that way.
- Other programs that use `/mcp` over HTTP must send the login of a person, made for our app. The shared token does not work there.
- Over stdio there is no login. Whoever starts that server needs the password of the database, and so has the whole library already. When people get different rights (#20, #21), stdio needs a person too.
- An ID token cannot be taken back. Logging out removes it from the browser and ends the login in the login system. Someone who copied it before can use it until it ends, 5 minutes with our settings.
- A login only says who someone is. What they may do is decided in the app (#20).
