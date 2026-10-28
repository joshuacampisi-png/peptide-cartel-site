/* =====================================================================
   Peptide Cartel review form, optional photo handling.

   This is an EXTERNAL script on purpose. The review form is served under
   /api/review, and every /api/* response carries a strict CSP
   (script-src 'self', no 'unsafe-inline') meant for the health-data tracker.
   That policy silently blocks any INLINE <script>, which is exactly why an
   earlier inline version never ran and photos never attached. A same-origin
   external file IS allowed by 'self', so this runs.

   The review submit itself is a native form POST that needs no JavaScript, so
   it cannot be broken by this file failing to load. This ONLY handles the
   optional photo: it compresses the image and uploads it on its OWN request,
   dropping just a short id into the hidden field so the review submit body stays
   tiny and reliable. While a photo uploads, submit is disabled and a bar shows;
   if anything about the photo fails, the review still submits without it.
   ===================================================================== */
(function () {
  'use strict';
  function init() {
    try {
      var form = document.getElementById('rvForm');
      var photoEl = document.getElementById('photo');
      var field = document.getElementById('photoField');
      var preview = document.getElementById('preview');
      var status = document.getElementById('photoStatus');
      var tokenEl = document.querySelector('input[name=token]');
      if (!form || !photoEl || !field) return;
      var pending = null, submitting = false;
      var submitBtn = document.getElementById('submit');
      var bar = document.getElementById('photoBar');
      var submitOrig = submitBtn ? submitBtn.innerHTML : '';
      function setStatus(msg, color) { if (status) { status.textContent = msg; status.style.color = color || '#7a8a80'; } }
      // While a photo uploads, show the bar and DISABLE submit so the review can
      // never be sent before the image is fully in.
      function setBusy(on) {
        if (bar) bar.style.display = on ? 'block' : 'none';
        if (submitBtn) {
          submitBtn.disabled = on;
          if (on) submitBtn.textContent = 'Uploading photo…'; else submitBtn.innerHTML = submitOrig;
        }
      }
      // Compress a chosen file and upload it on its own request; resolve the stored
      // photo id (or null). Never throws. Robust across real phone photos: it tries a
      // canvas compress (also converts HEIC to JPEG when the browser can decode it),
      // and if the canvas fails or yields nothing usable, it FALLS BACK to sending the
      // original image bytes so a valid jpeg/png/webp still attaches.
      function uploadPhoto(f) {
        return new Promise(function (resolve) {
          if (!f) { resolve(null); return; }
          var done = false;
          function finish(v) { if (done) return; done = true; resolve(v); }
          // Hard ceiling so it can NEVER hang: if anything stalls (a stalled network,
          // an image that never fires load/error), give up after 25s and let the review
          // submit without the photo. This is the fix for "uploading for 5 minutes".
          var guard = setTimeout(function () { finish(null); }, 25000);
          function settle(v) { clearTimeout(guard); finish(v); }

          // POST the (small, compressed) photo with its OWN abort timeout + one retry,
          // so a single stalled request cannot wedge the whole thing.
          function post(url, attempt) {
            if (done) return;
            if (!url || url.slice(0, 11) !== 'data:image/') { settle(null); return; }
            var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            var to = setTimeout(function () { try { if (ctrl) ctrl.abort(); } catch (e) {} }, 12000);
            try {
              if (preview && attempt === 1) preview.innerHTML = '<img src="' + url + '" alt="preview">';
              var b = 'token=' + encodeURIComponent(tokenEl ? tokenEl.value : '') + '&photo=' + encodeURIComponent(url);
              fetch('/api/review/photo', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b, signal: ctrl ? ctrl.signal : undefined })
                .then(function (r) { return r.json(); })
                .then(function (j) { clearTimeout(to); if (j && j.ok && j.id) settle(j.id); else if (attempt < 2 && !done) setTimeout(function () { post(url, attempt + 1); }, 600); else settle(null); })
                .catch(function () { clearTimeout(to); if (attempt < 2 && !done) setTimeout(function () { post(url, attempt + 1); }, 600); else settle(null); });
            } catch (e2) { clearTimeout(to); settle(null); }
          }

          var rd = new FileReader();
          rd.onload = function () {
            var original = String(rd.result || '');
            var origOk = /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(original);
            // Only fall back to the raw original if it is a sane size (~4.5MB image);
            // pushing a huge original is exactly what makes an upload crawl.
            var origUsable = origOk && original.length < 6000000;
            var img = new Image();
            img.onload = function () {
              var url = null;
              try {
                if (img.width > 0 && img.height > 0) {
                  var TARGET = 110000;
                  function render(maxDim, q) {
                    var w = img.width, h = img.height;
                    if (w > h && w > maxDim) { h = Math.round(h * maxDim / w); w = maxDim; }
                    else if (h > maxDim) { w = Math.round(w * maxDim / h); h = maxDim; }
                    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
                    cv.getContext('2d').drawImage(img, 0, 0, w, h);
                    return cv.toDataURL('image/jpeg', q);
                  }
                  var maxDim = 1000, q = 0.8; url = render(maxDim, q);
                  while (url && url.length > TARGET && q > 0.32) { q -= 0.12; url = render(maxDim, q); }
                  while (url && url.length > TARGET && maxDim > 480) { maxDim = Math.round(maxDim * 0.8); url = render(maxDim, 0.6); }
                }
              } catch (err) { url = null; }
              // Canvas failed or produced junk -> send the original if the server can read it.
              if (!url || url.length < 50 || url.slice(0, 11) !== 'data:image/') { url = origUsable ? original : null; }
              post(url, 1);
            };
            // Browser could not decode it for canvas -> try the original bytes directly.
            img.onerror = function () { post(origUsable ? original : null, 1); };
            img.src = original;
          };
          rd.onerror = function () { settle(null); };
          rd.readAsDataURL(f);
        });
      }
      // Start the upload as soon as a photo is chosen; disable submit + show the
      // bar until it is fully in, then re-enable with a green confirmation.
      photoEl.addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        field.value = ''; if (preview) preview.innerHTML = '';
        if (!f) { pending = null; setBusy(false); setStatus('', ''); return; }
        setBusy(true); setStatus('Loading your photo…', '#7a8a80');
        pending = uploadPhoto(f);
        pending.then(function (id) {
          setBusy(false);
          if (id) { field.value = id; setStatus('Photo added ✓', '#157a42'); }
          else { field.value = ''; setStatus('Photo could not attach, but your review will still send.', '#b0261a'); }
        });
      });
      // Guard the submit: if a photo was chosen but is not attached yet (someone
      // taps submit before the upload finishes), FINISH the upload first, then
      // submit. Guarantees the photo is included; body stays tiny.
      form.addEventListener('submit', function (e) {
        if (submitting) return;
        var f = photoEl.files && photoEl.files[0];
        if (!f || field.value) return;
        e.preventDefault(); submitting = true;
        setBusy(true); setStatus('Attaching your photo…', '#7a8a80');
        (pending || uploadPhoto(f)).then(function (id) { if (id) field.value = id; form.submit(); });
      });
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
