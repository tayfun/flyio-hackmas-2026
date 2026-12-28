# Agent instructions

## Git
- Always commit to the `main` branch. Don't create feature branches.
- Commit often: one small commit for each working change.

## Code
- Keep it as simple as possible, with an architecture that is easy to maintain.
- Don't add contrived or spaghetti code. Every file, layer and dependency must solve a problem we have now.
- Give each module one clear job. Prefer plain functions, and add an abstraction only when real code repeats.
- Prefer what Node and the browser already provide over a new package.
- Delete code that is no longer used.
