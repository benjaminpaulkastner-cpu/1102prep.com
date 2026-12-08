/* 1102prep.com error reports. Clicking any "Report an error" or "Report a problem" link (a[data-report]) drafts an
   email to us, with room to say what is wrong and the question or flashcard filled in.
   On a computer the draft opens in Gmail in a new tab; on a phone or tablet it opens in the mail app.
   Each page says what the report is about with window.reportAbout(link's data) -> { what, lines }. If this file
   doesn't load, the links are still ordinary email links. */
(() => {
'use strict';
const TO = 'feedback' + '@' + '1102prep.com';
const touch = () => matchMedia('(hover: none) and (pointer: coarse)').matches;

function draft(data) {
  let about = null;
  try { about = window.reportAbout && window.reportAbout(data); } catch (e) { /* send a general report instead */ }
  const body = ['WHAT IS WRONG? (type here)', '', '', '', 'SOURCE, IF YOU HAVE ONE:', '', ''];
  if (about) body.push('--- What this report is about ---', ...about.lines);
  else body.push('Page: ' + location.origin + location.pathname);
  return { subject: about ? `1102prep error report: ${about.what}` : '1102prep error report', body: body.join('\r\n') };
}
document.addEventListener('click', e => {
  const link = e.target.closest && e.target.closest('a[data-report]');
  if (!link) return;
  e.preventDefault();
  const d = draft(link.dataset), su = encodeURIComponent(d.subject), body = encodeURIComponent(d.body);
  if (touch()) location.href = `mailto:${TO}?subject=${su}&body=${body}`;
  else window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(TO)}&su=${su}&body=${body}`, '_blank', 'noopener');
});
})();
