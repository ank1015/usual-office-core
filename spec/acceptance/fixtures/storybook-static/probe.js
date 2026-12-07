// The fixture's probe: a build script that tries to read the app's document.
(function () {
  var name = 'none';
  try {
    void parent.document.title;
  } catch (e) {
    name = e && e.name ? e.name : String(e);
  }
  parent.postMessage({ type: 'fixture:parent-access', name: name }, '*');
})();
