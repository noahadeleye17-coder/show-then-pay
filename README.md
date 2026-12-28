# Show, Then Pay

A Fly Hack-mas agent for pretend-credit CSV escrow. A buyer locks credits and chooses fixed checks. The agent watches an Inbox for the deal's CSV, checks it, releases or refunds credits, and saves a JSON receipt.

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

Open `http://localhost:3000`. Lock a deal and send a passing or failing demo CSV. The agent settles it automatically. Reset demo restores the opening balances. The file-backed ledger is stored in `data/ledger.json` unless `DATA_DIR` is set.

## Box on a Sprite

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

With a sample CSV in the test Inbox, run `npm run box:smoke` on the Sprite with those variables set. This lists the Inbox, downloads a sample CSV, and uploads a connector-check receipt to Receipts. It does not print CSV contents. The live Box check requires a connected account and has not been verified by the automated local tests.

For a deal, place a CSV named exactly `<deal-id>.csv` in Inbox. The UI shows the filename and the agent's current state. The agent checks the file size before downloading, with a 5 MB limit. A receipt is named `receipt-<deal-id>.json`. On retry, an existing receipt is reused only when its deal details and verdict match. A conflicting receipt leaves the deal locked for review.

To preview a staged build on `hackmas`, start it with `NODE_ENV=production` and `PORT=8080`. Keep the Sprite URL private. Stop the Sprite when idle with `flyctl sprites stop hackmas --cold`.

## Scope

Credits are simulated. The ledger is a single-process, file-backed demo store. CSV values are data and are never executed. Box failures leave deals locked for a later retry. The local demo uses an in-process Inbox and Receipts simulation.

The interface includes the ObsidianUI Discover Button. Its MIT notice is in `THIRD_PARTY_LICENSES.txt`.
