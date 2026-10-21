/* ===========================================================================
   views-research.js — literature search, saved research, and Ask Nova.
   ---------------------------------------------------------------------------
   THIS IS THE SCREEN WITH THE HIGHEST RISK OF DOING HARM, AND THE DESIGN
   REFLECTS THAT.

   Everything rendered here is text from outside: PubMed abstracts,
   ClinicalTrials.gov registrations, Reddit posts, and a language model's
   output. Three consequences run through the file.

   1. Every item is labelled with what it actually is before it is labelled
      with what it says. A registration is a plan, not a result. A Reddit post
      is one person's account, not evidence. Those labels sit above the text,
      not in a footnote under it.

   2. Nothing is ever summarised locally. The snippet shown is the snippet
      retrieved, and the link to the source is always present, because the
      source is the authority and this app is not.

   3. When a search returns nothing, or an upstream is down, the screen says
      so plainly. An empty result is information. Filling that space with
      something plausible would be the single worst thing this application
      could do.

   All of it is rendered with textContent through h(). See the note at the top
   of core.js for why that is structural rather than a habit.
   =========================================================================== */
'use strict';

(function (NOVA) {
  const h = NOVA.h, api = NOVA.api, ui = NOVA.ui, fmt = NOVA.fmt;

  const SOURCE_KIND_LABEL = {
    literature: 'Published study',
    registry: 'Trial registration',
    anecdote: 'Personal account'
  };

  /* ---------------------------------------------------------- result item */

  function resultItem(r, savedIds, onSaved) {
    const isSaved = savedIds && savedIds.has(r.id);

    /* The kind label comes first and is worded, not colour-coded, because
       "registry" and "anecdote" are the two most likely to be misread as
       findings. */
    const meta = h('div.meta', {},
      ui.pill(SOURCE_KIND_LABEL[r.sourceKind] || r.source, r.sourceKind === 'anecdote' ? 'warn' : (r.sourceKind === 'registry' ? 'info' : '')),
      ui.pill(r.source),
      r.year ? ui.pill(String(r.year), 'mono') : null,
      r.studyType ? ui.pill(r.studyType) : null,
      r.subjects && r.subjects !== 'unstated' ? ui.pill(r.subjects === 'animal' ? 'Animal study' : 'Human subjects', r.subjects === 'animal' ? 'warn' : '') : null,
      r.status ? ui.pill(r.status) : null,
      r.phase ? ui.pill(r.phase) : null,
      r.subreddit ? ui.pill(r.subreddit, 'mono') : null
    );

    const item = h('article.res-item', {},
      h('h3', {}, h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer', text: r.title })),
      meta,
      r.authors ? h('div.small.muted', { text: r.authors + (r.authorsTruncated ? ' and others' : '') + (r.venue ? ' · ' + r.venue : '') }) : null
    );

    if (r.snippet) {
      item.appendChild(h('p.snip.clipped', { text: r.snippet, style: { 'margin-top': '8px' } }));
    } else if (r.sourceKind === 'literature' && r.hasAbstract === false) {
      item.appendChild(h('p.small.muted', { text: 'No abstract is published for this record. The link goes to the record itself.', style: { 'margin-top': '8px' } }));
    }

    if (r.sourceKind === 'registry') {
      item.appendChild(h('p.small.muted', { style: { 'margin-top': '8px' },
        text: 'A registration means a trial was planned or run. It does not mean it finished, and it does not report a result.'
          + (r.enrolment ? ' Planned enrolment: ' + r.enrolment + '.' : '') }));
    }
    if (r.sourceKind === 'anecdote') {
      item.appendChild(h('p.small.muted', { style: { 'margin-top': '8px' },
        text: 'One person\'s account, posted publicly' + (r.author ? ' by ' + r.author : '') + '. Not evidence, not verified, and not checked by anyone.' }));
    }

    /* aria-disabled rather than disabled, in both the already-saved state and the
       in-flight one. A disabled element cannot hold focus, so the browser hands focus
       back to <body> the moment it is set: a keyboard user who saves the eighth
       citation in a list is thrown to the top of the page and has to tab all the way
       down again. It also removes the button from the tab order entirely, so the
       "Saved" state becomes invisible to anyone navigating by keyboard. aria-disabled
       announces the same thing and keeps the control reachable. It does NOT block the
       click, so the guard below is what actually stops a second POST. */
    let saving = false;
    const saveBtn = h('button.btn.small' + (isSaved ? '.ghost' : '.secondary'), {
      type: 'button', text: isSaved ? 'Saved' : 'Save',
      'aria-disabled': isSaved ? 'true' : null
    });
    saveBtn.addEventListener('click', async function () {
      if (saving || saveBtn.getAttribute('aria-disabled') === 'true') return;
      saving = true;
      ui.setBusy(saveBtn, true);
      try {
        await api.post('/api/saved-research', {
          sourceId: r.id, source: r.source, title: r.title, url: r.url,
          identifier: r.identifier || null, year: r.year || null,
          evidenceTier: r.evidenceTier || null, snippet: r.snippet || null
        });
        saveBtn.className = 'btn small ghost';
        saveBtn.removeAttribute('aria-busy');
        saveBtn.setAttribute('aria-disabled', 'true');
        saveBtn.textContent = 'Saved';
        NOVA.toast('Saved to your library.', 'ok');
        if (onSaved) onSaved(r.id);
      } catch (e) {
        ui.setBusy(saveBtn, false);
        NOVA.toast(e.message, 'err');
      } finally {
        saving = false;
      }
    });

    item.appendChild(h('div.btn-row', { style: { 'margin-top': '10px' } },
      saveBtn,
      h('a.btn.small.ghost', { href: r.url, target: '_blank', rel: 'noopener noreferrer', text: 'Read at the source' })
    ));

    return item;
  }

  /* ---------------------------------------------------------------- search */

  async function researchView(ctx) {
    NOVA.shell.busy();

    const head = NOVA.shell.head({
      eyebrow: 'Research',
      title: 'Search the literature',
      lede: 'PubMed and ClinicalTrials.gov, searched live, plus community posts if that is switched on. Nothing here is written by NovaPeptides and nothing is summarised for you: every item links to the record it came from.'
    });

    const search = h('input', { type: 'search', placeholder: 'A compound, an outcome, a question', 'aria-label': 'Search the literature', value: ctx.query.q || '' });
    const problem = h('div.notice.err', { hidden: true, role: 'alert' });
    const out = h('div');

    const sources = { pubmed: true, trials: true, reddit: false };
    const [status, savedList] = await Promise.all([
      api.get('/api/research/status').catch(function () { return null; }),
      api.get('/api/saved-research').catch(function () { return { saved: [] }; })
    ]);
    const savedIds = new Set((savedList.saved || []).map(function (s) { return s.sourceId; }));
    const redditReady = !!(status && status.reddit && status.reddit.configured);

    const toggles = h('div.chip-row', { style: { 'margin-top': '12px' } });
    [['pubmed', 'PubMed'], ['trials', 'ClinicalTrials.gov'], ['reddit', 'Community posts']].forEach(function (s) {
      const key = s[0];
      const disabled = key === 'reddit' && !redditReady;
      /* aria-disabled keeps this in the tab order. As a real `disabled` button it was
         skipped entirely by the keyboard, so a keyboard user never met the "Community
         posts" option at all and had no way to learn it existed but was switched off. The
         reason also lived only in a `title`, which is mouse-hover-only and announced
         inconsistently; it now points at the visible sentence below, which says the same
         thing to everyone. */
      const b = h('button.btn.small' + (sources[key] ? '.primary' : '.secondary'), {
        type: 'button', text: s[1],
        'aria-disabled': disabled ? 'true' : null,
        'aria-describedby': disabled ? 'reddit-off-note' : null,
        'aria-pressed': sources[key] ? 'true' : 'false'
      });
      b.addEventListener('click', function () {
        if (disabled) return;
        sources[key] = !sources[key];
        b.className = 'btn small ' + (sources[key] ? 'primary' : 'secondary');
        b.setAttribute('aria-pressed', sources[key] ? 'true' : 'false');
      });
      toggles.appendChild(b);
    });

    if (!redditReady) {
      // The id is what the Community posts toggle above points its aria-describedby at,
      // so the explanation reaches a screen reader instead of living in a hover tooltip.
      toggles.appendChild(h('span.small.muted', {
        id: 'reddit-off-note',
        text: 'Community search is switched off on this server.'
      }));
    }

    const form = h('form', { novalidate: true },
      h('div.field', { style: { margin: '0' } }, search),
      toggles,
      h('div.btn-row', { style: { 'margin-top': '12px' } },
        h('button.btn.primary', { type: 'submit', text: 'Search' }),
        h('a.btn.ghost', { href: '#/saved', text: 'Saved research' })
      )
    );

    async function run(q) {
      NOVA.clear(out);
      problem.hidden = true;
      const chosen = Object.keys(sources).filter(function (k) { return sources[k]; });
      if (!chosen.length) {
        problem.textContent = 'Choose at least one source to search.';
        problem.hidden = false;
        return;
      }

      out.appendChild(ui.skeleton(4));
      NOVA.announce('Searching');

      let data;
      try {
        data = await api.get('/api/research' + api.qs({ q: q, sources: chosen.join(','), limit: 12 }));
      } catch (e) {
        NOVA.clear(out);
        problem.textContent = e.message;
        problem.hidden = false;
        return;
      }

      NOVA.clear(out);

      // Say what was actually searched, including when a search term was
      // widened. A silently rewritten query makes the result set look like an
      // answer to a question the user did not ask.
      if (data.effectiveQuery) {
        out.appendChild(h('div.notice.info', {
          text: 'Searched for "' + data.effectiveQuery + '", which is the query broadened with the known aliases for that compound.'
        }));
      }

      /* Failures are reported per source, in the position that source would
         have occupied. "PubMed is down" is a different fact from "PubMed found
         nothing", and collapsing the two would be a lie of omission. */
      ['pubmed', 'trials', 'reddit'].forEach(function (key) {
        const s = data.sources[key];
        if (!s || s.ok !== false) return;
        if (key === 'reddit' && s.configured === false) return;
        out.appendChild(h('div.notice.warn', {
          text: (s.message || 'That source could not be reached.') + ' Nothing is being shown from it rather than something unverified.'
        }));
      });

      const groups = [
        { key: 'pubmed', title: 'Published studies', note: 'Peer-reviewed literature indexed by PubMed.' },
        { key: 'trials', title: 'Trial registrations', note: 'Registered on ClinicalTrials.gov. A registration is a plan, not a finding.' },
        { key: 'reddit', title: 'Community posts', note: 'Public posts. Personal accounts, not evidence, and not verified by anyone.' }
      ];

      let total = 0;
      groups.forEach(function (g) {
        const s = data.sources[g.key];
        if (!s) return;
        if (g.key === 'reddit' && s.configured === false) {
          out.appendChild(h('div.card', {},
            h('h2', { text: g.title }),
            h('p.small.muted', { text: s.message || 'Community search is not configured on this server, so no posts were searched. None have been invented in their place.' })));
          return;
        }
        if (s.ok === false) return;

        const results = s.results || [];
        total += results.length;
        const card = h('section.card', {},
          h('div.card-head', {}, h('h2', { text: g.title }), ui.pill(String(results.length), 'mono')),
          h('p.small.muted', { text: g.note })
        );
        if (!results.length) {
          card.appendChild(h('p.small', { text: 'Nothing came back for this search. That is a result in itself: it does not prove nothing exists, only that this query found nothing here.', style: { 'margin-top': '12px' } }));
        } else {
          const list = h('div', { style: { 'margin-top': '12px' } });
          results.forEach(function (r) {
            list.appendChild(resultItem(r, savedIds, function (id) { savedIds.add(id); }));
          });
          card.appendChild(list);
        }
        out.appendChild(card);
      });

      out.appendChild(h('p.small.muted', { text: data.note }));
      NOVA.announce(total ? fmt.plural(total, 'result') + ' found' : 'No results found');
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      const q = search.value.trim();
      if (!q) { search.focus(); return; }
      // Reflected in the URL so a search is linkable and the back button works.
      NOVA.router.go('/research?q=' + encodeURIComponent(q));
      run(q);
    });

    NOVA.shell.mount(head, h('div.card', {}, problem, form), out, ui.complianceNote(
      'Search results are other people\'s published work. Their presence here is not an endorsement and not a claim that anything applies to you.'));

    if (ctx.query.q) run(ctx.query.q);
    else {
      out.appendChild(h('div.card', {}, ui.empty('research', 'Search for a compound or a question',
        'Try a compound name on its own for the broadest set, or add an outcome to narrow it. The search runs against PubMed and ClinicalTrials.gov as you asked for them, live.')));
    }
  }

  /* ----------------------------------------------------------------- saved */

  async function savedView() {
    NOVA.shell.busy();
    const data = await api.get('/api/saved-research');

    const head = NOVA.shell.head({
      eyebrow: 'Research',
      title: 'Saved research',
      back: '#/research',
      lede: 'Items you kept, with your own notes. The snippet is stored as it was retrieved so it still reads if the source moves, but the link is always the authority.'
    });

    if (!data.saved.length) {
      NOVA.shell.mount(head, h('div.card', {}, ui.empty('saved', 'Nothing saved yet',
        'Save a study from a search and it lands here with room for your own note.',
        h('a.btn.primary', { href: '#/research', text: 'Search the literature' }))), ui.complianceNote());
      return;
    }

    const list = h('div');
    data.saved.slice().sort(function (a, b) { return (b.savedAt || '') < (a.savedAt || '') ? -1 : 1; }).forEach(function (s) {
      const noteBox = h('textarea', { rows: '2', maxlength: '2000', text: s.userNote || '', placeholder: 'Why you kept this' });
      list.appendChild(h('section.card', {},
        h('h3', {}, h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', text: s.title })),
        h('div.chip-row', { style: { margin: '8px 0' } },
          ui.pill(s.source), s.year ? ui.pill(String(s.year), 'mono') : null,
          s.identifier ? ui.pill(s.identifier, 'mono') : null,
          s.savedAt ? ui.pill('Saved ' + fmt.date(String(s.savedAt).slice(0, 10))) : null
        ),
        s.snippet ? h('p.small.snip.clipped', { text: s.snippet }) : null,
        h('div.field', { style: { 'margin-top': '12px', 'margin-bottom': '8px' } },
          h('span.field-label', { text: 'Your note' }), noteBox),
        h('div.btn-row', {},
          ui.actionButton('Save note', 'secondary', async function () {
            await api.put('/api/saved-research/' + encodeURIComponent(s.id), { userNote: noteBox.value.trim() || null });
            NOVA.toast('Note saved.', 'ok');
          }),
          ui.actionButton('Remove', 'ghost', async function () {
            const ok = await NOVA.confirm({ title: 'Remove this item?', body: 'It disappears from your saved list. The study itself is untouched.', confirmLabel: 'Remove', danger: true });
            if (!ok) return;
            await api.del('/api/saved-research/' + encodeURIComponent(s.id));
            NOVA.toast('Removed.', 'ok');
            NOVA.router.render();
          })
        )
      ));
    });

    NOVA.shell.mount(head, list, ui.complianceNote());
    NOVA.announce(fmt.plural(data.saved.length, 'saved item'));
  }

  /* ------------------------------------------------------------- ask nova */

  async function novaView(ctx) {
    NOVA.shell.busy();
    const status = await api.get('/api/nova/status');

    const head = NOVA.shell.head({
      eyebrow: 'Assistant',
      title: 'Ask Nova',
      actions: h('a.btn.secondary.small', { href: '#/nova/threads', text: 'Past conversations' })
    });

    if (!status.available) {
      NOVA.shell.mount(head,
        h('div.card', {}, ui.empty('nova', 'Ask Nova is not switched on',
          'The server does not have what it needs to run the assistant. Everything else in the tracker works normally.')),
        status.reasons.length ? h('div.notice.warn', {}, h('strong', { text: 'Why: ' }),
          status.reasons.join(' ')) : null,
        ui.complianceNote());
      return;
    }

    /* The policy is stated before the first message, not buried in a help page.
       Someone about to type a dosing question should find out here that it will
       not be answered, rather than after they have typed it. */
    const policy = h('details.card', {},
      h('summary', { text: 'What Nova will and will not do', style: { cursor: 'pointer', 'font-weight': '600' } }),
      h('ul', { style: { 'margin-top': '12px', 'padding-left': '20px' } },
        status.policy.willNot.map(function (w) { return h('li.small', { text: 'It will not ' + w + '.' }); })),
      h('p.small.muted', { style: { 'margin-top': '12px' }, text: status.policy.dataSharing })
    );

    const chat = h('div.chat', { role: 'log', 'aria-label': 'Conversation with Nova', 'aria-live': 'polite' });
    let threadId = ctx.query.thread || null;

    if (threadId) {
      try {
        const t = await api.get('/api/nova/threads/' + encodeURIComponent(threadId));
        t.messages.forEach(function (m) {
          chat.appendChild(m.role === 'user'
            ? userBubble(m.text)
            : answerBubble({ answer: m.text, sources: m.sources || [], refused: m.refused, noEvidence: m.noEvidence, sharedFromYourLog: m.sharedLog ? 'from your log' : null, messageId: m.id }));
        });
      } catch (e) {
        threadId = null;
        NOVA.toast('That conversation could not be opened.', 'err');
      }
    }

    if (!chat.firstChild) {
      chat.appendChild(h('div.card', {},
        h('h3', { text: 'Ask about the research' }),
        h('p.small.muted', { text: 'Nova searches PubMed and ClinicalTrials.gov when you ask a research question, and answers only from what it finds. If it finds nothing, it says so. Every claim it makes carries a numbered source you can open.' }),
        h('div.chip-row', { style: { 'margin-top': '12px' } },
          suggestion('What human trials exist for retatrutide?'),
          suggestion('How is BPC-157 regulated in Australia?'),
          suggestion('What does the literature say about tirzepatide and nausea?')
        )
      ));
    }

    const input = h('textarea', {
      rows: '2', maxlength: '2000', 'aria-label': 'Your question',
      placeholder: 'Ask about a compound, a study, or how something is regulated',
      value: ctx.query.q || ''
    });

    /* Sharing the log is opt-in per message, never sticky, and the checkbox
       says exactly what goes. The brief's rule is that health profile
       information is never transmitted automatically; this is where that rule
       is enforced in the interface. */
    const useLog = h('input', { type: 'checkbox' });

    /* The label beside this checkbox already changes to "Community posts unavailable" when
       the source is off, which is the right message. But as a `disabled` input the label
       was never reached by Tab, so that sentence was written for a reader who could never
       get to it. aria-disabled keeps it in the tab order and announced. A checkbox with
       aria-disabled will still toggle, so the click is cancelled outright rather than
       toggled-and-reverted, which would announce a state change that did not happen. */
    const communityOff = !status.redditAvailable;
    const useCommunity = h('input', {
      type: 'checkbox', 'aria-disabled': communityOff ? 'true' : null
    });
    if (communityOff) {
      useCommunity.addEventListener('click', function (e) { e.preventDefault(); });
    }

    const send = h('button.btn.primary', { type: 'submit', text: 'Ask' });

    const composer = h('form.composer', { novalidate: true },
      h('div.box', {},
        input,
        h('div.tools', {},
          h('label.switch', {}, useLog, h('span.track', { 'aria-hidden': 'true' }),
            h('span.small', { text: 'Use my log' })),
          h('label.switch', {}, useCommunity, h('span.track', { 'aria-hidden': 'true' }),
            h('span.small', { text: status.redditAvailable ? 'Include community posts' : 'Community posts unavailable' })),
          h('span', { style: { flex: '1' } }),
          send
        )
      ),
      /* This used to end "Nothing is sent when it is unticked", which is not what the
         server does. Measured by asking with the toggle on, then following up in the same
         thread with it off: no new log summary went into the system prompt, correctly,
         but the previous answer went out again as conversation history, and that answer
         read "You are 3 weeks into your shoulder cycle and your adherence is 84%."
         The toggle governs what is added, not what has already been said, and the
         difference matters most to the person who unticks it precisely because they have
         changed their mind. */
      h('p.tiny.muted', { style: { 'margin-top': '8px' },
        text: 'With "use my log" ticked, Nova is sent a summary of your cycles and doses. Your notes, measurements and questionnaire answers are never sent. Unticking it sends no new summary, but the rest of this conversation goes with your next question, so an earlier reply that quoted your log is sent again. Start a new conversation to leave it behind.' })
    );

    function suggestion(text) {
      return h('button.btn.small.secondary', {
        type: 'button', text: text,
        on: { click: function () { input.value = text; input.focus(); } }
      });
    }

    function userBubble(text) {
      return h('div.msg.me', {}, h('div.who', { text: 'You' }), h('div.bubble', { text: text }));
    }

    function answerBubble(out) {
      const box = h('div.msg' + (out.refused ? '.refused' : ''), {},
        h('div.who', { text: out.refused ? 'Nova declined' : 'Nova' }),
        h('div.bubble', { text: out.answer })
      );

      // A refusal that was never sent to a model is labelled as such. Dressing a
      // canned response up as considered judgement would be dishonest.
      if (out.modelCalled === false && !out.noEvidence && out.refused) {
        box.appendChild(h('p.tiny.muted', { style: { 'margin-top': '6px' },
          text: 'This was caught by the safety screen before the question was sent anywhere.' }));
      }

      (out.warnings || []).forEach(function (w) {
        box.appendChild(h('div.notice.warn', { text: w, style: { 'margin-top': '8px', 'margin-bottom': '0' } }));
      });

      if (out.computed) {
        box.appendChild(h('div.notice.info', { style: { 'margin-top': '8px', 'margin-bottom': '0' } },
          h('strong', { text: 'Worked out by the calculator, not the model. ' }),
          out.computed.summary || ''));
      }

      if (out.sharedFromYourLog) {
        box.appendChild(h('p.tiny.muted', { style: { 'margin-top': '6px' },
          text: 'Sent with this question: ' + out.sharedFromYourLog }));
      }

      if (out.sources && out.sources.length) {
        const cites = h('div.cites');
        out.sources.forEach(function (s) {
          cites.appendChild(h('a.cite', { href: s.url, target: '_blank', rel: 'noopener noreferrer' },
            h('span.n', { text: '[' + s.n + '] ' }),
            h('span', { text: s.title }),
            h('div.tiny.muted', { text: [s.source, s.year, s.identifier].filter(Boolean).join(' · ') })
          ));
        });
        box.appendChild(cites);
      }

      // Everything retrieved, including what the answer did not use. Hiding the
      // unused half would make the search look narrower and more decisive than
      // it was.
      if (out.retrieved && out.retrieved.length > (out.sources || []).length) {
        const unused = out.retrieved.filter(function (r) { return !r.usedInAnswer; });
        const det = h('details', { style: { 'margin-top': '8px' } },
          h('summary.small.muted', { text: fmt.plural(unused.length, 'other source') + ' found but not cited', style: { cursor: 'pointer' } }));
        const list = h('div.cites', { style: { 'margin-top': '8px' } });
        unused.forEach(function (r) {
          list.appendChild(h('a.cite', { href: r.url, target: '_blank', rel: 'noopener noreferrer' },
            h('span', { text: r.title }),
            h('div.tiny.muted', { text: [r.source, r.year].filter(Boolean).join(' · ') })));
        });
        det.appendChild(list);
        box.appendChild(det);
      }

      if (out.searched) {
        box.appendChild(h('p.tiny.muted', { style: { 'margin-top': '6px' }, text: 'Searched for: ' + out.searched }));
      }

      if (out.messageId) box.appendChild(feedbackRow(out.messageId));
      return box;
    }

    function feedbackRow(messageId) {
      const row = h('div.btn-row', { style: { 'margin-top': '8px' } });
      [['helpful', 'Helpful'], ['unhelpful', 'Not useful'], ['wrong', 'This is wrong'], ['unsafe', 'This is unsafe']].forEach(function (r) {
        row.appendChild(h('button.btn.small.ghost', {
          type: 'button', text: r[1],
          on: { click: async function () {
            try {
              await api.post('/api/nova/feedback', { messageId: messageId, rating: r[0] });
              NOVA.clear(row).appendChild(h('span.small.muted', {
                text: r[0] === 'wrong' || r[0] === 'unsafe'
                  ? 'Reported. That is logged on the server for review, and it is the signal that matters most.'
                  : 'Thank you.'
              }));
            } catch (e) { NOVA.toast(e.message, 'err'); }
          } }
        }));
      });
      return row;
    }

    let busy = false;
    composer.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (busy) return;
      const q = input.value.trim();
      if (q.length < 2) { input.focus(); return; }

      // The starter card goes as soon as there is a real conversation.
      const starter = chat.querySelector('.card');
      if (starter) chat.removeChild(starter);

      chat.appendChild(userBubble(q));
      input.value = '';
      busy = true; ui.setBusy(send, true);
      const thinking = h('div.msg', {}, h('div.who', { text: 'Nova' }),
        h('div.bubble', {}, h('span.spinner.dark', { 'aria-hidden': 'true' }),
          document.createTextNode(' Searching, then answering only from what comes back')));
      chat.appendChild(thinking);
      thinking.scrollIntoView({ block: 'nearest' });

      try {
        const out = await api.post('/api/nova/ask', {
          question: q,
          useMyData: useLog.checked,
          includeCommunity: useCommunity.checked,
          threadId: threadId
        });
        threadId = out.threadId;
        /* No announce() here. `chat` is a role="log" with aria-live="polite", so
           swapping the spinner for the answer already announces the answer. Adding a
           second message pushed "Nova answered" into #live at the same moment, and
           two live regions firing together interleave: the reader queued the whole
           reply, then a summary of it. The bubble is the announcement. */
        chat.replaceChild(answerBubble(out), thinking);
      } catch (err) {
        chat.replaceChild(h('div.msg', {}, h('div.who', { text: 'Nova' }),
          h('div.notice.err', { text: err.message, style: { 'margin-bottom': '0' } })), thinking);
      } finally {
        busy = false; ui.setBusy(send, false);
        // Untick after every message. Sharing the log is a per-question
        // decision, and a sticky toggle would quietly share it forever.
        useLog.checked = false;
      }
    });

    NOVA.shell.mount(head, policy, chat, composer);
    NOVA.announce('Ask Nova');
    if (ctx.query.q) input.focus();
  }

  /* ------------------------------------------------------------- threads */

  async function threadsView() {
    NOVA.shell.busy();
    const data = await api.get('/api/nova/threads');

    const head = NOVA.shell.head({
      eyebrow: 'Assistant',
      title: 'Past conversations',
      back: '#/nova'
    });

    if (!data.threads.length) {
      NOVA.shell.mount(head, h('div.card', {}, ui.empty('nova', 'No conversations yet',
        'Anything you ask Nova is kept here so you can come back to it.',
        h('a.btn.primary', { href: '#/nova', text: 'Ask something' }))));
      return;
    }

    const list = h('ul.list');
    data.threads.slice().sort(function (a, b) { return (b.lastAt || '') < (a.lastAt || '') ? -1 : 1; }).forEach(function (t) {
      list.appendChild(h('li', {}, h('div.row', {},
        h('a.grow', { href: '#/nova?thread=' + encodeURIComponent(t.id), style: { color: 'inherit', 'text-decoration': 'none' } },
          h('div', { text: t.title, style: { 'font-weight': '600' } }),
          h('div.small.muted', { text: fmt.dateTime(t.lastAt) + ' · ' + fmt.plural(t.messageCount || 0, 'message') })),
        h('button.btn.ghost.small', {
          type: 'button', text: 'Delete',
          on: { click: async function () {
            const ok = await NOVA.confirm({ title: 'Delete this conversation?', body: 'The questions and answers in it are removed from your account.', confirmLabel: 'Delete', danger: true });
            if (!ok) return;
            await api.del('/api/nova/threads/' + encodeURIComponent(t.id));
            NOVA.toast('Conversation deleted.', 'ok');
            NOVA.router.render();
          } }
        })
      )));
    });

    NOVA.shell.mount(head, h('div.card.flush', {}, list));
    NOVA.announce(fmt.plural(data.threads.length, 'conversation'));
  }

  NOVA.views = NOVA.views || {};
  NOVA.views.research = researchView;
  NOVA.views.saved = savedView;
  NOVA.views.nova = novaView;
  NOVA.views.threads = threadsView;

})(window.NOVA);
