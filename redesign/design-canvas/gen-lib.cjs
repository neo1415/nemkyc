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


module.exports={fs,path,out,side,topbar,head,tail,shellPage,plainPage,I,h1,table,esc};
