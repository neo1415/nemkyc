// Generates staff boards with a shared shell. Run: node gen-admin.cjs
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, 'project');

const NAV = [
  ['Work'], ['My queue', 'AdminOverview', 12], ['Claims queue', 'AdminClaimsQueue'], ['Tickets', 'AdminTickets', 3],
  ['Records'], ['Submissions', 'AdminSubmissions'], ['Identity collection', 'AdminIdentity'],
  ['Insights'], ['Analytics', 'AdminAnalytics'],
  ['Build'], ['Form CMS', 'CmsList'],
  ['Admin'], ['Users & roles', 'AdminUsers'], ['Audit log', 'AdminAudit'], ['Settings', 'AdminSettings'],
];
const esc = s => s.replace(/&/g, '&amp;');
const side = on => `<aside class="side" aria-label="Staff navigation">
    <div class="logo" style="padding: 0 6px 10px"><img src="/_blob/af4deaf0ad5649b03eab641cdd380adc" alt=""><span>NEM Forms<small>Staff</small></span></div>
${NAV.map(n => n.length === 1 ? `    <span class="navgrp">${n[0]}</span>` :
  `    <a class="nav${n[1] === on ? ' on' : ''}" href="${n[1]}.dc.html"${n[1] === on ? ' aria-current="page"' : ''}>${esc(n[0])}${n[2] ? ` <span class="count">${n[2]}</span>` : ''}</a>`).join('\n')}
  </aside>`;
const topbar = `<header class="topbar"><div class="search"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>Find a record by reference, name or NIN last 4<span class="grow"></span><span class="kbd">⌘K</span></div><div class="grow"></div><button class="icon-btn" type="button" aria-label="Notifications"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10 21h4"/></svg></button><span class="avatar">CA</span></header>`;

const head = title => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="/_blob/25c57f089362148de4e52f8295cc6327">
</head>
<body>
<x-dc>
<helmet>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&amp;family=Poppins:wght@500;600;700&amp;display=swap" rel="stylesheet">
<style>body{margin:0}a{color:#9e3234}a:hover{color:#5c1a1c}</style>
</helmet>
`;
const tail = (w, h) => `
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${w},"height":${h}}}'>
class Component extends DCLogic {
  renderVals() { return {}; }
}
</script>
</body>
</html>
`;
const shellPage = (name, title, on, h, body) => fs.writeFileSync(path.join(out, name + '.dc.html'),
  head(title) + `<div class="shell" style="font-family: Inter, system-ui, sans-serif; color: #1d1516; background: #faf7f5; min-height: ${h}px">
  ${side(on)}
  <div class="main">
    ${topbar}
    <main class="content">
${body}
    </main>
  </div>
</div>` + tail(1440, h));
const plainPage = (name, title, w, h, body) => fs.writeFileSync(path.join(out, name + '.dc.html'),
  head(title) + `<div style="width: 100%; background: #faf7f5; font-family: Inter, system-ui, sans-serif; color: #1d1516; padding: 48px 56px; box-sizing: border-box">
  <div style="max-width: 1320px; margin: 0 auto; display: flex; flex-direction: column; gap: 28px">
${body}
  </div>
</div>` + tail(w, h));

const I = {
  search: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  dl: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12M7 11l5 5 5-5M4 20h16"/></svg>',
  shield: '<svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  lock: '<svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  warn: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 21h20z"/><path d="M12 10v4M12 17h.01"/></svg>',
};
const h1 = (eyebrow, title, sub, actions = '') => `      <div class="row between wrap" style="gap: 16px"><div class="col" style="gap: 6px">${eyebrow ? `<span class="eyebrow">${eyebrow}</span>` : ''}<h1>${title}</h1>${sub ? `<p class="muted">${sub}</p>` : ''}</div>${actions ? `<div class="row" style="gap: 8px">${actions}</div>` : ''}</div>`;
const table = (cols, rows) => `<div class="tbl-wrap"><table class="tbl"><thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>
${rows.map(r => `<tr${r.sel ? ' class="sel"' : ''}>${(r.cells || r).map(c => `<td>${c}</td>`).join('')}</tr>`).join('\n')}
</tbody></table></div>`;

/* ---------- AdminSubmissions ---------- */
shellPage('AdminSubmissions', 'All submissions', 'AdminSubmissions', 1050, `
${h1('', 'Submissions', 'One table for all 45 forms. Replaces the separate table page per form.', `<button class="btn btn-secondary" type="button">${I.dl}Export CSV</button>`)}
      <div class="card" style="overflow: hidden">
        <div class="row wrap" style="gap: 8px; padding: 16px 20px; border-bottom: 1px solid #eee6e4">
          <div class="search" style="width: 300px">${I.search}Search name, reference, email</div>
          <select class="select" aria-label="Form type" style="width: 200px"><option>All claim forms (26)</option></select>
          <select class="select" aria-label="Status" style="width: 160px"><option>Any status</option></select>
          <select class="select" aria-label="Date range" style="width: 190px"><option>1 Mar – 31 Mar 2026</option></select>
          <span class="filter on">Assigned to me</span><span class="filter">Unassigned</span><span class="filter">Past target</span>
          <div class="grow"></div><button class="link-btn" type="button">Columns</button>
        </div>
        <div class="row" style="gap: 12px; padding: 10px 20px; background: #fbf3f3"><b class="small">3 selected</b><button class="btn btn-secondary btn-sm" type="button">Assign to…</button><button class="btn btn-secondary btn-sm" type="button">Change status</button><button class="btn btn-secondary btn-sm" type="button">Export selected</button></div>
        ${table(['', 'Reference', 'Customer', 'Form', 'Status', 'Assigned', 'Submitted', 'Age'], [
          { sel: 1, cells: ['<input type="checkbox" checked aria-label="Select MOT-004812">', '<span class="mono">MOT-004812</span>', 'Adaeze Okafor', 'Motor', '<span class="badge b-warn">Waiting on customer</span>', 'Chinedu A.', '14 Mar', '18 d'] },
          { sel: 1, cells: ['<input type="checkbox" checked aria-label="Select MOT-004798">', '<span class="mono">MOT-004798</span>', 'Ibrahim Musa', 'Motor', '<span class="badge b-bad">Past target</span>', 'Chinedu A.', '12 Mar', '20 d'] },
          { sel: 1, cells: ['<input type="checkbox" checked aria-label="Select FIR-000218">', '<span class="mono">FIR-000218</span>', 'Bello Trading Ltd', 'Fire &amp; Special Perils', '<span class="badge b-info">In review</span>', 'Tunde O.', '11 Mar', '21 d'] },
          ['<input type="checkbox" aria-label="Select STP-000340">', '<span class="mono">STP-000340</span>', 'Funke Adeyemi', 'Smart Traveller', '<span class="badge b-neutral">New</span>', '<span class="muted">—</span>', '31 Mar', '1 d'],
          ['<input type="checkbox" aria-label="Select BUR-000077">', '<span class="mono">BUR-000077</span>', 'Kemi Bankole', 'Burglary', '<span class="badge b-ok">Approved</span>', 'Bisi A.', '2 Mar', '—'],
          ['<input type="checkbox" aria-label="Select GIT-000045">', '<span class="mono">GIT-000045</span>', 'Hassan Logistics', 'Goods in Transit', '<span class="badge b-bad">Declined</span>', 'Tunde O.', '1 Mar', '—'],
        ])}
        <div class="row between" style="padding: 14px 20px"><span class="small muted">Showing 1–25 of 312 · sorted by age, oldest first</span><div class="row" style="gap: 8px"><button class="btn btn-secondary btn-sm" type="button" disabled>Previous</button><button class="btn btn-secondary btn-sm" type="button">Next</button></div></div>
      </div>
      <div class="note"><b>Fixes:</b> server-side paging and filters (today's tables load the whole collection then truncate at 1,000 rows); references are real per-form prefixes (today every ticket is GEN-); filters live in the URL so a view can be shared; personal data columns (NIN, BVN, account numbers) are off by default and never exported without the compliance role.</div>`);

/* ---------- AdminRecord ---------- */
shellPage('AdminRecord', 'Submission record', 'AdminSubmissions', 1350, `
      <a href="AdminSubmissions.dc.html" class="small strong">← Submissions</a>
${h1('Motor claim', 'Adaeze Okafor · LND 452 KJ', '<span class="mono">NEM-MOT-2026-004812</span> · submitted Sat 14 Mar 2026, 10:49 WAT · via web, signed in', `<button class="btn btn-secondary" type="button">${I.dl}PDF</button><button class="btn btn-secondary" type="button">Request information</button><button class="btn btn-primary" type="button">Decide…</button>`)}
      <div style="display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 24px">
        <section style="grid-column: span 8; display: flex; flex-direction: column; gap: 16px">
          <div class="tabs" role="tablist"><a class="tab on" role="tab" href="#" aria-selected="true">Answers</a><a class="tab" role="tab" href="#">Documents (5)</a><a class="tab" role="tab" href="#">Messages (3)</a><a class="tab" role="tab" href="#">History</a></div>
          <div class="card card-pad col" style="gap: 14px">
            <div class="row between"><h3>Policy &amp; you</h3><span class="xs muted">Section 1 of 5 · every field, in form order</span></div>
            <div style="display: grid; grid-template-columns: 220px 1fr; gap: 10px 20px" class="small">
              <span class="muted">Policy number</span><span class="mono">P/01/2025/MOT/11873</span>
              <span class="muted">Period of cover</span><span>1 Jun 2025 – 31 May 2026</span>
              <span class="muted">Name of insured</span><span>Adaeze Okafor</span>
              <span class="muted">Email</span><span>adaeze.okafor@gmail.com</span>
              <span class="muted">Phone</span><span>+234 803 555 0142</span>
              <span class="muted">Is the vehicle used for hire?</span><span>No</span>
              <span class="muted">Other vehicle involved?</span><span>Yes — see Third party</span>
              <span class="muted">Witness</span><span class="muted">Not answered (optional)</span>
            </div>
          </div>
          <div class="card card-pad col" style="gap: 14px">
            <h3>Accident</h3>
            <div style="display: grid; grid-template-columns: 220px 1fr; gap: 10px 20px" class="small">
              <span class="muted">Date and time</span><span>Fri 13 Mar 2026, 18:20</span>
              <span class="muted">Where</span><span>Admiralty Way, Lekki Phase 1, Lagos</span>
              <span class="muted">What happened</span><span>Rear-ended at traffic light by a danfo bus. Bumper, boot and right tail-lamp damaged.</span>
              <span class="muted">Reported to police?</span><span>Yes · Maroko Division · ref MRK/2026/0331</span>
            </div>
          </div>
          <div class="alert alert-info"><span class="small">Shows <b>every</b> answered and unanswered field from the form schema, including booleans stored as the text "true" and contact fields the old viewer dropped as "director fields" (audit B-21).</span></div>
        </section>
        <aside style="grid-column: span 4; display: flex; flex-direction: column; gap: 16px">
          <div class="card card-pad-sm col" style="gap: 10px">
            <b>Status</b>
            <select class="select" aria-label="Status"><option>Waiting on customer</option></select>
            <div class="field"><label class="label" for="as">Assigned to</label><select class="select" id="as"><option>Chinedu A. (me)</option></select></div>
            <span class="xs muted">Target: decision within 10 working days of complete documents.</span>
          </div>
          <div class="card card-pad-sm col" style="gap: 8px">
            <b>Identity</b>
            <div class="row between small"><span>NIN</span><span class="row" style="gap: 6px"><span class="mono">••••••••901</span><span class="badge b-ok">Matched</span></span></div>
            <button class="link-btn" type="button" style="align-self: flex-start">${I.lock} Reveal (logged)</button>
            <span class="xs muted">Revealing writes to the audit log with your name and reason.</span>
          </div>
          <div class="card card-pad-sm col" style="gap: 8px">
            <b>Internal notes</b>
            <div class="small" style="background: #fff8e1; border-radius: 10px; padding: 10px"><b>Bisi A.</b> · 16 Mar<br>Bus operator details in police report. Consider recovery.</div>
            <textarea class="textarea" aria-label="Add a note" style="min-height: 64px" placeholder="Add a note (staff only)"></textarea>
          </div>
        </aside>
      </div>`);

/* ---------- AdminDialogs ---------- */
plainPage('AdminDialogs', 'Staff dialogs', 1440, 1250, `
    <div class="col" style="gap: 8px"><span class="eyebrow">Staff dialogs</span><h1>Decide, request, delete, reveal</h1><p class="muted">Today a claims officer can delete any submission with one click and no reason, and approvals send the customer an email with no record of who decided.</p></div>
    <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px">
      <div class="scrim" style="border-radius: 20px; min-height: 520px"><div class="modal" role="dialog" aria-labelledby="d1">
        <div class="modal-h"><div class="col" style="gap: 4px"><h3 id="d1">Decide on MOT-004812</h3><span class="small muted">Adaeze Okafor · Motor</span></div></div>
        <div class="modal-b">
          <div class="seg" role="radiogroup" aria-label="Decision"><label class="on"><input type="radio" name="dec" checked>Approve</label><label><input type="radio" name="dec">Decline</label><label><input type="radio" name="dec">Refer</label></div>
          <div class="field"><label class="label" for="amt">Amount approved</label><div class="affix"><span>₦</span><input class="input" id="amt" value="1,240,000"></div><span class="hint">Policy excess ₦50,000 already deducted</span></div>
          <div class="field"><label class="label" for="cm">Message to customer</label><textarea class="textarea" id="cm">Your claim is approved. Payment will reach your account within 5 working days.</textarea></div>
          <label class="row small" style="gap: 8px"><input type="checkbox" checked> Email the customer and their broker</label>
        </div>
        <div class="modal-f"><button class="btn btn-ghost" type="button">Cancel</button><button class="btn btn-primary" type="button">Approve and notify</button></div>
      </div></div>
      <div class="scrim" style="border-radius: 20px; min-height: 520px"><div class="modal" role="dialog" aria-labelledby="d2">
        <div class="modal-h"><div class="col" style="gap: 4px"><h3 id="d2">Ask Adaeze for more information</h3><span class="small muted">The claim pauses until she replies</span></div></div>
        <div class="modal-b">
          <fieldset class="col" style="border: 0; padding: 0; margin: 0; gap: 8px"><legend class="label" style="margin-bottom: 8px">What do you need?</legend>
            <label class="row small" style="gap: 8px"><input type="checkbox" checked> Repair estimate</label>
            <label class="row small" style="gap: 8px"><input type="checkbox"> More photos of the damage</label>
            <label class="row small" style="gap: 8px"><input type="checkbox"> Driver's licence</label>
            <label class="row small" style="gap: 8px"><input type="checkbox"> Something else…</label></fieldset>
          <div class="field"><label class="label" for="rm">Note for the customer</label><textarea class="textarea" id="rm">Please upload a written estimate from a garage, including parts and labour.</textarea></div>
          <span class="xs muted">She gets an email and SMS with a link straight to the upload. Reminder after 5 days.</span>
        </div>
        <div class="modal-f"><button class="btn btn-ghost" type="button">Cancel</button><button class="btn btn-primary" type="button">Send request</button></div>
      </div></div>
      <div class="scrim" style="border-radius: 20px; min-height: 440px"><div class="modal" role="alertdialog" aria-labelledby="d3">
        <div class="modal-h"><div class="col" style="gap: 4px"><h3 id="d3">Delete BUR-000077?</h3><span class="small muted">Super admins only</span></div></div>
        <div class="modal-b">
          <div class="alert alert-bad">${I.warn}<span class="small">The record moves to <b>Deleted</b> for 30 days, then is removed for good. Files are kept for the NAICOM retention period unless legal approves.</span></div>
          <div class="field"><label class="label" for="dr">Reason (saved in the audit log)</label><select class="select" id="dr"><option>Duplicate submission</option></select></div>
          <div class="field"><label class="label" for="dc">Type the reference to confirm</label><input class="input mono" id="dc" value="BUR-000077"></div>
        </div>
        <div class="modal-f"><button class="btn btn-ghost" type="button">Cancel</button><button class="btn btn-danger" type="button">Delete</button></div>
      </div></div>
      <div class="scrim" style="border-radius: 20px; min-height: 440px"><div class="modal" role="dialog" aria-labelledby="d4">
        <div class="modal-h"><div class="col" style="gap: 4px"><h3 id="d4">Reveal full NIN</h3><span class="small muted">Sensitive personal data</span></div></div>
        <div class="modal-b">
          <div class="field"><label class="label" for="rr">Why do you need it?</label><select class="select" id="rr"><option>Checking a mismatch with NIMC</option><option>Customer asked on the phone</option><option>Regulator request</option></select></div>
          <span class="small muted">Shown for 60 seconds. Your name, time and reason go to the audit log, and the record owner's compliance lead sees a weekly summary.</span>
        </div>
        <div class="modal-f"><button class="btn btn-ghost" type="button">Cancel</button><button class="btn btn-primary" type="button">Reveal</button></div>
      </div></div>
    </div>
    <div class="row" style="gap: 16px">
      <div class="toast" role="status"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true" style="color: #7fd1a6"><path d="M20 6 9 17l-5-5"/></svg>Approved. Adaeze and Chukwu Brokers were emailed.<button class="link-btn" type="button" style="color: #ffd23f">Undo</button></div>
      <div class="toast" role="status">Request sent. MOT-004812 is now Waiting on customer.</div>
    </div>`);

/* ---------- AdminClaimsQueue ---------- */
const kcard = (ref, name, prod, age, tag) => `<div class="card card-pad-sm col" style="gap: 6px"><div class="row between"><span class="mono xs muted">${ref}</span>${tag}</div><b class="small">${name}</b><span class="xs muted">${prod} · ${age}</span></div>`;
shellPage('AdminClaimsQueue', 'Claims queue', 'AdminClaimsQueue', 1050, `
${h1('', 'Claims queue', 'Board by stage. Drag a card or use the menu; both are logged.', '<div class="seg"><label>Table</label><label class="on">Board</label></div><select class="select" aria-label="Team" style="width: 180px"><option>Motor &amp; Smart team</option></select>')}
      <div style="display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 16px; align-items: start">
        <div class="col" style="gap: 10px; background: #f3eeec; border-radius: 16px; padding: 12px"><div class="row between"><b class="small">New</b><span class="badge b-neutral">8</span></div>
          ${kcard('STP-000340', 'Funke Adeyemi', 'Smart Traveller', '1 d', '<span class="badge b-info">Unassigned</span>')}
          ${kcard('MOT-004830', 'Yusuf Bello', 'Motor', '0 d', '<span class="badge b-info">Unassigned</span>')}</div>
        <div class="col" style="gap: 10px; background: #f3eeec; border-radius: 16px; padding: 12px"><div class="row between"><b class="small">In review</b><span class="badge b-neutral">11</span></div>
          ${kcard('MOT-004798', 'Ibrahim Musa', 'Motor', '7 d', '<span class="badge b-bad">Past target</span>')}
          ${kcard('FIR-000218', 'Bello Trading Ltd', 'Fire', '5 d', '<span class="avatar" style="width: 24px; height: 24px; font-size: 10px">TO</span>')}</div>
        <div class="col" style="gap: 10px; background: #f3eeec; border-radius: 16px; padding: 12px"><div class="row between"><b class="small">Waiting on customer</b><span class="badge b-neutral">5</span></div>
          ${kcard('MOT-004812', 'Adaeze Okafor', 'Motor', '2 d', '<span class="badge b-warn">Replied</span>')}</div>
        <div class="col" style="gap: 10px; background: #f3eeec; border-radius: 16px; padding: 12px"><div class="row between"><b class="small">Inspection</b><span class="badge b-neutral">3</span></div>
          ${kcard('SGP-000102', 'Emeka Obi', 'Smart Gadget', '4 d', '<span class="badge b-warn">Due today</span>')}</div>
        <div class="col" style="gap: 10px; background: #f3eeec; border-radius: 16px; padding: 12px"><div class="row between"><b class="small">Decided this week</b><span class="badge b-neutral">14</span></div>
          ${kcard('BUR-000077', 'Kemi Bankole', 'Burglary', '—', '<span class="badge b-ok">Approved</span>')}
          ${kcard('GIT-000045', 'Hassan Logistics', 'Goods in Transit', '—', '<span class="badge b-bad">Declined</span>')}</div>
      </div>
      <div class="note"><b>Statuses are one shared list</b> (New → In review → Waiting on customer → Inspection → Decided, plus Referred and Withdrawn). Today each form stores its own free-text status, so "approved", "Approved" and "APPROVED" are counted as three things in analytics.</div>`);

/* ---------- AdminAnalytics ---------- */
const bar = (l, v, max, c = '#9e3234') => `<div class="row small" style="gap: 10px"><span style="width: 150px">${l}</span><span style="flex: 1; background: #f3eeec; border-radius: 4px; height: 14px"><span style="display: block; width: ${Math.round(v / max * 100)}%; height: 14px; border-radius: 4px; background: ${c}"></span></span><span class="mono" style="width: 44px; text-align: right">${v}</span></div>`;
shellPage('AdminAnalytics', 'Analytics', 'AdminAnalytics', 1300, `
${h1('', 'Analytics', 'Every number says where it comes from and when it was counted.', '<select class="select" aria-label="Range" style="width: 210px"><option>1 Jan – 31 Mar 2026</option></select><select class="select" aria-label="Area" style="width: 170px"><option>Claims</option><option>KYC / CDD</option><option>Verification spend</option></select><button class="btn btn-secondary" type="button">Export</button>')}
      <div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px">
        <div class="card kpi"><span class="small muted">Claims received</span><span class="v">1,284</span><span class="d" style="color: #1b7a4b">+9% vs Oct–Dec</span></div>
        <div class="card kpi"><span class="small muted">Median time to decision</span><span class="v">8.5 days</span><span class="d muted">from complete documents</span></div>
        <div class="card kpi"><span class="small muted">Started but not sent</span><span class="v">31%</span><span class="d muted">drafts abandoned &gt; 30 days</span></div>
        <div class="card kpi"><span class="small muted">NIN/CAC checks</span><span class="v">₦412,600</span><span class="d muted">2,063 calls · actual billed rate</span></div>
      </div>
      <div style="display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 24px">
        <section class="card card-pad col" style="grid-column: span 7; gap: 14px">
          <div class="row between"><h3>Claims by product</h3><span class="xs muted">Counted from claims_* collections · 09:00 today</span></div>
          ${bar('Motor', 512, 512)}${bar('Smart Traveller', 214, 512)}${bar('Fire &amp; Special Perils', 118, 512)}${bar('Burglary', 96, 512)}${bar('Goods in Transit', 81, 512)}${bar('Smart Gadget', 77, 512)}${bar('Other 20 forms', 186, 512, '#c9a9aa')}
        </section>
        <section class="card card-pad col" style="grid-column: span 5; gap: 14px">
          <h3>Where people stop</h3>
          <span class="small muted">Motor claim, by step (started = 100%)</span>
          ${bar('1 · Policy &amp; you', 100, 100, '#1b7a4b')}${bar('2 · Accident', 86, 100, '#1b7a4b')}${bar('3 · Vehicle', 79, 100, '#1b7a4b')}${bar('4 · Documents', 58, 100, '#a35a00')}${bar('5 · Review', 54, 100, '#1b7a4b')}
          <span class="xs muted">Biggest drop is uploads. Photos fail on mobile above 10 MB (we now compress on device).</span>
        </section>
      </div>
      <section class="card card-pad col" style="gap: 12px">
        <h3>What was wrong with the old numbers</h3>
        ${table(['Old dashboard', 'Problem (audit ref)', 'Now'], [
          ['Date filter', 'Never sent to the server; only the end month was used', 'Full range, sent and shown on every chart'],
          ['Verification cost', 'Hard-coded ₦100 per call; response time hard-coded 0 ms', 'Billed rate per provider from settings; real timings'],
          ['Counts', 'Truncated at 1,000 / 10,000 documents; several collections not counted', 'Server-side aggregate counts over every form collection'],
          ['Status breakdown', 'Free-text statuses counted separately by spelling', 'One status list (see Claims queue)'],
        ])}
      </section>`);

/* ---------- AdminIdentity ---------- */
shellPage('AdminIdentity', 'Identity collection', 'AdminIdentity', 1150, `
${h1('Compliance', 'Identity collection', 'Upload a list of policyholders missing NIN or CAC, send personal links, and track who has verified.', '<button class="btn btn-secondary" type="button">Upload list (CSV / Excel)</button><button class="btn btn-primary" type="button">Send links…</button>')}
      <div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px">
        <div class="card kpi"><span class="small muted">On this list</span><span class="v">1,920</span><span class="d muted">Fire &amp; Engineering, Q1</span></div>
        <div class="card kpi"><span class="small muted">Verified</span><span class="v">1,214</span><span class="d" style="color: #1b7a4b">63%</span></div>
        <div class="card kpi"><span class="small muted">Link sent, not done</span><span class="v">598</span><span class="d muted">reminder in 2 days</span></div>
        <div class="card kpi"><span class="small muted">Needs a person</span><span class="v">47</span><span class="d" style="color: #b42318">locked or no contact</span></div>
      </div>
      <div class="card" style="overflow: hidden">
        <div class="row wrap" style="gap: 8px; padding: 16px 20px; border-bottom: 1px solid #eee6e4"><div class="search" style="width: 280px">${I.search}Search name or policy</div><span class="filter">All</span><span class="filter">Verified</span><span class="filter">Sent</span><span class="filter on">Needs a person</span><span class="filter">Not sent</span></div>
        ${table(['Policyholder', 'Policy', 'Type', 'Status', 'Attempts', 'Last contact', ''], [
          ['Mr Ade Bello', '<span class="mono">P/04/2023/FIR/00218</span>', 'NIN', '<span class="badge b-bad">Locked · 3 tries</span>', '3 / 3', 'Email · 28 Mar', '<button class="btn btn-secondary btn-sm" type="button">Call &amp; resolve</button>'],
          ['Okon Steel Ltd', '<span class="mono">P/05/2024/ENG/00071</span>', 'CAC', '<span class="badge b-warn">Name mismatch</span>', '1 / 3', 'Email · 27 Mar', '<button class="btn btn-secondary btn-sm" type="button">Review</button>'],
          ['Mrs Grace Eze', '<span class="mono">P/04/2023/FIR/00301</span>', 'NIN', '<span class="badge b-neutral">No email or phone</span>', '—', '—', '<button class="btn btn-secondary btn-sm" type="button">Add contact</button>'],
        ])}
      </div>
      <div class="note"><b>Fixes:</b> attempts are counted honestly and shown to the customer (B-06); the NIN verified is the NIN saved (B-07); links expire and are single-use; uploads accept the broker's spreadsheet as-is and map columns with a preview before anything is sent. Sending to real customers needs the owner's approval, so the first run is to a test list.</div>`);

/* ---------- AdminUsers ---------- */
shellPage('AdminUsers', 'Users and roles', 'AdminUsers', 1050, `
${h1('', 'Users &amp; roles', 'Staff roles are given here only. Nobody can pick a role at sign-up.', '<button class="btn btn-primary" type="button">Invite staff</button>')}
      <div class="alert alert-bad">${I.warn}<span class="small"><b>Fixed in the redesign:</b> today anyone can make themselves a broker by writing <span class="mono">role: "broker"</span> to their own user document (audit A-01 / B-01), which exposes every client's CAC files. Roles now live in server-set custom claims; Firestore rules deny role writes from clients.</span></div>
      <div class="card" style="overflow: hidden">
        <div class="row" style="gap: 8px; padding: 16px 20px; border-bottom: 1px solid #eee6e4"><div class="search" style="width: 280px">${I.search}Search name or email</div><span class="filter on">Staff</span><span class="filter">Brokers</span><span class="filter">Customers</span></div>
        ${table(['Name', 'Email', 'Role', 'Two-step sign-in', 'Last active', ''], [
          ['Chinedu Ajayi', 'c.ajayi@nem-insurance.com', 'Claims officer · Motor &amp; Smart', '<span class="badge b-ok">On</span>', '2 min ago', '<button class="link-btn" type="button">Edit</button>'],
          ['Bisi Adebayo', 'b.adebayo@nem-insurance.com', 'Claims lead', '<span class="badge b-ok">On</span>', '1 h ago', '<button class="link-btn" type="button">Edit</button>'],
          ['Ngozi Umeh', 'n.umeh@nem-insurance.com', 'Compliance officer', '<span class="badge b-ok">On</span>', 'Yesterday', '<button class="link-btn" type="button">Edit</button>'],
          ['Tunde Olawale', 't.olawale@nem-insurance.com', 'Claims officer · Property', '<span class="badge b-warn">Not set up</span>', '3 d ago', '<button class="link-btn" type="button">Edit</button>'],
          ['Daniel O.', '(super admin)', 'Super admin', '<span class="badge b-ok">On</span>', 'Now', '<button class="link-btn" type="button">Edit</button>'],
        ])}
      </div>
      <div class="card card-pad col" style="gap: 12px; max-width: 640px">
        <h3>Edit Tunde Olawale</h3>
        <div class="field"><label class="label" for="ur">Role</label><select class="select" id="ur"><option>Claims officer</option></select></div>
        <div class="field"><label class="label" for="ut">Teams</label><select class="select" id="ut"><option>Property (Fire, Burglary, All Risks)</option></select></div>
        <label class="row small" style="gap: 8px"><input type="checkbox" checked> Require two-step sign-in (staff default)</label>
        <div class="row" style="gap: 8px"><button class="btn btn-primary" type="button">Save</button><button class="btn btn-ghost" type="button">Sign out of all devices</button><div class="grow"></div><button class="btn btn-danger" type="button">Remove access</button></div>
        <span class="xs muted">Role changes take effect at next request: sessions are revoked server-side (today a disabled account stays signed in).</span>
      </div>`);

/* ---------- AdminAudit ---------- */
shellPage('AdminAudit', 'Audit log', 'AdminAudit', 1000, `
${h1('', 'Audit log', 'Written by the server only. Staff can read; nobody can edit or delete.', '<button class="btn btn-secondary" type="button">Export (super admin)</button>')}
      <div class="card" style="overflow: hidden">
        <div class="row wrap" style="gap: 8px; padding: 16px 20px; border-bottom: 1px solid #eee6e4"><div class="search" style="width: 280px">${I.search}Search person, record or action</div><select class="select" aria-label="Action" style="width: 200px"><option>All actions</option></select><select class="select" aria-label="Range" style="width: 190px"><option>Last 7 days</option></select></div>
        ${table(['When (WAT)', 'Who', 'Action', 'Record', 'Detail'], [
          ['01 Apr 09:12', 'Chinedu A.', '<span class="badge b-warn">Revealed NIN</span>', '<span class="mono">MOT-004812</span>', 'Reason: checking a mismatch with NIMC'],
          ['01 Apr 08:58', 'Chinedu A.', 'Requested information', '<span class="mono">MOT-004812</span>', 'Repair estimate'],
          ['31 Mar 17:40', 'Daniel O.', '<span class="badge b-brand">Published form</span>', 'Motor claim v4', '2 fields added, 1 made optional'],
          ['31 Mar 16:02', 'Bisi A.', '<span class="badge b-bad">Deleted</span>', '<span class="mono">BUR-000071</span>', 'Duplicate submission · restorable until 30 Apr'],
          ['31 Mar 11:20', 'system', 'NIN check', '<span class="mono">IDL-0412</span>', 'VerifyData · matched · 1.4 s · ₦200'],
          ['30 Mar 10:05', 'Daniel O.', 'Changed role', 'Tunde Olawale', 'Claims officer → Claims officer · Property'],
        ])}
      </div>
      <div class="note"><b>Fix:</b> today any signed-in user can write audit entries from the browser (audit A-12), so entries can be forged and cannot be relied on. Entries are now created only by the backend, with request id and IP, and kept 7 years.</div>`);

/* ---------- AdminSettings ---------- */
shellPage('AdminSettings', 'Settings', 'AdminSettings', 1200, `
${h1('Super admin', 'Settings', '')}
      <div style="display: grid; grid-template-columns: 220px 1fr; gap: 28px; align-items: start">
        <nav class="col" style="gap: 2px" aria-label="Settings sections"><a class="nav" href="#" style="color: #9e3234; background: #f6e2e2">Notifications</a><a class="nav" href="#" style="color: #1d1516">Verification providers</a><a class="nav" href="#" style="color: #1d1516">Security</a><a class="nav" href="#" style="color: #1d1516">Data retention</a><a class="nav" href="#" style="color: #1d1516">Email templates</a><a class="nav" href="#" style="color: #1d1516">Branding</a></nav>
        <div class="col" style="gap: 20px">
          <section class="card card-pad col" style="gap: 14px">
            <h3>Who gets emailed</h3>
            <div class="field"><label class="label" for="s1">New support tickets</label><input class="input" id="s1" value="All super admins (3)"><span class="hint">Plus the person assigned. Complaints also go to complaints@nem-insurance.com.</span></div>
            <div class="field"><label class="label" for="s2">New claims, by product</label><select class="select" id="s2"><option>Team inbox for each product (12 mapped)</option></select></div>
            <label class="row small" style="gap: 8px"><input type="checkbox" checked> Daily summary to claims leads at 08:00 WAT</label>
          </section>
          <section class="card card-pad col" style="gap: 14px">
            <h3>Verification providers</h3>
            ${table(['Check', 'Provider', 'Billed rate', 'Monthly budget', 'Status'], [
              ['NIN', 'VerifyData', '₦200', '₦600,000', '<span class="badge b-ok">Healthy · 1.3 s</span>'],
              ['CAC', 'Datapro', '₦350', '₦250,000', '<span class="badge b-ok">Healthy · 2.1 s</span>'],
            ])}
            <span class="xs muted">Keys are stored in the server's secret manager and never shown here. Alert at 80% of budget.</span>
          </section>
          <section class="card card-pad col" style="gap: 14px">
            <h3>Security</h3>
            <label class="row between small"><span><b>Two-step sign-in for staff</b><br><span class="muted">Required. Today MFA is turned off in code.</span></span><span class="switch on" role="switch" aria-checked="true"></span></label>
            <label class="row between small"><span><b>Sign staff out after inactivity</b><br><span class="muted">30 minutes</span></span><span class="switch on" role="switch" aria-checked="true"></span></label>
            <label class="row between small"><span><b>Allow guest claims without an account</b><br><span class="muted">Tracked by reference and email code</span></span><span class="switch on" role="switch" aria-checked="true"></span></label>
          </section>
          <div class="sticky-foot" style="border-radius: 12px"><span class="small muted">2 unsaved changes</span><div class="grow"></div><button class="btn btn-ghost" type="button">Discard</button><button class="btn btn-primary" type="button">Save</button></div>
        </div>
      </div>`);

/* ---------- AdminTickets ---------- */
shellPage('AdminTickets', 'Support tickets', 'AdminTickets', 1150, `
${h1('', 'Tickets', 'From customers, brokers and staff. Super admins are emailed on every new ticket.', '')}
      <div style="display: grid; grid-template-columns: 380px 1fr; gap: 0; background: #fff; border: 1px solid #eee6e4; border-radius: 16px; overflow: hidden; min-height: 760px">
        <div class="col" style="border-right: 1px solid #eee6e4">
          <div class="row" style="gap: 6px; padding: 14px 16px; border-bottom: 1px solid #eee6e4"><span class="filter on">Open 3</span><span class="filter">Mine</span><span class="filter">Solved</span></div>
          <a href="#" class="col" style="gap: 4px; padding: 14px 16px; background: #fbf3f3; border-left: 3px solid #9e3234; text-decoration: none; color: #1d1516"><div class="row between"><b class="small">T-0198 · Form won't submit</b><span class="badge b-bad">Past 1 day</span></div><span class="xs muted">Kemi Bankole · Burglary claim · 26 h</span></a>
          <a href="#" class="col" style="gap: 4px; padding: 14px 16px; border-bottom: 1px solid #eee6e4; text-decoration: none; color: #1d1516"><div class="row between"><b class="small">T-0197 · Complaint: slow payout</b><span class="badge b-warn">Complaint</span></div><span class="xs muted">Hassan Logistics · 5 h</span></a>
          <a href="#" class="col" style="gap: 4px; padding: 14px 16px; border-bottom: 1px solid #eee6e4; text-decoration: none; color: #1d1516"><div class="row between"><b class="small">T-0193 · Estimate upload</b><span class="badge b-info">Waiting on customer</span></div><span class="xs muted">Adaeze Okafor · 1 d</span></a>
        </div>
        <div class="col" style="padding: 24px; gap: 16px">
          <div class="row between"><div class="col" style="gap: 4px"><h2>Form won't submit</h2><span class="small muted">T-0198 · Kemi Bankole · kemi.b@yahoo.com · category: A form isn't working</span></div><div class="row" style="gap: 8px"><select class="select" aria-label="Assignee" style="width: 170px"><option>Daniel O.</option></select><button class="btn btn-secondary" type="button">Mark solved</button></div></div>
          <div class="card card-pad-sm col" style="gap: 6px; background: #faf7f5"><span class="xs muted">Attached automatically</span><span class="small mono">Page: /claims/burglary · step 3 · Chrome 131 Android · draft BUR-d-8812</span><span class="small">The Submit button does nothing. I have tried three times.</span></div>
          <div class="alert alert-info"><span class="small"><b>Likely cause:</b> hidden optional "date of last inspection" fails validation (inventory: Burglary, Fire, Employers Liability, Public Liability, 5 Smart forms). Fixed by CMS migration; workaround: staff can submit the draft on her behalf.</span></div>
          <div style="align-self: flex-end; max-width: 75%; background: #f6e2e2; border-radius: 14px 14px 4px 14px; padding: 12px 14px" class="small"><b>Daniel O.</b> · draft reply<br>Sorry about this, Kemi. It's a fault on our side…</div>
          <div class="col" style="gap: 8px"><textarea class="textarea" aria-label="Reply" placeholder="Reply to Kemi (emailed to her)"></textarea><div class="row" style="gap: 8px"><button class="btn btn-primary" type="button">Send reply</button><button class="btn btn-ghost" type="button">Add internal note</button><div class="grow"></div><button class="link-btn" type="button">Submit her draft for her…</button></div></div>
        </div>
      </div>`);

/* ---------- AdminStates ---------- */
plainPage('AdminStates', 'Staff states', 1440, 1000, `
    <div class="col" style="gap: 8px"><span class="eyebrow">Staff states</span><h1>Empty, loading, error, no access</h1></div>
    <div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px">
      <div class="card card-pad col" style="gap: 10px; align-items: flex-start"><span class="badge b-ok">Queue empty</span><h3>You're all caught up</h3><p class="small muted">Nothing assigned to you. 8 new claims are unassigned.</p><a class="btn btn-secondary btn-sm" href="AdminClaimsQueue.dc.html">Pick up unassigned</a></div>
      <div class="card card-pad col" style="gap: 10px; align-items: flex-start"><span class="badge b-neutral">No results</span><h3>No submissions match these filters</h3><p class="small muted">Form: Motor · Status: Declined · 1–7 Mar</p><button class="btn btn-secondary btn-sm" type="button">Clear filters</button></div>
      <div class="card card-pad col" style="gap: 10px"><span class="badge b-info" style="align-self: flex-start">Loading table</span><div class="skeleton" style="height: 18px"></div><div class="skeleton" style="height: 18px"></div><div class="skeleton" style="height: 18px"></div><div class="skeleton" style="height: 18px; width: 70%"></div></div>
      <div class="card card-pad col" style="gap: 10px; align-items: flex-start"><span class="badge b-bad">Provider down</span><h3>NIN checks are failing</h3><p class="small muted">VerifyData has returned errors for 12 minutes. Customers can still submit; checks retry automatically every 10 minutes.</p><a class="small strong" href="AdminSettings.dc.html">Provider settings</a></div>
      <div class="card card-pad col" style="gap: 10px; align-items: flex-start"><span class="badge b-warn">No access</span><h3>This record is for compliance staff</h3><p class="small muted">KYC and CDD records hold NIN and BVN. Ask a super admin if you need access.</p></div>
      <div class="card card-pad col" style="gap: 10px; align-items: flex-start"><span class="badge b-warn">Edited by someone else</span><h3>Bisi changed this record</h3><p class="small muted">Status changed to Inspection 1 min ago. Reload to see it before you save.</p><button class="btn btn-secondary btn-sm" type="button">Reload record</button></div>
    </div>`);

/* ---------- AdminMobile ---------- */
fs.writeFileSync(path.join(out, 'AdminMobile.dc.html'), head('Staff record, mobile') + `<div class="phone" style="font-family: Inter, system-ui, sans-serif; color: #1d1516">
  <div class="mtop"><a class="icon-btn" href="AdminOverview.dc.html" aria-label="Back"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></a><b class="small">MOT-004812</b><div class="grow"></div><span class="badge b-warn">Waiting</span></div>
  <div class="mbody col" style="gap: 14px">
    <div class="col" style="gap: 2px"><h2>Adaeze Okafor</h2><span class="small muted">Motor · LND 452 KJ · 18 days</span></div>
    <div class="alert alert-ok"><span class="small"><b>New:</b> estimate.pdf uploaded 08:52</span></div>
    <div class="card card-pad-sm col" style="gap: 8px"><b class="small">Accident</b><span class="small">13 Mar, 18:20 · Admiralty Way, Lekki</span><span class="small muted">Rear-ended by a danfo bus. Bumper, boot, tail-lamp.</span><button class="link-btn" type="button" style="align-self: flex-start">All answers</button></div>
    <div class="card card-pad-sm col" style="gap: 8px"><b class="small">Documents (5)</b><div class="row" style="gap: 6px"><span class="thumb" style="width: 56px; height: 56px"></span><span class="thumb" style="width: 56px; height: 56px"></span><span class="thumb" style="width: 56px; height: 56px"></span><span class="thumb" style="width: 56px; height: 56px"></span></div></div>
    <div class="card card-pad-sm col" style="gap: 8px"><b class="small">Notes</b><span class="small">Bisi: consider recovery from bus operator.</span></div>
  </div>
  <div class="sticky-foot"><button class="btn btn-secondary" type="button" style="flex: 1">Request info</button><button class="btn btn-primary" type="button" style="flex: 1">Decide</button></div>
</div>` + tail(390, 844));

console.log('ok');
