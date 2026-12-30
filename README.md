# Show, Then Pay

A Fly Hack-mas agent for pretend-credit CSV escrow. A buyer sets a minimum contact count and teaches plain rules from labeled sample rows. Buyer and worker approve those rules; credits lock only after both approve. The agent watches an Inbox, checks each delivery against the rules, gives a fix list for failed attempts, and releases or refunds after at most three attempts. Every checked file gets a SHA-256 hash and a chained JSON receipt.

![Landing page](docs/screenshots/landing.png)

![Workspace](docs/screenshots/workspace.png)

## Local demo

Use Node.js 22 or newer.

```sh
npm install
npm run build
npm test
npm run smoke
```

Run the production build on Windows PowerShell with

```powershell
$env:NODE_ENV = 'production'
npm start
```

Open `http://localhost:3000` for the landing page. Choose **Open workspace** to enter the deal flow at `/workspace`. The workspace walks through four steps:

1. **Teach by example.** Set the buyer's **Minimum contacts** for the deal, edit the sample CSV, load the rows, and mark each row Good or Bad. `Infer rules` turns the labels and minimum count into fixed rules with plain explanations and no model or API key. If a Bad example is not explained by the inferred rules, the page says so before a deal is created. A smaller delivery fails with a clear fix message saying how many contacts to add.
2. **Approve the rules.** `Send rules for approval` creates a draft deal showing the same rules, including the minimum contact count. Credits do not move. Buyer and worker each approve; only the second approval locks credits. Buyer and worker approval has no login in this demo: the buttons only set demo role flags.
3. **Deliver and fix.** In local demo mode, choose a passing or failing sample CSV and send it. A failed delivery gets a fix list and keeps the deal locked. After three failed attempts the buyer is refunded.
4. **Receipt and chain.** Each checked attempt records the file name, raw file hash, normalized row hash, attempt number, outcome, and receipt hash linked to the previous receipt in the ledger.

The **Tamper checks** panel is a simulation on sample data only: it runs isolated in-memory cases on the built-in sample CSVs, never touches real Box files or balances, and never pays. In that simulation a changed file fails its recorded hash, a reused delivery with reordered or whitespace-varied rows is blocked, and a `pay me` / formula-like cell stays plain text and is checked as CSV data. Reset demo restores the opening balances. The file-backed ledger is stored in `data/ledger.json` unless `DATA_DIR` is set.

## Rules inferred from examples

- Minimum contacts: buyer sets the minimum number of contact rows per delivery. Blank lines are ignored, and a smaller delivery fails with a `Minimum contacts` fix message.
- Required fields: columns that are nonempty in every Good row.
- Email format: turned on when every Good email is valid and at least one Bad row has an invalid email.
- Unique emails: turned on when Good emails are unique and a Bad row duplicates an email from the examples.
- Allowed email domains: if Good examples use one or two domains and Bad examples use another, only the Good domains are allowed.
- Blocked email domains: if Good examples span more than two domains and Bad examples use another, those Bad-only domains are blocked.

The default sample produces required `name` and `email`, email format, unique emails, and allowed domains `acme.com` and `partner.org`, plus the buyer's minimum contact count. Every rejection cites a rule and row. Rules are evaluated as data with `csv-parse/sync`; no cell is executed.

## Box on a Sprite

Last verified against real Box at commit 95d9e42. Later changes have been tested in local demo mode only.

Connect Box to the Sprite and find the gateway with

```sh
flyctl sprites connectors find box --sprite hackmas --json
```

Use two Box test folders, Inbox and Receipts. Configure the following environment variables for the production process.

| Variable | Value |
| --- | --- |
| `BOX_GATEWAY_URL` | Connected Box gateway base URL returned by the connector |
| `BOX_INBOX_FOLDER_ID` | Numeric ID of the Inbox folder |
| `BOX_RECEIPTS_FOLDER_ID` | Numeric ID of the Receipts folder |
| `NODE_ENV` | `production` |
| `PORT` | `8080` on the Sprite HTTP service |
| `POLL_INTERVAL_MS` | Optional polling interval, at least 5000 ms, default 15000 ms |

With a sample CSV in the test Inbox, `npm run box:smoke` lists Inbox, downloads a sample CSV, and uploads a connector-check receipt to Receipts. It does not print CSV contents. Automated tests use simulated Box and demo Inbox clients; the live connector smoke check requires the real Box connection on the Sprite.

For a real deal, place a CSV named exactly `<deal-id>.csv` in Inbox. Inbox is read-only for the app; Receipts is the only write destination. The UI shows the filename, polling state, and attempt count. The agent checks file metadata and size before downloading, with a 5 MB limit. The newest matching file by Box `modified_at`/`created_at` is selected.

Retry behavior:

- Attempts are numbered 1 to 3. Re-polling the same raw file hash or normalized rows does not consume another attempt.
- A failed attempt writes `fixes-<deal-id>-attempt-<n>.json` and `receipt-<deal-id>-attempt-<n>.json` to Receipts.
- To resubmit in Box, replace the content of the existing `<deal-id>.csv` (upload a new version in Box, or `POST /upload/files/<file-id>/content` through the gateway). A second new file with the same name in the same folder returns Box 409 `item_name_in_use`.
- The third failed attempt refunds the buyer and writes the final refund receipt.
- Reuse detection uses normalized rows: cells are trimmed, emails are lowercased, blank lines are ignored, and row order is ignored. A delivery matching an earlier deal after normalization is rejected as `Reused delivery`. The raw SHA-256 file hash is still kept in the receipt alongside the normalized row hash.
- Receipts form a chain: each has an incrementing `sequence`, the previous receipt's `receiptHash` as `prevHash` (genesis `null`), and its own `receiptHash`. The agent verifies the saved receipt hash and chain before recording the attempt.
- Receipt files are reused only when the stored content matches, ignoring timestamps. A conflicting file on Box leaves the deal locked for review.
- A changed or re-uploaded file with a different hash is caught by comparing its content hash to the recorded file hash. The Tamper checks panel demonstrates this as a simulation on sample data.

To preview a staged build on `hackmas`, start it with `NODE_ENV=production` and `PORT=8080`. Keep the Sprite URL private; do not make the service public. Stop the Sprite when idle with `flyctl sprites stop hackmas --cold`.

## Scope and limits

Credits are simulated. The ledger is a single-process, file-backed demo store. Buyer and worker approval has no login in this demo: the approve buttons only set demo role flags, not authenticated accounts. Tamper checks are a simulation on sample data and run in isolated in-memory scenario ledgers, not on real deliveries or real balances. CSV values are data and are never executed. Box failures leave deals locked for a later retry. Legacy receipts from before chained receipts are still downloadable and shown as not chained.

The interface includes the ObsidianUI Discover Button. Its MIT notice is in `THIRD_PARTY_LICENSES.txt`.
