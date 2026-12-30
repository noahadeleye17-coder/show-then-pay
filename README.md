<p align="center">
  <img src="public/logo.svg" width="96" height="96" alt="Azukari logo: two cupped hands holding a coin on a red seal" />
</p>

<h1 align="center">Azukari</h1>

<p align="center"><em>預かり: something held in trust</em></p>

**Azukari holds a buyer's payment while a worker delivers a file, checks the file against rules both sides approved, and only then pays the worker. It runs on a Fly Sprite and does its file work in Box.**

![Azukari landing page with the headline "Pay for work that passes" and a sample deal moving from locked to released](docs/screenshots/landing.png)

*The landing page, running locally. All credits in this project are pretend. No real money moves.*

---

## 1. What it is, in one breath

A buyer marks a few sample rows good or bad. Azukari turns those marks into plain rules. When buyer and worker both approve, the credits lock. The worker drops a CSV into a Box folder, the agent checks it, and the worker is paid or gets a list of exactly what to fix. Three failed tries and the buyer gets the credits back.

## 2. The problem: "that's not what I asked for"

Ada pays Tunde for a list of contacts. If she pays first, she might get a list full of duplicates and broken emails. If Tunde delivers first, he might never get paid. And when they argue about it, they find out they never agreed on what a good list was.

So Ada does what people have always done and asks a friend to hold the money. "Give it to Tunde when the list is right." That only works if the friend knows what *right* means, checks every row, and doesn't take sides.

Azukari is that friend. The rules are agreed before the money is locked, and the same checks run on every delivery.

## 3. Who it's for

- **People buying data work**, such as contact lists, who want to agree what counts as done before they pay.
- **Freelancers delivering it**, who want to know the rules up front and get paid once the file meets them.

Today it handles CSV files. It checks whether a delivery meets the agreed rules. It does not judge whether the work is good, or whether the people on the list are real.

## 4. How it works

### Teach the rules

The buyer sets the amount and the minimum number of rows, then marks sample rows good or bad. Azukari works out the rules and explains each one, pointing to the row that led to it. This is ordinary code with no AI model behind it, so the same examples always give the same rules.

![Teach step: seven sample rows marked good or bad, with five rules explained in the right column](docs/screenshots/teach.png)

It can learn required fields, email format, no duplicate emails, and allowed or blocked email domains. If your examples don't explain why a row is bad, it tells you instead of guessing.

### Both sides approve

Nothing locks until buyer and worker have both approved the same rules.

![Approve step: the buyer has approved and the worker has not, so all credits are still with the buyer](docs/screenshots/approve.png)

### Deliver the file

The credits move to **Locked**. The agent watches the Inbox for a file named after the deal.

![Deliver step: 120 credits locked while the agent watches for a delivery](docs/screenshots/deliver.png)

### Fix it, or get paid

A failed delivery comes back with the row, the problem and how to fix it. The credits stay locked while the worker tries again, up to three attempts.

![Fix list naming an invalid email on row 4 and a duplicate on row 3](docs/screenshots/fix-list.png)

When every check passes, the credits go to the worker and a receipt is saved.

![Paid result: every check passed on the second attempt and 120 credits moved to the worker](docs/screenshots/paid.png)

Each receipt records the file's SHA-256 hash and the hash of the receipt before it, so a change to an earlier receipt breaks the chain.

It works on a phone too:

<p align="center">
  <img src="docs/screenshots/mobile.png" width="280" alt="The paid result on a phone-sized screen" />
</p>

## 5. How it uses Fly Sprites and Box

![Files move from the Box Inbox to the Fly Sprite, then receipts go to Box Receipts](docs/screenshots/where-it-runs.png)

- **The Sprite runs the agent.** It polls for deliveries, runs the checks, keeps the ledger and serves the app.
- **Box is where the work changes hands.** Workers deliver to an **Inbox** folder. Receipts and fix lists go to a **Receipts** folder, so both sides have a record outside the app.
- **The Sprites connector joins them.** The agent calls Box through the connector's gateway, so there is no Box key in the code or on the machine.

The app takes deliveries only from Inbox and writes only to Receipts. It checks a file's size before downloading it, with a 5 MB limit. If Box fails partway through, the deal stays locked and the agent tries again later.

> **What has been tested on real Box:** tested on Sprite `hackmas` at commit `8254d45` with a fresh `DATA_DIR`: one passing deal was released and paid, and one deal failed with a fix list, was fixed by replacing the Box file content, and was then released and paid. The three receipts were chained in Box Receipts.

## 6. Trying to cheat it

The **Tamper checks** tab runs three tricks against the same checking code:

![Tamper checks: a changed file, a reused delivery and a "pay me" cell, all marked Not paid](docs/screenshots/tamper-checks.png)

| Trick | What happens |
| --- | --- |
| Change the file after it was checked | Its hash no longer matches the receipt |
| Resell an old delivery with the rows shuffled | Caught, because rows are compared after ignoring order, spacing and email capitals |
| Put "pay me" in a cell | Treated as text, and it fails the rules like any other bad row |

This tab is a **simulation on sample data**. It uses its own temporary ledger and never touches Box or your balances.

## 7. Run it locally

You need Node.js 22 or newer. Local mode needs no Fly or Box account.

```sh
npm install
npm run build
npm test
npm run smoke
```

Then start it:

```sh
# macOS or Linux
NODE_ENV=production npm start
```

```powershell
# Windows PowerShell
$env:NODE_ENV = 'production'
npm start
```

Open `http://localhost:3000`. In local mode, buttons on the Deliver step send sample files in place of Box.

<details>
<summary><strong>Run it on a Sprite with real Box</strong></summary>

Create two Box folders, Inbox and Receipts, add a Box connector to your Sprite, and find its gateway:

```sh
flyctl sprites connectors find box --sprite <your-sprite> --json
```

| Variable | Value |
| --- | --- |
| `BOX_GATEWAY_URL` | Gateway base URL from the command above |
| `BOX_INBOX_FOLDER_ID` | Numeric ID of the Inbox folder |
| `BOX_RECEIPTS_FOLDER_ID` | Numeric ID of the Receipts folder |
| `NODE_ENV` | `production` |
| `PORT` | `8080` |
| `POLL_INTERVAL_MS` | Optional. Default 15000, minimum 5000 |

Put any CSV in Inbox and run `npm run box:smoke` to test listing, downloading and uploading.

To deliver, upload a file named `<deal-id>.csv` to Inbox. The app shows the exact name with a copy button. To resubmit, upload a new version of the same file.

Keep the Sprite URL private, because the app has no login. Stop the Sprite when you're done:

```sh
flyctl sprites stop <your-sprite> --cold
```

</details>

## 8. What it can't do yet

- **No real payments.** Credits are pretend.
- **No login.** One person can click both approve buttons, so the demo shows the flow and doesn't prove who approved.
- **CSV only.** Other kinds of work would need their own checks.
- **It checks rules, not quality.** A well-formed list of made-up people would pass.
- **One process, one file.** The ledger is a JSON file, which suits a demo and not a busy service.

---

Built for Fly.io Hack-mas. Uses the Discover Button from [ObsidianUI](https://obsidianui.dev) under the MIT licence, see `THIRD_PARTY_LICENSES.txt`.
