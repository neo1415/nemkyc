// CMS, comms, future and motion boards. Run: node gen-rest.cjs
const { fs, path, out, head, tail, shellPage, plainPage, I, h1, table } = require('./gen-lib.cjs');

const cmsTop = (title, right) => `<header class="topbar" style="gap: 12px"><a class="icon-btn" href="CmsList.dc.html" aria-label="Back to forms"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></a><div class="col" style="gap: 0"><b>${title}</b><span class="xs muted">Claims · draft of v5 · live version v4</span></div><span class="savechip"><svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Draft saved</span><div class="grow"></div>${right}</header>`;
const cmsPage = (name, title, h, top, body) => fs.writeFileSync(path.join(out, name + '.dc.html'),
  head(title) + `<div style="font-family: Inter, system-ui, sans-serif; color: #1d1516; background: #faf7f5; min-height: ${h}px; display: flex; flex-direction: column">
  ${top}
${body}
</div>` + tail(1440, h));
const editorTabs = on => `<nav class="tabs" style="padding: 0 28px; background: #fff" aria-label="Editor">${[['Build', 'CmsEditor'], ['Logic &amp; checks', 'CmsLogic'], ['Publish', 'CmsPublish']].map(([l, f]) => `<a class="tab${f === on ? ' on' : ''}" href="${f}.dc.html"${f === on ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
const pubRight = `<div class="seg"><label class="on">Desktop</label><label>Phone</label></div><button class="btn btn-secondary" type="button">Try it</button><a class="btn btn-primary" href="CmsPublish.dc.html">Review &amp; publish</a>`;

/* ---------- CmsList ---------- */
shellPage('CmsList', 'Form library', 'CmsList', 1100, `
${h1('Form CMS', 'Forms', 'Every customer-facing form, edited here and published without a code release.', '<button class="btn btn-secondary" type="button">Import a document</button><button class="btn btn-primary" type="button">New form</button>')}
      <div class="tabs"><a class="tab on" href="#" aria-current="page">Claims (26)</a><a class="tab" href="#">KYC / CDD / NFIU (14)</a><a class="tab" href="#">Other (5)</a></div>
      <div class="card" style="overflow: hidden">
        ${table(['Form', 'Status', 'Fields', 'Migration check', 'Last change', 'Sent (30 d)', ''], [
          ['<b>Motor claim</b><br><span class="xs muted">/claims/motor</span>', '<span class="badge b-ok">Live v4</span> <span class="badge b-warn">Draft changes</span>', '64', '<span class="badge b-ok plain">Same as old form</span>', 'Daniel O. · today', '512', '<a class="btn btn-secondary btn-sm" href="CmsEditor.dc.html">Edit</a>'],
          ['<b>Burglary claim</b><br><span class="xs muted">/claims/burglary</span>', '<span class="badge b-ok">Live v2</span>', '48', '<span class="badge b-warn plain">1 fix applied: hidden date no longer blocks</span>', 'Daniel O. · 31 Mar', '96', '<a class="btn btn-secondary btn-sm" href="CmsEditor.dc.html">Edit</a>'],
          ['<b>Fire &amp; Special Perils claim</b><br><span class="xs muted">/claims/fire</span>', '<span class="badge b-ok">Live v2</span>', '57', '<span class="badge b-warn plain">1 fix applied</span>', 'Daniel O. · 31 Mar', '118', '<a class="btn btn-secondary btn-sm" href="CmsEditor.dc.html">Edit</a>'],
          ['<b>Smart Traveller claim</b><br><span class="xs muted">/claims/smart-traveller</span>', '<span class="badge b-ok">Live v1</span>', '39', '<span class="badge b-ok plain">Same as old form</span>', 'import · 30 Mar', '214', '<a class="btn btn-secondary btn-sm" href="CmsEditor.dc.html">Edit</a>'],
          ['<b>Marine cargo claim</b><br><span class="xs muted">not published</span>', '<span class="badge b-neutral">Draft</span>', '22', '<span class="muted">New form</span>', 'Ngozi U. · yesterday', '—', '<a class="btn btn-secondary btn-sm" href="CmsEditor.dc.html">Edit</a>'],
        ])}
      </div>
      <div class="card card-pad col" style="gap: 10px">
        <h3>How the 45 existing forms move into the CMS</h3>
        <div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px" class="small">
          <div class="col" style="gap: 4px"><b>1 · Inventory</b><span class="muted">Every field, label, rule and verification read from the code into JSON (done: redesign/inventory, 46 files).</span></div>
          <div class="col" style="gap: 4px"><b>2 · Convert</b><span class="muted">JSON becomes a CMS schema with the same Firestore keys, so old submissions still open.</span></div>
          <div class="col" style="gap: 4px"><b>3 · Prove</b><span class="muted">Automated check: for every field, same label, same required/optional, same conditions, same verification as the old code. Any difference blocks publish.</span></div>
          <div class="col" style="gap: 4px"><b>4 · Switch per form</b><span class="muted">One form at a time behind a flag; the old page stays one click away for 30 days.</span></div>
        </div>
        <span class="xs muted">Known bugs found in the inventory (e.g. hidden optional dates that block submit) are fixed only with an explicit, listed change you approve, never silently.</span>
      </div>`);

/* ---------- CmsImport ---------- */
plainPage('CmsImport', 'Import a document', 1440, 1200, `
    <div class="col" style="gap: 8px"><span class="eyebrow">Form CMS</span><h1>Start a form from an existing document</h1><p class="muted" style="max-width: 900px">Upload the Word or PDF form NEM already uses. We propose sections and fields; you check every one before it becomes a draft. Without AI, fillable PDFs and Word tables are read by rules; scanned or free-layout documents need the AI option, which needs your approval (paid service, data leaves NEM).</p></div>
    <div class="card card-pad row" style="gap: 20px">
      <div class="upload grow"><svg class="ico ico-lg" viewBox="0 0 24 24" aria-hidden="true" style="color: #9e3234"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg><div class="grow"><b>Marine_Cargo_Claim_Form_2024.pdf</b><br><span class="small muted">4 pages · fillable PDF · read with rules (no AI)</span></div><span class="badge b-ok">Read</span></div>
      <div class="col" style="gap: 4px; width: 260px"><b class="small">Result</b><span class="small">22 fields in 4 sections</span><span class="small" style="color: #a35a00">5 need your check</span></div>
    </div>
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0; background: #fff; border: 1px solid #eee6e4; border-radius: 16px; overflow: hidden">
      <div class="col" style="gap: 10px; padding: 20px; background: #f3eeec">
        <span class="xs muted strong">SOURCE · page 1</span>
        <div style="background: #fff; border-radius: 6px; padding: 28px; box-shadow: 0 1px 3px rgba(0,0,0,.08); font-family: Georgia, serif; font-size: 13px; line-height: 1.9">
          <b>MARINE CARGO CLAIM FORM</b><br>
          1. Name of Insured: ____________________<br>
          <span style="background: #fff1c2; outline: 2px solid #e0a800; border-radius: 2px">2. Bill of Lading No.: ______________</span><br>
          3. Vessel / Flight: ____________________<br>
          4. Date of arrival: ___ / ___ / ______<br>
          5. Was the cargo surveyed? Yes ☐ No ☐<br>
          &nbsp;&nbsp;&nbsp;If yes, surveyor's name: ____________<br>
          6. Nature of loss: Shortage ☐ Damage ☐ Total loss ☐
        </div>
      </div>
      <div class="col" style="gap: 10px; padding: 20px">
        <span class="xs muted strong">PROPOSED FIELDS · section 1 of 4</span>
        <div class="card card-pad-sm row" style="gap: 10px"><span class="badge b-ok plain">OK</span><span class="grow small"><b>Name of insured</b> · Short text · required</span><button class="link-btn" type="button">Edit</button></div>
        <div class="card card-pad-sm col" style="gap: 8px; border: 2px solid #e0a800">
          <div class="row" style="gap: 10px"><span class="badge b-warn plain">Check</span><span class="grow small"><b>Bill of lading number</b> · Short text</span></div>
          <span class="xs muted">Required or optional? The document doesn't say.</span>
          <div class="seg"><label class="on">Required</label><label>Optional</label></div>
        </div>
        <div class="card card-pad-sm row" style="gap: 10px"><span class="badge b-ok plain">OK</span><span class="grow small"><b>Date of arrival</b> · Date (day / month / year)</span><button class="link-btn" type="button">Edit</button></div>
        <div class="card card-pad-sm col" style="gap: 6px"><div class="row" style="gap: 10px"><span class="badge b-ok plain">OK</span><span class="grow small"><b>Was the cargo surveyed?</b> · Yes / No</span></div><span class="small" style="padding-left: 46px">↳ <b>Surveyor's name</b> · <span class="badge b-brand plain">Shown when "surveyed" = Yes</span></span></div>
        <div class="card card-pad-sm row" style="gap: 10px"><span class="badge b-warn plain">Check</span><span class="grow small"><b>Nature of loss</b> · One choice? Or several?</span><button class="link-btn" type="button">Decide</button></div>
        <div class="row" style="gap: 8px; margin-top: 8px"><span class="small muted">Click a field to see where it came from in the document.</span><div class="grow"></div><button class="btn btn-primary" type="button" disabled>Create draft (5 to check)</button></div>
      </div>
    </div>`);

/* ---------- CmsEditor (WYSIWYG) ---------- */
const fieldRow = (inner, sel) => sel ? `<div style="position: relative; outline: 2px solid #9e3234; outline-offset: 8px; border-radius: 6px">${inner}
          <div class="pop row" style="position: absolute; top: -52px; right: 0; padding: 4px; gap: 2px"><button class="btn btn-ghost btn-sm" type="button">Short text ▾</button><button class="btn btn-ghost btn-sm" type="button">Required</button><button class="icon-btn" type="button" aria-label="Duplicate"><svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V4h12"/></svg></button><button class="icon-btn" type="button" aria-label="Move up"><svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg></button><button class="icon-btn" type="button" aria-label="Delete field"><svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button></div></div>` : inner;
const plus = `<button type="button" class="row" style="gap: 8px; width: 100%; border: 1px dashed #d6cbc9; background: none; border-radius: 10px; padding: 8px; color: #8a7576; font-size: 13px; justify-content: center"><svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add field here <span class="kbd">/</span></button>`;
cmsPage('CmsEditor', 'Form editor', 1550, cmsTop('Motor claim', pubRight) + editorTabs('CmsEditor'), `
  <div style="display: grid; grid-template-columns: 260px 1fr 340px; flex: 1">
    <aside class="col" style="gap: 4px; padding: 20px 14px; border-right: 1px solid #eee6e4; background: #fff">
      <span class="xs muted strong" style="padding: 0 8px 8px">SECTIONS · drag to reorder</span>
      <a class="nav" href="#" style="color: #1d1516">1 · Policy &amp; you <span class="count" style="background: #f3eeec; color: #5f4b4c">12</span></a>
      <a class="nav" href="#" style="color: #9e3234; background: #f6e2e2">2 · The accident <span class="count" style="background: #fff; color: #9e3234">14</span></a>
      <a class="nav" href="#" style="color: #1d1516">3 · Your vehicle <span class="count" style="background: #f3eeec; color: #5f4b4c">11</span></a>
      <a class="nav" href="#" style="color: #1d1516">4 · Other people <span class="count" style="background: #f3eeec; color: #5f4b4c">15</span></a>
      <a class="nav" href="#" style="color: #1d1516">5 · Documents <span class="count" style="background: #f3eeec; color: #5f4b4c">8</span></a>
      <a class="nav" href="#" style="color: #1d1516">6 · Declaration <span class="count" style="background: #f3eeec; color: #5f4b4c">4</span></a>
      <button class="link-btn" type="button" style="padding: 8px">+ Add section</button>
      <hr class="divider" style="margin: 12px 0">
      <span class="xs muted strong" style="padding: 0 8px 8px">ADD A FIELD</span>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px" class="xs">
        ${['Short text', 'Long text', 'Number', 'Money (₦)', 'Date', 'Date + time', 'Yes / No', 'One choice', 'Several choices', 'Dropdown', 'Phone', 'Email', 'NIN', 'BVN', 'CAC / RC no.', 'Bank account', 'Address', 'File upload', 'Signature', 'Repeating group'].map(t => `<span class="filter" style="justify-content: center">${t}</span>`).join('')}
      </div>
    </aside>
    <main style="padding: 64px 48px; display: flex; justify-content: center; background: #f3eeec">
      <div class="card" style="width: 640px; padding: 36px; display: flex; flex-direction: column; gap: 22px">
        <div class="col" style="gap: 6px"><span class="eyebrow">Step 2 of 6</span><h2 contenteditable="true">The accident</h2><p class="small muted" contenteditable="true">Tell us what happened, in your own words.</p></div>
        ${fieldRow(`<div class="field"><label class="label" for="e1" contenteditable="true">When did it happen?</label><div class="row" style="gap: 8px"><input class="input" id="e1" value="13/03/2026" style="width: 160px"><input class="input" aria-label="Time" value="18:20" style="width: 110px"></div></div>`)}
        ${fieldRow(`<div class="field"><label class="label" for="e2"><span contenteditable="true">Where did it happen?</span></label><input class="input" id="e2" placeholder="Street, area, city"><span class="hint" contenteditable="true">A landmark helps, e.g. "opposite Lekki Toll Gate"</span></div>`, true)}
        ${plus}
        ${fieldRow(`<fieldset class="field" style="border: 0; padding: 0; margin: 0"><legend class="label" style="margin-bottom: 8px">Was anyone injured?</legend><div class="seg"><label>Yes</label><label class="on">No</label></div></fieldset>`)}
        <div class="panel-tint col" style="gap: 10px"><span class="badge b-brand plain" style="align-self: flex-start">Shown when "Was anyone injured?" is Yes</span>
          <div class="field"><label class="label" for="e3">Describe the injuries</label><textarea class="textarea" id="e3" style="min-height: 64px"></textarea></div></div>
        ${fieldRow(`<fieldset class="field" style="border: 0; padding: 0; margin: 0"><legend class="label" style="margin-bottom: 8px">Did you report it to the police?</legend><div class="seg"><label class="on">Yes</label><label>No</label></div></fieldset>`)}
        <div class="panel-tint col" style="gap: 10px"><span class="badge b-brand plain" style="align-self: flex-start">Shown when "report to police" is Yes</span>
          <div class="field"><label class="label" for="e4">Police station <span class="opt">(optional)</span></label><input class="input" id="e4"></div></div>
        ${plus}
      </div>
    </main>
    <aside class="col" style="gap: 16px; padding: 20px; border-left: 1px solid #eee6e4; background: #fff">
      <div class="row between"><b>Field</b><span class="mono xs muted">accidentLocation</span></div>
      <div class="field"><label class="label" for="i1">Question</label><input class="input" id="i1" value="Where did it happen?"></div>
      <div class="field"><label class="label" for="i2">Help text</label><input class="input" id="i2" value="A landmark helps, e.g. &quot;opposite Lekki Toll Gate&quot;"></div>
      <div class="field"><label class="label" for="i3">Type</label><select class="select" id="i3"><option>Short text</option></select></div>
      <fieldset class="field" style="border: 0; padding: 0; margin: 0"><legend class="label" style="margin-bottom: 8px">Answer needed?</legend><div class="seg"><label class="on">Always</label><label>Optional</label><label>When…</label></div></fieldset>
      <div class="field"><span class="label">Rules</span><span class="small">At least 5 characters · at most 200</span><button class="link-btn" type="button" style="align-self: flex-start">Edit rules</button></div>
      <div class="field"><span class="label">Show this field</span><span class="small">Always</span><button class="link-btn" type="button" style="align-self: flex-start">Add a condition</button></div>
      <div class="field"><label class="label" for="i5">Fill in from</label><select class="select" id="i5"><option>Nothing</option><option>Customer's profile address</option></select></div>
      <hr class="divider">
      <div class="col xs muted" style="gap: 4px"><span><b>Saved as</b> <span class="mono">accidentLocation</span> · locked after first publish so old answers still line up</span><span><b>Shown in</b> staff record · PDF · CSV export</span><span><b>Old form:</b> same label, required, min 5 (matches)</span></div>
    </aside>
  </div>`);

/* ---------- CmsLogic ---------- */
cmsPage('CmsLogic', 'Form logic and checks', 1250, cmsTop('Motor claim', pubRight) + editorTabs('CmsLogic'), `
  <div style="max-width: 1180px; margin: 0 auto; padding: 32px 40px; display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 24px; width: 100%; box-sizing: border-box">
    <section style="grid-column: span 7; display: flex; flex-direction: column; gap: 16px">
      <h2>Conditions</h2>
      <div class="card card-pad col" style="gap: 12px">
        <div class="row between"><b>Describe the injuries</b><span class="badge b-brand plain">Show</span></div>
        <div class="row wrap" style="gap: 8px"><span class="small">Show when</span><select class="select" aria-label="Question" style="width: 220px"><option>Was anyone injured?</option></select><select class="select" aria-label="Operator" style="width: 120px"><option>is</option><option>is not</option><option>contains</option><option>is answered</option><option>is before</option><option>is more than</option></select><select class="select" aria-label="Value" style="width: 120px"><option>Yes</option></select></div>
        <div class="row wrap" style="gap: 8px"><span class="small">Answer needed</span><select class="select" aria-label="Required" style="width: 220px"><option>Always, when shown</option></select></div>
        <button class="link-btn" type="button" style="align-self: flex-start">+ And another condition</button>
      </div>
      <div class="card card-pad col" style="gap: 12px">
        <div class="row between"><b>Third-party insurer</b><span class="badge b-brand plain">Show</span></div>
        <div class="row wrap" style="gap: 8px"><span class="small">Show when</span><select class="select" aria-label="Question" style="width: 220px"><option>What was involved?</option></select><select class="select" aria-label="Operator" style="width: 120px"><option>contains</option></select><select class="select" aria-label="Value" style="width: 160px"><option>Another vehicle</option></select></div>
        <span class="xs muted">"contains" is new: the old code could only test one value of a multi-choice answer.</span>
      </div>
      <h2>Verification</h2>
      <div class="card card-pad col" style="gap: 12px">
        <div class="row between"><b>NIN</b><span class="badge b-ok plain">Same as old form</span></div>
        <div class="row wrap small" style="gap: 8px">Check with <select class="select" aria-label="Provider" style="width: 160px"><option>VerifyData</option></select> and match <span class="filter on">First name</span><span class="filter on">Surname</span><span class="filter on">Date of birth</span></div>
        <span class="xs muted">If the check fails: let them continue and flag for staff (claims) · block until fixed (KYC). Date of birth is compared as a date; today it is compared as a long text string, so the match never happens.</span>
      </div>
    </section>
    <aside style="grid-column: span 5; display: flex; flex-direction: column; gap: 16px">
      <h2>Checks</h2>
      <div class="alert alert-bad">${I.warn}<div class="col small" style="gap: 6px"><b>Could block customers</b><span>"Date of last service" is required but hidden when "Vehicle under 1 year old" is Yes. A hidden field can't be filled, so Submit would fail.</span><button class="link-btn" type="button" style="align-self: flex-start">Make it required only when shown</button></div></div>
      <div class="alert alert-warn">${I.warn}<div class="col small" style="gap: 6px"><b>Rule points at a deleted field</b><span>"Towing company" depends on "Was it towed?", which you removed.</span></div></div>
      <div class="alert alert-ok"><span class="small"><b>No loops</b> · every field has a unique saved name · every upload has a size limit</span></div>
      <div class="card card-pad-sm col" style="gap: 8px"><b>Same rules everywhere</b><span class="small muted">One schema drives the customer page, server validation, staff record and PDF, so they cannot disagree. Today the frontend and backend each have their own copy of every form's rules.</span></div>
    </aside>
  </div>`);

/* ---------- CmsPublish ---------- */
cmsPage('CmsPublish', 'Publish and versions', 1200, cmsTop('Motor claim', '<a class="btn btn-secondary" href="CmsEditor.dc.html">Back to editing</a>') + editorTabs('CmsPublish'), `
  <div style="max-width: 1180px; margin: 0 auto; padding: 32px 40px; display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 24px; width: 100%; box-sizing: border-box">
    <section style="grid-column: span 7; display: flex; flex-direction: column; gap: 16px">
      <h2>What changes in v5</h2>
      <div class="card" style="overflow: hidden">
        ${table(['', 'Field', 'Change'], [
          ['<span class="badge b-ok plain">Added</span>', 'Dashcam footage (upload)', 'Optional · video up to 50 MB'],
          ['<span class="badge b-warn plain">Changed</span>', 'Where did it happen?', 'Help text added'],
          ['<span class="badge b-warn plain">Changed</span>', 'Date of last service', 'Required → required only when shown'],
          ['<span class="badge b-bad plain">Removed</span>', 'Fax number', 'Old answers kept and still shown on old claims'],
        ])}
      </div>
      <div class="card card-pad col" style="gap: 12px">
        <b>Before it goes live</b>
        <span class="small okmsg"><svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>All checks pass</span>
        <span class="small okmsg"><svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>512 past Motor claims still open correctly with v5</span>
        <span class="small okmsg"><svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Tried on phone and desktop by Daniel O.</span>
        <span class="small">38 customers have Motor drafts open. They finish on v4; new starts get v5.</span>
        <div class="field"><label class="label" for="pn">Note for the change log</label><input class="input" id="pn" value="Dashcam upload; fixed service date blocking submit"></div>
        <div class="row" style="gap: 8px"><button class="btn btn-primary" type="button">Publish now</button><button class="btn btn-secondary" type="button">Schedule…</button><button class="btn btn-ghost" type="button">Ask Bisi to approve</button></div>
        <span class="xs muted">KYC, CDD and NFIU forms need a second person (compliance) to approve before publishing.</span>
      </div>
    </section>
    <aside style="grid-column: span 5; display: flex; flex-direction: column; gap: 16px">
      <h2>Versions</h2>
      <div class="card" style="padding: 6px">
        ${[['v4', 'Live', 'b-ok', '31 Mar · Daniel O.', 'Fixed hidden date bug'], ['v3', '', '', '12 Feb · Daniel O.', 'Added recovery questions'], ['v2', '', '', '9 Jan · Bisi A.', 'Reworded declaration'], ['v1', '', '', '2 Jan · migration', 'Moved from code; matched old form']].map(([v, s, b, w, n]) => `<div class="row" style="gap: 12px; padding: 12px 14px; border-bottom: 1px solid #eee6e4"><b class="mono">${v}</b><span class="grow small">${n}<br><span class="xs muted">${w}</span></span>${s ? `<span class="badge ${b}">${s}</span>` : '<button class="link-btn" type="button">Restore</button>'}</div>`).join('')}
      </div>
      <span class="xs muted">Each submission records the version it was filled on, so a record always shows the questions that customer actually saw. Restoring makes a new version; nothing is overwritten.</span>
    </aside>
  </div>`);

/* ---------- Emails ---------- */
const email = (subject, pre, body, cta, foot = '') => `<div class="card" style="overflow: hidden">
        <div style="padding: 12px 16px; background: #f3eeec; border-bottom: 1px solid #eee6e4" class="col"><span class="small"><b>${subject}</b></span><span class="xs muted">From: NEM Insurance &lt;claims@nem-insurance.com&gt; · preview: ${pre}</span></div>
        <div style="padding: 24px 28px; display: flex; flex-direction: column; gap: 14px; font-size: 14px; line-height: 1.55">
          <div class="logo"><img src="/_blob/af4deaf0ad5649b03eab641cdd380adc" alt="">NEM Insurance</div>
          ${body}
          ${cta ? `<a class="btn btn-primary" href="#" style="align-self: flex-start">${cta}</a>` : ''}
          <span class="xs muted" style="border-top: 1px solid #eee6e4; padding-top: 12px">${foot || 'Reply to this email to reach your claims officer. NEM Insurance Plc · 199 Ikorodu Road, Obanikoro, Lagos · +234 811 793 5563. Regulated by NAICOM.'}</span>
        </div></div>`;
plainPage('Emails', 'Email templates', 1440, 2000, `
    <div class="col" style="gap: 8px"><span class="eyebrow">Emails</span><h1>Every email the platform sends</h1><p class="muted" style="max-width: 900px">Plain, single-column, one button. Subjects start with the reference and stay under 50 characters. Dates are written out with WAT. Every email has a plain-text version and a real reply address. Today's emails are raw HTML strings in the backend and some include full NIN and bank details.</p></div>
    <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px">
      ${email('MOT-004812: we\'ve got your claim', 'What happens next and how to track it',
        '<b style="font-size: 18px">We\'ve got your Motor claim, Adaeze</b><span>Reference <b class="mono">NEM-MOT-2026-004812</b> · received Saturday 14 March 2026, 10:49 WAT.</span><span><b>What happens next</b><br>1. A claims officer reviews it within 2 working days.<br>2. They may ask for documents; we\'ll email you.<br>3. Decision usually within 10 working days of complete documents.</span><span class="small muted">A PDF copy of your answers is attached. Your NIN and bank details are not included in this email.</span>', 'Track your claim')}
      ${email('MOT-004812: we need a repair estimate', 'Your claim is paused until we get it',
        '<b style="font-size: 18px">One thing needed to continue</b><span>Chinedu, your claims officer, asked for:</span><div style="background: #faf7f5; border-left: 3px solid #9e3234; padding: 10px 14px">A written estimate from a garage, including parts and labour.</div><span>Upload it from your phone in a minute. We\'ll remind you on Saturday 21 March if it hasn\'t arrived.</span>', 'Upload the estimate')}
      ${email('MOT-004812: approved, ₦1,240,000', 'Payment within 5 working days',
        '<b style="font-size: 18px">Your claim is approved</b><span>We\'ll pay <b>₦1,240,000</b> to GTBank ••6789 by <b>Thursday 9 April 2026</b>.</span><span class="small muted">Approved by Bisi Adebayo, claims lead. The policy excess of ₦50,000 has been deducted. Your decision letter is attached.</span><span class="small">Not happy with this? Reply to this email or <a href="#">raise a complaint</a>. You can also contact NAICOM.</span>', 'View decision')}
      ${email('New ticket T-0198: Form won\'t submit', 'Kemi Bankole · Burglary claim',
        '<b style="font-size: 18px">New support ticket</b><span><b>T-0198</b> · A form isn\'t working · from Kemi Bankole (customer)</span><div style="background: #faf7f5; border-left: 3px solid #e0a800; padding: 10px 14px">"The Submit button does nothing. I have tried three times."</div><span class="small muted">Page: /claims/burglary step 3 · Chrome on Android · reply target: Thursday 2 April, 10:00 WAT.</span>', 'Open ticket', 'Sent to all super admins because "New support tickets" is on in Settings. Staff alert, not shown to customers.')}
      ${email('Please confirm your NIN for policy …00218', 'NAICOM requires a verified NIN · about 1 minute',
        '<b style="font-size: 18px">Hello Mr Bello,</b><span>NAICOM requires us to hold a verified National Identification Number for your policy <b>P/04/2023/FIR/00218</b>. It takes about a minute.</span><span class="small muted">This link is personal to you and stops working after 14 days or once used. We will never ask for your password, PIN or card details. Unsure? Call +234 811 793 5563 and quote IDL-0412.</span>', 'Confirm my NIN')}
      ${email('Your NEM sign-in code: 482 913', 'Expires in 10 minutes',
        '<b style="font-size: 18px">Your code is <span class="mono">482 913</span></b><span>Use it to sign in or to track claim MOT-004812. It expires at 10:59 WAT.</span><span class="small muted">If you didn\'t ask for this, you can ignore it; nobody can sign in without the code.</span>', '', 'NEM Insurance Plc · this is an automated security message.')}
    </div>
    <section class="card card-pad col" style="gap: 12px">
      <h3>All templates</h3>
      ${table(['Template', 'To', 'When'], [
        ['Claim received', 'Customer (+ broker)', 'On submit, with PDF'],
        ['Information requested · reminder', 'Customer', 'Staff request; reminder after 5 days'],
        ['Status changed · decision', 'Customer (+ broker)', 'On each stage; decision with letter'],
        ['Draft about to expire', 'Customer', '3 days before a 30-day draft expires'],
        ['Ticket received · reply · solved', 'Customer', 'Ticket events'],
        ['New ticket alert', 'Super admins + assignee', 'Every new ticket; complaints also to complaints inbox'],
        ['Identity link · reminder', 'Policyholder on list', 'Compliance sends; reminder after 5 days'],
        ['Sign-in code · password reset', 'Anyone', 'On request'],
        ['Staff: assigned to you · daily summary', 'Staff', 'Assignment; 08:00 WAT'],
      ])}
    </section>`);

/* ---------- PdfDocs ---------- */
const a4 = inner => `<div style="width: 560px; min-height: 792px; background: #fff; box-shadow: 0 2px 12px rgba(0,0,0,.12); padding: 40px 44px; box-sizing: border-box; display: flex; flex-direction: column; gap: 14px; font-size: 11px; line-height: 1.5">${inner}</div>`;
const kv = rows => `<div style="display: grid; grid-template-columns: 170px 1fr; gap: 4px 14px">${rows.map(([k, v]) => `<span style="color: #6b5a5b">${k}</span><span>${v}</span>`).join('')}</div>`;
plainPage('PdfDocs', 'PDF documents', 1440, 1450, `
    <div class="col" style="gap: 8px"><span class="eyebrow">PDFs</span><h1>Customer copy and staff record</h1><p class="muted" style="max-width: 900px">Both are generated from the form schema, so every field appears in form order with the same question text the customer saw. Today's PDFs skip fields the viewer doesn't know about and print booleans as "true".</p></div>
    <div class="row" style="gap: 40px; align-items: flex-start; justify-content: center; background: #e9e3e1; padding: 40px; border-radius: 20px">
      ${a4(`<div class="row between"><div class="logo"><img src="/_blob/af4deaf0ad5649b03eab641cdd380adc" alt="">NEM Insurance</div><span style="color: #6b5a5b">Customer copy</span></div>
        <div style="border-bottom: 2px solid #9e3234; padding-bottom: 10px"><b style="font-size: 16px">Motor claim</b><br>NEM-MOT-2026-004812 · received Sat 14 Mar 2026, 10:49 WAT · form v4</div>
        <b style="font-size: 12px; color: #9e3234">1 · Policy &amp; you</b>
        ${kv([['Policy number', 'P/01/2025/MOT/11873'], ['Name of insured', 'Adaeze Okafor'], ['Email', 'adaeze.okafor@gmail.com'], ['NIN', '•••••••8901 (verified)'], ['Vehicle used for hire?', 'No']])}
        <b style="font-size: 12px; color: #9e3234">2 · The accident</b>
        ${kv([['When', 'Fri 13 Mar 2026, 18:20'], ['Where', 'Admiralty Way, Lekki Phase 1, Lagos'], ['Anyone injured?', 'No'], ['Reported to police?', 'Yes · Maroko Division']])}
        <b style="font-size: 12px; color: #9e3234">5 · Documents</b>
        ${kv([['Police report', 'police_report.pdf'], ['Photos', '3 files']])}
        <b style="font-size: 12px; color: #9e3234">6 · Declaration</b>
        <span>I declare the information above is true and complete. Signed: Adaeze Okafor · 14 Mar 2026 10:49 WAT · IP recorded</span>
        <div class="grow"></div><div class="row between" style="color: #6b5a5b; border-top: 1px solid #eee6e4; padding-top: 8px"><span>NEM Insurance Plc · RC 6971 · Regulated by NAICOM</span><span>Page 1 of 2</span></div>`)}
      ${a4(`<div class="row between"><div class="logo"><img src="/_blob/af4deaf0ad5649b03eab641cdd380adc" alt="">NEM Insurance</div><span style="color: #b42318; font-weight: 600">STAFF · CONFIDENTIAL</span></div>
        <div style="border-bottom: 2px solid #9e3234; padding-bottom: 10px"><b style="font-size: 16px">Motor claim · full record</b><br>NEM-MOT-2026-004812 · status: Approved · exported by Chinedu A. 9 Apr 2026 14:02 WAT</div>
        <b style="font-size: 12px; color: #9e3234">Decision</b>
        ${kv([['Outcome', 'Approved ₦1,240,000'], ['Decided by', 'Bisi Adebayo, claims lead · 2 Apr 2026'], ['Reason', 'Police report and estimate consistent; third party at fault']])}
        <b style="font-size: 12px; color: #9e3234">Identity checks</b>
        ${kv([['NIN', '•••••••8901 · VerifyData · matched name + DOB · 14 Mar 10:49']])}
        <b style="font-size: 12px; color: #9e3234">Answers (all 64 fields)</b>
        ${kv([['Policy number', 'P/01/2025/MOT/11873'], ['Witness', 'Not answered (optional)'], ['Fax number', '(removed in v5; answered on v4: none)']])}
        <b style="font-size: 12px; color: #9e3234">History</b>
        ${kv([['14 Mar 10:49', 'Submitted by customer'], ['16 Mar 09:02', 'Assigned to Chinedu A.'], ['16 Mar 09:15', 'Estimate requested'], ['1 Apr 08:52', 'Estimate uploaded'], ['2 Apr 11:30', 'Approved by Bisi A.']])}
        <div class="grow"></div><div class="row between" style="color: #6b5a5b; border-top: 1px solid #eee6e4; padding-top: 8px"><span>Watermarked with exporter's name · export logged</span><span>Page 1 of 3</span></div>`)}
    </div>`);

/* ---------- FutureAI ---------- */
const approval = what => `<div class="alert alert-warn">${I.lock}<div class="col small" style="gap: 4px"><b>Design only. Needs your approval before anything is built.</b><span>${what}</span></div></div>`;
plainPage('FutureAI', 'AI assistance for claims staff', 1440, 1450, `
    <div class="col" style="gap: 8px"><span class="eyebrow">Needs your approval</span><h1>AI helps claims staff read faster. People decide.</h1></div>
    ${approval('Uses a paid AI service, sends claim documents outside NEM (cross-border transfer under NDPA), and needs a data protection impact assessment. NAICOM\'s 2025 Insurtech Guidelines forbid rejecting claims by AI alone. Fraud flags were reserved by you, so they are shown greyed out.')}
    <div style="display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 24px">
      <section style="grid-column: span 7; display: flex; flex-direction: column; gap: 16px">
        <div class="card card-pad col" style="gap: 12px">
          <div class="row between"><h3>Your view first</h3><span class="badge b-neutral">Step 1</span></div>
          <span class="small muted">Before the assistant opens, Bisi records a first view. Studies found reviewers accept wrong AI advice more when they see it first.</span>
          <div class="seg"><label class="on">Likely approve</label><label>Need more</label><label>Likely decline</label></div>
        </div>
        <div class="card card-pad col" style="gap: 12px">
          <div class="row between"><h3>What the documents say</h3><span class="badge b-info">Assistant · step 2</span></div>
          ${table(['Fact', 'Value', 'Found in', 'Confidence'], [
            ['Accident date', '13 Mar 2026', '<a href="#">police_report.pdf p1</a>', '<span class="badge b-ok plain">High</span>'],
            ['Repair total', '₦1,290,000', '<a href="#">estimate.pdf p2</a>', '<span class="badge b-ok plain">High</span>'],
            ['Other vehicle', 'LSR 118 XA (bus)', '<a href="#">police_report.pdf p1</a>', '<span class="badge b-warn plain">Medium</span>'],
          ])}
          <div class="alert alert-warn"><span class="small"><b>Doesn't line up:</b> form says 18:20; police report says 19:05. <a href="#">See both</a></span></div>
          <div class="alert alert-info"><span class="small"><b>Missing:</b> driver's licence (required for claims over ₦1m under the Motor guide).</span></div>
          <span class="xs muted">Facts with links, not a recommendation. No "approve" or "decline" suggestion is ever shown.</span>
        </div>
      </section>
      <aside style="grid-column: span 5; display: flex; flex-direction: column; gap: 16px">
        <div class="card card-pad col" style="gap: 10px; opacity: .55"><div class="row between"><b>Fraud signals</b><span class="badge b-neutral">Reserved</span></div><span class="small">Rules you can read (same photo used before, photo dated after the loss, claim within 30 days of cover). Low weight goes to the officer, high weight to investigation; outcomes are recorded to measure each rule.</span></div>
        <div class="card card-pad col" style="gap: 10px"><b>Safeguards built in</b><span class="small">• Decision always has a named person and a reason<br>• 1 in 20 assisted claims re-checked in full<br>• How often staff disagree with the assistant is tracked<br>• Customer is told AI helped read their documents, and can ask for a person<br>• Every AI output is logged with its inputs</span></div>
        <div class="card card-pad col" style="gap: 10px"><b>What I'd need from you</b><span class="small">Choice of vendor and its data terms; DPIA sign-off; budget (roughly ₦20–60 per claim at current API prices, to be confirmed); a pilot product (suggest Smart Gadget: small amounts, many photos).</span></div>
      </aside>
    </div>`);

/* ---------- FutureIntake ---------- */
plainPage('FutureIntake', 'Proposal intake', 1440, 1150, `
    <div class="col" style="gap: 8px"><span class="eyebrow">Needs your approval</span><h1>Buy or renew cover online: proposal intake</h1></div>
    ${approval('You reserved proposal intake. It reuses the Form CMS and identity checks, so it is mostly configuration, but it changes underwriting work and pricing exposure. Nigerian rules prohibit misleading sales and dark patterns for insurtechs.')}
    <div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px">
      <div class="card card-pad col" style="gap: 12px"><span class="badge b-brand plain" style="align-self: flex-start">1 · Customer</span><h3>Tell us what to cover</h3><span class="small muted">Same form engine as claims: guest-first, drafts, NIN/CAC check, documents. Built in the CMS from the existing proposal PDFs (Import).</span><div class="field"><label class="label" for="fi1">What do you want to insure?</label><select class="select" id="fi1"><option>Shop or office (Fire &amp; Burglary)</option></select></div><div class="field"><label class="label" for="fi2">Estimated value of contents</label><div class="affix"><span>₦</span><input class="input" id="fi2" value="12,500,000"></div></div></div>
      <div class="card card-pad col" style="gap: 12px"><span class="badge b-brand plain" style="align-self: flex-start">2 · Underwriter</span><h3>Underwriting queue</h3><span class="small muted">Same queue and record view as claims, with stages Received → Assessing → Quote sent → Accepted / Declined.</span>${table(['Ref', 'Risk', 'Stage'], [['PRO-0031', 'Fire · Ikeja shop', '<span class="badge b-info">Assessing</span>'], ['PRO-0030', 'Motor · fleet of 6', '<span class="badge b-warn">Survey</span>']])}</div>
      <div class="card card-pad col" style="gap: 12px"><span class="badge b-brand plain" style="align-self: flex-start">3 · Customer</span><h3>Your quote</h3><span class="small muted">Price set by a person, with what is and isn't covered in plain words. Accept, ask a question, or decline; no countdown timers or pre-ticked add-ons.</span><div class="card card-pad-sm col" style="gap: 6px; background: #faf7f5"><b>₦187,500 a year</b><span class="xs muted">Fire &amp; Special Perils + Burglary · excess ₦25,000</span></div><button class="btn btn-primary" type="button" style="align-self: flex-start">Accept quote</button></div>
    </div>
    <div class="note"><b>Not included:</b> automatic pricing or scoring of individuals. If ever proposed it would need its own approval and fairness review.</div>`);

/* ---------- Motion (interactive) ---------- */
fs.writeFileSync(path.join(out, 'Motion.dc.html'), head('Motion') + `<div style="width: 100%; background: #faf7f5; font-family: Inter, system-ui, sans-serif; color: #1d1516; padding: 48px 56px; box-sizing: border-box">
  <style>
    .m-reveal{display:grid;transition:grid-template-rows 220ms cubic-bezier(.2,.8,.2,1),opacity 180ms ease}
    .m-reveal>div{overflow:hidden}
    .m-step{transition:transform 260ms cubic-bezier(.2,.8,.2,1),opacity 200ms ease}
    .m-toast{transition:transform 240ms cubic-bezier(.2,.8,.2,1),opacity 200ms ease}
    .m-save{transition:opacity 160ms ease}
    @media (prefers-reduced-motion: reduce){.m-reveal,.m-step,.m-toast,.m-save{transition:none}}
  </style>
  <div style="max-width: 1320px; margin: 0 auto; display: flex; flex-direction: column; gap: 28px">
    <div class="col" style="gap: 8px"><span class="eyebrow">Motion</span><h1>Small, quick, and only to explain a change</h1><p class="muted">Click the controls to play each one. All motion is 160–260 ms, eases out, and is switched off for people who turn on "reduce motion".</p></div>
    <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px">
      <div class="card card-pad col" style="gap: 14px">
        <div class="row between"><b>1 · Follow-up question appears</b><span class="xs muted">220 ms · height + fade</span></div>
        <fieldset class="field" style="border: 0; padding: 0; margin: 0"><legend class="label" style="margin-bottom: 8px">Was anyone injured?</legend>
          <div class="seg"><label class="{{ yesCls }}" onClick="{{ setYes }}">Yes</label><label class="{{ noCls }}" onClick="{{ setNo }}">No</label></div></fieldset>
        <div class="m-reveal" style="{{ revealStyle }}"><div><div class="panel-tint col" style="gap: 8px"><label class="label" for="mo1">Describe the injuries</label><textarea class="textarea" id="mo1" style="min-height: 60px"></textarea></div></div></div>
        <span class="xs muted">Focus stays on the answer; screen readers hear "1 new question".</span>
      </div>
      <div class="card card-pad col" style="gap: 14px; overflow: hidden">
        <div class="row between"><b>2 · Next step</b><span class="xs muted">260 ms · slide 24 px + fade</span></div>
        <div class="m-step col" style="{{ stepStyle }}"><span class="eyebrow">Step {{ stepNum }} of 5</span><h3>{{ stepTitle }}</h3><div class="skeleton" style="height: 40px"></div><div class="skeleton" style="height: 40px; width: 70%"></div></div>
        <div class="row" style="gap: 8px"><button class="btn btn-secondary btn-sm" type="button" onClick="{{ prevStep }}">Back</button><button class="btn btn-primary btn-sm" type="button" onClick="{{ nextStep }}">Continue</button></div>
      </div>
      <div class="card card-pad col" style="gap: 14px">
        <div class="row between"><b>3 · Saved</b><span class="xs muted">160 ms fade · no movement</span></div>
        <div class="field"><label class="label" for="mo2">Where did it happen?</label><input class="input" id="mo2" placeholder="Type, then click Save"></div>
        <div class="row" style="gap: 12px"><button class="btn btn-secondary btn-sm" type="button" onClick="{{ save }}">Save</button><span class="savechip m-save" style="{{ saveStyle }}"><svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Saved just now</span></div>
      </div>
      <div class="card card-pad col" style="gap: 14px; overflow: hidden; min-height: 200px">
        <div class="row between"><b>4 · Confirmation with undo</b><span class="xs muted">240 ms · rises 16 px</span></div>
        <button class="btn btn-secondary btn-sm" type="button" style="align-self: flex-start" onClick="{{ showToast }}">Approve claim</button>
        <div class="m-toast toast" role="status" style="{{ toastStyle }}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true" style="color: #7fd1a6"><path d="M20 6 9 17l-5-5"/></svg>Approved. Customer emailed.<button class="link-btn" type="button" style="color: #ffd23f" onClick="{{ hideToast }}">Undo</button></div>
        <span class="xs muted">Stays 8 seconds (long enough to undo), pauses on hover or focus.</span>
      </div>
    </div>
    <div class="note"><b>Not used:</b> page-load animations, parallax, bouncing, spinners longer than 1 s without text. Loading uses skeletons; long waits say what is happening ("Checking your NIN with NIMC… usually 2 seconds").</div>
  </div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":1440,"height":1000}}'>
class Component extends DCLogic {
  constructor(props) { super(props); this.state = { injured: false, step: 2, saved: false, toast: false }; }
  renderVals() {
    const s = this.state;
    const titles = ['Policy & you', 'The accident', 'Your vehicle', 'Documents', 'Review'];
    return {
      yesCls: s.injured ? 'on' : '', noCls: s.injured ? '' : 'on',
      setYes: () => this.setState({ injured: true }), setNo: () => this.setState({ injured: false }),
      revealStyle: s.injured ? 'grid-template-rows: 1fr; opacity: 1' : 'grid-template-rows: 0fr; opacity: 0',
      stepNum: s.step, stepTitle: titles[s.step - 1],
      stepStyle: s.anim ? 'transform: translateX(24px); opacity: 0; gap: 10px' : 'transform: none; opacity: 1; gap: 10px',
      nextStep: () => this.go(Math.min(5, s.step + 1)), prevStep: () => this.go(Math.max(1, s.step - 1)),
      saveStyle: s.saved ? 'opacity: 1' : 'opacity: 0',
      save: () => { this.setState({ saved: true }); clearTimeout(this.st); this.st = setTimeout(() => this.setState({ saved: false }), 2500); },
      toastStyle: s.toast ? 'transform: none; opacity: 1' : 'transform: translateY(16px); opacity: 0',
      showToast: () => { this.setState({ toast: true }); clearTimeout(this.tt); this.tt = setTimeout(() => this.setState({ toast: false }), 8000); },
      hideToast: () => this.setState({ toast: false }),
    };
  }
  go(n) { this.setState({ anim: true }); setTimeout(() => this.setState({ step: n, anim: false }), 120); }
  componentWillUnmount() { clearTimeout(this.st); clearTimeout(this.tt); }
}
</script>
</body>
</html>
`);
console.log('ok');
