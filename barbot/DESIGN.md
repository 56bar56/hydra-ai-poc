# Design of MAZAL AI

How the UI looks, moves and talks. Read this before you change or add a screen.

It borrows from two guides in [awesome-design-md](https://github.com/VoltAgent/awesome-design-md): the night sky of Gamma, and the single golden button of PostHog.

## The idea

*Mazal* means luck. The word first meant a **constellation**, and the letter M can be drawn with five stars. So the logo is a constellation in the shape of an M, with one golden star, the lucky one. Stars, night and gold come from that.

**Luck is for the mood, never for the facts.** Greetings, waiting and the surprise can joke. Answers, sources, errors and warnings stay plain, because users must be able to trust them. Never suggest that an answer is a guess.

## Colours

The tokens are at the top of [src/styles.css](src/styles.css), for the light and dark themes. Always use a token.

| Token | Use |
|---|---|
| `--night`, `--night-deep` | The sidebar, the sky of a new chat and the logo's tile. Night in both themes |
| `--accent` | Blue, for links, focus, choices and the user's question |
| `--gold` | The main action, sending, and the lucky star. Text on it is `--on-gold` |
| `--sky` | The lines between the stars |
| `--seed` | Pomegranate red, only for sparks. Errors use `--err` |
| `--bg`, `--surface`, `--subtle` | Pages, cards and quiet areas |

The sidebar sets its own `--fg`, `--line` and `--hover`, so components inside it need no special rules.

## Type

- **IBM Plex Sans Hebrew** for everything people read or use.
- **Karantina**, only for the name, the headline of a new chat and the big number of the surprise. Below about 28px it is hard to read.

Both have Hebrew and Latin letters, and are bundled, because the app runs without internet.

## Shape

Main buttons are pills. Fields and small controls have 8px corners, and cards 12px. Cards are flat, and rise a little on hover.

## Motion

Everything that moves is in [src/mazal.css](src/mazal.css).

| Moment | What moves |
|---|---|
| Waiting for an answer | The stars light up one after the other and the lines connect. The words change every 3 seconds, and the time appears after 5 |
| An answer is being written | The logo beside it does the same, smaller |
| A new chat | The constellation is drawn once. The sky follows the pointer a little |
| Hovering and pressing | Icons tilt, buttons give a little, the send arrow takes off |
| A thumbs up | A few sparks |

- Motion answers something the user did, or shows that work is going on. Nothing else moves, except the slow stars.
- With "reduce motion" in the system settings, the movement stops.

## Words

Short, warm and in the team's own voice, in Hebrew and English. Waiting can say "טפו טפו טפו…". An error says what happened and what to do.

## The surprise

Two quick clicks on the logo, or Enter twice, open a night that measures today's luck. The record is kept in the browser. It is random, and does not touch chats or documents.

## The login page

The login pages come from the login server, and look like a new chat: the same sky, constellation, card and golden button. Their styles are in [docker/login-server/theme](../docker/login-server/theme/login/resources/css/mazal.css), with **copies** of the colours, fonts and stars from here. When you change one of them, change it there too. The page follows the light or dark setting of the computer, because it cannot see what was chosen in the app. While someone logs in, the stars light up as they do in a chat. Logging in is very fast, so the page waits 0.9 seconds to show it, but not with "reduce motion".

## Where things are

| File in `src/` | What it is |
|---|---|
| `constellation.ts` | The five stars. The logo, the waiting animation and the surprise all use them |
| `components/Constellation.tsx`, `Logo.tsx`, `Sky.tsx` | The drawings |
| `components/Hero.tsx`, `Working.tsx`, `Brand.tsx` | The new chat, waiting, and the name in the sidebar |
| `components/MazalNight.tsx`, `mazalNight.ts` | The surprise |
