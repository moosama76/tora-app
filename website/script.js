const NODE_SNIPPETS = {
  macos: `brew install node@22`,
  windows: `winget install OpenJS.NodeJS.LTS`,
  linux: `curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs`,
};

const CLIENT_SNIPPETS = {
  studio: `mkdir my-playable
cd my-playable
npx @tora-editor/tora editor`,
  'claude-desktop': `mkdir my-playable
cd my-playable
npx @tora-editor/tora init --client claude-desktop`,
  claude: `mkdir my-playable
cd my-playable
npx @tora-editor/tora init --client claude-code
npx @tora-editor/tora doctor`,
  cursor: `mkdir my-playable
cd my-playable
npx @tora-editor/tora init --client cursor
npx @tora-editor/tora doctor`,
  codex: `mkdir my-playable
cd my-playable
npx @tora-editor/tora init --client codex
npx @tora-editor/tora doctor`,
  gemini: `mkdir my-playable
cd my-playable
npx @tora-editor/tora init --client gemini
npx @tora-editor/tora doctor`,
  perch: `mkdir my-playable
cd my-playable
npx @tora-editor/tora init --client perch`,
};

const yearEl = document.getElementById('year');
if (yearEl) yearEl.textContent = String(new Date().getFullYear());

function bindTabGroup(groupName, snippets, snippetId, copyBtnId, defaultKey) {
  const snippetEl = document.getElementById(snippetId);
  const copyBtn = document.getElementById(copyBtnId);
  const tabs = [...document.querySelectorAll(`.tab-row[data-tab-group="${groupName}"] .tab-btn`)];

  function selectTab(key) {
    const code = snippets[key] ?? snippets[defaultKey];
    if (snippetEl) snippetEl.textContent = code;
    if (copyBtn) copyBtn.dataset.copy = code;
    for (const btn of tabs) {
      btn.setAttribute('aria-selected', String(btn.dataset.tab === key));
    }
  }

  for (const btn of tabs) {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
  }
  selectTab(defaultKey);
}

bindTabGroup('os', NODE_SNIPPETS, 'node-snippet', 'node-copy-btn', 'macos');
bindTabGroup('client', CLIENT_SNIPPETS, 'mcp-snippet', 'mcp-copy-btn', 'studio');

for (const btn of document.querySelectorAll('.copy-btn')) {
  btn.addEventListener('click', async () => {
    const text = btn.dataset.copy || '';
    if (!text) return;
    const original = btn.textContent;
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied ✓';
    } catch {
      btn.textContent = 'Select & Copy';
    }
    setTimeout(() => { btn.textContent = original; }, 1600);
  });
}

for (const rail of document.querySelectorAll('.demo-grid')) {
  let active = false;
  let dragged = false;
  let pointerId = -1;
  let startX = 0;
  let startScroll = 0;

  rail.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    active = true;
    dragged = false;
    pointerId = e.pointerId;
    startX = e.clientX;
    startScroll = rail.scrollLeft;
  });

  window.addEventListener('pointermove', (e) => {
    if (!active || e.pointerId !== pointerId) return;
    const dx = e.clientX - startX;
    if (!dragged && Math.abs(dx) > 5) {
      dragged = true;
      rail.classList.add('is-dragging');
      try { rail.setPointerCapture(pointerId); } catch {}
    }
    if (dragged) rail.scrollLeft = startScroll - dx;
  });

  const endDrag = (e) => {
    if (!active || e.pointerId !== pointerId) return;
    active = false;
    rail.classList.remove('is-dragging');
    if (dragged) {
      try { rail.releasePointerCapture(pointerId); } catch {}
      const swallow = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
      rail.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => rail.removeEventListener('click', swallow, { capture: true }), 0);
    }
  };

  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
}
