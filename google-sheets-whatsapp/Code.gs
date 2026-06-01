/**
 * Google Sheets → WhatsApp (Meta Cloud API)
 *
 * Sends a WhatsApp message when new rows are added to the active sheet.
 * Uses Meta WhatsApp Business Cloud API (direct; no BSP required).
 *
 * Setup: see README.md in this folder.
 */

// --- Sheet layout (1-based column indexes) -----------------------------------
const CONFIG = {
  HEADER_ROW: 1,
  PHONE_COLUMN: 2, // B — E.164 digits only, e.g. 919876543210 (no + or spaces)
  MESSAGE_COLUMN: 3, // C — used for text body or template {{1}} placeholder
  NAME_COLUMN: 1, // A — optional; used as template {{1}} if MESSAGE_COLUMN is empty
  STATUS_COLUMN: 4, // D — script writes Sent / Error / Skipped
  // WhatsApp send mode: 'template' (recommended for new outbound) or 'text'
  SEND_MODE: 'template',
  TEMPLATE_NAME: 'hello_world', // Meta sandbox default; replace after approval
  TEMPLATE_LANGUAGE: 'en_US',
  // For custom templates with body variables {{1}}, {{2}}, ...
  TEMPLATE_BODY_PARAMETERS: ['NAME_COLUMN', 'MESSAGE_COLUMN'], // column keys or literals
};

const SCRIPT_PROP = {
  ACCESS_TOKEN: 'WHATSAPP_ACCESS_TOKEN',
  PHONE_NUMBER_ID: 'WHATSAPP_PHONE_NUMBER_ID',
  API_VERSION: 'WHATSAPP_API_VERSION',
  LAST_PROCESSED_ROW: 'LAST_PROCESSED_ROW',
};

const GRAPH_API_BASE = 'https://graph.facebook.com';

// --- Triggers ----------------------------------------------------------------

/**
 * Installable onChange trigger handler. Run installTrigger() once to register.
 * @param {GoogleAppsScript.Events.SheetsOnChange} e
 */
function onSpreadsheetChange(e) {
  if (!e || !e.changeType) {
    return;
  }
  const relevant = [
    'INSERT_ROW',
    'EDIT',
    'INSERT_GRID',
    'OTHER',
  ];
  if (relevant.indexOf(e.changeType) === -1) {
    return;
  }
  processNewRows_();
}

/**
 * Optional entry point if your Sheet automation lets you pick a custom function.
 */
function onNewSheetEntry() {
  processNewRows_();
}

/**
 * Creates the installable onChange trigger (required; simple triggers cannot call UrlFetchApp).
 */
function installTrigger() {
  const ss = SpreadsheetApp.getActive();
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'onSpreadsheetChange') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
  ScriptApp.newTrigger('onSpreadsheetChange')
    .forSpreadsheet(ss)
    .onChange()
    .create();
  Logger.log('Installed onChange trigger for spreadsheet: ' + ss.getName());
}

/**
 * Removes onChange triggers for this project.
 */
function removeTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'onSpreadsheetChange') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

// --- Core processing ---------------------------------------------------------

function processNewRows_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return;
  }
  try {
    const sheet = SpreadsheetApp.getActiveSheet();
    const props = PropertiesService.getScriptProperties();
    const lastRow = sheet.getLastRow();
    if (lastRow <= CONFIG.HEADER_ROW) {
      return;
    }

    let startRow =
      parseInt(props.getProperty(SCRIPT_PROP.LAST_PROCESSED_ROW), 10) ||
      CONFIG.HEADER_ROW;
    if (startRow < CONFIG.HEADER_ROW) {
      startRow = CONFIG.HEADER_ROW;
    }

    for (let row = startRow + 1; row <= lastRow; row++) {
      processRow_(sheet, row);
    }

    props.setProperty(SCRIPT_PROP.LAST_PROCESSED_ROW, String(lastRow));
  } finally {
    lock.releaseLock();
  }
}

function processRow_(sheet, row) {
  const statusCell = sheet.getRange(row, CONFIG.STATUS_COLUMN);
  const existingStatus = String(statusCell.getValue() || '').trim();
  if (existingStatus === 'Sent' || existingStatus === 'Skipped') {
    return;
  }

  const phone = normalizePhone_(sheet.getRange(row, CONFIG.PHONE_COLUMN).getValue());
  if (!phone) {
    setStatus_(statusCell, 'Skipped', 'Missing or invalid phone');
    return;
  }

  try {
    const payload = buildOutboundPayload_(sheet, row, phone);
    sendWhatsApp_(payload);
    setStatus_(statusCell, 'Sent', '');
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    setStatus_(statusCell, 'Error', message);
    console.error('Row ' + row + ': ' + message);
  }
}

function buildOutboundPayload_(sheet, row, phone) {
  const name = String(sheet.getRange(row, CONFIG.NAME_COLUMN).getValue() || '').trim();
  const messageText = String(
    sheet.getRange(row, CONFIG.MESSAGE_COLUMN).getValue() || ''
  ).trim();

  if (CONFIG.SEND_MODE === 'text') {
    const body = messageText || 'New entry: ' + (name || 'row ' + row);
    return {
      messaging_product: 'whatsapp',
      to: phone,
      type: 'text',
      text: { body: body },
    };
  }

  const parameters = buildTemplateParameters_(sheet, row, name, messageText);
  const template = {
    name: CONFIG.TEMPLATE_NAME,
    language: { code: CONFIG.TEMPLATE_LANGUAGE },
  };
  if (parameters.length > 0) {
    template.components = [
      {
        type: 'body',
        parameters: parameters,
      },
    ];
  }

  return {
    messaging_product: 'whatsapp',
    to: phone,
    type: 'template',
    template: template,
  };
}

function buildTemplateParameters_(sheet, row, name, messageText) {
  const params = [];
  const columnMap = {
    NAME_COLUMN: name,
    MESSAGE_COLUMN: messageText,
  };

  CONFIG.TEMPLATE_BODY_PARAMETERS.forEach(function (key) {
    let value;
    if (Object.prototype.hasOwnProperty.call(columnMap, key)) {
      value = columnMap[key];
    } else if (/^\d+$/.test(String(key))) {
      value = String(sheet.getRange(row, parseInt(key, 10)).getValue() || '');
    } else {
      value = String(key);
    }
    params.push({ type: 'text', text: value || '-' });
  });

  return params;
}

// --- WhatsApp API ------------------------------------------------------------

function sendWhatsApp_(payload) {
  const token = getRequiredProperty_(SCRIPT_PROP.ACCESS_TOKEN);
  const phoneNumberId = getRequiredProperty_(SCRIPT_PROP.PHONE_NUMBER_ID);
  const version =
    PropertiesService.getScriptProperties().getProperty(SCRIPT_PROP.API_VERSION) ||
    'v21.0';

  const url =
    GRAPH_API_BASE + '/' + version + '/' + phoneNumberId + '/messages';

  const response = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + token,
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });

  const code = response.getResponseCode();
  const body = response.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('WhatsApp API ' + code + ': ' + body);
  }
  return JSON.parse(body);
}

// --- Helpers -----------------------------------------------------------------

function normalizePhone_(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    return '';
  }
  return digits;
}

function setStatus_(cell, status, detail) {
  const text = detail ? status + ' — ' + detail : status;
  cell.setValue(text);
}

function getRequiredProperty_(key) {
  const value = PropertiesService.getScriptProperties().getProperty(key);
  if (!value) {
    throw new Error(
      'Missing script property "' +
        key +
        '". Run setWhatsAppCredentials() or set them in Project Settings → Script properties.'
    );
  }
  return value;
}

/**
 * One-time setup: stores API credentials in Script Properties.
 * Run from the editor, then delete hard-coded secrets from this function.
 */
function setWhatsAppCredentials() {
  const props = PropertiesService.getScriptProperties();
  props.setProperties({
    [SCRIPT_PROP.ACCESS_TOKEN]: 'PASTE_PERMANENT_ACCESS_TOKEN_HERE',
    [SCRIPT_PROP.PHONE_NUMBER_ID]: 'PASTE_PHONE_NUMBER_ID_HERE',
    [SCRIPT_PROP.API_VERSION]: 'v21.0',
  });
  Logger.log('Credentials saved. Replace placeholder values before using in production.');
}

/**
 * Resets row cursor so the next run processes all data rows again (testing only).
 */
function resetProcessedRows() {
  PropertiesService.getScriptProperties().deleteProperty(
    SCRIPT_PROP.LAST_PROCESSED_ROW
  );
}

/**
 * Marks all existing rows as already processed (run once after installTrigger).
 * Prevents messaging historical rows on the first sheet change.
 */
function skipExistingRows() {
  const lastRow = SpreadsheetApp.getActiveSheet().getLastRow();
  const row = Math.max(lastRow, CONFIG.HEADER_ROW);
  PropertiesService.getScriptProperties().setProperty(
    SCRIPT_PROP.LAST_PROCESSED_ROW,
    String(row)
  );
  Logger.log('Will only process rows added after row ' + row);
}

/**
 * Sends a test template/text to the phone in cell B2 (adjust row if needed).
 */
function sendTestMessage() {
  const sheet = SpreadsheetApp.getActiveSheet();
  const row = CONFIG.HEADER_ROW + 1;
  const phone = normalizePhone_(sheet.getRange(row, CONFIG.PHONE_COLUMN).getValue());
  if (!phone) {
    throw new Error('Put a test phone number in row 2, column ' + CONFIG.PHONE_COLUMN);
  }
  const payload = buildOutboundPayload_(sheet, row, phone);
  const result = sendWhatsApp_(payload);
  Logger.log(JSON.stringify(result, null, 2));
}
