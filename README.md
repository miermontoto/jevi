# jevi

A companion for [Hevy](https://www.hevyapp.com), not affiliated with Hevy. **Beta.**

jevi reads your Hevy workouts and combines them with the food and body weight you log, so you can see one picture of your training and your nutrition:

- **Energy expenditure** estimated each week from intake and weight trend, with its uncertainty band, and daily calorie and macro targets for your goal.
- **Training dashboard**: weekly volume per muscle, double-progression status, personal records and estimated 1RM trends.
- **Food logging** with food search, barcodes, recipes and saved meals.
- **AI features**, all optional: meal estimates from a description or a photo, weekly reviews and workout evaluations. They run on **your own computer** through [duckhunt-runner](https://www.npmjs.com/package/duckhunt-runner). jevi never calls an AI provider itself.

It runs at [jevi.mier.info](https://jevi.mier.info) as an installable web app, in English and Spanish.

## Demo

On the login page, **View demo** opens a 30-minute, read-only session of a synthetic account. No sign-in is needed. Everything in it is generated demo data and is labelled as such: about ten weeks of workouts, weights and meals. The demo has no Hevy connection, and nothing you do in it is saved.

## AI on your own computer

The AI features need a paired computer running duckhunt-runner, which uses your own Claude Code.

1. **Requirements.** macOS or Linux (WSL on Windows), Node.js 22 or later, and [Claude Code](https://claude.com/claude-code) installed and signed in.
2. **Use an API key (recommended).** Sign Claude Code in with an Anthropic Console account, or give the runner an `ANTHROPIC_API_KEY` in its environment. When that variable is set, Claude Code bills the API instead of a Claude subscription. API usage falls under Anthropic's commercial terms and is billed separately from your personal plan. jevi shows which kind of account each paired computer uses.
3. **Pair.** In jevi, open **Settings → AI** and copy the setup command. It pins the runner version jevi supports. Today it is:

   ```sh
   npx duckhunt-runner@0.57.0 setup https://jevi.mier.info --as jevi
   ```

   A browser window opens: approve only if you just ran the command yourself. The computer then appears under **Your computers**; click **This is my computer**.
4. **Consent and test.** Give your consent for AI features, then use **Test the connection**.

Running the setup command again is safe, and it is also how you update the runner. `npx duckhunt-runner@0.57.0 status` is the first check when something breaks. **Revoke** in Settings → AI unpairs the computer and cancels its tasks. See the [duckhunt-runner README](https://www.npmjs.com/package/duckhunt-runner) for its service, configuration and permissions.

## Privacy

jevi handles health data and asks for explicit consent before you log any, with a separate consent for AI. Export and account deletion are in Settings. The full [privacy policy](https://jevi.mier.info/privacy) and [terms](https://jevi.mier.info/terms) are in the app.

## Licence

[PolyForm Noncommercial 1.0.0](./LICENSE).
