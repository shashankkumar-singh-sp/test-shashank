# Google Sheets → WhatsApp automation (Meta Cloud API)

Send a WhatsApp message automatically when someone adds a new row to your Google Sheet. This uses **Meta’s WhatsApp Business Cloud API** directly (no paid BSP required). You only pay Meta’s [conversation/message fees](https://developers.facebook.com/docs/whatsapp/pricing/) when applicable; API access and test numbers are free in development.

## How it works

```mermaid
sequenceDiagram
  participant User
  participant Sheet as Google Sheet
  participant Script as Apps Script
  participant Meta as Meta Graph API
  participant WA as WhatsApp

  User->>Sheet: Add new row (name, phone, message)
  Sheet->>Script: onChange installable trigger
  Script->>Script: Detect rows after LAST_PROCESSED_ROW
  Script->>Meta: POST /{phone-number-id}/messages
  Meta->>WA: Deliver template or text
  Script->>Sheet: Update Status column
```

## Prerequisites

1. A [Meta Developer](https://developers.facebook.com/) account  
2. A Meta app with **WhatsApp** product added  
3. A **WhatsApp Business Account** linked in [Meta Business Suite](https://business.facebook.com/)  
4. A **test phone number** added under WhatsApp → API Setup (for development)  
5. **Permanent access token** and **Phone number ID** from WhatsApp → API Setup  

Official docs: [Get started – Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/get-started)

## Sheet layout (default)

| A (Name) | B (Phone) | C (Message) | D (Status) |
|----------|-----------|-------------|------------|
| Priya    | 919876543210 | Your order is confirmed | Sent |

- **Phone**: country code + number, digits only (e.g. `919876543210`). No `+` or spaces.  
- **Status**: leave empty; the script writes `Sent`, `Error`, or `Skipped`.  
- Change column indexes in `CONFIG` at the top of `Code.gs` if your layout differs.

## Install the script

### Option A — Copy into the Sheet (simplest)

1. Open your Google Sheet → **Extensions** → **Apps Script**.  
2. Delete any default code and paste the contents of `Code.gs`.  
3. **Project settings** (gear) → **Script properties** → add:

   | Property | Value |
   |----------|--------|
   | `WHATSAPP_ACCESS_TOKEN` | Permanent token from API Setup |
   | `WHATSAPP_PHONE_NUMBER_ID` | Phone number ID from API Setup |
   | `WHATSAPP_API_VERSION` | `v21.0` (or current Graph version) |

   Alternatively, run `setWhatsAppCredentials()` once with your real values (do not commit secrets to git).

4. In the script editor, run **`installTrigger`** once (authorize when prompted).  
5. If the sheet already has data, run **`skipExistingRows`** once so old rows are not messaged.  
6. Run **`sendTestMessage`** with a test number in row 2 to verify delivery.

### Option B — clasp (version control)

```bash
npm install -g @google/clasp
clasp login
cd google-sheets-whatsapp
clasp create --type sheets --title "Sheet WhatsApp"
clasp push
```

Then open the bound script in the browser and run `installTrigger`.

## WhatsApp message types

### Template messages (default — `CONFIG.SEND_MODE = 'template'`)

For **new outbound** messages (user did not message you first), Meta requires an **approved message template**.

- **Sandbox**: Meta provides `hello_world` (`en_US`) — no body variables. Set in `CONFIG` as shipped.  
- **Production**: Create a template in [WhatsApp Manager](https://business.facebook.com/wa/manage/message-templates/) (e.g. body: `Hello {{1}}, {{2}}`), wait for approval, then set:

  ```javascript
  TEMPLATE_NAME: 'your_template_name',
  TEMPLATE_LANGUAGE: 'en',
  TEMPLATE_BODY_PARAMETERS: ['NAME_COLUMN', 'MESSAGE_COLUMN'],
  ```

### Text messages (`CONFIG.SEND_MODE = 'text'`)

Free-form text only works inside Meta’s **24-hour customer service window** (after the user messaged your business). Use templates for cold notifications from new sheet rows.

## Configure automation

| Step | Action |
|------|--------|
| 1 | Run `installTrigger` once |
| 2 | Add rows below the header; each new row triggers processing on sheet change |
| 3 | Re-run `resetProcessedRows` only when testing replays |

**Google Sheets “Automations”** (bell icon): if your workspace supports **Run script**, choose `onNewSheetEntry`. The installable **onChange** trigger above is the reliable method and does not depend on that UI.

## Functions reference

| Function | Purpose |
|----------|---------|
| `installTrigger` | Register `onSpreadsheetChange` (run once) |
| `removeTrigger` | Remove triggers |
| `sendTestMessage` | Test API with row 2 data |
| `resetProcessedRows` | Clear cursor for retesting |
| `skipExistingRows` | Ignore current rows; only notify on new rows |
| `setWhatsAppCredentials` | Store token / phone ID in Script Properties |

## Troubleshooting

| Issue | Fix |
|-------|-----|
| `Missing script property` | Set `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` |
| `(#131030) Recipient phone number not in allowed list` | Add the number under API Setup → test recipients |
| `Template name does not exist` | Use `hello_world` in sandbox or an approved template name |
| Duplicate messages | Status column must show `Sent`; script skips those rows |
| Trigger never runs | Use **installable** trigger via `installTrigger`, not a simple `onEdit` |

## Security

- Never put access tokens in the Sheet cells or in git.  
- Use **Script properties** only.  
- Rotate tokens in Meta Business Suite if exposed.

## Cost notes (Meta, not this script)

- Cloud API infrastructure: no separate API subscription.  
- **Template** messages outside free windows are billed per Meta’s [pricing](https://developers.facebook.com/docs/whatsapp/pricing/).  
- **Non-template** replies inside the 24-hour customer service window are free.  
- Development with Meta’s test number and test recipients is free for qualifying test traffic.

## Files

- `Code.gs` — main automation logic  
- `appsscript.json` — Apps Script project manifest  
