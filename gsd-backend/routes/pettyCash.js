const express = require('express');
const { col, nextId, withTransaction, timestamp } = require('../db');
const {
  PETTY_CASH_STATUSES,
  PETTY_CASH_UNITS,
  roundMoney,
  normalizeLabel,
  parseNonNegativeMoney,
  resolveUnitAndRequestor,
  formatPettyCashRequestNo,
  counterKeyForUnitMonth,
  normalizePettyCashItems,
  createPettyCashRequest
} = require('../models/pettyCash');

const DEFAULT_FORM_CONFIG = {
  form_title: 'Petty Cash Voucher',
  form_subtitle: 'Submit purchased or requested supplies for GSD Petty Cash tracking.',
  form_note: '',
  require_sales_invoice: false,
  public_form_url: 'https://gsd-inventory.onrender.com/request.html'
};

function createPettyCashRouter({
  route,
  requireUser,
  requirePettyCashAccess,
  validateText,
  dateValue,
  parsePositiveId,
  badRequest,
  getDefaultReorderPoint,
  findInventoryItemByName
}) {
  const router = express.Router();
  const noId = { projection: { _id: 0 } };
  const publicSubmitAttempts = new Map();

  function prunePublicAttempts(now) {
    if (publicSubmitAttempts.size <= 500) return;
    for (const [ip, entry] of publicSubmitAttempts) {
      if (now - entry.startedAt >= 60_000) publicSubmitAttempts.delete(ip);
    }
  }

  async function readFormConfig() {
    const doc = await col.meta.findOne({ _id: 'petty_cash_form_config' });
    return {
      form_title: doc?.form_title || DEFAULT_FORM_CONFIG.form_title,
      form_subtitle: doc?.form_subtitle || DEFAULT_FORM_CONFIG.form_subtitle,
      form_note: doc?.form_note || '',
      require_sales_invoice: Boolean(doc?.require_sales_invoice),
      public_form_url: doc?.public_form_url || DEFAULT_FORM_CONFIG.public_form_url
    };
  }

  // Public form configuration & unit mapping (used by request.html).
  router.get('/form-config', route(async (req, res) => {
    const config = await readFormConfig();
    res.json({ config, units: PETTY_CASH_UNITS });
  }));

  // Admin / Petty Cash updates public QR form configuration.
  router.put('/form-config', requireUser, requirePettyCashAccess, route(async (req, res) => {
    const body = req.body || {};
    const existingConfig = await readFormConfig();
    const formTitle = validateText(body.form_title, 'Form title', 120);
    const formSubtitle = validateText(body.form_subtitle, 'Form subtitle', 300);
    const formNote = String(body.form_note ?? '').trim().slice(0, 500);
    const requireSalesInvoice = Boolean(body.require_sales_invoice);
    let publicFormUrl = existingConfig.public_form_url;
    if (body.public_form_url !== undefined) {
      const rawUrl = String(body.public_form_url || '').trim();
      if (!rawUrl) {
        publicFormUrl = DEFAULT_FORM_CONFIG.public_form_url;
      } else {
        if (rawUrl.length > 300) throw badRequest('Public form URL must be 300 characters or fewer.');
        let parsedUrl;
        try {
          parsedUrl = new URL(rawUrl);
        } catch {
          throw badRequest('Enter a valid public form URL starting with https:// or http://.');
        }
        if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
          throw badRequest('Public form URL must start with https:// or http://.');
        }
        publicFormUrl = parsedUrl.toString();
      }
    }
    await col.meta.updateOne(
      { _id: 'petty_cash_form_config' },
      {
        $set: {
          form_title: formTitle,
          form_subtitle: formSubtitle,
          form_note: formNote,
          require_sales_invoice: requireSalesInvoice,
          public_form_url: publicFormUrl,
          updated_at: timestamp(),
          updated_by: req.user.name
        }
      },
      { upsert: true }
    );
    res.json({ config: await readFormConfig() });
  }));

  // Public next-number preview for Unit + Date (resets per unit every calendar month).
  router.get('/public/next-number', route(async (req, res) => {
    const { unit, requestor } = resolveUnitAndRequestor(req.query.unit || 'AFU', req.query.requestor, badRequest);
    const requestDate = dateValue(req.query.date);
    const counter = await col.counters.findOne({ _id: counterKeyForUnitMonth(unit, requestDate) });
    const nextSeq = (Number(counter?.seq) || 0) + 1;
    res.json({
      unit,
      requestor,
      request_no: formatPettyCashRequestNo(unit, requestDate, nextSeq)
    });
  }));

  // Public submission endpoint (no login required — opened via QR code / direct link).
  router.post('/public', route(async (req, res) => {
    const now = Date.now();
    prunePublicAttempts(now);
    const attempt = publicSubmitAttempts.get(req.ip);
    if (attempt && now - attempt.startedAt < 60_000 && attempt.count >= 20) {
      return res.status(429).json({ error: 'Too many submissions from this device. Please wait a minute and try again.' });
    }
    if (!attempt || now - attempt.startedAt >= 60_000) {
      publicSubmitAttempts.set(req.ip, { startedAt: now, count: 1 });
    } else {
      attempt.count += 1;
    }

    const body = req.body || {};
    const clientSubmissionKey = typeof body.client_submission_key === 'string'
      ? body.client_submission_key.trim().slice(0, 80)
      : '';
    if (clientSubmissionKey) {
      const existingByKey = await col.pettyCash.findOne({ client_submission_key: clientSubmissionKey }, noId);
      if (existingByKey) return res.status(200).json({ request: existingByKey, duplicate: true });
    }

    const config = await readFormConfig();
    const { unit, requestor } = resolveUnitAndRequestor(body.unit, body.requestor, badRequest);
    const requestDate = dateValue(body.date);
    const supplier = validateText(body.supplier, 'Supplier', 150);
    const purpose = validateText(body.purpose, 'Purpose', 500);
    const salesInvoiceNo = body.sales_invoice_no != null ? String(body.sales_invoice_no).trim().slice(0, 100) : '';
    if (config.require_sales_invoice && !salesInvoiceNo) {
      throw badRequest('Sales Invoice # is required.');
    }
    const items = normalizePettyCashItems(body.items, badRequest);
    const paymentRaw = parseNonNegativeMoney(body.payment_received, 'Payment received', badRequest);
    const returnedRaw = parseNonNegativeMoney(body.returned_cash, 'Returned cash', badRequest);
    const notes = body.notes ? String(body.notes).trim().slice(0, 500) : '';

    try {
      const created = await withTransaction(session => createPettyCashRequest({
        unit,
        requestor,
        requestDate,
        supplier,
        purpose,
        salesInvoiceNo,
        items,
        paymentReceived: paymentRaw,
        returnedCash: returnedRaw,
        notes,
        clientSubmissionKey
      }, session));
      const { _id, ...clean } = created;
      res.status(201).json({ request: clean });
    } catch (error) {
      if (error?.code === 11000 && clientSubmissionKey) {
        const existingByKey = await col.pettyCash.findOne({ client_submission_key: clientSubmissionKey }, noId);
        if (existingByKey) return res.status(200).json({ request: existingByKey, duplicate: true });
      }
      throw error;
    }
  }));

  // Protected internal queue & search (Admin and Petty Cash roles).
  router.get('/', requireUser, requirePettyCashAccess, route(async (req, res) => {
    const filter = {};
    if (PETTY_CASH_STATUSES.includes(req.query.status)) {
      filter.status = req.query.status;
    }
    const rows = await col.pettyCash.find(filter, noId).sort({ request_date: -1, id: -1 }).limit(500).toArray();
    const q = String(req.query.q || '').trim().toLowerCase();
    const filtered = q
      ? rows.filter(row => {
          const itemText = (row.items || []).map(item => item.particulars).join(' ');
          return `${row.request_no} ${row.unit || ''} ${row.requestor} ${row.supplier} ${row.purpose} ${row.sales_invoice_no || ''} ${itemText}`.toLowerCase().includes(q);
        })
      : rows;
    res.json({ requests: filtered });
  }));

  // Full voucher edit (fixes typos / updates voucher details after submission).
  router.put('/:id', requireUser, requirePettyCashAccess, route(async (req, res) => {
    const id = parsePositiveId(req.params.id, 'petty cash voucher ID');
    const existing = await col.pettyCash.findOne({ id }, noId);
    if (!existing) return res.status(404).json({ error: 'Petty cash voucher not found.' });

    const body = req.body || {};
    const hasUnit = body.unit !== undefined && String(body.unit).trim() !== '';
    const hasRequestor = body.requestor !== undefined && String(body.requestor).trim() !== '';
    const { unit, requestor } = resolveUnitAndRequestor(
      hasUnit ? body.unit : (hasRequestor ? '' : existing.unit),
      hasRequestor ? body.requestor : '',
      badRequest
    );
    const requestDate = dateValue(body.date || existing.request_date);
    const supplier = validateText(body.supplier, 'Supplier', 150);
    const purpose = validateText(body.purpose, 'Purpose', 500);
    const salesInvoiceNo = body.sales_invoice_no != null ? String(body.sales_invoice_no).trim().slice(0, 100) : '';
    const paymentRaw = parseNonNegativeMoney(body.payment_received, 'Payment received', badRequest);
    const returnedRaw = parseNonNegativeMoney(body.returned_cash, 'Returned cash', badRequest);
    const notes = body.notes !== undefined ? String(body.notes || '').trim().slice(0, 500) : existing.notes;

    const changes = {
      unit,
      requestor,
      request_date: requestDate,
      supplier,
      purpose,
      sales_invoice_no: salesInvoiceNo,
      payment_received: roundMoney(paymentRaw),
      returned_cash: roundMoney(returnedRaw),
      notes,
      updated_at: timestamp(),
      updated_by: req.user.name
    };

    if (!existing.replenished && Array.isArray(body.items) && body.items.length) {
      const items = normalizePettyCashItems(body.items, badRequest);
      changes.items = items;
      changes.total_amount = roundMoney(items.reduce((sum, item) => sum + item.line_total, 0));
    }

    if (body.status !== undefined) {
      if (!PETTY_CASH_STATUSES.includes(body.status)) {
        throw badRequest('Invalid petty cash voucher status.');
      }
      if (existing.replenished && body.status !== 'Replenished') {
        throw badRequest('Replenished vouchers keep their status; update payment, returned cash, or notes instead.');
      }
      changes.status = body.status;
      if (body.status === 'Returned' && !existing.returned_at) {
        changes.returned_at = timestamp();
      }
    }

    await col.pettyCash.updateOne({ id }, { $set: changes });
    const updated = await col.pettyCash.findOne({ id }, noId);
    res.json({ request: updated });
  }));

  router.patch('/:id', requireUser, requirePettyCashAccess, route(async (req, res) => {
    const id = parsePositiveId(req.params.id, 'petty cash voucher ID');
    const existing = await col.pettyCash.findOne({ id }, noId);
    if (!existing) return res.status(404).json({ error: 'Petty cash voucher not found.' });

    const body = req.body || {};
    const changes = { updated_at: timestamp(), updated_by: req.user.name };
    if (body.status !== undefined) {
      if (!PETTY_CASH_STATUSES.includes(body.status)) {
        throw badRequest('Invalid petty cash voucher status.');
      }
      if (existing.replenished && body.status !== 'Replenished') {
        throw badRequest('Replenished vouchers keep their status; update payment, returned cash, or notes instead.');
      }
      changes.status = body.status;
      if (body.status === 'Returned' && !existing.returned_at) {
        changes.returned_at = timestamp();
      }
    }
    if (body.payment_received !== undefined) {
      changes.payment_received = parseNonNegativeMoney(body.payment_received, 'Payment received', badRequest);
    }
    if (body.returned_cash !== undefined) {
      changes.returned_cash = parseNonNegativeMoney(body.returned_cash, 'Returned cash', badRequest);
    }
    if (body.notes !== undefined) {
      changes.notes = String(body.notes || '').trim().slice(0, 500);
    }
    await col.pettyCash.updateOne({ id }, { $set: changes });
    const updated = await col.pettyCash.findOne({ id }, noId);
    res.json({ request: updated });
  }));

  // Confirm return of items to GSD and optionally replenish Inventory + Stock Card.
  router.post('/:id/confirm-return', requireUser, requirePettyCashAccess, route(async (req, res) => {
    const id = parsePositiveId(req.params.id, 'petty cash voucher ID');
    const body = req.body || {};
    const replenish = Boolean(body.replenish);
    const defaultCategory = body.category ? validateText(body.category, 'Category', 120) : 'Petty Cash Supplies';
    const defaultUnit = body.unit ? validateText(body.unit, 'Unit', 40).toUpperCase() : 'PCS';
    const occurredOn = dateValue(body.date);

    const updated = await withTransaction(async session => {
      const existing = await col.pettyCash.findOne({ id }, { session, ...noId });
      if (!existing) {
        const error = new Error('Petty cash voucher not found.');
        error.status = 404;
        throw error;
      }
      if (existing.status === 'Cancelled') {
        throw badRequest('Cancelled vouchers cannot be confirmed for return.');
      }
      if (existing.replenished) {
        throw badRequest('This voucher has already been replenished to inventory.');
      }

      const notes = body.notes !== undefined ? String(body.notes || '').trim().slice(0, 500) : existing.notes;
      let replenishedAny = false;
      const returnedSummary = [];

      if (replenish) {
        const defaultReorderPoint = await getDefaultReorderPoint(session);
        const sourceItems = Array.isArray(body.items) && body.items.length
          ? body.items
          : existing.items;
        if (sourceItems.length > 5) {
          throw badRequest('Maximum of 5 item slots per Petty Cash Voucher.');
        }

        for (const entry of sourceItems) {
          const itemName = normalizeLabel(validateText(entry?.particulars || entry?.itemName, 'Item name', 250));
          const rawQty = entry?.qty ?? entry?.quantity;
          if (rawQty === '' || rawQty === null || rawQty === undefined || typeof rawQty === 'boolean' || typeof rawQty === 'object' || (typeof rawQty === 'string' && rawQty.trim() === '')) {
            throw badRequest(`Return quantity for "${itemName}" must be a valid number.`);
          }
          const qty = Number(rawQty);
          if (!Number.isFinite(qty) || qty < 0) {
            throw badRequest(`Return quantity for "${itemName}" cannot be negative.`);
          }
          returnedSummary.push({ particulars: itemName, qty });
          if (qty === 0) continue;

          replenishedAny = true;
          const category = entry?.category ? validateText(entry.category, 'Category', 120) : defaultCategory;
          const unit = entry?.unit ? validateText(entry.unit, 'Unit', 40).toUpperCase() : defaultUnit;
          const unitCost = parseNonNegativeMoney(entry?.amount, `Unit amount for "${itemName}"`, badRequest, { defaultZero: false });

          let item = await findInventoryItemByName(itemName, session);
          if (!item) {
            item = {
              id: await nextId('inventory_items', session),
              name: itemName,
              name_key: itemName.toLowerCase(),
              category,
              unit,
              quantity: 0,
              reorder_point: defaultReorderPoint,
              custom_reorder_point: false,
              created_at: timestamp()
            };
            await col.items.insertOne(item, { session });
          }

          await col.items.updateOne(
            { id: item.id },
            { $inc: { quantity: qty } },
            { session }
          );

          const movementUnit = entry?.unit ? unit : item.unit;
          const txnId = await nextId('transactions', session);
          await col.transactions.insertOne({
            id: txnId,
            item_id: item.id,
            type: 'PO',
            reference: existing.request_no,
            reference_key: existing.request_no.toLowerCase(),
            occurred_on: occurredOn,
            quantity: qty,
            unit_cost: unitCost,
            office: existing.requestor,
            notes: `Petty cash replenishment (${existing.supplier})`,
            metadata: { source: 'petty_cash', request_id: existing.id, supplier: existing.supplier, unit: movementUnit },
            actor_id: req.user.id,
            actor_name: req.user.name,
            created_at: timestamp()
          }, { session });
        }

        if (!replenishedAny) {
          throw badRequest('Enter a quantity greater than 0 for at least one item, or uncheck Inventory replenishment.');
        }
      }

      const nextStatus = replenishedAny ? 'Replenished' : 'Returned';
      await col.pettyCash.updateOne(
        { id, replenished: { $ne: true } },
        {
          $set: {
            status: nextStatus,
            replenished: replenishedAny,
            returned_at: existing.returned_at || timestamp(),
            ...(returnedSummary.length ? { returned_items: returnedSummary } : {}),
            notes: notes || '',
            updated_at: timestamp(),
            updated_by: req.user.name
          }
        },
        { session }
      );
      return col.pettyCash.findOne({ id }, { session, ...noId });
    }).catch(err => {
      if (err.status === 404) return null;
      throw err;
    });

    if (!updated) return res.status(404).json({ error: 'Petty cash voucher not found.' });
    res.json({ request: updated });
  }));

  router.delete('/:id', requireUser, requirePettyCashAccess, route(async (req, res) => {
    const id = parsePositiveId(req.params.id, 'petty cash voucher ID');
    const existing = await col.pettyCash.findOne({ id }, noId);
    if (!existing) return res.status(404).json({ error: 'Petty cash voucher not found.' });
    await col.pettyCash.deleteOne({ id });
    res.json({ ok: true });
  }));

  return router;
}

module.exports = createPettyCashRouter;
