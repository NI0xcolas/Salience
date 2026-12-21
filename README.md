# <img src="public/salience.svg" width="40" alt=""> Salience

**Salience is a local workspace for supervising coding agents across projects.**

Give **Codex**, **Claude Code** or **Google Antigravity** a task. See who is working, what needs your decision and which checks passed. Review proposed changes in an isolated copy before you decide what to apply.

[**Fork Salience**](https://github.com/NI0xcolas/Salience/fork) · [Launch](#launch-salience) · [Try a local check](#check-your-first-project) · [Features](#features) · [Eval cards](#read-an-eval-card) · [Guide](docs/guide.md)

![Argus showing pending decisions and verification results in a local Salience workspace](docs/argus.png)

## How it works

1. **Assign work.** Choose a project and give an agent a read-only review or an isolated draft. Schedule recurring checks, set a run limit or ask a second agent for an independent review.
2. **Supervise the team.** Open **Argus** for stalled work, open decisions and missing evidence. Use **Team** to group agents by department and **Performance** to spot slow runs.
3. **Decide what ships.** Open the eval card to see the checks and supporting evidence. Answer questions in **Inbox**, request a follow-up or review a patch. Your verdict stays separate from the automated checks.

Local checks work without a provider account. Agent runs use the provider you select and may send it project content. [Read about scope and privacy](docs/guide.md#scope-and-privacy).

## Launch Salience

### Windows

Install [Node.js 24 or newer](https://nodejs.org/en/download) and keep the Salience folder in a permanent local location beside your projects.

1. [Fork this repository](https://github.com/NI0xcolas/Salience/fork). On your fork, choose **Code → Open with GitHub Desktop** and clone it to your computer.
2. In the cloned folder, double-click **Install Salience.cmd**. Press **I** to start in **Inbox** or **A** to start in **Argus**. Salience opens in your browser and adds a shortcut to Windows Start.
3. Pin **Salience** from Start to the taskbar. One click starts the local server if needed and opens your chosen page. To switch pages permanently, rerun the installer.

The launcher runs on demand. Windows sign-in stays unchanged. While Salience is running you can also bookmark [Inbox](http://127.0.0.1:4317/) or [Argus](http://127.0.0.1:4317/#argus). After restarting your computer, use the shortcut first.

For a portable launch, double-click **Open Salience.cmd**. It builds the launcher on first use without adding a shortcut. If the launcher cannot be built, keep the fallback console open.

### Other platforms

Fork the repository, clone your fork, then run `npm start` in the cloned folder with Node.js 24 or newer. Open [Salience](http://127.0.0.1:4317/). No dependency installation is required.

### First use and shutdown

On first launch, Salience checks its own folder and asks you to choose a default runner. Records stay in a local database in the Salience folder. Closing the tab leaves the server running. After queued and active work finishes, choose **Settings → Stop server** to shut it down.

The Windows installer uses PowerShell and the .NET Framework compiler. It requires no administrator access. To remove the shortcut, find Salience in Start, choose **Open file location** and delete the shortcut.

## Check your first project

A **run** is one assignment and its results. Try checking Salience itself. You can leave the two setup decisions in the inbox for later.

1. Click **New run** or press `N`. Leave the current project selected.
2. Under **Runner**, choose **Integrity check · local**. Set the title to `Check the Salience source`.
3. Expand **File checks** and paste these two lines.

   ```text
   README.md | exists
   server.mjs | contains | createServer
   ```

4. Click **Run checks**. When the run finishes, open the **Eval** tab.

On an unmodified checkout, expect **4 of 4 checks passed**. Salience verifies the source copy, parses JavaScript and JSON, finds the README, and confirms that `server.mjs` contains `createServer`. It runs no project code.

To compare two runs, choose **Overview → Run checks again → Run checks**. Keep the same rules. Open **Eval** on the new run and scroll to **Run history**.

## Shared spaces

1. [Connect two agents](docs/guide.md#connect-agents) and open **Shared spaces → Compare agents**.
2. Pick the project and both agents. Enter one assignment and confirm each provider. Click **Run both**. Each agent receives its own source copy and the same instructions. Neither gets the other’s answer.
3. Compare the reports and evidence side by side. Check **Same source** and the individual verdicts. Select **Open run → Eval** for the full card.
4. Choose **Follow up** under one answer or **Ask about both**. Pick the next agent, preview the shared context, then confirm the new run.

Already have a draft? Choose **Continue draft**, select another agent, and check **Restore the saved patch**. Salience checks the original files before restoring the patch into a new copy. [See the handoff guide](docs/guide.md#review-a-patch-or-resume-a-draft).

## Features

| I want to… | Where to go |
| --- | --- |
| See what needs my decision | **Inbox → Needs you**. Read the assignment, evidence, and timeline together. |
| Find changes since a known point | **New run → Source comparison**. Review added, changed, and removed files before updating the baseline. |
| Check files without a model | **New run → Integrity check**. Verify the copy, JavaScript and JSON syntax, and your own file rules. |
| Investigate a question | [**New run → Review**](docs/guide.md#connect-agents). Get a read-only report with evidence and any questions. |
| Review proposed edits | [**New run → Draft**](docs/guide.md#review-a-patch-or-resume-a-draft). Inspect and download a patch. Salience leaves the original project untouched. |
| Run work in parallel | **Settings → Parallel workers**. Use Auto for a CPU and memory estimate or set a positive Custom count. Existing settings are preserved. Each review, draft, or check gets its own source copy. |
| Reuse what I’ve learned | [**Memory**](docs/guide.md#share-project-memory-with-a-run). Search reports and decisions, or save a project fact for future runs. |
| Repeat a check or review | [**Automations**](docs/guide.md#schedule-checks-and-reviews). Set a schedule or trigger on a changed scan, then choose a run limit. |
| Pick up interrupted work | **Overview**. Continue from a saved checkpoint or start a fresh attempt. |
| Send findings from another tool | Use the [terminal bridge](docs/guide.md#send-a-handoff) to post a report or ask for a decision. |

## Read an eval card

**Completed** means the runner finished. **Passed** means the checks on that card succeeded. A syntax check alone cannot tell you whether the feature works.

Open **Eval** inside a run for each check, its result, and supporting evidence. Open **Evals** in the sidebar to filter all runs by verdict. Select a run ID in **Run history** to inspect the earlier result.

| Verdict | What to do |
| --- | --- |
| Pending | Check the timeline or answer the question in **Overview**. |
| Needs review | Inspect the evidence. For a report or draft, use **Record verdict** and explain your decision. |
| Failed | Read the reason under the failed check. Fix the issue and repeat the run. |
| Passed | Read what the card covered before relying on the result. |

Agent reports, drafts and handoffs need evidence and a human verdict to pass. A failed required check blocks a passing verdict. Answering a question records your decision. It does not launch another run.

![Salience eval card for a local integrity check](docs/eval-card.png)

## Connect your own project

Put the two folders next to each other. For example, if Salience lives in `work/Salience` and your project lives in `work/my-app`, enter just `my-app`.

1. Click **+** beside **Projects**, enter the folder name, and select **Connect project**. Connecting saves the path without starting work.
2. Choose **New run → Source comparison · local**, select your project, and click **Run local scan**.
3. Review the included paths in **Evidence**. In **Overview**, choose **Accept baseline → Confirm choice** to save a reference for later comparisons.
4. Edit a file in your project and select **Scan again**. You decide when to replace the baseline.

**Settings → Source watch** checks for changes about every 15 minutes while Salience runs. It waits for you to resolve the last comparison. A watch can trigger an enabled automation.

## Use one agent

[Connect the CLI you use](docs/guide.md#connect-agents). Choose **New run → Review · read-only** to investigate a question or **Draft · isolated edits** to propose changes. Select the agent. Leave **Second opinion** set to **Just one agent** for a single review.

> What happens when I pause an automation while a run is queued? Show me the code and the test that cover it.

Each run can send project content to the selected provider and use its allowance. Start with a trusted project. Review [file exclusions and privacy limits](docs/guide.md#scope-and-privacy) before enabling model runs.

## Troubleshooting

| Symptom | Try this |
| --- | --- |
| `node` is missing or the launcher closes | Run `node --version` in a new terminal. Install Node.js 24 or newer, then reopen the launcher. |
| The browser can’t connect | Reopen Salience from Start, then try [127.0.0.1:4317](http://127.0.0.1:4317/). If you moved the folder, remove the old Start shortcut and reinstall from the new location. |
| An agent is missing or signed out | Local checks still work. Open **Settings → Agents**, sign in with the listed command, then select **Refresh connections**. Restart Salience if you changed your PATH. |
| The wrong files were scanned | Check the selected project and **Evidence**. **Local inspector** compares files against a baseline. Choose **Integrity check** for file rules. |

See the [full guide](docs/guide.md) for patch recovery, schedules, memory, terminal handoffs, backups, and running the tests.

## License

Salience uses the [Apache License 2.0](LICENSE). The bundled [Geist typeface](https://github.com/vercel/geist-font) is distributed under the [SIL Open Font License 1.1](public/OFL.txt).
