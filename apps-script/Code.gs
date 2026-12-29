/**
 * Deploy as a Web App (execute as you, access: anyone with the link).
 * Put the web app URL in APPS_SCRIPT_CATALOG_URL.
 * Sheets required: Products, Colors. Header row uses the column names in README.
 */
function doGet() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const productsSheet = spreadsheet.getSheetByName('Products');
  const colorsSheet = spreadsheet.getSheetByName('Colors');
  if (!productsSheet || !colorsSheet) {
    return json({ error: 'Missing Products or Colors sheet' });
  }
  return json({
    products: sheetToObjects(productsSheet),
    colors: sheetToObjects(colorsSheet),
  });
}

function sheetToObjects(sheet) {
  const values = sheet.getDataRange().getValues();
  if (!values.length) return [];
  const headers = values[0].map(function (cell) {
    return String(cell).trim();
  });
  return values
    .slice(1)
    .filter(function (row) {
      return row.some(function (cell) {
        return String(cell).trim() !== '';
      });
    })
    .map(function (row) {
      const record = {};
      headers.forEach(function (header, index) {
        if (!header) return;
        record[header] = row[index];
      });
      return record;
    });
}

function json(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}
