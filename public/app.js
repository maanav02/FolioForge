'use strict';

const STORAGE_KEY = 'folioforge-student-portfolio-v1';
const STEPS = ['profile', 'skills', 'projects', 'experience', 'style'];
const THEMES = { midnight: 'Midnight', paper: 'Paper', temper: 'Temper' };
const TONES = ['simple', 'confident', 'formal'];
const FIELDS = {
  fullName: 80, headline: 100, course: 100, institution: 120, location: 80, email: 120, aboutNotes: 1200,
  github: 220, linkedin: 220, leetcode: 220, kaggle: 220, behance: 220, resume: 220,
  skillsLanguages: 300, skills: 500, skillsSoft: 300, education: 140, graduationYear: 10, coursework: 300
};
const LINKS = [['github', 'GitHub'], ['linkedin', 'LinkedIn'], ['leetcode', 'LeetCode'], ['kaggle', 'Kaggle'], ['behance', 'Behance'], ['resume', 'Résumé']];
const SKILL_GROUPS = [['skillsLanguages', 'Languages'], ['skills', 'Tools and technologies'], ['skillsSoft', 'Soft skills']];
// Each field is [key, label, input type, maximum length, placeholder].
const LISTS = {
  projects: { noun: 'Project', min: 1, max: 4, image: true, empty: '', fields: [
    ['title', 'Project title', 'text', 100, 'e.g. Student Management System'],
    ['problem', 'What problem does it solve?', 'textarea', 500, 'Describe the project in your own words.'],
    ['technologies', 'Tools / technologies used', 'text', 180, 'e.g. HTML, CSS, JavaScript'],
    ['outcome', 'Outcome or what you learned (optional)', 'text', 300, 'e.g. Practised form handling'],
    ['link', 'Project link (optional)', 'url', 220, 'https://github.com/username/project']] },
  experience: { noun: 'Experience', min: 0, max: 5, empty: 'Nothing added yet. This section is optional.', fields: [
    ['role', 'Role', 'text', 100, 'e.g. Web development intern'],
    ['organisation', 'Organisation', 'text', 120, 'e.g. Coding club'],
    ['period', 'When', 'text', 60, 'e.g. June to August 2026'],
    ['description', 'What you did', 'textarea', 500, 'Your tasks and what you learned.']] },
  certificates: { noun: 'Certificate', min: 0, max: 6, empty: 'Nothing added yet. This section is optional.', fields: [
    ['name', 'Certificate or award', 'text', 120, 'e.g. Python basics course'],
    ['issuer', 'Issued by', 'text', 120, 'e.g. Course provider'],
    ['year', 'Year', 'text', 20, 'e.g. 2026'],
    ['link', 'Proof link (optional)', 'url', 220, 'https://…']] }
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let state;
let aiContent = null;
let activeStep = 'profile';
let busy = false;
let draftVersion = 0;
let shownScore = 0;
let lastScore = null;
let saveTimer, toastTimer, scoreFrame;

/* ---------- Data ---------- */
function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function safeWebUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value.includes('://') ? value : `https://${value}`);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}
function safeImage(value) {
  return typeof value === 'string' && value.length < 900000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value) ? value : '';
}
function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }
function initials(name) {
  return String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0].toUpperCase()).join('') || 'YN';
}
function str(value, max) { return typeof value === 'string' ? value.slice(0, max) : ''; }
function newId() { return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`; }
function blankItem(list) {
  const item = { id: newId() };
  LISTS[list].fields.forEach(([key]) => item[key] = '');
  if (LISTS[list].image) item.image = '';
  return item;
}
function hasContent(list, item) { return LISTS[list].fields.some(([key]) => item[key].trim()) || Boolean(item.image); }

// Accepts saved drafts and data files, including those from the first version.
function normalise(raw) {
  const data = raw?.data || raw?.profile || {};
  const next = { photo: safeImage(data.photo), theme: Object.hasOwn(THEMES, data.theme) ? data.theme : 'midnight', tone: TONES.includes(data.tone) ? data.tone : 'confident' };
  Object.entries(FIELDS).forEach(([key, max]) => next[key] = str(data[key], max));
  const ids = new Set();
  Object.entries(LISTS).forEach(([list, config]) => {
    next[list] = (Array.isArray(data[list]) ? data[list] : []).slice(0, config.max).map(source => {
      const item = blankItem(list);
      if (typeof source?.id === 'string' && /^p[\w-]{1,39}$/.test(source.id) && !ids.has(source.id)) item.id = source.id;
      ids.add(item.id);
      config.fields.forEach(([key, , , max]) => item[key] = str(source?.[key], max));
      if (config.image) item.image = safeImage(source?.image);
      return item;
    });
    while (next[list].length < config.min) next[list].push(blankItem(list));
  });
  const savedAi = raw?.aiContent || raw?.aiSuggestions;
  let ai = null;
  if (savedAi && typeof savedAi === 'object') {
    ai = { headline: str(savedAi.headline, 120), about: str(savedAi.about, 1200), use: { headline: savedAi.use?.headline !== false, about: savedAi.use?.about !== false }, projects: {} };
    const filled = next.projects.filter(item => hasContent('projects', item));
    next.projects.forEach(item => {
      // The first version stored suggestions by position; newer drafts store them by project id.
      const source = Array.isArray(savedAi.projects) ? savedAi.projects[filled.indexOf(item)]
        : savedAi.projects && Object.hasOwn(savedAi.projects, item.id) ? savedAi.projects[item.id] : null;
      if (source) ai.projects[item.id] = { description: str(source.description, 900), impact: str(source.impact, 300), use: source.use !== false };
    });
  }
  return { state: next, ai };
}
function collect() {
  const data = { photo: state.photo, theme: state.theme, tone: state.tone };
  Object.keys(FIELDS).forEach(key => data[key] = state[key].trim());
  Object.entries(LISTS).forEach(([list, config]) => {
    data[list] = state[list].filter(item => hasContent(list, item)).map(item => {
      const clean = { ...item };
      config.fields.forEach(([key]) => clean[key] = item[key].trim());
      return clean;
    });
  });
  data.skillGroups = SKILL_GROUPS.map(([key, label]) => ({ label, items: data[key].split(',').map(skill => skill.trim()).filter(Boolean).slice(0, 30) })).filter(group => group.items.length);
  return data;
}
function finalText(data) {
  const pick = (key, own) => (aiContent?.use[key] && aiContent[key].trim()) || own;
  return {
    headline: pick('headline', data.headline),
    about: pick('about', data.aboutNotes),
    projects: data.projects.map(project => {
      const ai = aiContent?.projects[project.id];
      const use = ai?.use;
      return { ...project, description: (use && ai.description.trim()) || project.problem, impact: (use && ai.impact.trim()) || project.outcome };
    })
  };
}
function saveDraft() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushDraft, 250);
}
function flushDraft() {
  clearTimeout(saveTimer);
  let saved = true;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 2, data: state, aiContent })); }
  catch { saved = false; }
  const label = $('#saveLabel');
  if (!saved && !label.classList.contains('failed')) showToast('This draft could not be saved. Back up a data file from the Draft menu.');
  label.classList.toggle('failed', !saved);
  $('#saveText').textContent = saved ? 'Draft saves on this device' : 'Draft not saved';
}

/* ---------- Portfolio design, shared by the preview and the download ---------- */
const PORTFOLIO_CSS = `
.pf{--bg:#0e1524;--ink:#eef2fb;--muted:#aab7cc;--line:#29364c;--accent:#b49aff;--card:#151f31;container-type:inline-size;min-height:100%;background:var(--bg);color:var(--ink);font:15px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
.pf.theme-paper{--bg:#f7f8fc;--ink:#172236;--muted:#54627a;--line:#dde2ec;--accent:#4b52a8;--card:#fff}
.pf.theme-temper{--bg:#fff;--ink:#1b2430;--muted:#516070;--line:#dde3ea;--accent:#6b3fa0;--card:#f3f5f8}
.pf *{box-sizing:border-box}.pf h1,.pf h2,.pf h3,.pf p,.pf ul{margin:0;padding:0}.pf a{color:var(--accent)}
.pf-wrap{max-width:880px;margin:0 auto;padding:0 28px}
.pf-hero{text-align:center;padding:52px 24px 36px;border-bottom:1px solid var(--line)}
.theme-temper .pf-hero{background:linear-gradient(120deg,#f6dc8a,#e79a45 30%,#8a4b8c 68%,#2457c5);color:#fff;border:0}
.pf-avatar{width:104px;height:104px;margin:0 auto 18px;display:grid;place-items:center;overflow:hidden;border-radius:50%;background:linear-gradient(140deg,#b49aff,#79b8ff);color:#11182a;font-weight:800;font-size:32px;border:4px solid var(--card)}
.pf-avatar img{width:100%;height:100%;object-fit:cover}
.pf .pf-hero h1{font-size:clamp(30px,8cqi,54px);line-height:1.1;letter-spacing:-.02em;color:inherit}
.theme-temper .pf-hero h1,.theme-temper .pf-headline,.theme-temper .pf-meta{text-shadow:0 1px 8px rgba(30,15,50,.55)}
.pf-headline{margin-top:10px!important;font-size:17px;color:var(--accent)}.pf-meta{font-size:13px;color:var(--muted)}
.theme-temper .pf-headline,.theme-temper .pf-meta{color:#fff}
.pf-links{display:flex;justify-content:center;flex-wrap:wrap;gap:8px;margin-top:18px}
.pf .pf-links a{padding:6px 13px;border:1px solid var(--line);border-radius:20px;background:var(--card);color:var(--accent);font-size:13px;font-weight:600;text-decoration:none;transition:transform .2s}
.pf .pf-links a:hover{transform:translateY(-3px)}
.pf-section{padding:30px 0;border-bottom:1px solid var(--line)}
.pf .pf-section>h2{margin-bottom:14px;font-size:20px;color:var(--accent)}
.pf-text{color:var(--muted);white-space:pre-wrap}
.pf-group{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:10px}
.pf-group b{flex:0 0 100%;font-size:13px}
.pf-chip{padding:5px 12px;border:1px solid var(--line);border-radius:7px;background:var(--card);font-size:13px;transition:transform .2s,border-color .2s}
.pf-chip:hover{transform:translateY(-2px);border-color:var(--accent)}
.pf-projects{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.pf-card{overflow:hidden;border:1px solid var(--line);border-radius:14px;background:var(--card);transition:transform .25s,border-color .25s,box-shadow .25s}
.pf-card:only-child{grid-column:1/-1}
.pf-card:hover{transform:translateY(-4px);border-color:var(--accent);box-shadow:0 14px 30px rgba(0,0,0,.18)}
.pf-card img{display:block;width:100%;aspect-ratio:16/9;object-fit:cover}
.pf-card-body{padding:18px}.pf .pf-card h3{margin-bottom:6px;font-size:18px}
.pf-card small{display:block;margin-top:8px;color:var(--muted);font-size:13px}
.pf-card a{display:inline-block;margin-top:10px;font-size:14px;font-weight:600}
.pf-timeline{list-style:none;border-left:2px solid var(--line)}
.pf-timeline li{position:relative;padding:0 0 18px 20px}
.pf-timeline li:last-child{padding-bottom:0}
.pf-timeline li::before{content:"";position:absolute;left:-7px;top:8px;width:12px;height:12px;border-radius:50%;background:var(--accent)}
.pf .pf-timeline h3{font-size:16px}
.pf-footer{display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:22px 0;color:var(--muted);font-size:12px}
@container (max-width:560px){.pf-wrap{padding:0 18px}.pf-projects{grid-template-columns:minmax(0,1fr)}.pf-hero{padding:36px 16px 28px}}
@keyframes pf-rise{from{opacity:0;transform:translateY(28px)}}
.pf-animate .pf-hero>*{animation:pf-rise .7s both}
.pf-animate .pf-hero>:nth-child(2){animation-delay:.1s}.pf-animate .pf-hero>:nth-child(3){animation-delay:.18s}.pf-animate .pf-hero>:nth-child(4){animation-delay:.26s}.pf-animate .pf-hero>:nth-child(5){animation-delay:.34s}
.pf-animate.theme-temper .pf-hero{background-size:180% 180%;animation:pf-heat 9s ease-in-out infinite alternate}
@keyframes pf-heat{to{background-position:100% 100%}}
@supports (animation-timeline:view()){.pf-animate .pf-section{animation:pf-rise linear both;animation-timeline:view();animation-range:entry 0% entry 35%}}
@media(prefers-reduced-motion:reduce){.pf *,.pf{animation:none!important;transition:none!important}}
@media print{.pf,.pf *{animation:none!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}.pf-card,.pf-timeline li{break-inside:avoid}}
`;

function renderPortfolio(data, isPreview) {
  const text = finalText(data);
  const name = data.fullName || 'Your Name';
  const headline = text.headline || (isPreview ? 'Your headline will appear here' : data.course || 'Student portfolio');
  const meta = [data.course || data.education, data.institution, data.location].filter(Boolean).join(' · ');
  const external = 'target="_blank" rel="noopener noreferrer"';
  const links = LINKS.map(([key, label]) => safeWebUrl(data[key]) ? `<a href="${escapeHtml(safeWebUrl(data[key]))}" ${external}>${label}</a>` : '');
  if (validEmail(data.email)) links.push(`<a href="mailto:${escapeHtml(data.email)}">Email</a>`);
  const section = (title, body, placeholder) => body || (isPreview && placeholder)
    ? `<section class="pf-section"><h2>${title}</h2>${body || `<p class="pf-text">${placeholder}</p>`}</section>` : '';

  const about = text.about ? `<p class="pf-text">${escapeHtml(text.about)}</p>` : '';
  const skills = data.skillGroups.map(group => `<div class="pf-group">${data.skillGroups.length > 1 || group.label !== 'Tools and technologies' ? `<b>${group.label}</b>` : ''}${group.items.map(skill => `<span class="pf-chip">${escapeHtml(skill)}</span>`).join('')}</div>`).join('');
  const projects = text.projects.map((project, index) => {
    const link = safeWebUrl(project.link);
    const image = safeImage(project.image);
    const title = project.title || `Project ${index + 1}`;
    return `<article class="pf-card">${image ? `<img src="${image}" alt="Screenshot of ${escapeHtml(title)}">` : ''}<div class="pf-card-body"><h3>${escapeHtml(title)}</h3><p class="pf-text">${escapeHtml(project.description)}</p>${project.technologies ? `<small><b>Tools:</b> ${escapeHtml(project.technologies)}</small>` : ''}${project.impact ? `<small><b>Outcome:</b> ${escapeHtml(project.impact)}</small>` : ''}${link ? `<a href="${escapeHtml(link)}" ${external}>View project</a>` : ''}</div></article>`;
  }).join('');
  const timeline = items => items.length ? `<ul class="pf-timeline">${items.join('')}</ul>` : '';
  const experience = timeline(data.experience.map(item => `<li><h3>${escapeHtml([item.role, item.organisation].filter(Boolean).join(', '))}</h3>${item.period ? `<p class="pf-meta">${escapeHtml(item.period)}</p>` : ''}<p class="pf-text">${escapeHtml(item.description)}</p></li>`));
  const certificates = timeline(data.certificates.map(item => {
    const link = safeWebUrl(item.link);
    return `<li><h3>${escapeHtml(item.name || 'Certificate')}</h3><p class="pf-meta">${escapeHtml([item.issuer, item.year].filter(Boolean).join(' · '))}</p>${link ? `<a href="${escapeHtml(link)}" ${external}>View proof</a>` : ''}</li>`;
  }));
  const educationParts = [data.education || data.course, data.institution, data.graduationYear ? `Expected graduation: ${data.graduationYear}` : '', data.coursework].filter(Boolean);
  const education = educationParts.length ? `<p class="pf-text">${escapeHtml(educationParts.join('\n'))}</p>` : '';

  return `<div class="pf theme-${data.theme}${isPreview ? '' : ' pf-animate'}"><header class="pf-hero"><div class="pf-avatar">${safeImage(data.photo) ? `<img src="${data.photo}" alt="${escapeHtml(name)}">` : escapeHtml(initials(data.fullName))}</div><h1>${escapeHtml(name)}</h1><p class="pf-headline">${escapeHtml(headline)}</p><p class="pf-meta">${escapeHtml(meta || (isPreview ? 'Add your course and college.' : ''))}</p><div class="pf-links">${links.join('')}</div></header><main class="pf-wrap">${
    section('About', about, 'Add a few notes about yourself.')}${
    section('Skills', skills, 'Your skills will appear here.')}${
    section('Projects', projects && `<div class="pf-projects">${projects}</div>`, 'Your projects will appear here.')}${
    section('Experience', experience)}${section('Certificates and awards', certificates)}${
    section('Education', education, 'Your education will appear here.')
  }<footer class="pf-footer"><span>${escapeHtml(data.fullName || 'Student')}, portfolio</span><span>© ${new Date().getFullYear()}</span></footer></main></div>`;
}
function buildExportHtml(data) {
  const description = finalText(data).headline || `${data.fullName}, student portfolio`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="${escapeHtml(description)}"><meta property="og:title" content="${escapeHtml(data.fullName)} | Portfolio"><meta property="og:description" content="${escapeHtml(description)}"><title>${escapeHtml(data.fullName)} | Portfolio</title><style>html{scroll-behavior:smooth}body{margin:0}${PORTFOLIO_CSS}body>.pf{min-height:100vh}</style></head><body>${renderPortfolio(data, false)}</body></html>`;
}

/* ---------- Effects ---------- */
const canvas = $('#sparks');
const context = canvas.getContext('2d');
let sparks = [];
let sparkFrame = 0;
function burst(element, count = 60) {
  if (reducedMotion.matches || !element) return;
  const box = element.getBoundingClientRect();
  if (!box.width) return;
  if (!sparks.length) { canvas.width = innerWidth; canvas.height = innerHeight; }
  const x = box.left + box.width / 2;
  const y = Math.min(Math.max(box.top + box.height / 2, 70), innerHeight - 20);
  const colours = ['#ffe39a', '#f0c75e', '#e8862c', '#8a5cc7', '#4b82ee'];
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2, speed = 2 + Math.random() * 7;
    sparks.push({ x, y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 3, life: 1, colour: colours[i % colours.length] });
  }
  if (!sparkFrame) sparkFrame = requestAnimationFrame(drawSparks);
}
function drawSparks() {
  context.clearRect(0, 0, canvas.width, canvas.height);
  sparks = sparks.filter(spark => spark.life > 0);
  sparks.forEach(spark => {
    context.globalAlpha = Math.max(spark.life, 0);
    context.strokeStyle = spark.colour;
    context.lineWidth = 2.5;
    context.beginPath(); context.moveTo(spark.x, spark.y);
    spark.x += spark.dx; spark.y += spark.dy; spark.dy += .28; spark.dx *= .98; spark.life -= .022;
    context.lineTo(spark.x - spark.dx * .2, spark.y - spark.dy * .2); context.stroke();
  });
  if (sparks.length) sparkFrame = requestAnimationFrame(drawSparks);
  else { sparkFrame = 0; context.clearRect(0, 0, canvas.width, canvas.height); }
}
function replayClass(element, name) {
  element.classList.remove(name);
  void element.offsetWidth;
  element.classList.add(name);
}
function countTo(target) {
  cancelAnimationFrame(scoreFrame);
  const label = $('#forgeScore');
  if (reducedMotion.matches) { shownScore = target; label.textContent = `${target}% complete`; return; }
  const from = shownScore, started = performance.now();
  const tick = now => {
    const progress = Math.max(0, Math.min((now - started) / 500, 1));
    shownScore = Math.round(from + (target - from) * progress);
    label.textContent = `${shownScore}% complete`;
    if (progress < 1) scoreFrame = requestAnimationFrame(tick);
  };
  scoreFrame = requestAnimationFrame(tick);
}
function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), Math.max(2600, message.length * 65));
}

/* ---------- Interface ---------- */
function updateForge(data) {
  const projects = data.projects.length ? data.projects : [{}];
  const sections = {
    profile: [['your full name', data.fullName], ['a headline', data.headline], ['your course or role', data.course], ['your college', data.institution], ['a few notes about you', data.aboutNotes]],
    skills: [['your skills', data.skillGroups.length], ['your education', data.education]],
    projects: projects.flatMap(item => [['a project title', item.title], ['the problem your project solves', item.problem], ['the tools you used', item.technologies]])
  };
  let filled = 0, total = 0, missing = '';
  const setFill = (name, fill, label) => {
    const tab = $(`#tab-${name}`);
    const before = Number(tab.style.getPropertyValue('--fill'));
    tab.style.setProperty('--fill', fill);
    if (fill === 1 && before < 1 && lastScore !== null) replayClass(tab, 'just-done');
    $(`#meta-${name}`).textContent = label;
  };
  Object.entries(sections).forEach(([name, fields]) => {
    const done = fields.filter(([, value]) => value).length;
    filled += done; total += fields.length;
    if (!missing) missing = fields.find(([, value]) => !value)?.[0] || '';
    setFill(name, done / fields.length, `${done} of ${fields.length} filled`);
  });
  const extras = data.experience.length + data.certificates.length;
  setFill('experience', extras ? 1 : 0, extras ? `${extras} added` : 'Optional');
  setFill('style', 1, THEMES[data.theme]);
  const score = Math.floor(filled / total * 100);
  if (score !== lastScore) countTo(score);
  if (score === 100 && lastScore !== null && lastScore < 100) burst($('.temper-bar'), 110);
  lastScore = score;
  $('#forgeHint').textContent = missing ? `Add ${missing} next.` : 'Ready to download.';
}
function updatePreview() {
  const data = collect();
  $('#portfolioPreview').innerHTML = renderPortfolio(data, true);
  $('#copyAboutBtn').disabled = !finalText(data).about;
  $('#photoThumb').innerHTML = data.photo ? `<img src="${data.photo}" alt="">` : escapeHtml(initials(data.fullName));
  $('#removePhotoBtn').hidden = !data.photo;
  updateForge(data);
}
function changed() { updatePreview(); saveDraft(); }

function renderList(list, newItemId) {
  const config = LISTS[list];
  const items = state[list];
  const noun = config.noun.toLowerCase();
  $(`#list-${list}`).innerHTML = items.map((item, index) => {
    const fields = config.fields.map(([key, label, type, max, placeholder]) => {
      const attributes = `data-list="${list}" data-id="${item.id}" data-key="${key}" maxlength="${max}" placeholder="${escapeHtml(placeholder)}"`;
      const control = type === 'textarea' ? `<textarea rows="2" ${attributes}>${escapeHtml(item[key])}</textarea>` : `<input type="${type}" value="${escapeHtml(item[key])}" ${attributes}>`;
      return `<label class="field"><span>${label}</span>${control}</label>`;
    }).join('');
    const target = `data-list="${list}" data-id="${item.id}"`;
    const image = config.image ? `<div class="shot-row">${item.image ? `<img src="${item.image}" alt="Selected screenshot">` : ''}<label class="button button-outline file-button">${item.image ? 'Change screenshot' : 'Add screenshot'}<input type="file" accept="image/jpeg,image/png,image/webp" ${target}></label>${item.image ? `<button type="button" class="text-button" data-action="remove-image" ${target}>Remove screenshot</button>` : ''}</div>` : '';
    return `<article class="item${item.id === newItemId ? ' is-new' : ''}"><div class="item-head"><b>${config.noun} ${index + 1}</b><span>${index ? `<button type="button" class="text-button move" data-action="up" ${target}>Move up</button>` : ''}${items.length > config.min ? `<button type="button" class="text-button" data-action="remove" ${target}>Remove</button>` : ''}</span></div><div class="field-grid">${fields}${image}</div></article>`;
  }).join('') || `<p class="empty-list">${config.empty}</p>`;
  $(`[data-action="add"][data-list="${list}"]`).disabled = items.length >= config.max;
  if (newItemId) $(`#list-${list} .is-new input`)?.focus({ preventScroll: false });
}
function renderReview(flashKey) {
  $('#reviewTab').hidden = !aiContent;
  if (!aiContent) { $('#reviewList').innerHTML = ''; if (activeStep === 'review') showStep('profile'); return; }
  const data = collect();
  const card = (key, title, own, fields, suggestion) => `<article class="review-card${key === flashKey ? ' flash' : ''}" data-card="${key}"><div class="review-head"><h3>${escapeHtml(title)}</h3><button type="button" class="button button-outline" data-ai data-rewrite="${key}"${busy ? ' disabled' : ''}>${suggestion ? 'Rewrite' : 'Write with Gemini'}</button></div><div class="compare"><div class="yours"><span>Your wording</span><p>${escapeHtml(own || 'Nothing written yet.')}</p></div>${suggestion ? `<div class="field-grid">${fields}</div>` : ''}</div>${suggestion ? `<label class="use-toggle"><input type="checkbox" data-use="${key}"${suggestion.use ? ' checked' : ''}> Use Gemini's version</label>` : ''}</article>`;
  const area = (key, part, label, value, max) => `<label class="field"><span>${label}</span><textarea rows="${max > 400 ? 5 : 2}" maxlength="${max}" data-edit="${key}" data-part="${part}">${escapeHtml(value)}</textarea></label>`;
  const simple = key => aiContent[key] ? { use: aiContent.use[key] } : null;
  $('#reviewList').innerHTML = [
    card('headline', 'Headline', data.headline, area('headline', '', 'Gemini', aiContent.headline, 120), simple('headline')),
    card('about', 'About', data.aboutNotes, area('about', '', 'Gemini', aiContent.about, 1200), simple('about')),
    ...data.projects.filter(forAi).map(project => {
      const ai = aiContent.projects[project.id];
      return card(project.id, project.title || 'Untitled project', project.problem, ai ? area(project.id, 'description', 'Gemini', ai.description, 900) + area(project.id, 'impact', 'Outcome / learning', ai.impact, 300) : '', ai);
    })
  ].join('');
}
function showStep(step) {
  const order = [...STEPS, 'review'];
  const direction = order.indexOf(step) >= order.indexOf(activeStep) ? 'from-right' : 'from-left';
  const moved = step !== activeStep;
  activeStep = step;
  $$('[data-panel]').forEach(panel => {
    panel.hidden = panel.dataset.panel !== step;
    panel.classList.remove('from-left', 'from-right');
    if (!panel.hidden && moved) panel.classList.add(direction);
  });
  $$('.temper-step').forEach(tab => {
    const selected = tab.dataset.step === step;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected || (step === 'review' && tab.dataset.step === 'profile') ? 0 : -1;
    if (selected) {
      const bar = tab.parentElement;
      bar.scrollLeft = tab.offsetLeft - bar.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
    }
  });
  $('#reviewTab').setAttribute('aria-pressed', String(step === 'review'));
  const index = STEPS.indexOf(step);
  $('#prevStepBtn').hidden = index <= 0;
  $('#nextStepBtn').hidden = index === STEPS.length - 1;
  $('#nextStepBtn').textContent = index < 0 ? 'Back to editing' : `Next: ${$(`#tab-${STEPS[index + 1] || step} b`).textContent}`;
}
function setView(view) {
  document.body.dataset.view = view;
  $$('.view-switch button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
}
function goToStep(step) {
  setView('edit');
  if (step === 'review') renderReview();
  showStep(step);
  const bar = $('.temper');
  if (bar.getBoundingClientRect().top < 0) bar.scrollIntoView({ block: 'start' });
}
function focusName() { goToStep('profile'); $('#fullName').focus(); }
function load(raw) {
  const next = normalise(raw);
  state = next.state; aiContent = next.ai; draftVersion++; lastScore = null;
  Object.keys(FIELDS).forEach(key => $(`#${key}`).value = state[key]);
  $(`input[name="theme"][value="${state.theme}"]`).checked = true;
  $('#tone').value = state.tone;
  Object.keys(LISTS).forEach(list => renderList(list));
  renderReview();
  updatePreview();
}

/* ---------- Images ---------- */
function readImage(file, maxWidth, square) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024) return reject(new Error('Choose a JPG, PNG or WebP image under 10 MB.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('That image could not be read.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('That file is not a readable image.'));
      image.onload = () => {
        const side = Math.min(image.width, image.height);
        const sourceWidth = square ? side : image.width, sourceHeight = square ? side : image.height;
        const scale = Math.min(1, maxWidth / sourceWidth, maxWidth / sourceHeight);
        const output = document.createElement('canvas');
        output.width = Math.max(1, Math.round(sourceWidth * scale)); output.height = Math.max(1, Math.round(sourceHeight * scale));
        const draw = output.getContext('2d');
        draw.fillStyle = '#fff'; draw.fillRect(0, 0, output.width, output.height);
        draw.drawImage(image, (image.width - sourceWidth) / 2, (image.height - sourceHeight) / 2, sourceWidth, sourceHeight, 0, 0, output.width, output.height);
        resolve(output.toDataURL('image/jpeg', .8));
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ---------- Gemini ---------- */
function forAi(project) { return Boolean(project.title || project.problem || project.technologies || project.outcome); }
function setBusy(on) {
  busy = on;
  $$('[data-ai]').forEach(button => button.disabled = on);
  $('#forging').hidden = !on;
}
async function askGemini(only = 'all', projectId) {
  if (busy) return;
  const data = collect();
  if (!data.fullName) { showToast('Please enter your name first.'); focusName(); return; }
  const projects = data.projects.filter(forAi).filter(project => only !== 'project' || project.id === projectId);
  const skills = data.skillGroups.flatMap(group => group.items).slice(0, 30);
  if (only === 'project' && !projects.length) return;
  if (only === 'all' && !data.aboutNotes && !data.headline && !skills.length && !projects.length && !data.experience.length) { showToast('Add some notes, skills or a project first.'); return; }
  if (only === 'all' && aiContent && !confirm('Replace all current AI suggestions, including your edits to them?')) return;

  const payload = {
    only, tone: data.tone,
    profile: { fullName: data.fullName, headline: data.headline, course: data.course, institution: data.institution, location: data.location, aboutNotes: data.aboutNotes, skills, education: data.education, graduationYear: data.graduationYear, coursework: data.coursework },
    projects: projects.map(({ title, problem, technologies, outcome }) => ({ title, problem, technologies, outcome })),
    experience: data.experience.map(({ role, organisation, period, description }) => ({ role, organisation, period, description })),
    certificates: data.certificates.map(({ name, issuer, year }) => ({ name, issuer, year }))
  };
  const version = draftVersion;
  const started = Date.now();
  const original = $('#generateText').textContent;
  setBusy(true);
  const showTime = () => {
    const seconds = `${Math.round((Date.now() - started) / 1000)}s`;
    $('#forgingTime').textContent = seconds;
    $('#generateText').innerHTML = `<span class="loading-spinner" aria-hidden="true"></span> Writing… ${seconds}`;
  };
  showTime();
  const timer = setInterval(showTime, 1000);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    const response = await fetch('/api/generate-portfolio', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: controller.signal });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.content) throw new Error(result.error || `Request failed (${response.status})`);
    if (version !== draftVersion) return;
    const content = result.content;
    const suggestion = item => ({ description: str(item?.description, 900), impact: str(item?.impact, 300), use: true });
    if (only === 'all' || !aiContent) aiContent = { headline: '', about: '', use: { headline: true, about: true }, projects: {} };
    if (only === 'all' || only === 'headline') { aiContent.headline = str(content.headline, 120); aiContent.use.headline = true; }
    if (only === 'all' || only === 'about') { aiContent.about = str(content.about, 1200); aiContent.use.about = true; }
    projects.forEach((project, index) => {
      if ((only === 'all' || only === 'project') && content.projects?.[index] && state.projects.some(item => item.id === project.id)) aiContent.projects[project.id] = suggestion(content.projects[index]);
    });
    renderReview(only === 'project' ? projectId : only);
    updatePreview(); saveDraft();
    if (only === 'all') goToStep('review');
    replayClass($('#previewFrame'), 'done');
    burst($('#generateBtn'), 80);
    showToast('Suggestions ready. Review them before publishing.');
  } catch (error) {
    showToast(error.name === 'AbortError' ? 'Gemini took too long. Please try again.' : error.message || 'Could not reach Gemini. Your own wording is unchanged.');
  } finally {
    clearInterval(timer); clearTimeout(timeout);
    setBusy(false);
    $('#generateText').textContent = original;
  }
}
async function checkApiHealth() {
  const status = $('#apiStatus');
  try {
    const response = await fetch('/api/health');
    if (!response.ok) throw new Error('Health check failed');
    const result = await response.json();
    status.classList.toggle('connected', Boolean(result.aiConfigured));
    $('#apiStatusText').textContent = result.aiConfigured ? 'Gemini connected' : 'AI setup needed';
  } catch { $('#apiStatusText').textContent = 'AI unreachable. Reload to retry.'; }
}

/* ---------- Download, import and backup ---------- */
function fileName(data, ending) {
  return `${data.fullName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'student'}-${ending}`;
}
function downloadFile(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function openChecklist() {
  const data = collect();
  const text = finalText(data);
  const typedLinks = [...LINKS.map(([key]) => data[key]), ...data.projects.map(p => p.link), ...data.certificates.map(c => c.link)].filter(Boolean);
  const checks = [
    ['Full name', data.fullName, 'profile'],
    ['Headline', text.headline, 'profile'],
    ['About section', text.about, 'profile'],
    ['A way to contact you', validEmail(data.email) || safeWebUrl(data.linkedin), 'profile'],
    ['At least one skill', data.skillGroups.length, 'skills'],
    ['At least one project', data.projects.length, 'projects'],
    ['A link for each project', data.projects.length && data.projects.every(project => safeWebUrl(project.link)), 'projects'],
    ['All links are valid web addresses', typedLinks.every(safeWebUrl) && (!data.email || validEmail(data.email)), 'profile']
  ];
  $('#checklistItems').innerHTML = checks.map(([label, ok, step], index) => `<li class="${ok ? '' : 'todo'}" style="animation-delay:${index * 45}ms"><span class="mark" aria-label="${ok ? 'Done' : 'Missing'}">${ok ? '✓' : '!'}</span><span>${label}</span>${ok ? '' : `<button type="button" data-fix="${step}">Fix</button>`}</li>`).join('');
  $('#confirmDownloadBtn').disabled = !data.fullName;
  $('#checklist').showModal();
}

/* ---------- Events ---------- */
$('#portfolioForm').addEventListener('submit', event => event.preventDefault());
$('#portfolioForm').addEventListener('input', event => {
  const target = event.target;
  if (Object.hasOwn(FIELDS, target.id)) state[target.id] = target.value;
  else if (target.dataset.key) {
    const item = state[target.dataset.list].find(entry => entry.id === target.dataset.id);
    if (item) item[target.dataset.key] = target.value;
  } else if (target.dataset.edit && aiContent) {
    const key = target.dataset.edit;
    if (target.dataset.part) aiContent.projects[key][target.dataset.part] = target.value; else aiContent[key] = target.value;
  } else return;
  changed();
});
$('#portfolioForm').addEventListener('change', async event => {
  const target = event.target;
  if (target.name === 'theme') {
    state.theme = target.value; changed();
    if (!reducedMotion.matches) $('#portfolioPreview').animate([{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 450, easing: 'ease-out' });
  } else if (target.id === 'tone') { state.tone = target.value; saveDraft(); }
  else if (target.dataset.use && aiContent) {
    const key = target.dataset.use;
    if (Object.hasOwn(aiContent.use, key)) aiContent.use[key] = target.checked; else aiContent.projects[key].use = target.checked;
    changed();
  } else if (target.type === 'file' && target.files[0]) {
    const { list, id } = target.dataset;
    const version = draftVersion;
    try {
      const image = await readImage(target.files[0], list ? 900 : 360, !list);
      if (version !== draftVersion) return;
      if (list) {
        const item = state[list].find(entry => entry.id === id);
        if (item) { item.image = image; renderList(list); }
      } else state.photo = image;
      changed();
    } catch (error) { showToast(error.message); }
    target.value = '';
  }
});
$('#portfolioForm').addEventListener('click', event => {
  const rewrite = event.target.closest('[data-rewrite]');
  if (rewrite) {
    const key = rewrite.dataset.rewrite;
    if (key === 'headline' || key === 'about') askGemini(key); else askGemini('project', key);
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const { action, list, id } = button.dataset;
  const index = state[list].findIndex(entry => entry.id === id);
  if (action === 'add') {
    if (state[list].length >= LISTS[list].max) return;
    const item = blankItem(list);
    state[list].push(item); renderList(list, item.id); changed();
  } else if (index < 0) return;
  else if (action === 'up' && index > 0) {
    [state[list][index - 1], state[list][index]] = [state[list][index], state[list][index - 1]];
    renderList(list, id); changed();
  } else if (action === 'remove-image') { state[list][index].image = ''; renderList(list); changed(); }
  else if (action === 'remove') {
    if (hasContent(list, state[list][index]) && !confirm(`Remove this ${LISTS[list].noun.toLowerCase()}?`)) return;
    const version = draftVersion;
    button.closest('.item').classList.add('is-leaving');
    setTimeout(() => {
      if (version !== draftVersion) return;
      state[list] = state[list].filter(entry => entry.id !== id);
      while (state[list].length < LISTS[list].min) state[list].push(blankItem(list));
      if (list === 'projects' && aiContent) delete aiContent.projects[id];
      renderList(list); changed();
    }, reducedMotion.matches ? 0 : 220);
  }
});
$('#removePhotoBtn').addEventListener('click', () => { state.photo = ''; changed(); });
$('#generateBtn').addEventListener('click', () => askGemini('all'));
$('#discardAiBtn').addEventListener('click', () => {
  if (!confirm('Discard all AI suggestions?')) return;
  aiContent = null; draftVersion++; renderReview(); changed(); showToast('Using your own wording.');
});
$('#reviewTab').addEventListener('click', () => goToStep('review'));
$$('.temper-step').forEach(tab => tab.addEventListener('click', () => goToStep(tab.dataset.step)));
$('.temper-bar').addEventListener('keydown', event => {
  const current = STEPS.indexOf(event.target.closest('.temper-step')?.dataset.step);
  const target = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: STEPS.length - 1 }[event.key];
  if (current < 0 || target === undefined) return;
  event.preventDefault();
  const step = STEPS[(target + STEPS.length) % STEPS.length];
  goToStep(step); $(`#tab-${step}`).focus();
});
$('#prevStepBtn').addEventListener('click', () => goToStep(STEPS[STEPS.indexOf(activeStep) - 1]));
$('#nextStepBtn').addEventListener('click', () => goToStep(STEPS[STEPS.indexOf(activeStep) + 1] || 'profile'));
$$('.view-switch button').forEach(button => button.addEventListener('click', () => { setView(button.dataset.view); window.scrollTo({ top: 0, behavior: 'instant' }); }));
$$('.device-switch button').forEach(button => button.addEventListener('click', () => {
  $('#previewFrame').classList.toggle('is-phone', button.dataset.device === 'phone');
  $$('.device-switch button').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
}));

const menu = $('#draftMenu');
document.addEventListener('click', event => { if (!menu.contains(event.target) || event.target.closest('.menu-list button')) menu.open = false; });
document.addEventListener('keydown', event => { if (event.key === 'Escape') menu.open = false; });
$('#loadSampleBtn').addEventListener('click', () => {
  const data = collect();
  const hasWork = data.photo || aiContent || Object.keys(FIELDS).some(key => data[key]) || Object.keys(LISTS).some(list => data[list].length);
  if (hasWork && !confirm('Replace your current draft with the example profile?')) return;
  load({ data: sampleData() }); showStep('profile'); saveDraft();
  showToast('Example loaded. Replace it with your own details.');
});
$('#clearBtn').addEventListener('click', () => {
  if (!confirm('Clear this portfolio draft from this browser?')) return;
  load({}); showStep('profile'); flushDraft(); showToast('Draft cleared.');
});
$('#importBtn').addEventListener('click', () => $('#importFile').click());
$('#importFile').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error('too large');
    const raw = JSON.parse(await file.text());
    if (!raw || typeof (raw.profile || raw.data) !== 'object') throw new Error('wrong shape');
    if (!confirm('Replace your current draft with the data in this file?')) return;
    load(raw); goToStep('profile'); saveDraft(); showToast('Data imported.');
  } catch { showToast('That file could not be imported. Choose a data file backed up from FolioForge.'); }
});
$('#downloadJsonBtn').addEventListener('click', () => {
  downloadFile(fileName(collect(), 'folioforge-data.json'), JSON.stringify({ version: 2, profile: state, aiSuggestions: aiContent }, null, 2), 'application/json');
  showToast('Data file saved. Keep it private, as it contains your details.');
});
$('#downloadBtn').addEventListener('click', openChecklist);
$('#closeChecklistBtn').addEventListener('click', () => $('#checklist').close());
$('#checklistItems').addEventListener('click', event => {
  const button = event.target.closest('[data-fix]');
  if (!button) return;
  $('#checklist').close(); goToStep(button.dataset.fix);
});
$('#confirmDownloadBtn').addEventListener('click', () => {
  const data = collect();
  downloadFile(fileName(data, 'portfolio.html'), buildExportHtml(data), 'text/html;charset=utf-8');
  $('#checklist').close();
  burst($('#downloadBtn'), 130);
  showToast('Portfolio downloaded. Open it in your browser to check it.');
});
$('#printBtn').addEventListener('click', () => window.print());
$('#copyAboutBtn').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(finalText(collect()).about); showToast('About section copied.'); }
  catch { showToast('Clipboard access was blocked by the browser.'); }
});
window.addEventListener('pagehide', flushDraft);

function sampleData() {
  return {
    fullName: 'Aarav Mehta', headline: 'First-year B.Tech CSE student and aspiring software developer', course: 'B.Tech Computer Science & Engineering', institution: 'ITM Skills University', location: 'Mumbai, India', email: 'aarav@example.com',
    aboutNotes: 'I am a first-year computer science student learning programming and web development. I enjoy building small projects, exploring artificial intelligence and improving my problem-solving skills.',
    github: 'https://github.com/', linkedin: 'https://www.linkedin.com/', skillsLanguages: 'Python basics, JavaScript', skills: 'HTML, CSS, Git', skillsSoft: 'Problem solving, Teamwork',
    education: 'B.Tech Computer Science & Engineering', graduationYear: '2030', coursework: 'Programming fundamentals, web development, introduction to AI', theme: 'temper',
    projects: [
      { title: 'Student Management System', problem: 'A simple web application concept to organise student records.', technologies: 'HTML, CSS, JavaScript', outcome: 'Practised form design and basic data organisation.' },
      { title: 'Personal Portfolio Website', problem: 'A responsive website to present my skills, projects and learning journey.', technologies: 'HTML, CSS', outcome: 'Learned page layout and responsive styling.' }],
    experience: [{ role: 'Member', organisation: 'College coding club', period: '2026', description: 'Joined weekly practice sessions and worked on small group exercises.' }],
    certificates: [{ name: 'Python basics course', issuer: 'Example provider', year: '2026' }]
  };
}

const pfStyle = document.createElement('style');
pfStyle.textContent = PORTFOLIO_CSS;
document.head.appendChild(pfStyle);
let saved = null;
try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch { /* start with a blank draft */ }
load(saved || {});
showStep('profile');
checkApiHealth();
