# <img src="public/salience.svg" width="40" alt=""> Salience

Compare **Codex**, **Claude Code**, and **Google Antigravity** in one local workspace. Ask two agents for independent reviews, pass a draft between them, and see which checks passed.

[Download ZIP](https://github.com/NI0xcolas/Salience/archive/refs/heads/main.zip) · [Launch](#launch-salience) · [Try your first mission](#run-your-first-mission) · [Shared spaces](#shared-spaces) · [Features](#features) · [Eval cards](#read-an-eval-card) · [Guide](docs/guide.md)

![Salience inbox showing two decisions waiting for review](docs/inbox.png)

## Launch Salience

Install [Node.js 24 or newer](https://nodejs.org/en/download). The first mission runs locally. You don’t need an AI account or an API key.

**On Windows**

1. [Download the ZIP](https://github.com/NI0xcolas/Salience/archive/refs/heads/main.zip) and choose **Extract All**. Use a local folder outside OneDrive.
2. Open the extracted folder containing `package.json`. Double-click **Open Salience.cmd**.
3. Leave the terminal open. If the browser doesn’t open, go to **[127.0.0.1:4317](http://127.0.0.1:4317/)**.

**From a terminal**

```sh
git clone https://github.com/NI0xcolas/Salience.git
cd Salience
npm start
```

Open **[127.0.0.1:4317](http://127.0.0.1:4317/)**. If you already extracted the ZIP, run `npm start` in that folder. No `npm install` step is needed.

Closing the tab leaves the server running. To stop it, finish or stop queued and active work, then choose **Settings → Stop server**.

## Run your first mission

A **mission** is one assignment and its results. Try checking Salience itself. You can leave the two setup decisions in the inbox for later.

1. Click **New mission** or press `N`. Leave the current project selected.
2. Under **Runner**, choose **Integrity check · local**. Set the title to `Check the Salience source`.
3. Expand **File checks** and paste these two lines.

   ```text
   README.md | exists
   server.mjs | contains | createServer
   ```

4. Click **Run checks**. When the mission finishes, open the **Eval** tab.

On an unmodified checkout, expect **4 of 4 checks passed**. Salience verifies the source copy, parses JavaScript and JSON, finds the README, and confirms that `server.mjs` contains `createServer`. It runs no project code.

To compare two runs, choose **Overview → Run checks again → Run checks**. Keep the same rules. Open **Eval** on the new mission and scroll to **Run history**.

## Shared spaces

1. [Connect two agents](docs/guide.md#connect-agents) and open **Shared spaces → Compare agents**.
2. Pick the project and both agents. Enter one assignment and confirm each provider. Click **Run both**. Each agent receives its own source copy and the same instructions. Neither gets the other’s answer.
3. Compare the reports and evidence side by side. Check **Same source** and the individual verdicts. Select **Open mission → Eval** for the full card.
4. Choose **Follow up** under one answer or **Ask about both**. Pick the next agent, preview the shared context, then confirm the new run.

![Codex and Google Antigravity independently reviewing the same discount calculation](docs/shared-space.png)

Already have a draft? Choose **Continue draft**, select another agent, and check **Restore the saved patch**. Salience checks the original files before restoring the patch into a new copy. [See the handoff guide](docs/guide.md#review-a-patch-or-resume-a-draft).

## Features

| I want to… | Where to go |
| --- | --- |
| See what needs my decision | **Inbox → Needs you**. Read the assignment, evidence, and timeline together. |
| Find changes since a known point | **New mission → Source comparison**. Review added, changed, and removed files before updating the baseline. |
| Check files without a model | **New mission → Integrity check**. Verify the copy, JavaScript and JSON syntax, and your own file rules. |
| Investigate a question | [**New mission → Review**](docs/guide.md#connect-agents). Get a read-only report with evidence and any questions. |
| Review proposed edits | [**New mission → Draft**](docs/guide.md#review-a-patch-or-resume-a-draft). Inspect and download a patch. Salience leaves the original project untouched. |
| Run work in parallel | **Settings → Parallel workers**. Choose 1–4 workers, with two by default. Each review, draft, or check gets its own source copy. |
| Reuse what I’ve learned | [**Memory**](docs/guide.md#share-project-memory-with-a-mission). Search reports and decisions, or save a project fact for future missions. |
| Repeat a check or review | [**Automations**](docs/guide.md#schedule-checks-and-reviews). Set a schedule or trigger on a changed scan, then choose a run limit. |
| Pick up interrupted work | **Overview**. Continue from a saved checkpoint or start a fresh attempt. |
| Send findings from another tool | Use the [terminal bridge](docs/guide.md#send-a-handoff) to post a report or ask for a decision. |

## Read an eval card

**Completed** means the runner finished. **Passed** means the checks on that card succeeded. A syntax check alone cannot tell you whether the feature works.

Open **Eval** inside a mission for each check, its result, and supporting evidence. Open **Evals** in the sidebar to filter all missions by verdict. Select a run ID in **Run history** to inspect the earlier result.

| Verdict | What to do |
| --- | --- |
| Pending | Check the timeline or answer the question in **Overview**. |
| Needs review | Inspect the evidence. For a report or draft, use **Record verdict** and explain your decision. |
| Failed | Read the reason under the failed check. Fix the issue and repeat the mission. |
| Passed | Read what the card covered before relying on the result. |

Agent reports, drafts, research briefs, and handoffs need evidence and a human verdict to pass. A failed required check blocks a passing verdict. Answering a question records your decision. It does not launch another run.

![Two matching integrity checks in Evals, with the four checks and both runs visible](docs/eval-card.png)

## Connect your own project

Put the two folders next to each other. For example, if Salience lives in `work/Salience` and your project lives in `work/my-app`, enter just `my-app`.

1. Click **+** beside **Projects**, enter the folder name, and select **Connect project**. Connecting saves the path without starting work.
2. Choose **New mission → Source comparison · local**, select your project, and click **Run local scan**.
3. Review the included paths in **Evidence**. In **Overview**, choose **Accept baseline → Confirm choice** to save a reference for later comparisons.
4. Edit a file in your project and select **Scan again**. You decide when to replace the baseline.

**Settings → Source watch** checks for changes about every 15 minutes while Salience runs. It waits for you to resolve the last comparison. A watch can trigger an enabled automation.

## Use one agent

[Connect the CLI you use](docs/guide.md#connect-agents). Choose **New mission → Review · read-only** to investigate a question or **Draft · isolated edits** to propose changes. Select the agent. Leave **Second opinion** set to **Just one agent** for a single review.

> What happens when I pause an automation while a run is queued? Show me the code and the test that cover it.

Each run can send project content to the selected provider and use its allowance. Start with a trusted project. Review [file exclusions and privacy limits](docs/guide.md#scope-and-privacy) before enabling model runs.

## Troubleshooting

| Symptom | Try this |
| --- | --- |
| `node` is missing or the launcher closes | Run `node --version` in a new terminal. Install Node.js 24 or newer, then reopen the launcher. |
| The browser can’t connect | Keep the server terminal open and use [127.0.0.1:4317](http://127.0.0.1:4317/). Check its output for startup errors. |
| An agent is missing or signed out | Local checks still work. Open **Settings → Agents**, sign in with the listed command, then select **Refresh connections**. Restart Salience if you changed your PATH. |
| The wrong files were scanned | Check the selected project and **Evidence**. **Local inspector** compares files against a baseline. Choose **Integrity check** for file rules. |

See the [full guide](docs/guide.md) for patch recovery, schedules, memory, terminal handoffs, backups, and running the tests.

## License

Salience uses the [Apache License 2.0](LICENSE). The bundled [Geist typeface](https://github.com/vercel/geist-font) is distributed under the [SIL Open Font License 1.1](public/OFL.txt).
