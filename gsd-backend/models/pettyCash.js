const { col, nextId, timestamp } = require('../db');

const PETTY_CASH_STATUSES = ['Pending', 'Cash Released', 'Returned', 'Replenished', 'Cancelled'];

const PETTY_CASH_UNITS = [
  { unit: 'AFU', requestor: 'SIR ERWIN LABOG' },
  { unit: 'CWU', requestor: 'SIR MARK LESTER' },
  { unit: 'EMU', requestor: 'SIR JUMAR MAJORENOS' },
  { unit: 'EU', requestor: 'SIR ADORADO FUERTE' },
  { unit: 'PABX', requestor: 'SIR RAFEL JANDOC' }
];

const UNIT_TO_REQUESTOR = new Map(PETTY_CASH_UNITS.map(entry => [entry.unit, entry.requestor]));
const REQUESTOR_TO_UNIT = new Map(PETTY_CASH_UNITS.map(entry => [entry.requestor, entry.unit]));

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function normalizeLabel(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

function parseNonNegativeMoney(raw, label, badRequest, { defaultZero = true } = {}) {
  if (raw === '' || raw === null || raw === undefined) {
    if (defaultZero) return 0;
    return null;
  }
  if (typeof raw === 'boolean' || typeof raw === 'object') {
    throw badRequest(`${label} must be a valid non-negative number.`);
  }
  if (typeof raw === 'string' && raw.trim() === '') {
    return defaultZero ? 0 : null;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw badRequest(`${label} cannot be negative.`);
  }
  return roundMoney(num);
}

function resolveUnitAndRequestor(rawUnit, rawRequestor, badRequest) {
  const unitClean = String(rawUnit ?? '').trim().toUpperCase();
  const reqClean = normalizeLabel(rawRequestor).toUpperCase();
  let unit = unitClean;
  if (!unit && REQUESTOR_TO_UNIT.has(reqClean)) {
    unit = REQUESTOR_TO_UNIT.get(reqClean);
  }
  if (!UNIT_TO_REQUESTOR.has(unit)) {
    throw badRequest('Select a valid Unit (AFU, CWU, EMU, EU, or PABX).');
  }
  const expectedRequestor = UNIT_TO_REQUESTOR.get(unit);
  if (unitClean && reqClean && reqClean !== expectedRequestor) {
    throw badRequest(`Requestor "${reqClean}" does not match Unit ${unit} (${expectedRequestor}).`);
  }
  return { unit, requestor: expectedRequestor };
}

function formatPettyCashRequestNo(unit, requestDate, seq) {
  const yyyymm = String(requestDate || '').slice(0, 7).replace('-', '');
  return `GSD-${unit}-${yyyymm}-${String(seq).padStart(3, '0')}`;
}

function counterKeyForUnitMonth(unit, requestDate) {
  const yyyymm = String(requestDate || '').slice(0, 7).replace('-', '');
  return `petty_cash_${unit}_${yyyymm}`;
}

function normalizePettyCashItems(rawItems, badRequest) {
  if (!Array.isArray(rawItems) || !rawItems.length) {
    throw badRequest('Add at least one item to the voucher.');
  }
  if (rawItems.length > 5) {
    throw badRequest('Maximum of 5 item slots per Petty Cash Voucher.');
  }
  return rawItems.map((entry, index) => {
    const particulars = typeof entry?.particulars === 'string' ? normalizeLabel(entry.particulars) : '';
    if (!particulars || particulars.length > 250) {
      throw badRequest(`Item #${index + 1} particulars must be between 1 and 250 characters.`);
    }
    const rawQty = entry?.qty;
    if (rawQty === '' || rawQty === null || rawQty === undefined || typeof rawQty === 'boolean' || typeof rawQty === 'object' || (typeof rawQty === 'string' && rawQty.trim() === '')) {
      throw badRequest(`Item #${index + 1} quantity must be greater than zero.`);
    }
    const qty = Number(rawQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw badRequest(`Item #${index + 1} quantity must be greater than zero.`);
    }
    const amount = parseNonNegativeMoney(entry?.amount, `Item #${index + 1} amount`, badRequest);
    const lineTotal = roundMoney(qty * amount);
    return { particulars, qty, amount, line_total: lineTotal };
  });
}

async function createPettyCashRequest({
  unit,
  requestor,
  requestDate,
  supplier,
  purpose,
  salesInvoiceNo,
  items,
  paymentReceived,
  returnedCash,
  notes,
  clientSubmissionKey
}, session) {
  const id = await nextId('petty_cash_requests', session);
  const seq = await nextId(counterKeyForUnitMonth(unit, requestDate), session);
  const requestNo = formatPettyCashRequestNo(unit, requestDate, seq);
  const totalAmount = roundMoney(items.reduce((sum, item) => sum + item.line_total, 0));
  const paid = roundMoney(paymentReceived);
  const returned = roundMoney(returnedCash);
  const doc = {
    id,
    unit,
    request_no: requestNo,
    requestor,
    request_date: requestDate,
    supplier,
    purpose,
    sales_invoice_no: salesInvoiceNo || '',
    items,
    total_amount: totalAmount,
    payment_received: paid,
    returned_cash: returned,
    status: paid > 0 ? 'Cash Released' : 'Pending',
    replenished: false,
    returned_at: null,
    notes: notes || '',
    created_at: timestamp(),
    updated_at: timestamp(),
    updated_by: null
  };
  if (clientSubmissionKey) {
    doc.client_submission_key = clientSubmissionKey;
  }
  await col.pettyCash.insertOne(doc, session ? { session } : undefined);
  return doc;
}

module.exports = {
  PETTY_CASH_STATUSES,
  PETTY_CASH_UNITS,
  UNIT_TO_REQUESTOR,
  roundMoney,
  normalizeLabel,
  parseNonNegativeMoney,
  resolveUnitAndRequestor,
  formatPettyCashRequestNo,
  counterKeyForUnitMonth,
  normalizePettyCashItems,
  createPettyCashRequest
};
