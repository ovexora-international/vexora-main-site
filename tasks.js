// Tasks page. To fetch tasks from another provider later, add one more entry to TASK_SOURCES.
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
  // every source gives the same three things: list(), submit(id, proof), status(id)
  const TASK_SOURCES = {
    ccx: {
      name: 'Direct task',
      list: async () => (await ccx('what=tasks')).tasks || [],   // [{id,title,description,instructions,requirement,proof_type,reward}]
      submit: (id, proof) => ccx('what=submit', { taskId: id, proof }),
      status: id => ccx('what=status&id=' + encodeURIComponent(id))
    }
  };
  let tasks = [];
  const SUB_KEY = user ? 'vx_tasks_' + user.email : '';
  function savedSubs() { try { return JSON.parse(localStorage.getItem(SUB_KEY)) || []; } catch (e) { return []; } }
  const el = id => document.getElementById(id);

  async function loadTasks() {
    const lists = await Promise.all(Object.keys(TASK_SOURCES).map(async key => {
      try { return (await TASK_SOURCES[key].list()).map(t => Object.assign({}, t, { src: key })); } catch (e) { return []; }
    }));
    tasks = lists.flat();
    el('task-count').textContent = tasks.length;
    el('task-total').textContent = formatTokens(tasks.reduce((s, t) => s + (Number(t.reward) || 0), 0));
    renderTasks();
    const lines = await Promise.all(savedSubs().map(async s => {
      const r = await (TASK_SOURCES[s.src] || TASK_SOURCES.ccx).status(s.id);
      const k = ['approved', 'rejected'].includes(r.status) ? r.status : 'pending';
      return '<div class="sub-row"><span>' + escapeHtml(s.title) + '</span><b class="pill ' + k + '">' + k + '</b></div>';
    }));
    el('task-status').innerHTML = lines.join('');
    el('sub-card').style.display = lines.length ? '' : 'none';
  }
  function renderTasks() {
    el('task-list').innerHTML = tasks.length ? tasks.map((t, n) => `
      <details class="task">
        <summary>
          <span class="task-ic">${t.proof_type === 'url' ? '🔗' : t.proof_type === 'text' ? '✍️' : '📸'}</span>
          <span class="task-title"><b>${escapeHtml(t.title)}</b><small>${escapeHtml(TASK_SOURCES[t.src].name)}</small></span>
          <span class="task-pay">+${formatTokens(t.reward)}</span>
        </summary>
        <div class="task-body">
          <p>${escapeHtml(t.description)}</p>
          <h4>Steps</h4><p>${escapeHtml(t.instructions)}</p>
          <h4>Proof required</h4><p>${escapeHtml(t.requirement)}</p>
          <input id="proof-${n}" maxlength="255" placeholder="${t.proof_type === 'text' ? 'Write your proof' : t.proof_type === 'url' ? 'Paste the link' : 'Paste the image link'}">
          <button type="button" class="btn btn-gold btn-block" onclick="sendProof(${n}, this)">Submit proof</button>
          <div id="msg-${n}" class="task-msg"></div>
        </div>
      </details>`).join('') : '<div class="card">No tasks right now. Please check again later.</div>';
  }
  async function sendProof(n, btn) {
    const t = tasks[n], proof = el('proof-' + n).value.trim(), msg = el('msg-' + n);
    if (!proof) { msg.textContent = 'Add your proof first.'; return; }
    btn.disabled = true; msg.textContent = 'Sending…';
    const res = await TASK_SOURCES[t.src].submit(t.id, proof);
    if (!res.success) { btn.disabled = false; msg.textContent = res.reason || 'Could not send. Please try again.'; return; }
    try { localStorage.setItem(SUB_KEY, JSON.stringify([{ id: res.id, title: t.title, src: t.src }].concat(savedSubs()).slice(0, 5))); } catch (e) {}
    loadTasks();
  }
  if (user) loadTasks();
