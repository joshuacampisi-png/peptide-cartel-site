/* Says out loud when the deployment cannot keep anything.

   Why this exists: the tracker runs on two storage drivers. With Postgres behind it,
   what a member types is kept. Without one it falls back to a file driver, and on a
   serverless host that file lives in a scratch directory that is thrown away. Both of
   those look and feel identical from inside the app: same screens, same signup, same
   green tick when a dose is logged. The only difference shows up later, when everything
   the person entered is gone and nothing ever warned them.

   So the banner is driven by what the server actually reports, not by a flag somebody
   has to remember to set. /api/health computes `durable` as storage === 'postgres', so
   this turns itself off the moment a real database is attached and there is no separate
   step to forget. A flag would have been fewer lines and would have been wrong: the
   failure mode of a flag is that it stays switched on after the database arrives, and a
   permanent false alarm is a banner people stop reading.

   Deliberately not dismissible. The event this is here to prevent is somebody opening
   the link, liking the app, and typing their real health history into it, and a notice
   with a close button does not survive that.

   Loaded before the application scripts and independent of them. It shares no state with
   the app, so if it throws, it throws on its own and the tracker still starts. */
(function () {
  'use strict';

  function render() {
    if (document.getElementById('dur-banner')) return;

    var el = document.createElement('div');
    el.id = 'dur-banner';
    el.className = 'dur-banner';

    var strong = document.createElement('b');
    strong.textContent = 'Preview build. ';
    el.appendChild(strong);

    // textContent rather than innerHTML. Nothing here comes from the network, and it is
    // going to stay that way, but this element is inserted before the app has drawn
    // anything and it is not the place to open an HTML sink.
    el.appendChild(document.createTextNode(
      'This copy has no database attached, so accounts, doses and notes are held ' +
      'temporarily and can disappear at any time. Have a look around, but please do ' +
      'not put real health information in yet.'
    ));

    /* After the skip link, not before it. The banner holds nothing focusable, so it
       cannot intercept the first Tab, but "skip to content" is meant to be the first
       thing in the document and there is no reason to make it the second. */
    var skip = document.getElementById('skip-link');
    if (skip && skip.parentNode === document.body) {
      document.body.insertBefore(el, skip.nextSibling);
    } else {
      document.body.insertBefore(el, document.body.firstChild);
    }
  }

  function check() {
    // Same origin, and credentials are irrelevant here: /api/health is public and says
    // nothing about who is asking.
    fetch('/api/health', { headers: { accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (h) {
        /* Strictly false. A health response that omits the field, or a body that failed
           to parse, is an unknown rather than a durable store, and an unknown is not
           grounds for telling a member their data is about to vanish. The banner claims
           something specific and it should only appear when the server has actually
           said it. */
        if (h && h.durable === false) render();
      })
      .catch(function () { /* Offline or the API is down. The app has its own error path. */ });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', check);
  } else {
    check();
  }
})();
