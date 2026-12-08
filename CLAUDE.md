# Working notes for Claude Code

This repo's venture id in the team HQ is `larik`.

## HQ deploy log (Eithan's AI team)
After any merge or deploy to production from this session, before you finish:
1. Write an item to the team HQ (https://claude.ai/artifact/CKv88oRZMKoG3Aw3nEs6zu, collection `items`, doc id `e-<YYYY-MM-DD>-deploy-<venture>`) with kind `fyi`, role `cto`, status `done`, venture `<venture>`, a one-line title in Hebrew, the PR or commit URL in `ready`, and created_at/updated_at.
2. If this repo serves minors (fruit-fight, maklidim, larik-site) and the change adds or changes a page, form, purchase or data collection, also open two tasks: `t-legal-<venture>-live-check-<YYYY-MM-DD>` (role `legal`) and `t-cpo-<venture>-live-check-<YYYY-MM-DD>` (role `cpo`), kind `task`, priority `P0`, due the next day, naming the changed URLs. אם כבר פתוחה משימה מהיום לאותו תפקיד ולאותו מיזם (t-legal-<venture>-live-check-<YYYY-MM-DD> או t-cpo-<venture>-live-check-<YYYY-MM-DD>), מוסיפים לה את הכתובות שהשתנו ואת ה-PR (update), ולא פותחים משימה חדשה עם סיומת.
3. If the HQ tools are not available in this session, say so in your final message.
