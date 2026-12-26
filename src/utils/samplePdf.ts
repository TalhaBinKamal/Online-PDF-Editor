import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export async function createBlankPdfBytes(pageCount = 1): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Untitled Document');
  doc.setCreator('Adobe Acrobat Online PDF Editor');
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([612, 792]);
  }
  return doc.save();
}

export async function createSampleAgreementPdfBytes(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Master Software & Cloud Services Agreement');
  doc.setAuthor('Meridian Enterprise Legal');
  doc.setSubject('Enterprise Service Agreement & Order Form');
  doc.setKeywords(['Agreement', 'Enterprise', 'Contract', 'Signature', '2026']);

  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontSerif = await doc.embedFont(StandardFonts.TimesRoman);

  // ---------------- PAGE 1: EXECUTIVE AGREEMENT ----------------
  const p1 = doc.addPage([612, 792]);
  p1.drawRectangle({
    x: 0,
    y: 742,
    width: 612,
    height: 50,
    color: rgb(0.11, 0.12, 0.15),
  });
  p1.drawRectangle({
    x: 0,
    y: 738,
    width: 612,
    height: 4,
    color: rgb(0.92, 0.06, 0.0),
  });
  p1.drawText('MERIDIAN CLOUD SYSTEMS, INC.', {
    x: 48,
    y: 762,
    size: 12,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  p1.drawText('DOCUMENT ID: MSA-2026-0842', {
    x: 410,
    y: 763,
    size: 9.5,
    font: fontRegular,
    color: rgb(0.82, 0.84, 0.88),
  });

  p1.drawText('Master Software & Cloud Services Agreement', {
    x: 48,
    y: 694,
    size: 20,
    font: fontBold,
    color: rgb(0.1, 0.1, 0.12),
  });

  p1.drawText('Effective Date: December 26, 2026   |   Prepared for: Horizon Global Partners LLC', {
    x: 48,
    y: 672,
    size: 10.5,
    font: fontRegular,
    color: rgb(0.38, 0.4, 0.45),
  });

  p1.drawLine({
    start: { x: 48, y: 658 },
    end: { x: 564, y: 658 },
    thickness: 1,
    color: rgb(0.85, 0.86, 0.88),
  });

  const sectionsPage1 = [
    {
      heading: '1. Scope of Platform Services',
      lines: [
        'Meridian Cloud Systems ("Provider") grants Customer a non-exclusive, worldwide, enterprise',
        'right to access and operate the Meridian Document Intelligence Platform during the Subscription',
        'Term set forth in Schedule A. Provider shall maintain 99.95% monthly uptime availability.',
      ],
    },
    {
      heading: '2. Data Security & Confidentiality',
      lines: [
        'Each party agrees to protect all Confidential Information disclosed under this Agreement with',
        'at least the same degree of care used to safeguard its own proprietary assets. All customer',
        'documents are encrypted in transit via TLS 1.3 and at rest using AES-256 hardware encryption.',
      ],
    },
    {
      heading: '3. Commercial Schedule & Annual Subscription Summary',
      lines: [
        'The table below outlines the licensed modules, seat allocations, and annual subscription fees',
        'applicable to the initial twelve (12) month billing cycle:',
      ],
    },
  ];

  let cursorY = 632;
  for (const sec of sectionsPage1) {
    p1.drawText(sec.heading, {
      x: 48,
      y: cursorY,
      size: 12.5,
      font: fontBold,
      color: rgb(0.12, 0.14, 0.18),
    });
    cursorY -= 18;
    for (const line of sec.lines) {
      p1.drawText(line, {
        x: 48,
        y: cursorY,
        size: 10.5,
        font: fontSerif,
        color: rgb(0.2, 0.22, 0.25),
      });
      cursorY -= 15;
    }
    cursorY -= 12;
  }

  // Pricing Table on Page 1
  const tableTop = cursorY - 4;
  p1.drawRectangle({
    x: 48,
    y: tableTop - 24,
    width: 516,
    height: 24,
    color: rgb(0.94, 0.95, 0.97),
  });
  p1.drawText('Licensed Module', { x: 58, y: tableTop - 16, size: 9.5, font: fontBold, color: rgb(0.15, 0.16, 0.2) });
  p1.drawText('Seats', { x: 310, y: tableTop - 16, size: 9.5, font: fontBold, color: rgb(0.15, 0.16, 0.2) });
  p1.drawText('Billing Term', { x: 380, y: tableTop - 16, size: 9.5, font: fontBold, color: rgb(0.15, 0.16, 0.2) });
  p1.drawText('Annual Fee (USD)', { x: 472, y: tableTop - 16, size: 9.5, font: fontBold, color: rgb(0.15, 0.16, 0.2) });

  const rows = [
    ['Enterprise PDF Workspace Pro', '250 Users', 'Annual', '$24,000.00'],
    ['Automated E-Signature & Audit Trail', 'Unlimited', 'Annual', '$9,500.00'],
    ['24/7 Priority Compliance Support', 'Included', 'Annual', '$3,200.00'],
    ['Total Annual Contract Value', '', '', '$36,700.00'],
  ];

  let rowY = tableTop - 24;
  rows.forEach((r, idx) => {
    const isTotal = idx === rows.length - 1;
    if (isTotal) {
      p1.drawRectangle({
        x: 48,
        y: rowY - 26,
        width: 516,
        height: 26,
        color: rgb(0.98, 0.95, 0.95),
      });
    }
    p1.drawLine({
      start: { x: 48, y: rowY - 26 },
      end: { x: 564, y: rowY - 26 },
      thickness: 0.75,
      color: rgb(0.86, 0.87, 0.89),
    });
    const f = isTotal ? fontBold : fontRegular;
    p1.drawText(r[0], { x: 58, y: rowY - 17, size: 9.8, font: f, color: rgb(0.14, 0.15, 0.18) });
    p1.drawText(r[1], { x: 310, y: rowY - 17, size: 9.8, font: f, color: rgb(0.25, 0.26, 0.3) });
    p1.drawText(r[2], { x: 380, y: rowY - 17, size: 9.8, font: f, color: rgb(0.25, 0.26, 0.3) });
    p1.drawText(r[3], { x: 480, y: rowY - 17, size: 9.8, font: f, color: isTotal ? rgb(0.82, 0.08, 0.02) : rgb(0.14, 0.15, 0.18) });
    rowY -= 26;
  });

  //Interactive Tip Box on Page 1
  p1.drawRectangle({
    x: 48,
    y: 96,
    width: 516,
    height: 76,
    color: rgb(0.95, 0.97, 1.0),
    borderColor: rgb(0.68, 0.82, 0.98),
    borderWidth: 1,
  });
  p1.drawText('QUICK EDITOR GUIDE — TRY EDITING THIS PDF:', {
    x: 62,
    y: 152,
    size: 9.5,
    font: fontBold,
    color: rgb(0.01, 0.38, 0.82),
  });
  p1.drawText('• Select "Edit Text" in the left toolbar and click any heading, date, or dollar figure above to modify it inline.', {
    x: 62,
    y: 135,
    size: 9,
    font: fontRegular,
    color: rgb(0.18, 0.22, 0.28),
  });
  p1.drawText('• Scroll to Page 2 to place your E-Signature, add Official Stamps, Sticky Notes, Highlights, or Form Fields.', {
    x: 62,
    y: 119,
    size: 9,
    font: fontRegular,
    color: rgb(0.18, 0.22, 0.28),
  });

  p1.drawText('Page 1 of 2  •  Confidential Commercial Agreement', {
    x: 48,
    y: 42,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.5, 0.52, 0.56),
  });

  // ---------------- PAGE 2: TERMS & SIGNATURE EXECUTION ----------------
  const p2 = doc.addPage([612, 792]);
  p2.drawText('Schedule A — Execution, Compliance & Authorized Signatures', {
    x: 48,
    y: 730,
    size: 15,
    font: fontBold,
    color: rgb(0.1, 0.1, 0.12),
  });
  p2.drawLine({
    start: { x: 48, y: 716 },
    end: { x: 564, y: 716 },
    thickness: 1,
    color: rgb(0.85, 0.86, 0.88),
  });

  const clausesPage2 = [
    {
      heading: '4. Term, Renewal & Invoicing',
      lines: [
        'This Agreement commences on the Effective Date and continues for twelve (12) months.',
        'Invoices are payable within thirty (30) calendar days of receipt via ACH or wire transfer.',
        'Internal Billing Reference ID (Sensitive): ACCT-9941-8820-XXXX (Use Redact tool to mask).',
      ],
    },
    {
      heading: '5. Governing Law & Dispute Resolution',
      lines: [
        'This Agreement shall be governed by and construed in accordance with the laws of the State',
        'of Delaware, without regard to conflict-of-law principles. Any modification must be in writing',
        'and signed by authorized representatives of both parties.',
      ],
    },
  ];

  let p2Y = 690;
  for (const sec of clausesPage2) {
    p2.drawText(sec.heading, {
      x: 48,
      y: p2Y,
      size: 12,
      font: fontBold,
      color: rgb(0.12, 0.14, 0.18),
    });
    p2Y -= 18;
    for (const line of sec.lines) {
      p2.drawText(line, {
        x: 48,
        y: p2Y,
        size: 10.5,
        font: fontSerif,
        color: rgb(0.2, 0.22, 0.25),
      });
      p2Y -= 15;
    }
    p2Y -= 16;
  }

  // Checklist Block
  p2.drawText('Onboarding Verification Checklist (Use Fill & Sign Checkmarks):', {
    x: 48,
    y: 525,
    size: 11,
    font: fontBold,
    color: rgb(0.12, 0.14, 0.18),
  });

  const checkItems = [
    'Security & SOC 2 Type II Compliance Addendum Reviewed',
    'Primary Technical Administrator Contact Designated',
    'Purchase Order & Tax Exemption Certificate Attached',
  ];

  checkItems.forEach((item, idx) => {
    const boxY = 496 - idx * 24;
    p2.drawRectangle({
      x: 52,
      y: boxY,
      width: 13,
      height: 13,
      borderColor: rgb(0.45, 0.48, 0.53),
      borderWidth: 1,
      color: rgb(1, 1, 1),
    });
    p2.drawText(item, {
      x: 74,
      y: boxY + 2,
      size: 10,
      font: fontRegular,
      color: rgb(0.2, 0.22, 0.25),
    });
  });

  // Two Signature Execution Boxes
  const sigBoxY = 235;
  // Left Box: Provider
  p2.drawRectangle({
    x: 48,
    y: sigBoxY,
    width: 246,
    height: 165,
    borderColor: rgb(0.8, 0.82, 0.86),
    borderWidth: 1,
    color: rgb(0.99, 0.99, 1),
  });
  p2.drawText('PROVIDER: MERIDIAN CLOUD SYSTEMS', {
    x: 62,
    y: sigBoxY + 142,
    size: 9,
    font: fontBold,
    color: rgb(0.35, 0.38, 0.42),
  });
  p2.drawText('Elena Vance', {
    x: 66,
    y: sigBoxY + 98,
    size: 17,
    font: fontSerif,
    color: rgb(0.06, 0.22, 0.55),
  });
  p2.drawLine({
    start: { x: 62, y: sigBoxY + 90 },
    end: { x: 276, y: sigBoxY + 90 },
    thickness: 0.9,
    color: rgb(0.6, 0.62, 0.66),
  });
  p2.drawText('Authorized Signature', { x: 62, y: sigBoxY + 76, size: 8.5, font: fontRegular, color: rgb(0.45, 0.47, 0.5) });
  p2.drawText('Name: Elena Vance, VP of Legal', { x: 62, y: sigBoxY + 48, size: 9.5, font: fontRegular, color: rgb(0.18, 0.2, 0.22) });
  p2.drawText('Date: December 26, 2026', { x: 62, y: sigBoxY + 28, size: 9.5, font: fontRegular, color: rgb(0.18, 0.2, 0.22) });

  // Right Box: Customer (For User to Sign!)
  p2.drawRectangle({
    x: 318,
    y: sigBoxY,
    width: 246,
    height: 165,
    borderColor: rgb(0.01, 0.4, 0.86),
    borderWidth: 1.2,
    color: rgb(0.98, 0.99, 1),
  });
  p2.drawText('CUSTOMER: HORIZON GLOBAL PARTNERS', {
    x: 332,
    y: sigBoxY + 142,
    size: 9,
    font: fontBold,
    color: rgb(0.01, 0.4, 0.86),
  });
  p2.drawText('Sign Here (Click "Fill & Sign")', {
    x: 334,
    y: sigBoxY + 102,
    size: 10,
    font: fontRegular,
    color: rgb(0.55, 0.58, 0.64),
  });
  p2.drawLine({
    start: { x: 332, y: sigBoxY + 90 },
    end: { x: 546, y: sigBoxY + 90 },
    thickness: 0.9,
    color: rgb(0.45, 0.55, 0.72),
  });
  p2.drawText('Authorized Signature', { x: 332, y: sigBoxY + 76, size: 8.5, font: fontRegular, color: rgb(0.45, 0.47, 0.5) });
  p2.drawText('Name / Title: ________________________', { x: 332, y: sigBoxY + 48, size: 9.5, font: fontRegular, color: rgb(0.18, 0.2, 0.22) });
  p2.drawText('Date: _______________________________', { x: 332, y: sigBoxY + 28, size: 9.5, font: fontRegular, color: rgb(0.18, 0.2, 0.22) });

  p2.drawText('Page 2 of 2  •  Confidential Commercial Agreement', {
    x: 48,
    y: 42,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.5, 0.52, 0.56),
  });

  return doc.save();
}
