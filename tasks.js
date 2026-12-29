// Tasks list: shared by dashboard.html and earn-tasks.html (load after the page script)
  async function ccx(query, body) {
    const sess = getSession();
    for (const base of ['', 'https://app.vexorainternational.online']) {
      try {
        const r = await fetch(base + '/api/ccx?' + query, {
          method: body ? 'POST' : 'GET',
          headers: Object.assign({ Authorization: 'Bearer ' + ((sess && sess.token) || '') }, body ? { 'Content-Type': 'application/json' } : {}),
          body: body ? JSON.stringify(body) : undefined });
        if ((r.headers.get('content-type') || '').includes('json')) return await r.json();
      } catch (e) {}
    }
    return { success: false, reason: 'network' };
  }
  let cxTasks = [], showAll = false;
  const SUB_KEY = user ? 'vx_tasks_' + user.email : '';
  function savedSubs() { try { return JSON.parse(localStorage.getItem(SUB_KEY)) || []; } catch (e) { return []; } }

  async function loadCxTasks() {
    const res = await ccx('what=tasks');
    cxTasks = res.tasks || [];
    const subs = savedSubs();
    document.getElementById('task-section').style.display = (cxTasks.length || subs.length) ? '' : 'none';
    renderCxTasks();
    const lines = await Promise.all(subs.map(async s => {
      const r = await ccx('what=status&id=' + encodeURIComponent(s.id));
      const label = { approved: '✅ Approved', rejected: '❌ Rejected', pending: '⏳ Pending' }[r.status] || '⏳ Submitted';
      return '<div>' + label + ': ' + escapeHtml(s.title) + '</div>';
    }));
    document.getElementById('task-status').innerHTML = lines.join('');
  }
  function renderCxTasks() {
    document.getElementById('task-list').innerHTML = cxTasks.slice(0, showAll ? cxTasks.length : 3).map(t => `
      <details class="lv-group">
        <summary>${escapeHtml(t.title)} <span style="float:right;">${formatTokens(t.reward)}</span></summary>
        <div class="lv-group-body" style="white-space:pre-line; overflow-wrap:anywhere;">${escapeHtml(t.description)}
${escapeHtml(t.instructions)}
<b>Proof:</b> ${escapeHtml(t.requirement)}</div>
        <input id="proof-${Number(t.id)}" maxlength="255" placeholder="${t.proof_type === 'text' ? 'Write your proof' : t.proof_type === 'url' ? 'Paste the link' : 'Paste the image link'}"
          style="width:100%; margin:8px 0; padding:10px; border-radius:10px; border:1px solid var(--border); background:var(--surface-2); color:var(--text);">
        <button type="button" class="btn btn-gold btn-block" onclick="sendProof(${Number(t.id)}, this)">Send proof</button>
        <div id="msg-${Number(t.id)}" style="font-size:0.8rem; color:var(--text-dim); margin-top:6px;"></div>
      </details>`).join('');
    const more = document.getElementById('task-more');
    more.style.display = cxTasks.length > 3 ? '' : 'none';
    more.innerText = showAll ? 'Show fewer' : 'Show all ' + cxTasks.length + ' tasks';
  }
  async function sendProof(id, btn) {
    const proof = document.getElementById('proof-' + id).value.trim();
    const msg = document.getElementById('msg-' + id);
    if (!proof) { msg.innerText = 'Add your proof first.'; return; }
    btn.disabled = true; msg.innerText = 'Sending…';
    const res = await ccx('what=submit', { taskId: id, proof: proof });
    if (!res.success) { btn.disabled = false; msg.innerText = res.reason || 'Could not send. Please try again.'; return; }
    const task = cxTasks.find(t => Number(t.id) === id);
    try { localStorage.setItem(SUB_KEY, JSON.stringify([{ id: res.id, title: task.title }].concat(savedSubs()).slice(0, 5))); } catch (e) {}
    loadCxTasks();
  }
  if (user) loadCxTasks();
