const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const reviewButtons = ['#run-effective', '#run-baseline', '#run-inspector', '#wide-run'].map((selector) => $(selector)).filter(Boolean);
const nodeInfo = {
  request: { title: 'Access request', kind: 'Principal and requested scope', icon: '◉', id: 'REQ-041', description: 'A temporary request for ledger.read, limited to 60 minutes. The principal is a support analyst and the fixture contains no real identity data.' },
  direct: { title: 'Direct grant', kind: 'Assigned permissions', icon: '▤', id: 'GRANT-018', description: 'Direct permissions read from the synthetic case record. The reviewer compares these with inherited grants before deciding whether scope is verified.' },
  inheritance: { title: 'Group expansion', kind: 'Nested membership path', icon: '⌘', id: 'GROUP-006', description: 'Resolve nested membership edges to expose effective permissions that are not visible in a direct-only check.' },
  policy: { title: 'Policy comparison', kind: 'Deterministic policy gate', icon: '◇', id: 'POL-041', description: 'Compare every effective permission with the requested scope. Any write, release, export, or admin capability routes to a human reviewer.' },
  trace: { title: 'Sentry agent trace', kind: 'Model · tool · policy spans', icon: '⌁', id: 'TRACE-LOCAL', description: 'Execution timing and structured outcomes are traced. Raw prompt and response text are excluded from span attributes.' },
  fixture: { title: 'Local case fixture', kind: 'Synthetic evidence records', icon: '▦', id: 'CASE-SP-041', description: 'Synthetic request, direct grant, group membership, and policy records. No identity provider is connected and no access changes can be applied.' },
};
let activeRun = null;
let currentScale = 1;

function setStatus(text, tone = '') {
  const status = $('#canvas-status-text');
  if (status) status.textContent = text;
  const wrapper = $('.canvas-status');
  if (wrapper) wrapper.className = `canvas-status${tone ? ` ${tone}` : ''}`;
}

function setButtonsDisabled(disabled) { reviewButtons.forEach((button) => { button.disabled = disabled; button.setAttribute('aria-disabled', String(disabled)); }); }

function selectNode(key) {
  const info = nodeInfo[key] || nodeInfo.policy;
  $$('.flow-node').forEach((item) => item.classList.toggle('selected', item.dataset.node === key));
  $$('.library-item, .file-row').forEach((item) => item.classList.toggle('selected', item.dataset.node === key));
  $('#inspector-node-icon').textContent = info.icon;
  $('#selected-node-title').textContent = info.title;
  $('#selected-node-kind').textContent = info.kind;
  $('#details-title').textContent = info.title;
  $('#details-description').textContent = info.description;
  $('#node-id').textContent = info.id;
  $('#node-state').textContent = key === 'trace' && activeRun ? 'Recorded' : activeRun ? 'Reviewed' : 'Ready';
}

function setInspectorView(name) {
  $$('.inspector-tab').forEach((tab) => {
    const selected = tab.dataset.inspectorTab === name;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', String(selected));
  });
  $$('[data-view]').forEach((view) => view.classList.toggle('hidden', view.dataset.view !== name));
}

function setScale(value, fit = false) {
  if (fit) {
    const viewport = $('#canvas-viewport');
    currentScale = Math.min(1, Math.max(.48, Math.min((viewport.clientWidth - 42) / 1050, (viewport.clientHeight - 48) / 650)));
  } else currentScale = Math.min(1.15, Math.max(.48, value));
  $('#canvas-world').style.setProperty('--canvas-scale', currentScale);
  const pct = `${Math.round(currentScale * 100)}%`;
  $('#zoom-value').textContent = pct;
  const select = $('#zoom-select');
  const option = [...select.options].find((item) => Number(item.value) === Math.round(currentScale * 100));
  if (option) select.value = option.value;
}

function renderEvents(run) {
  const host = $('#execution-events');
  host.replaceChildren();
  (run.events || []).forEach((event) => {
    const row = document.createElement('div');
    row.className = `execution-event${event.state === 'warning' ? ' warning' : ''}`;
    const mark = document.createElement('i');
    const body = document.createElement('span');
    const label = document.createElement('b'); label.textContent = event.label || 'Review step';
    const detail = document.createElement('small'); detail.textContent = event.detail || '';
    const time = document.createElement('time'); time.textContent = `${Number(event.durationMs || 0).toLocaleString()} ms`;
    body.append(label, detail); row.append(mark, body, time); host.append(row);
  });
}

function renderRun(run) {
  activeRun = run;
  const decision = run.risk || 'REVIEW COMPLETE';
  const warning = decision === 'HUMAN REVIEW';
  $('#graph-decision').textContent = decision;
  $('#graph-decision').className = `decision-chip${warning ? ' warn' : ' safe'}`;
  $('#graph-trace-id').textContent = run.traceId || 'No trace ID';
  const exported = Boolean(run.sentryConfigured && run.sentryFlushed);
  $('#graph-trace-status').textContent = exported ? 'SENTRY' : run.sentryConfigured ? 'EXPORT REQUESTED' : 'LOCAL';
  $('#graph-trace-status').className = `mini-state${exported ? ' ready' : ''}`;
  $('#inspector-output').textContent = decision;
  $('#inspector-excess').textContent = (run.excessPermissions || []).length ? run.excessPermissions.join(', ') : 'None detected';
  $('#inspector-trace').textContent = run.traceId || 'Local only';
  $('#execution-empty').classList.add('hidden');
  $('#execution-result').classList.remove('hidden');
  $('#execution-decision-value').textContent = decision;
  $('#execution-decision-value').className = warning ? 'warning-text' : '';
  $('#execution-calls').textContent = String(run.llmCalls ?? '—');
  $('#execution-tokens').textContent = Number(run.totalTokens || 0).toLocaleString();
  $('#execution-duration').textContent = `${Number(run.durationMs || 0).toLocaleString()} ms`;
  $('#execution-trace-id').textContent = run.traceId || 'Not exported';
  $('#sentry-link').href = exported && run.traceId ? `https://lakhya.sentry.io/explore/traces/trace/${encodeURIComponent(run.traceId)}/?project=4512651176640512` : '#';
  $('#sentry-link').ariaDisabled = !exported || !run.traceId;
  $('#sentry-link').classList.toggle('disabled-link', !exported || !run.traceId);
  renderEvents(run);
  $('#node-state').textContent = 'Reviewed';
  setStatus(warning ? 'HUMAN REVIEW REQUIRED' : 'REVIEW COMPLETE', warning ? 'warning' : 'ready');
  $$('.flow-node').forEach((node) => node.classList.toggle('complete', true));
  window.lastScopePathTraceId = run.traceId || '';
}

async function runReview(mode) {
  if (reviewButtons.some((button) => button.disabled)) return;
  setButtonsDisabled(true);
  setStatus('RUNNING LOCAL REVIEW', 'running');
  $('#graph-decision').textContent = 'RUNNING';
  $('#graph-decision').className = 'decision-chip running';
  const focusedButton = document.activeElement;
  if (focusedButton) focusedButton.dataset.busy = 'true';
  try {
    const response = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Review failed (${response.status}).`);
    renderRun(data);
    setInspectorView('executions');
  } catch (error) {
    setStatus('REVIEW FAILED · NO DECISION', 'warning');
    $('#graph-decision').textContent = 'NOT EVALUATED';
    $('#graph-decision').className = 'decision-chip warn';
    $('#execution-empty').classList.remove('hidden');
    $('#execution-empty').querySelector('b').textContent = 'Review could not complete';
    $('#execution-empty').querySelector('small').textContent = `${error.message} No access decision was made.`;
    setButtonsDisabled(false);
    setInspectorView('executions');
  } finally {
    if (focusedButton) delete focusedButton.dataset.busy;
    setButtonsDisabled(false);
  }
}

async function checkHealth() {
  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    const health = await response.json();
    $('#inspector-model').textContent = health.modelReady ? `${health.model} · ready` : `${health.model || 'Local model'} · unavailable`;
    $('#inspector-sentry').textContent = health.sentryConfigured ? 'Configured' : 'Local trace only';
    setButtonsDisabled(!health.modelReady);
    if (!health.modelReady) setStatus('LOCAL MODEL UNAVAILABLE', 'warning');
    const latestResponse = await fetch('/api/latest', { cache: 'no-store' });
    const { run } = await latestResponse.json();
    if (run) renderRun(run);
  } catch {
    $('#inspector-model').textContent = 'Review service unavailable';
    $('#inspector-sentry').textContent = 'Status unavailable';
    setButtonsDisabled(true);
    setStatus('LOCAL SERVICE OFFLINE', 'warning');
  }
}

reviewButtons.forEach((button) => button.addEventListener('click', () => {
  const mode = button.id === 'run-baseline' ? 'baseline' : button.id === 'wide-run' ? $('#mode-select').value : 'effective';
  runReview(mode);
}));

$$('.inspector-tab').forEach((tab) => tab.addEventListener('click', () => setInspectorView(tab.dataset.inspectorTab)));
$$('.flow-node, .library-item, .file-row').forEach((item) => item.addEventListener('click', () => {
  selectNode(item.dataset.node);
  if (document.body.dataset.tool === 'inspect') setInspectorView('details');
}));
$$('[data-collapse]').forEach((button) => button.addEventListener('click', () => {
  const target = $(`#${button.dataset.collapse}`);
  target.classList.toggle('is-hidden');
  button.classList.toggle('collapsed', target.classList.contains('is-hidden'));
}));

$('#node-search').addEventListener('input', (event) => {
  const query = event.target.value.trim().toLowerCase();
  $$('.library-item, .file-row').forEach((item) => item.classList.toggle('is-hidden', !item.textContent.toLowerCase().includes(query)));
});
document.addEventListener('keydown', (event) => {
  if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); $('#node-search').focus(); }
  if (event.key === 'Escape' && $('#about-dialog').open) $('#about-dialog').close();
});

$('#sidebar-toggle').addEventListener('click', () => $('.layout').classList.toggle('collapsed-sidebar'));
$$('[data-tool="select"], [data-tool="inspect"]').forEach((button) => button.addEventListener('click', () => {
  $$('[data-tool]').forEach((item) => item.classList.toggle('active', item === button));
  document.body.dataset.tool = button.dataset.tool;
  setStatus(button.dataset.tool === 'inspect' ? 'INSPECT NODE DETAILS' : 'READY TO TRACE');
}));
$('#fit-button').addEventListener('click', () => setScale(1, true));
$$('[data-tool="fit"]').forEach((button) => button.addEventListener('click', () => setScale(1, true)));
$('#zoom-in').addEventListener('click', () => setScale(currentScale + .1));
$('#zoom-out').addEventListener('click', () => setScale(currentScale - .1));
$('#mini-zoom-in').addEventListener('click', () => setScale(currentScale + .1));
$('#mini-zoom-out').addEventListener('click', () => setScale(currentScale - .1));
$('#center-canvas').addEventListener('click', () => setScale(1, true));
$('#zoom-select').addEventListener('change', (event) => setScale(Number(event.target.value) / 100));
window.addEventListener('resize', () => { if (currentScale < .8) setScale(1, true); });

$('#share-button').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(location.href); $('#share-button').firstChild.textContent = 'Local URL copied '; }
  catch { $('#share-button').firstChild.textContent = 'Local only '; }
  setTimeout(() => { $('#share-button').firstChild.textContent = 'Share '; }, 1300);
});
['#about-button', '#about-button-secondary', '#privacy-info', '#note-details'].map((selector) => $(selector)).filter(Boolean).forEach((button) => button.addEventListener('click', () => $('#about-dialog').showModal()));
$('#close-about').addEventListener('click', () => $('#about-dialog').close());
$('#copy-case-id').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText('SP-041'); setStatus('CASE ID COPIED'); }
  catch { setStatus('CLIPBOARD NOT AVAILABLE'); }
});
$('#history-button').addEventListener('click', () => setInspectorView('executions'));
$('#open-trace-tab').addEventListener('click', () => {
  if ($('#sentry-link').getAttribute('aria-disabled') === 'true') { setInspectorView('executions'); setStatus('NO EXPORTED TRACE TO OPEN'); return; }
  window.open($('#sentry-link').href, '_blank', 'noopener,noreferrer');
});
function clearVisibleRun() {
  activeRun = null;
  $('#graph-decision').textContent = 'AWAITING RUN'; $('#graph-decision').className = 'decision-chip';
  $('#graph-trace-id').textContent = 'No trace yet'; $('#graph-trace-status').textContent = 'NOT RUN';
  $('#inspector-output').textContent = 'Awaiting run'; $('#inspector-excess').textContent = 'Not evaluated'; $('#inspector-trace').textContent = '—';
  $('#execution-result').classList.add('hidden'); $('#execution-empty').classList.remove('hidden');
  $('#execution-empty').querySelector('b').textContent = 'Run cleared from this view';
  $('#execution-empty').querySelector('small').textContent = 'This only clears the current page display. It does not delete exported Sentry traces.';
  window.lastScopePathTraceId = '';
  $('#sentry-link').href = '#';
  $('#sentry-link').setAttribute('aria-disabled', 'true');
  $('#sentry-link').classList.add('disabled-link');
  $$('.flow-node').forEach((node) => node.classList.remove('complete'));
  setStatus('READY TO TRACE');
}
$('#clear-run').addEventListener('click', clearVisibleRun);
$('#clear-run-small').addEventListener('click', clearVisibleRun);
$('#about-dialog').addEventListener('click', (event) => { if (event.target === $('#about-dialog')) $('#about-dialog').close(); });
selectNode('policy');
setScale(1, true);
checkHealth();
