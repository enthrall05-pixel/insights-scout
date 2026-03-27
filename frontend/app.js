// ╔══════════════════╗
// ║  Created by G/C  ║
// ╚══════════════════╝

const API = '';

// ── Device ID ────────────────────────────────────────────────────────────────
function getDeviceId() {
  let id = localStorage.getItem('is_device_id');
  if (!id) {
    id = 'is_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem('is_device_id', id);
  }
  return id;
}

// ── Init ──────────────────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  // Handle activation redirect
  const params = new URLSearchParams(window.location.search);
  if (params.get('activated') === '1') {
    history.replaceState({}, '', '/');
    const banner = document.getElementById('activation-banner');
    banner.classList.remove('hidden');
    setTimeout(() => banner.classList.add('hidden'), 4000);
  }

  // Word count for insights textarea
  const ta = document.getElementById('insights-text');
  const wc = document.getElementById('insights-wc');
  ta.addEventListener('input', () => {
    const words = ta.value.trim() ? ta.value.trim().split(/\s+/).length : 0;
    wc.textContent = words + (words === 1 ? ' word' : ' words');
  });

  // Check tier
  try {
    const res = await fetch(`${API}/status?device_id=${getDeviceId()}`);
    const data = await res.json();
    if (data.tier === 'pro') {
      showTool();
    } else {
      showUpgradeWall();
    }
  } catch {
    showTool(); // fail open
  }
});

// ── Screen helpers ────────────────────────────────────────────────────────────
function showTool() {
  document.getElementById('tool-screen').classList.remove('hidden');
  document.getElementById('upgrade-wall').classList.add('hidden');

  // Badge
  const badge = document.getElementById('nav-badge');
  badge.textContent = 'Pro';
  badge.classList.remove('hidden');
}

function showUpgradeWall() {
  document.getElementById('upgrade-wall').classList.remove('hidden');
  document.getElementById('tool-screen').classList.add('hidden');
}

// ── Tab switching ─────────────────────────────────────────────────────────────
function switchTool(tool) {
  document.querySelectorAll('.tool-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tool === tool);
  });
  document.getElementById('scout-panel').classList.toggle('hidden', tool !== 'scout');
  document.getElementById('insights-panel').classList.toggle('hidden', tool !== 'insights');
}

// ── Scout ─────────────────────────────────────────────────────────────────────
async function runScout() {
  const name     = document.getElementById('scout-name').value.trim();
  const type     = document.getElementById('scout-type').value.trim();
  const location = document.getElementById('scout-location').value.trim();

  if (!name || !type || !location) {
    alert('Please fill in all three fields.');
    return;
  }

  setLoading('scout', true);

  try {
    const res = await fetch(`${API}/scout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: getDeviceId(), business_name: name, business_type: type, location }),
    });
    const data = await res.json();

    if (data.upgrade) { showUpgradeWall(); return; }
    if (data.error)   { alert(data.error); return; }

    renderScoutResults(data);
  } catch (e) {
    alert('Something went wrong. Try again.');
  } finally {
    setLoading('scout', false);
  }
}

function renderScoutResults(data) {
  const r = data.result;
  const area = document.getElementById('scout-results');
  area.replaceChildren();
  area.classList.remove('hidden');

  // Summary
  area.appendChild(makeSection('Overview', makeSummaryBlock(r.summary)));

  // Market density
  area.appendChild(makeSection('Market Density', makeDensityBadge(r.market_density, r.density_note)));

  // Competitors
  if (r.top_competitors && r.top_competitors.length) {
    area.appendChild(makeSection(
      `Top Competitors (${data.competitor_count} found within 3km)`,
      makeCompCards(r.top_competitors)
    ));
  }

  // Gaps
  if (r.gaps && r.gaps.length) {
    area.appendChild(makeSection('Market Gaps & Opportunities', makeBulletList(r.gaps)));
  }

  // Positioning
  if (r.positioning) {
    area.appendChild(makeSection('How to Position', makePositioningBlock(r.positioning)));
  }

  // Actions
  if (r.actions && r.actions.length) {
    area.appendChild(makeSection('Actions This Month', makeSimpleActionList(r.actions)));
  }

  area.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ── Insights ──────────────────────────────────────────────────────────────────
async function runInsights() {
  const name = document.getElementById('insights-name').value.trim();
  const text = document.getElementById('insights-text').value.trim();

  if (!text || text.length < 30) {
    alert('Please share more data — revenue, customers, reviews, whatever you have.');
    return;
  }

  setLoading('insights', true);

  try {
    const res = await fetch(`${API}/insights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: getDeviceId(), business_name: name || 'My Business', metrics_text: text }),
    });
    const data = await res.json();

    if (data.upgrade) { showUpgradeWall(); return; }
    if (data.error)   { alert(data.error); return; }

    renderInsightsResults(data.result);
  } catch (e) {
    alert('Something went wrong. Try again.');
  } finally {
    setLoading('insights', false);
  }
}

function renderInsightsResults(r) {
  const area = document.getElementById('insights-results');
  area.replaceChildren();
  area.classList.remove('hidden');

  // Summary
  area.appendChild(makeSection('Performance Digest', makeSummaryBlock(r.summary)));

  // Health score
  area.appendChild(makeSection('Business Health', makeHealthBar(r.health_score, r.health_label)));

  // Trends
  if (r.trends && r.trends.length) {
    area.appendChild(makeSection('Trends', makeTrendList(r.trends)));
  }

  // Anomalies
  if (r.anomalies && r.anomalies.length) {
    area.appendChild(makeSection('Anomalies & Flags', makeBulletList(r.anomalies)));
  }

  // Wins
  if (r.wins && r.wins.length) {
    area.appendChild(makeSection('What\'s Working', makeBulletList(r.wins)));
  }

  // Actions
  if (r.actions && r.actions.length) {
    area.appendChild(makeSection('Action Items', makeActionList(r.actions)));
  }

  area.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ── Checkout ──────────────────────────────────────────────────────────────────
async function startCheckout() {
  try {
    const res = await fetch(`${API}/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: getDeviceId() }),
    });
    const data = await res.json();
    if (data.url) window.location.href = data.url;
    else alert('Checkout unavailable. Try again.');
  } catch {
    alert('Checkout unavailable. Try again.');
  }
}

// ── Loading state ─────────────────────────────────────────────────────────────
function setLoading(tool, loading) {
  const btn  = document.getElementById(`${tool}-btn`);
  const text = document.getElementById(`${tool}-btn-text`);
  const spin = document.getElementById(`${tool}-spin`);
  btn.disabled = loading;
  text.textContent = loading ? 'Analyzing...' : (tool === 'scout' ? 'Run Scout Analysis' : 'Run Insights Analysis');
  spin.classList.toggle('hidden', !loading);
}

// ── DOM builders ──────────────────────────────────────────────────────────────
function makeSection(label, content) {
  const sec = document.createElement('div');
  sec.className = 'result-section';

  const lbl = document.createElement('div');
  lbl.className = 'result-label';
  lbl.textContent = label;

  sec.appendChild(lbl);
  sec.appendChild(content);
  return sec;
}

function makeSummaryBlock(text) {
  const block = document.createElement('div');
  block.className = 'summary-block';
  const p = document.createElement('p');
  p.textContent = text;
  block.appendChild(p);
  return block;
}

function makeDensityBadge(density, note) {
  const wrap = document.createElement('div');

  const badge = document.createElement('div');
  badge.className = 'density-badge';

  const dot = document.createElement('div');
  dot.className = 'density-dot';

  const colorMap = { low: '#22c55e', medium: '#ca8a04', high: '#ef4444', saturated: '#dc2626' };
  dot.style.background = colorMap[density] || '#888';

  const lbl = document.createElement('span');
  lbl.className = 'density-label';
  lbl.textContent = density;

  badge.appendChild(dot);
  badge.appendChild(lbl);
  wrap.appendChild(badge);

  if (note) {
    const noteEl = document.createElement('div');
    noteEl.className = 'density-note';
    noteEl.style.marginTop = '10px';
    noteEl.textContent = note;
    wrap.appendChild(noteEl);
  }

  return wrap;
}

function makeCompCards(competitors) {
  const list = document.createElement('div');
  list.className = 'card-list';

  competitors.forEach(c => {
    const card = document.createElement('div');
    card.className = 'comp-card';

    const badge = document.createElement('span');
    badge.className = `threat-badge threat-${c.threat || 'medium'}`;
    badge.textContent = c.threat || 'medium';

    const info = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'comp-name';
    name.textContent = c.name;

    const note = document.createElement('div');
    note.className = 'comp-note';
    note.textContent = c.note;

    info.appendChild(name);
    info.appendChild(note);
    card.appendChild(badge);
    card.appendChild(info);
    list.appendChild(card);
  });

  return list;
}

function makeBulletList(items) {
  const list = document.createElement('div');
  list.className = 'bullet-list';

  items.forEach(item => {
    const el = document.createElement('div');
    el.className = 'bullet-item';

    const dot = document.createElement('div');
    dot.className = 'bullet-dot';

    const text = document.createElement('span');
    text.textContent = item;

    el.appendChild(dot);
    el.appendChild(text);
    list.appendChild(el);
  });

  return list;
}

function makePositioningBlock(text) {
  const block = document.createElement('div');
  block.className = 'positioning-block';
  block.textContent = text;
  return block;
}

function makeSimpleActionList(actions) {
  const list = document.createElement('div');
  list.className = 'action-list';

  actions.forEach(action => {
    const el = document.createElement('div');
    el.className = 'action-item';

    const badge = document.createElement('span');
    badge.className = 'action-priority priority-medium';
    badge.textContent = 'do it';

    const content = document.createElement('div');
    content.className = 'action-content';
    const text = document.createElement('div');
    text.className = 'action-text';
    text.textContent = action;
    content.appendChild(text);

    el.appendChild(badge);
    el.appendChild(content);
    list.appendChild(el);
  });

  return list;
}

function makeHealthBar(score, label) {
  const wrap = document.createElement('div');
  wrap.className = 'health-bar-wrap';

  const circle = document.createElement('div');
  circle.className = 'health-score-circle';

  // Color by score
  let color = '#22c55e';
  if (score < 40) color = '#ef4444';
  else if (score < 60) color = '#ca8a04';
  else if (score < 75) color = '#22c55e';
  else color = '#16a34a';
  circle.style.borderColor = color;

  const num = document.createElement('div');
  num.className = 'hs-num';
  num.style.color = color;
  num.textContent = score;

  const lbl = document.createElement('div');
  lbl.className = 'hs-label';
  lbl.textContent = 'score';

  circle.appendChild(num);
  circle.appendChild(lbl);

  const desc = document.createElement('div');
  desc.className = 'health-desc';

  const labelBadge = document.createElement('div');
  labelBadge.className = 'health-label-badge';
  const labelColorMap = {
    critical: { bg: 'rgba(239,68,68,0.12)', color: '#ef4444' },
    struggling: { bg: 'rgba(234,179,8,0.12)', color: '#ca8a04' },
    stable: { bg: 'rgba(100,116,139,0.12)', color: '#94a3b8' },
    growing: { bg: 'rgba(34,197,94,0.12)', color: '#22c55e' },
    thriving: { bg: 'rgba(22,163,74,0.15)', color: '#16a34a' },
  };
  const lc = labelColorMap[label] || labelColorMap['stable'];
  labelBadge.style.background = lc.bg;
  labelBadge.style.color = lc.color;
  labelBadge.textContent = label || 'stable';

  desc.appendChild(labelBadge);
  wrap.appendChild(circle);
  wrap.appendChild(desc);
  return wrap;
}

function makeTrendList(trends) {
  const list = document.createElement('div');
  list.className = 'trend-list';

  const arrowMap = { up: '↑', down: '↓', flat: '→' };
  const colorMap = { up: '#22c55e', down: '#ef4444', flat: '#888' };

  trends.forEach(t => {
    const el = document.createElement('div');
    el.className = 'trend-item';

    const arrow = document.createElement('div');
    arrow.className = 'trend-arrow';
    arrow.textContent = arrowMap[t.direction] || '→';
    arrow.style.color = colorMap[t.direction] || '#888';

    const info = document.createElement('div');
    const lbl = document.createElement('div');
    lbl.className = 'trend-label';
    lbl.textContent = t.label;

    const note = document.createElement('div');
    note.className = 'trend-note';
    note.textContent = t.note;

    info.appendChild(lbl);
    info.appendChild(note);
    el.appendChild(arrow);
    el.appendChild(info);
    list.appendChild(el);
  });

  return list;
}

function makeActionList(actions) {
  const list = document.createElement('div');
  list.className = 'action-list';

  actions.forEach(a => {
    const el = document.createElement('div');
    el.className = 'action-item';

    const badge = document.createElement('span');
    badge.className = `action-priority priority-${a.priority || 'medium'}`;
    badge.textContent = a.priority || 'medium';

    const content = document.createElement('div');
    content.className = 'action-content';

    const text = document.createElement('div');
    text.className = 'action-text';
    text.textContent = a.action;

    content.appendChild(text);

    if (a.why) {
      const why = document.createElement('div');
      why.className = 'action-why';
      why.textContent = a.why;
      content.appendChild(why);
    }

    el.appendChild(badge);
    el.appendChild(content);
    list.appendChild(el);
  });

  return list;
}
