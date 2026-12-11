/* global crypto, location */
import {buildMcpHandoffPrompt,createCopyMcpPromptButton} from './chat-handoff.js';
import {errorLabels,reviewElement,reviewRequest,reviewShell} from './review-editor.js';

export async function openLauncher() {
  const $ = reviewShell(`
    <header class="review-header">
      <img class="review-wordmark" src="./brand/tora-logo.png?v=v5" alt="Tora">
      <h1>Tora projects</h1>
      <nav class="review-actions" aria-label="Workspace actions">
        <button type="button" id="launcher-import">Import .tora.json</button>
        <input type="file" id="launcher-import-picker" accept=".json,.tora.json,application/json" hidden>
        <details class="review-menu" id="launcher-projects" hidden>
          <summary>Open project</summary>
          <div><form id="launcher-existing">
            <label>Playable project <select id="launcher-project-choice" required></select></label>
            <button type="submit">Open playable</button>
          </form></div>
        </details>
      </nav>
    </header>
    <main class="tora-creator-wrap">
      <section class="tora-creator-card tora-launcher-chat-card" aria-label="Creation chat">
        <div class="tora-launcher-chat-head">
          <div>
            <h2>Start with a chat brief</h2>
            <p>Describe the playable you want. Tora saves it as a scoped chat handoff for your connected MCP client — no model call and no stored API key.</p>
          </div>
          <span class="tora-pill tora-pill-mint">External agent</span>
        </div>
        <div class="tora-chat-thread" id="launcher-chat-thread" role="log" aria-live="polite">
          <div class="tora-bubble tora-bubble-assistant" id="launcher-chat-welcome">
            <div class="tora-bubble-meta"><strong>Tora</strong><span>Ready</span></div>
            <p>Tell me what to build. I will create an editable project and a handoff your MCP client can claim with tora_review_claim, then fill with tora_review_propose.</p>
          </div>
        </div>
        <form class="tora-composer" id="launcher-chat-form">
          <div class="tora-composer-bar">
            <textarea id="launcher-chat-text" rows="2" maxlength="2000" aria-label="Describe a playable" placeholder="e.g. A 15-second cooking playable: stack burgers, sunny kitchen art, clear win card and Store CTA"></textarea>
            <button type="submit" class="review-primary tora-send-btn" id="launcher-chat-submit" aria-label="Send brief">Send ↑</button>
          </div>
          <div class="tora-composer-foot">
            <span id="launcher-chat-status">Saved locally as a chat handoff · no model call</span>
          </div>
        </form>
      </section>
      <section class="tora-creator-card">
        <h2>Start locally, edit deterministically</h2>
        <p>Open a saved project, import an editable bundle, or create a draft from a tested starter.</p>
        <p id="launcher-status" role="status"></p>
        <p id="launcher-error" class="review-error" role="alert"></p>
      </section>
      <section class="tora-demo-strip" id="launcher-starters" aria-label="Create from a starter" hidden>
        <div class="tora-demo-strip-head"><div><h2>Create from a starter</h2><span>Editable native projects with bundled, licensed assets</span></div></div>
        <div class="tora-demo-grid" id="launcher-starter-grid"></div>
      </section>
      <section class="tora-demo-strip" id="launcher-demos" aria-label="Showcase demos" hidden>
        <div class="tora-demo-strip-head"><div><h2>Open a showcase demo</h2><span>Explore and edit preserved native projects</span></div></div>
        <div class="tora-demo-grid" id="launcher-demo-grid"></div>
      </section>
      <section class="tora-creator-card">
        <h2>Create a custom playable with your AI client</h2>
        <p>Connect Tora to your MCP-compatible client in this workspace. Ask it to read <code>tora_brief</code>, discover <code>tora_capabilities</code>, then use <code>tora_create</code> and <code>tora_edit</code>. Your client owns the model, credentials, reasoning, and execution.</p>
        <pre><code>npx @tora-editor/tora init --client codex</code></pre>
        <p>After the client saves the project, return here and choose <strong>Open project</strong>. Translations and scoped review proposals also arrive through the connected client.</p>
      </section>
    </main>
  `);
  const status = $('launcher-status'), error = $('launcher-error');
  const run = async (button, task) => {
    button.disabled = true; error.textContent = '';
    try { await task(); } catch (failure) {
      error.textContent = errorLabels[failure.message] ?? failure.message;
      button.disabled = false;
    }
  };

  const chatThread = $('launcher-chat-thread');
  const chatText = $('launcher-chat-text');
  const chatSubmit = $('launcher-chat-submit');
  const chatStatus = $('launcher-chat-status');
  const hosted = Boolean(globalThis.toraHostedReview);
  const addChatBubble = (role, text, label) => {
    const bubble = reviewElement('div', '', 'tora-bubble tora-bubble-' + role);
    const meta = reviewElement('div', '', 'tora-bubble-meta');
    meta.append(reviewElement('strong', role === 'user' ? 'You' : 'Tora'));
    meta.append(reviewElement('span', label ?? (role === 'user' ? 'Brief' : 'Handoff'), 'tora-pill'));
    bubble.append(meta, reviewElement('p', text));
    chatThread.append(bubble);
    chatThread.scrollTop = chatThread.scrollHeight;
    return bubble;
  };
  $('launcher-chat-form').onsubmit = async event => {
    event.preventDefault();
    const text = chatText.value.trim();
    if (!text) return;
    addChatBubble('user', text);
    chatText.value = '';
    error.textContent = '';
    if (hosted) {
      addChatBubble('assistant', 'Creation chat handoffs run in local Tora Studio, where your MCP client can read the project. Run `npx @tora-editor/tora editor`, then describe the playable there.');
      chatStatus.textContent = 'Local Tora Studio required for chat creation';
      return;
    }
    chatSubmit.disabled = true;
    chatStatus.textContent = 'Creating project and chat handoff…';
    try {
      const id = 'chat-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
      const name = text.replace(/\s+/g, ' ').trim();
      const shortName = name.length <= 52 ? name : name.slice(0, 51).replace(/\s+\S*$/, '') + '…';
      await reviewRequest('/api/projects', {id, name: shortName, kind: 'native-scene'});
      const review = await reviewRequest(`/api/projects/${id}/review`);
      const handoff = await reviewRequest(`/api/projects/${id}/review`, {
        action: 'request',
        requestId: crypto.randomUUID(),
        baseline: review.expected,
        notes: [{noteId: crypto.randomUUID(), text, scope: ['$project.base'], allowCreates: true}],
      });
      const prompt = buildMcpHandoffPrompt({projectId: id, request: handoff, creation: true});
      const bubble = addChatBubble('assistant', 'Project created and the brief is saved in the chat handoff. Copy the prompt to your MCP client, or open the editable project while the client works.');
      const actions = reviewElement('div', '', 'review-actions');
      actions.append(createCopyMcpPromptButton({prompt, onStatus: message => { chatStatus.textContent = message; }}));
      const open = reviewElement('button', 'Open editable project', 'review-primary');
      open.type = 'button';
      open.onclick = () => { location.href = '?project=' + encodeURIComponent(id); };
      actions.append(open);
      bubble.append(actions);
      chatStatus.textContent = 'Chat handoff ready';
      chatSubmit.disabled = false;
    } catch (failure) {
      addChatBubble('assistant', 'I could not create the chat handoff: ' + (errorLabels[failure.message] ?? failure.message));
      chatStatus.textContent = 'Handoff failed';
      chatSubmit.disabled = false;
    }
  };
  $('launcher-import').onclick = () => $('launcher-import-picker').click();
  $('launcher-import-picker').onchange = async event => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    await run($('launcher-import'), async () => {
      if (file.size > 64 * 1024 * 1024) throw Error('E_BUNDLE_SIZE');
      status.textContent = `Importing ${file.name}…`;
      const imported = await reviewRequest('/api/projects/import', {bundleText: await file.text(), copy: true});
      location.href = imported.editorUrl ?? ('?project=' + encodeURIComponent(imported.projectId));
    });
  };
  void reviewRequest('/api/projects').then(({projects}) => {
    const native = projects.filter(project => project.kind === 'native-scene');
    if (!native.length) return;
    const selector = $('launcher-project-choice');
    selector.replaceChildren(...native.map(project => {
      const option = reviewElement('option', project.name && project.name !== project.id ? `${project.name} · ${project.id}` : project.id);
      option.value = project.id; return option;
    }));
    $('launcher-existing').onsubmit = event => {
      event.preventDefault(); location.href = '?project=' + encodeURIComponent(selector.value);
    };
    $('launcher-projects').hidden = false;
  }).catch(() => {});
  void reviewRequest('/api/starters').then(({templates}) => {
    if (!templates?.length) return;
    $('launcher-starter-grid').replaceChildren(...templates.map(template => {
      const card = reviewElement('button', '', 'tora-template-card'); card.type = 'button';
      card.dataset.starterId = template.id;
      const head = reviewElement('div', '', 'tora-demo-card-head');
      head.append(reviewElement('strong', template.name), reviewElement('span', template.genre, 'tora-pill tora-pill-mint'));
      const cta = reviewElement('span', 'Create editable project →', 'tora-demo-card-cta');
      card.append(head, reviewElement('p', template.description), cta);
      card.onclick = () => run(card, async () => {
        cta.textContent = 'Creating project…';
        try {
          const created = await reviewRequest('/api/starters/compose', {starter: template.id, name: template.name});
          location.href = created.editorUrl ?? ('?project=' + encodeURIComponent(created.projectId));
        } catch (failure) {
          cta.textContent = 'Create editable project →';
          throw failure;
        }
      });
      return card;
    }));
    $('launcher-starters').hidden = false;
  }).catch(() => {});
  void reviewRequest('/api/demos').then(({demos}) => {
    if (!demos?.length) return;
    $('launcher-demo-grid').replaceChildren(...demos.map(demo => {
      const card = reviewElement('button', '', 'tora-demo-card'); card.type = 'button';
      card.dataset.demoId = demo.id;
      const head = reviewElement('div', '', 'tora-demo-card-head');
      head.append(reviewElement('strong', demo.name), reviewElement('span', demo.genre, 'tora-pill'));
      const cta = reviewElement('span', 'Open in editor →', 'tora-demo-card-cta');
      card.append(head, reviewElement('p', demo.tagline), cta);
      card.onclick = () => run(card, async () => {
        const opened = await reviewRequest('/api/demos/open', {id: demo.id});
        location.href = '?project=' + encodeURIComponent(opened.projectId ?? demo.id);
      });
      return card;
    }));
    $('launcher-demos').hidden = false;
  }).catch(() => {});
}
