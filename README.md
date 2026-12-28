# Show, Then Pay

A Fly Hack-mas demo of a pretend-credit escrow agent for CSV deliveries. A buyer locks credits and selects fixed acceptance checks. The agent reads a delivery, checks its columns, row count and optional email rules, then releases or refunds credits and records a receipt.

## Run locally

Use Node.js 22 or newer.

```sh
npm install
npm run dev
```

Open `http://localhost:3000`. Lock credits, choose a passing or failing sample CSV, and run the checks. Reset demo restores the opening balances. The local ledger is stored in `data/ledger.json`.

```sh
npm test
npm run build
npm run smoke
```

For a production build, run `npm run build`, then start with `NODE_ENV=production npm start` on Linux. Set `PORT` to change the listening port.

## Sprite and Box

The app supports a live Box adapter through the Sprites Box connector. Once Box is connected, find its gateway from the target Sprite with `fly sprites connectors find box --sprite hackmas --json`. Set `BOX_GATEWAY_URL` to the connected gateway base URL and `BOX_RECEIPT_FOLDER_ID` to the ID of a test folder. Both variables are required to switch from local demo mode to Box mode. Enter the numeric Box file ID of a CSV when verifying a deal. Receipts are uploaded as JSON to the configured folder.

The Box adapter has not yet been verified against a live connection. Verify a test download and receipt upload on the Sprite before presenting the live demo. Stop the Sprite when idle with `fly sprites stop hackmas --cold`.

The production build and dependencies have been staged on `hackmas` in `/home/sprite/stp-app`. To preview it while the Sprite is active, run `fly sprites exec --sprite hackmas --dir /home/sprite/stp-app -e NODE_ENV=production -e PORT=8080 -- node server/index.js`. Stop the command with Ctrl+C and stop the Sprite when finished. For a persistent demo endpoint, configure the Sprite's HTTP service when ready to present.

The interface uses the ObsidianUI Discover Button component, included as editable source in `src/components`. ObsidianUI is MIT licensed. See https://www.obsidianui.dev/.

## Scope

Credits are simulated. The ledger is a single-process, file-backed demo store. It is not a financial system or a multi-instance database. CSV values are treated as data and are never run as code. A Box request failure leaves the deal locked for retry.
