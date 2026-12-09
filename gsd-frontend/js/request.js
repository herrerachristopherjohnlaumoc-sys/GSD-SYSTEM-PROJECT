(() => {
  const UNIT_MAP = {
    AFU: 'SIR ERWIN LABOG',
    CWU: 'SIR MARK LESTER',
    EMU: 'SIR JUMAR MAJORENOS',
    EU: 'SIR ADORADO FUERTE',
    PABX: 'SIR RAFEL JANDOC'
  };
  const REQUESTOR_TO_UNIT = Object.fromEntries(
    Object.entries(UNIT_MAP).map(([unit, requestor]) => [requestor, unit])
  );
  const FIXED_SLOTS = 5;

  const form = document.getElementById('pettyCashPublicForm');
  const formCard = document.getElementById('requestFormCard');
  const successCard = document.getElementById('requestSuccessCard');
  const itemsContainer = document.getElementById('reqItemsContainer');
  const unitSelect = document.getElementById('reqUnit');
  const requestorSelect = document.getElementById('reqRequestor');
  const reqNoPreview = document.getElementById('reqNoPreview');
  const dateInput = document.getElementById('reqDate');
  const salesInvoiceInput = document.getElementById('reqSalesInvoice');
  const salesInvoiceStar = document.getElementById('reqSalesInvoiceStar');
  const paymentInput = document.getElementById('reqPaymentReceived');
  const returnedCashInput = document.getElementById('reqReturnedCash');
  const grandTotalEl = document.getElementById('reqGrandTotal');
  const errorEl = document.getElementById('reqFormError');
  const submitBtn = document.getElementById('reqSubmitBtn');

  let isSubmitting = false;
  let clientSubmissionKey = '';
  let requireSalesInvoice = false;
  let nextPreviewSeq = 0;

  const createSubmissionKey = () => {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    return `pc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  };

  const todayIso = () => {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60000;
    return new Date(now.getTime() - offset).toISOString().slice(0, 10);
  };

  const formatUsDate = value => {
    const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[2]}/${match[3]}/${match[1]}` : String(value || '');
  };

  const formatPeso = value => `\u20B1${Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);

  const setError = (msg = '') => {
    errorEl.textContent = msg;
    errorEl.hidden = !msg;
  };

  const updateNextNumberPreview = async () => {
    const reqSeq = ++nextPreviewSeq;
    const unit = unitSelect?.value || 'AFU';
    const date = dateInput?.value || todayIso();
    const yyyymm = date.slice(0, 7).replace('-', '');
    if (reqNoPreview) reqNoPreview.value = `GSD-${unit}-${yyyymm}-001`;
    try {
      const res = await fetch(`/api/petty-cash/public/next-number?unit=${encodeURIComponent(unit)}&date=${encodeURIComponent(date)}`);
      const data = await res.json().catch(() => null);
      if (reqSeq === nextPreviewSeq && res.ok && data?.request_no && reqNoPreview) {
        reqNoPreview.value = data.request_no;
      }
    } catch {
      // Keep fallback local format preview if offline
    }
  };

  const syncFromUnit = () => {
    const unit = unitSelect?.value || 'AFU';
    if (requestorSelect && UNIT_MAP[unit]) {
      requestorSelect.value = UNIT_MAP[unit];
    }
    updateNextNumberPreview();
  };

  const syncFromRequestor = () => {
    const requestor = requestorSelect?.value || '';
    if (unitSelect && REQUESTOR_TO_UNIT[requestor]) {
      unitSelect.value = REQUESTOR_TO_UNIT[requestor];
    }
    updateNextNumberPreview();
  };

  const updateTotals = () => {
    let grand = 0;
    itemsContainer.querySelectorAll('.req-item-row').forEach(row => {
      const qtyRaw = Number(row.querySelector('.req-item-qty')?.value);
      const amountRaw = Number(row.querySelector('.req-item-amount')?.value);
      const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 0;
      const amount = Number.isFinite(amountRaw) && amountRaw >= 0 ? amountRaw : 0;
      const lineTotal = Math.round(qty * amount * 100) / 100;
      grand += lineTotal;
      const lineEl = row.querySelector('.req-line-total strong');
      if (lineEl) lineEl.textContent = formatPeso(lineTotal);
    });
    grandTotalEl.textContent = formatPeso(grand);
  };

  const buildFixedSlots = () => {
    itemsContainer.replaceChildren();
    for (let i = 0; i < FIXED_SLOTS; i += 1) {
      const requiredAttr = i === 0 ? 'required' : '';
      const slotLabel = i === 0 ? 'Item 1 (Required)' : `Item ${i + 1} (Optional)`;
      const row = document.createElement('div');
      row.className = 'req-item-row';
      row.dataset.slot = String(i + 1);
      row.innerHTML = `
        <div class="req-item-row-top">
          <span class="req-item-index">${slotLabel}</span>
        </div>
        <div class="req-item-grid">
          <div class="req-field span-2" style="margin-bottom:0;">
            <label>Particulars ${i === 0 ? '*' : ''}</label>
            <input type="text" class="req-item-particulars" placeholder="Item description / specification" ${requiredAttr} maxlength="250" />
          </div>
          <div class="req-field" style="margin-bottom:0;">
            <label>Qty ${i === 0 ? '*' : ''}</label>
            <input type="number" class="req-item-qty" min="1" step="1" placeholder="1" ${requiredAttr} />
          </div>
          <div class="req-field" style="margin-bottom:0;">
            <label>Unit Amount (&#8369;) ${i === 0 ? '*' : ''}</label>
            <input type="number" class="req-item-amount" min="0" step="0.01" placeholder="0.00" ${requiredAttr} />
          </div>
        </div>
        <div class="req-line-total">
          <span>Line Total</span>
          <strong>&#8369;0.00</strong>
        </div>`;

      row.querySelectorAll('.req-item-qty, .req-item-amount').forEach(input => {
        input.addEventListener('input', updateTotals);
      });
      itemsContainer.appendChild(row);
    }
    updateTotals();
  };

  const loadFormConfig = async () => {
    try {
      const res = await fetch('/api/petty-cash/form-config');
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.config) return;
      const { form_title, form_subtitle, form_note, require_sales_invoice } = data.config;
      const titleEl = document.getElementById('reqFormTitle');
      const subEl = document.getElementById('reqFormSubtitle');
      const noteEl = document.getElementById('reqFormNote');
      if (titleEl && form_title) titleEl.textContent = form_title;
      if (subEl && form_subtitle) subEl.textContent = form_subtitle;
      if (noteEl) {
        noteEl.textContent = form_note || '';
        noteEl.hidden = !form_note;
      }
      requireSalesInvoice = Boolean(require_sales_invoice);
      if (salesInvoiceInput) salesInvoiceInput.required = requireSalesInvoice;
      if (salesInvoiceStar) salesInvoiceStar.hidden = !requireSalesInvoice;
    } catch {
      // Keep default form labels
    }
  };

  const resetForm = () => {
    form.reset();
    clientSubmissionKey = createSubmissionKey();
    if (unitSelect) unitSelect.value = 'AFU';
    if (requestorSelect) requestorSelect.value = UNIT_MAP.AFU;
    if (dateInput) {
      dateInput.value = todayIso();
      dateInput.max = todayIso();
    }
    if (paymentInput) paymentInput.value = '0';
    if (returnedCashInput) returnedCashInput.value = '0';
    buildFixedSlots();
    setError('');
    updateNextNumberPreview();
  };

  window.addEventListener('storage', event => {
    if (event.key !== 'gsd_theme') return;
    const isDark = event.newValue === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    if (isDark) document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
  });

  resetForm();
  loadFormConfig();

  unitSelect?.addEventListener('change', syncFromUnit);
  requestorSelect?.addEventListener('change', syncFromRequestor);
  dateInput?.addEventListener('change', updateNextNumberPreview);
  form.addEventListener('input', () => setError(''));

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (isSubmitting) return;
    setError('');

    const unit = unitSelect?.value || '';
    const requestor = requestorSelect?.value || '';
    const date = dateInput?.value || todayIso();
    const supplier = document.getElementById('reqSupplier').value.trim();
    const purpose = document.getElementById('reqPurpose').value.trim();
    const salesInvoiceNo = salesInvoiceInput?.value.trim() || '';
    const paymentRaw = paymentInput?.value.trim() ?? '';
    const paymentReceived = paymentRaw === '' ? 0 : Number(paymentRaw);
    const returnedRaw = returnedCashInput?.value.trim() ?? '';
    const returnedCash = returnedRaw === '' ? 0 : Number(returnedRaw);

    if (!UNIT_MAP[unit] || !requestor || !supplier || !purpose) {
      setError('Please complete Unit, Requestor, Supplier, and Purpose.');
      return;
    }
    if (requireSalesInvoice && !salesInvoiceNo) {
      setError('Sales Invoice # is required.');
      return;
    }
    if (date > todayIso()) {
      setError('Date cannot be in the future.');
      return;
    }
    if (!Number.isFinite(paymentReceived) || paymentReceived < 0) {
      setError('Payment received cannot be negative.');
      return;
    }
    if (!Number.isFinite(returnedCash) || returnedCash < 0) {
      setError('Returned cash cannot be negative.');
      return;
    }

    const items = [];
    const slotRows = [...itemsContainer.querySelectorAll('.req-item-row')];
    for (let i = 0; i < slotRows.length; i += 1) {
      const row = slotRows[i];
      const particulars = row.querySelector('.req-item-particulars').value.trim().replace(/\s+/g, ' ');
      const qtyStr = row.querySelector('.req-item-qty').value.trim();
      const amtStr = row.querySelector('.req-item-amount').value.trim();
      const anyFilled = Boolean(particulars || qtyStr || amtStr);
      if (!anyFilled) {
        if (i === 0) {
          setError('Item 1 particulars, quantity, and unit amount are required.');
          return;
        }
        continue;
      }
      if (!particulars) {
        setError(`Item ${i + 1} particulars cannot be blank.`);
        return;
      }
      const qty = Number(qtyStr);
      const amount = amtStr === '' ? 0 : Number(amtStr);
      if (!Number.isFinite(qty) || qty <= 0) {
        setError(`Item ${i + 1} quantity must be greater than zero.`);
        return;
      }
      if (!Number.isFinite(amount) || amount < 0) {
        setError(`Item ${i + 1} unit amount cannot be negative.`);
        return;
      }
      items.push({ particulars, qty, amount });
    }

    if (!items.length) {
      setError('Fill out at least Item 1 before submitting.');
      return;
    }

    const payload = {
      unit,
      requestor,
      date,
      supplier,
      purpose,
      sales_invoice_no: salesInvoiceNo,
      items,
      payment_received: paymentReceived,
      returned_cash: returnedCash,
      client_submission_key: clientSubmissionKey
    };

    isSubmitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Submitting...';
    try {
      const response = await fetch('/api/petty-cash/public', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not submit voucher.');

      const req = data.request;
      document.getElementById('reqConfirmNo').textContent = req.request_no;
      document.getElementById('reqConfirmSummary').innerHTML = `
        <div><dt>Unit</dt><dd>${escapeHtml(req.unit || unit)}</dd></div>
        <div><dt>Requestor</dt><dd>${escapeHtml(req.requestor)}</dd></div>
        <div><dt>Request No.</dt><dd>${escapeHtml(req.request_no)}</dd></div>
        <div><dt>Date</dt><dd>${escapeHtml(formatUsDate(req.request_date))}</dd></div>
        <div><dt>Supplier</dt><dd>${escapeHtml(req.supplier)}</dd></div>
        <div><dt>Sales Invoice #</dt><dd>${escapeHtml(req.sales_invoice_no || '-')}</dd></div>
        <div><dt>Items</dt><dd>${req.items.length} item(s)</dd></div>
        <div><dt>Grand Total</dt><dd>${formatPeso(req.total_amount)}</dd></div>
        <div><dt>Payment Received</dt><dd>${formatPeso(req.payment_received)}</dd></div>
        <div><dt>Returned Cash</dt><dd>${formatPeso(req.returned_cash || 0)}</dd></div>
        <div><dt>Status</dt><dd>${escapeHtml(req.status)}</dd></div>`;
      formCard.hidden = true;
      successCard.hidden = false;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      const message = error instanceof TypeError
        ? 'Unable to reach the server right now. Your details are still here — tap Submit to try again.'
        : error.message;
      setError(message);
    } finally {
      isSubmitting = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit Petty Cash Voucher';
    }
  });

  document.getElementById('submitAnotherBtn').addEventListener('click', () => {
    resetForm();
    successCard.hidden = true;
    formCard.hidden = false;
  });
})();
