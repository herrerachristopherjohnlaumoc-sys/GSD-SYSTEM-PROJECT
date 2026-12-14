(() => {
  if (document.body?.dataset?.page !== 'pettycash') return;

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

  const linkEl = document.getElementById('pcPublicLink');
  const openFormLinkEl = document.getElementById('openPublicFormLink');
  const copyBtn = document.getElementById('copyPublicLinkBtn');
  const viewQrBtn = document.getElementById('viewQrBtn');
  const editFormConfigBtn = document.getElementById('editFormConfigBtn');
  const searchInput = document.getElementById('pcSearchInput');
  const statusFilter = document.getElementById('pcStatusFilter');
  const countBadge = document.getElementById('pcCountBadge');
  const tbody = document.getElementById('pcTableBody');

  const qrModal = document.getElementById('pcQrModal');
  const qrCanvas = document.getElementById('pcQrCanvas');
  const qrUrlText = document.getElementById('pcQrUrlText');
  const qrDownloadBtn = document.getElementById('pcQrDownloadBtn');
  const qrPrintBtn = document.getElementById('pcQrPrintBtn');
  const printQrSvg = document.getElementById('printQrSvg');
  const printQrUrl = document.getElementById('printQrUrl');

  const editDetailsModal = document.getElementById('pcEditDetailsModal');
  const editDetailsForm = document.getElementById('pcEditDetailsForm');
  const detailsUnitSelect = document.getElementById('pcDetailsUnit');
  const detailsRequestorSelect = document.getElementById('pcDetailsRequestor');
  const detailsDateInput = document.getElementById('pcDetailsDate');
  const detailsStatusSelect = document.getElementById('pcDetailsStatus');
  const detailsSlotsContainer = document.getElementById('pcDetailsSlots');
  const detailsItemsHint = document.getElementById('pcDetailsItemsHint');

  const formConfigModal = document.getElementById('pcFormConfigModal');
  const formConfigForm = document.getElementById('pcFormConfigForm');

  const editModal = document.getElementById('pcEditModal');
  const editForm = document.getElementById('pcEditForm');
  const editStatusSelect = document.getElementById('pcEditStatus');

  const returnModal = document.getElementById('pcReturnModal');
  const returnForm = document.getElementById('pcReturnForm');
  const replenishCheck = document.getElementById('pcReplenishCheck');
  const replenishFields = document.getElementById('pcReplenishFields');
  const replenishDateInput = document.getElementById('pcReplenishDate');
  const returnItemsList = document.getElementById('pcReturnItemsList');

  const DEFAULT_PUBLIC_FORM_URL = 'https://gsd-inventory.onrender.com/request.html';
  let publicUrl = DEFAULT_PUBLIC_FORM_URL;

  const renderQrPreview = () => {
    if (qrUrlText) qrUrlText.textContent = publicUrl;
    if (printQrUrl) printQrUrl.textContent = publicUrl;
    if (qrCanvas && window.gsdQrCode?.renderToCanvas) {
      window.gsdQrCode.renderToCanvas(qrCanvas, publicUrl, 512, 4);
    }
    if (printQrSvg && window.gsdQrCode?.renderToSvg) {
      window.gsdQrCode.renderToSvg(printQrSvg, publicUrl, 4);
    }
  };

  const applyPublicUrl = nextUrl => {
    const clean = String(nextUrl || '').trim();
    publicUrl = clean || DEFAULT_PUBLIC_FORM_URL;
    if (linkEl) linkEl.textContent = publicUrl;
    if (openFormLinkEl) openFormLinkEl.href = publicUrl;
    renderQrPreview();
  };
  applyPublicUrl(DEFAULT_PUBLIC_FORM_URL);

  copyBtn?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      gsdToast('Form link copied to clipboard.');
    } catch {
      gsdToast(publicUrl);
    }
  });

  viewQrBtn?.addEventListener('click', () => {
    try {
      renderQrPreview();
      qrModal?.classList.add('open');
      document.getElementById('closePcQrBtn')?.focus();
    } catch (error) {
      gsdToast(error.message || 'Unable to generate QR code.', true);
    }
  });

  qrDownloadBtn?.addEventListener('click', () => {
    try {
      renderQrPreview();
      if (!qrCanvas) return;
      const triggerDownload = href => {
        const link = document.createElement('a');
        link.href = href;
        link.download = 'gsd-petty-cash-qr.png';
        document.body.appendChild(link);
        link.click();
        link.remove();
      };
      if (qrCanvas.toBlob) {
        qrCanvas.toBlob(blob => {
          if (!blob) {
            triggerDownload(qrCanvas.toDataURL('image/png'));
            return;
          }
          const url = URL.createObjectURL(blob);
          triggerDownload(url);
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }, 'image/png');
      } else {
        triggerDownload(qrCanvas.toDataURL('image/png'));
      }
      gsdToast('QR code downloaded.');
    } catch (error) {
      gsdToast(error.message || 'Unable to download QR code.', true);
    }
  });

  qrPrintBtn?.addEventListener('click', () => {
    try {
      renderQrPreview();
      document.body.classList.add('printing-qr');
      requestAnimationFrame(() => window.print());
    } catch (error) {
      document.body.classList.remove('printing-qr');
      gsdToast(error.message || 'Unable to print QR code.', true);
    }
  });

  window.addEventListener('beforeprint', () => {
    if (qrModal?.classList.contains('open')) {
      renderQrPreview();
      document.body.classList.add('printing-qr');
    }
  });

  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-qr');
  });

  const formatUsDate = value => {
    const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[2]}/${match[3]}/${match[1]}` : String(value || '');
  };

  const formatPeso = value => `\u20B1${Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;

  const roundMoney = value => Math.round((Number(value) || 0) * 100) / 100;

  const paymentVarianceInfo = req => {
    const total = roundMoney(req.total_amount);
    const paid = roundMoney(req.payment_received);
    const diff = roundMoney(paid - total);
    if (paid <= 0 || diff === 0) return null;
    if (diff > 0) return { label: `Change: ${formatPeso(diff)}`, cls: 'pc-paid-change' };
    return { label: `Balance: ${formatPeso(Math.abs(diff))}`, cls: 'pc-paid-balance' };
  };

  const statusClass = status => ({
    'Pending': 'pc-status-pending',
    'Cash Released': 'pc-status-released',
    'Returned': 'pc-status-returned',
    'Replenished': 'pc-status-replenished',
    'Cancelled': 'pc-status-cancelled'
  }[status] || 'pc-status-pending');

  const normalizeNameKey = name => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();

  let requests = [];
  let inventoryByName = new Map();
  let initialized = false;
  let isSavingDetails = false;
  let isSavingConfig = false;
  let isSavingEdit = false;
  let isConfirmingReturn = false;

  const renderTable = () => {
    const q = normalizeNameKey(searchInput?.value);
    const status = statusFilter?.value || '';
    const visible = requests.filter(req => {
      const itemText = (req.items || []).map(item => item.particulars).join(' ');
      const text = `${req.request_no} ${req.unit || ''} ${req.requestor} ${req.supplier} ${req.purpose} ${req.sales_invoice_no || ''} ${itemText}`.toLowerCase().replace(/\s+/g, ' ');
      return (!q || text.includes(q)) && (!status || req.status === status);
    });
    if (countBadge) {
      countBadge.textContent = `${visible.length} ${visible.length === 1 ? 'voucher' : 'vouchers'}`;
    }
    if (!visible.length) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:28px;color:#5a6d62;">No petty cash vouchers found.</td></tr>';
      return;
    }

    const checkIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';
    const editIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>';
    const printIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>';
    const trashIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>';

    tbody.innerHTML = visible.map(req => {
      const variance = paymentVarianceInfo(req);
      const canConfirmReturn = !req.replenished && req.status !== 'Cancelled';
      const unitLabel = req.unit || REQUESTOR_TO_UNIT[String(req.requestor || '').toUpperCase()] || '';
      const totalAmt = roundMoney(req.total_amount);
      const paidAmt = roundMoney(req.payment_received);
      const returnedAmt = roundMoney(req.returned_cash || 0);
      const diffAmt = roundMoney(paidAmt - totalAmt);
      const isExactReturnedChange = diffAmt > 0 && returnedAmt > 0 && Math.abs(diffAmt - returnedAmt) < 0.01;

      const cashLines = [];
      cashLines.push(`<div class="pc-cash-line">Received: ${formatPeso(paidAmt)}</div>`);
      if (isExactReturnedChange) {
        cashLines.push(`<div class="pc-cash-line pc-paid-change">Change: ${formatPeso(diffAmt)} (Returned)</div>`);
      } else {
        if (variance) {
          cashLines.push(`<div class="pc-cash-line ${variance.cls}">${gsdEscape(variance.label)}</div>`);
        }
        if (returnedAmt > 0 || !variance) {
          cashLines.push(`<div class="pc-cash-line">Returned: ${formatPeso(returnedAmt)}</div>`);
        }
      }

      const primaryAction = canConfirmReturn
        ? `<button type="button" class="pc-act-btn confirm-return" data-action="return" data-id="${req.id}" title="Confirm Return">${checkIcon}<span>Confirm Return</span></button>`
        : (req.replenished
            ? `<span class="pc-act-btn pc-act-completed" title="Voucher replenished">${checkIcon}<span>Completed</span></span>`
            : `<span class="pc-act-btn pc-act-cancelled">Cancelled</span>`);

      return `
      <tr>
        <td>
          <div class="pc-cell-date">${formatUsDate(req.request_date)}</div>
          <div class="pc-req-no">${gsdEscape(req.request_no)}</div>
          <div class="pc-unit-row">
            ${unitLabel ? `<span class="pc-unit-pill">${gsdEscape(unitLabel)}</span>` : ''}
            <strong class="pc-requestor-name">${gsdEscape(req.requestor)}</strong>
          </div>
        </td>
        <td>
          <div class="pc-supplier-name">${gsdEscape(req.supplier)}</div>
          <div class="pc-purpose-text">${gsdEscape(req.purpose)}</div>
          <div class="pc-purpose-meta">
            <span class="pc-si-badge">SI #: ${gsdEscape(req.sales_invoice_no || '-')}</span>
          </div>
          ${req.notes ? `<div class="pc-note-line">Note: ${gsdEscape(req.notes)}</div>` : ''}
        </td>
        <td>
          <ul class="pc-items-summary">
            ${(req.items || []).map(item => `<li><span>${gsdEscape(item.particulars)}</span> <span class="pc-item-qty">(${gsdFormatNumber(item.qty)} &times; ${formatPeso(item.amount)})</span></li>`).join('')}
          </ul>
        </td>
        <td>
          <div class="pc-amount-total">${formatPeso(req.total_amount)}</div>
          <div class="pc-cash-details">${cashLines.join('')}</div>
        </td>
        <td>
          <span class="pc-status-badge ${statusClass(req.status)}">
            <span class="pc-status-dot" aria-hidden="true"></span>
            <span>${gsdEscape(req.status)}</span>
          </span>
        </td>
        <td>
          <div class="pc-actions">
            ${primaryAction}
            <div class="pc-act-icons">
              <button type="button" class="pc-act-icon" data-action="edit-details" data-id="${req.id}" title="Edit Voucher" aria-label="Edit Voucher">${editIcon}</button>
              <button type="button" class="pc-act-icon" data-action="print" data-id="${req.id}" title="Print Voucher" aria-label="Print Voucher">${printIcon}</button>
              <button type="button" class="pc-act-icon danger" data-action="delete" data-id="${req.id}" title="Delete Voucher" aria-label="Delete Voucher">${trashIcon}</button>
            </div>
          </div>
        </td>
      </tr>`;
    }).join('');
  };

  const loadRequests = async () => {
    const [pcData, invData, cfgData] = await Promise.all([
      gsdRequest('/petty-cash'),
      gsdRequest('/inventory').catch(() => ({ items: [] })),
      gsdRequest('/petty-cash/form-config').catch(() => null)
    ]);
    if (cfgData?.config?.public_form_url) {
      applyPublicUrl(cfgData.config.public_form_url);
    }
    requests = pcData.requests || [];
    inventoryByName = new Map(
      (invData.items || []).map(item => [normalizeNameKey(item.name), item])
    );
    renderTable();
  };

  const populatePrintSlip = req => {
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    const unitLabel = req.unit || REQUESTOR_TO_UNIT[String(req.requestor || '').toUpperCase()] || '-';
    set('ppcUnit', unitLabel);
    set('ppcNo', req.request_no);
    set('ppcDate', formatUsDate(req.request_date));
    set('ppcRequestor', req.requestor);
    set('ppcSupplier', req.supplier);
    set('ppcPurpose', req.purpose);
    set('ppcSalesInvoice', req.sales_invoice_no || '-');
    set('ppcStatus', req.status);
    set('ppcTotal', formatPeso(req.total_amount));
    set('ppcPaid', formatPeso(req.payment_received));
    set('ppcReturnedCash', formatPeso(req.returned_cash || 0));
    set('ppcSignRequestor', req.requestor);
    const variance = paymentVarianceInfo(req);
    set('ppcVarianceNote', variance ? variance.label : '');
    const notesRow = document.getElementById('ppcNotesRow');
    if (notesRow) {
      notesRow.hidden = !req.notes;
      set('ppcNotes', req.notes || '');
    }
    const body = document.getElementById('ppcItemsBody');
    if (body) {
      body.innerHTML = (req.items || []).map((item, idx) => `
        <tr>
          <td style="border:1px solid #374151;padding:6px 8px;text-align:center;">${idx + 1}</td>
          <td style="border:1px solid #374151;padding:6px 8px;">${gsdEscape(item.particulars)}</td>
          <td style="border:1px solid #374151;padding:6px 8px;text-align:center;">${gsdFormatNumber(item.qty)}</td>
          <td style="border:1px solid #374151;padding:6px 8px;text-align:right;">${formatPeso(item.amount)}</td>
          <td style="border:1px solid #374151;padding:6px 8px;text-align:right;">${formatPeso(item.line_total)}</td>
        </tr>`).join('');
    }
  };

  const renderDetailsSlots = req => {
    if (!detailsSlotsContainer) return;
    const locked = Boolean(req.replenished);
    if (detailsItemsHint) {
      detailsItemsHint.textContent = locked
        ? 'Items are locked because this voucher has already replenished Inventory.'
        : 'Items (5 Fixed Slots — Blank optional slots are ignored)';
    }
    detailsSlotsContainer.replaceChildren();
    for (let i = 0; i < FIXED_SLOTS; i += 1) {
      const entry = (req.items || [])[i] || {};
      const row = document.createElement('div');
      row.className = 'pc-edit-slot-row';
      row.innerHTML = `
        <div class="modal-field">
          <label>Slot ${i + 1} Particulars ${i === 0 ? '*' : ''}</label>
          <input type="text" class="pc-det-part" value="${gsdEscape(entry.particulars || '')}" maxlength="250" ${i === 0 ? 'required' : ''} ${locked ? 'disabled' : ''} />
        </div>
        <div class="modal-field">
          <label>Qty</label>
          <input type="number" class="pc-det-qty" min="1" step="1" value="${entry.qty != null ? Number(entry.qty) : ''}" ${i === 0 ? 'required' : ''} ${locked ? 'disabled' : ''} />
        </div>
        <div class="modal-field">
          <label>Unit Amt (&#8369;)</label>
          <input type="number" class="pc-det-amt" min="0" step="0.01" value="${entry.amount != null ? Number(entry.amount) : ''}" ${i === 0 ? 'required' : ''} ${locked ? 'disabled' : ''} />
        </div>`;
      detailsSlotsContainer.appendChild(row);
    }
  };

  const renderReturnItems = req => {
    if (!returnItemsList) return;
    returnItemsList.innerHTML = (req.items || []).map((item, idx) => {
      const existing = inventoryByName.get(normalizeNameKey(item.particulars));
      const category = existing?.category || 'Petty Cash Supplies';
      const unit = existing?.unit || 'PCS';
      return `
        <div class="pc-return-row" data-particulars="${gsdEscape(item.particulars)}" data-amount="${Number(item.amount || 0)}">
          <div class="pc-return-row-head">
            <span>${idx + 1}. ${gsdEscape(item.particulars)}${existing ? ' (Matched in Inventory)' : ' (New Item)'}</span>
            <small>Requested: ${gsdFormatNumber(item.qty)}</small>
          </div>
          <div class="pc-return-row-grid">
            <div class="modal-field">
              <label>Return Qty</label>
              <input type="number" class="pc-ret-qty" min="0" step="1" value="${Number(item.qty)}" required />
            </div>
            <div class="modal-field">
              <label>Category</label>
              <input type="text" class="pc-ret-cat" value="${gsdEscape(category)}" maxlength="120" required />
            </div>
            <div class="modal-field">
              <label>Unit</label>
              <input type="text" class="pc-ret-unit" value="${gsdEscape(unit)}" maxlength="40" required />
            </div>
          </div>
        </div>`;
    }).join('');
  };

  const toggleReplenishInputs = enabled => {
    replenishFields.hidden = !enabled;
    if (replenishDateInput) replenishDateInput.required = enabled;
    returnItemsList?.querySelectorAll('input').forEach(input => {
      input.required = enabled;
    });
  };

  detailsUnitSelect?.addEventListener('change', () => {
    const unit = detailsUnitSelect.value;
    if (detailsRequestorSelect && UNIT_MAP[unit]) {
      detailsRequestorSelect.value = UNIT_MAP[unit];
    }
  });
  detailsRequestorSelect?.addEventListener('change', () => {
    const reqName = detailsRequestorSelect.value;
    if (detailsUnitSelect && REQUESTOR_TO_UNIT[reqName]) {
      detailsUnitSelect.value = REQUESTOR_TO_UNIT[reqName];
    }
  });

  tbody?.addEventListener('click', async event => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const req = requests.find(item => item.id === Number(btn.dataset.id));
    if (!req) return;

    if (btn.dataset.action === 'edit-details') {
      const unit = req.unit || REQUESTOR_TO_UNIT[String(req.requestor || '').toUpperCase()] || 'AFU';
      document.getElementById('pcDetailsId').value = req.id;
      if (detailsUnitSelect) detailsUnitSelect.value = unit;
      if (detailsRequestorSelect) detailsRequestorSelect.value = UNIT_MAP[unit] || req.requestor;
      if (detailsDateInput) {
        detailsDateInput.max = gsdToday();
        detailsDateInput.value = String(req.request_date || gsdToday()).slice(0, 10);
      }
      document.getElementById('pcDetailsNo').value = req.request_no;
      document.getElementById('pcDetailsSupplier').value = req.supplier || '';
      document.getElementById('pcDetailsSalesInvoice').value = req.sales_invoice_no || '';
      document.getElementById('pcDetailsPurpose').value = req.purpose || '';
      document.getElementById('pcDetailsPayment').value = req.payment_received ?? 0;
      document.getElementById('pcDetailsReturnedCash').value = req.returned_cash ?? 0;
      const detReplenishedOpt = detailsStatusSelect?.querySelector('option[value="Replenished"]');
      if (detReplenishedOpt) detReplenishedOpt.hidden = !req.replenished;
      if (detailsStatusSelect) {
        detailsStatusSelect.value = req.replenished ? 'Replenished' : req.status;
        detailsStatusSelect.disabled = Boolean(req.replenished);
      }
      document.getElementById('pcDetailsNotes').value = req.notes || '';
      renderDetailsSlots(req);
      editDetailsModal?.classList.add('open');
      document.getElementById('pcDetailsSupplier')?.focus();
    } else if (btn.dataset.action === 'edit') {
      document.getElementById('pcEditId').value = req.id;
      const replenishedOpt = editStatusSelect?.querySelector('option[value="Replenished"]');
      if (replenishedOpt) replenishedOpt.hidden = !req.replenished;
      if (editStatusSelect) {
        editStatusSelect.value = req.replenished ? 'Replenished' : req.status;
        editStatusSelect.disabled = Boolean(req.replenished);
      }
      document.getElementById('pcEditPayment').value = req.payment_received ?? 0;
      document.getElementById('pcEditReturnedCash').value = req.returned_cash ?? 0;
      document.getElementById('pcEditNotes').value = req.notes || '';
      editModal?.classList.add('open');
      document.getElementById('pcEditPayment')?.focus();
    } else if (btn.dataset.action === 'return') {
      document.getElementById('pcReturnId').value = req.id;
      document.getElementById('pcReturnDesc').textContent = `Voucher ${req.request_no} (${req.requestor} \u2022 ${(req.items || []).length} item(s))`;
      if (replenishDateInput) {
        replenishDateInput.max = gsdToday();
        replenishDateInput.value = gsdToday();
      }
      renderReturnItems(req);
      replenishCheck.checked = true;
      toggleReplenishInputs(true);
      returnModal?.classList.add('open');
    } else if (btn.dataset.action === 'print') {
      document.body.classList.remove('printing-qr');
      populatePrintSlip(req);
      window.print();
    } else if (btn.dataset.action === 'delete') {
      const ok = await gsdShowDialog({
        title: 'Delete Petty Cash Voucher?',
        message: `Delete ${req.request_no} from ${req.requestor}? This cannot be undone.`,
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel',
        danger: true
      });
      if (!ok) return;
      btn.disabled = true;
      try {
        await gsdRequest(`/petty-cash/${req.id}`, { method: 'DELETE' });
        gsdToast('Petty cash voucher deleted.');
        await loadRequests();
      } catch (error) {
        gsdToast(error.message, true);
        btn.disabled = false;
      }
    }
  });

  editFormConfigBtn?.addEventListener('click', async () => {
    try {
      const data = await gsdRequest('/petty-cash/form-config');
      const cfg = data.config || {};
      document.getElementById('pcCfgTitle').value = cfg.form_title || 'Petty Cash Voucher';
      document.getElementById('pcCfgSubtitle').value = cfg.form_subtitle || '';
      document.getElementById('pcCfgNote').value = cfg.form_note || '';
      const cfgUrlEl = document.getElementById('pcCfgFormUrl');
      if (cfgUrlEl) cfgUrlEl.value = cfg.public_form_url || DEFAULT_PUBLIC_FORM_URL;
      document.getElementById('pcCfgRequireSi').checked = Boolean(cfg.require_sales_invoice);
      formConfigModal?.classList.add('open');
      document.getElementById('pcCfgTitle')?.focus();
    } catch (error) {
      gsdToast(error.message, true);
    }
  });

  replenishCheck?.addEventListener('change', () => {
    toggleReplenishInputs(replenishCheck.checked);
  });

  const allModals = [editDetailsModal, formConfigModal, editModal, returnModal, qrModal].filter(Boolean);
  const closeModals = () => {
    allModals.forEach(modal => modal.classList.remove('open'));
  };
  document.getElementById('cancelPcDetailsBtn')?.addEventListener('click', closeModals);
  document.getElementById('cancelPcConfigBtn')?.addEventListener('click', closeModals);
  document.getElementById('cancelPcEditBtn')?.addEventListener('click', closeModals);
  document.getElementById('cancelPcReturnBtn')?.addEventListener('click', closeModals);
  document.getElementById('closePcQrXBtn')?.addEventListener('click', closeModals);
  document.getElementById('closePcQrBtn')?.addEventListener('click', closeModals);
  allModals.forEach(modal => {
    modal.addEventListener('click', event => { if (event.target === modal) closeModals(); });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && allModals.some(modal => modal.classList.contains('open'))) {
      closeModals();
    }
  });

  editDetailsForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (isSavingDetails) return;
    const id = document.getElementById('pcDetailsId').value;
    const req = requests.find(item => item.id === Number(id));
    const paymentRaw = document.getElementById('pcDetailsPayment').value.trim();
    const returnedRaw = document.getElementById('pcDetailsReturnedCash').value.trim();
    const payment = paymentRaw === '' ? 0 : Number(paymentRaw);
    const returnedCash = returnedRaw === '' ? 0 : Number(returnedRaw);
    if (!Number.isFinite(payment) || payment < 0 || !Number.isFinite(returnedCash) || returnedCash < 0) {
      gsdToast('Payment received and returned cash cannot be negative.', true);
      return;
    }

    const payload = {
      unit: detailsUnitSelect?.value,
      requestor: detailsRequestorSelect?.value,
      date: detailsDateInput?.value || gsdToday(),
      supplier: document.getElementById('pcDetailsSupplier').value.trim(),
      sales_invoice_no: document.getElementById('pcDetailsSalesInvoice').value.trim(),
      purpose: document.getElementById('pcDetailsPurpose').value.trim(),
      payment_received: payment,
      returned_cash: returnedCash,
      status: req?.replenished ? 'Replenished' : detailsStatusSelect?.value,
      notes: document.getElementById('pcDetailsNotes').value.trim()
    };

    if (!req?.replenished) {
      const items = [];
      const rows = [...detailsSlotsContainer.querySelectorAll('.pc-edit-slot-row')];
      for (let i = 0; i < rows.length; i += 1) {
        const particulars = rows[i].querySelector('.pc-det-part').value.trim().replace(/\s+/g, ' ');
        const qtyStr = rows[i].querySelector('.pc-det-qty').value.trim();
        const amtStr = rows[i].querySelector('.pc-det-amt').value.trim();
        if (!particulars && !qtyStr && !amtStr) continue;
        const qty = Number(qtyStr);
        const amount = amtStr === '' ? 0 : Number(amtStr);
        if (!particulars || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(amount) || amount < 0) {
          gsdToast(`Check Slot ${i + 1}: particulars, qty > 0, and non-negative amount are required.`, true);
          return;
        }
        items.push({ particulars, qty, amount });
      }
      if (!items.length) {
        gsdToast('At least one item is required.', true);
        return;
      }
      payload.items = items;
    }

    isSavingDetails = true;
    const submitBtn = editDetailsForm.querySelector('[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      await gsdRequest(`/petty-cash/${id}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      closeModals();
      gsdToast('Petty cash voucher details updated.');
      await loadRequests();
    } catch (error) {
      gsdToast(error.message, true);
    } finally {
      isSavingDetails = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  formConfigForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (isSavingConfig) return;
    isSavingConfig = true;
    const submitBtn = formConfigForm.querySelector('[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      const saved = await gsdRequest('/petty-cash/form-config', {
        method: 'PUT',
        body: JSON.stringify({
          form_title: document.getElementById('pcCfgTitle').value.trim(),
          form_subtitle: document.getElementById('pcCfgSubtitle').value.trim(),
          form_note: document.getElementById('pcCfgNote').value.trim(),
          public_form_url: document.getElementById('pcCfgFormUrl')?.value.trim() || DEFAULT_PUBLIC_FORM_URL,
          require_sales_invoice: Boolean(document.getElementById('pcCfgRequireSi').checked)
        })
      });
      if (saved?.config?.public_form_url) {
        applyPublicUrl(saved.config.public_form_url);
      }
      closeModals();
      gsdToast('Public form settings updated.');
    } catch (error) {
      gsdToast(error.message, true);
    } finally {
      isSavingConfig = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  editForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (isSavingEdit) return;
    const id = document.getElementById('pcEditId').value;
    const req = requests.find(item => item.id === Number(id));
    const paymentRaw = document.getElementById('pcEditPayment').value.trim();
    const returnedRaw = document.getElementById('pcEditReturnedCash').value.trim();
    const payment = paymentRaw === '' ? 0 : Number(paymentRaw);
    const returnedCash = returnedRaw === '' ? 0 : Number(returnedRaw);
    if (!Number.isFinite(payment) || payment < 0 || !Number.isFinite(returnedCash) || returnedCash < 0) {
      gsdToast('Payment received and returned cash cannot be negative.', true);
      return;
    }
    isSavingEdit = true;
    const submitBtn = editForm.querySelector('[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      const payload = {
        payment_received: payment,
        returned_cash: returnedCash,
        notes: document.getElementById('pcEditNotes').value.trim()
      };
      if (!req?.replenished && editStatusSelect) {
        payload.status = editStatusSelect.value;
      }
      await gsdRequest(`/petty-cash/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      });
      closeModals();
      gsdToast('Petty cash voucher updated.');
      await loadRequests();
    } catch (error) {
      gsdToast(error.message, true);
    } finally {
      isSavingEdit = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  returnForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (isConfirmingReturn) return;
    const id = document.getElementById('pcReturnId').value;
    const replenish = Boolean(replenishCheck?.checked);
    const items = [];
    if (replenish) {
      for (const row of returnItemsList.querySelectorAll('.pc-return-row')) {
        const qtyStr = row.querySelector('.pc-ret-qty').value.trim();
        const qty = Number(qtyStr);
        const category = row.querySelector('.pc-ret-cat').value.trim();
        const unit = row.querySelector('.pc-ret-unit').value.trim().toUpperCase();
        if (qtyStr === '' || !Number.isFinite(qty) || qty < 0) {
          gsdToast('Enter a valid non-negative return quantity (use 0 for consumed items).', true);
          return;
        }
        if (qty > 0 && (!category || !unit)) {
          gsdToast('Category and unit are required for returned items.', true);
          return;
        }
        items.push({
          particulars: row.dataset.particulars,
          qty,
          amount: Number(row.dataset.amount || 0),
          category,
          unit
        });
      }
      if (!items.some(item => item.qty > 0)) {
        gsdToast('Enter a quantity above 0 for at least one item, or uncheck Inventory replenishment.', true);
        return;
      }
    }
    isConfirmingReturn = true;
    const submitBtn = returnForm.querySelector('[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      await gsdRequest(`/petty-cash/${id}/confirm-return`, {
        method: 'POST',
        body: JSON.stringify({
          replenish,
          date: replenishDateInput?.value || gsdToday(),
          items
        })
      });
      closeModals();
      gsdToast(replenish ? 'Return confirmed and Inventory replenished.' : 'Return confirmed without inventory replenishment.');
      await loadRequests();
    } catch (error) {
      gsdToast(error.message, true);
    } finally {
      isConfirmingReturn = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  searchInput?.addEventListener('input', renderTable);
  statusFilter?.addEventListener('change', renderTable);

  window.gsdInitPettyCashPage = async () => {
    if (initialized) return;
    initialized = true;
    await loadRequests();
  };
})();
