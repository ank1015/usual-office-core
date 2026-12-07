// The first script of a Storybook build's frame (CANVAS-IO-018), as text. It runs in the
// sandboxed frame, before the build's own scripts:
// - `fetch` of a path on the base answers from the folder's files (`__UO_SB__.files`);
// - a style sheet link a script adds on the base is given its inlined text and fires `load`;
// - Vite's preload errors are not fatal (its modules come through the import map);
// - `{ type: 'uo:sb-capture', id }` from the app answers `uo:sb-captured` with the shown story:
//   the root's markup without scripts or framework ids, the CSS rules that can apply to it
//   (with their @media, @supports and @container wrappers, layers flattened, the keyframes and
//   @font-face rules it uses), at most 400 KB, and the custom properties it uses resolved in
//   light and, where the build has one, dark.

export const AGENT = String.raw`(function () {
  var cfg = window.__UO_SB__ || { base: '', files: {}, sheets: {} };
  var base = cfg.base;
  function pathOf(url) {
    try {
      var u = new URL(url, base);
      if (u.href.indexOf(base) !== 0) return undefined;
      return decodeURIComponent(u.pathname.slice(1));
    } catch (e) {
      return undefined;
    }
  }
  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : input && input.url;
    var path = url === undefined ? undefined : pathOf(url);
    if (path !== undefined) {
      if (Object.prototype.hasOwnProperty.call(cfg.files, path)) {
        var type = /\.json$/i.test(path) ? 'application/json' : /\.css$/i.test(path) ? 'text/css' : 'text/plain';
        return Promise.resolve(new Response(cfg.files[path], { status: 200, headers: { 'content-type': type } }));
      }
      return Promise.resolve(new Response('', { status: 404 }));
    }
    return realFetch(input, init);
  };
  addEventListener('vite:preloadError', function (e) { e.preventDefault(); });
  new MutationObserver(function (records) {
    records.forEach(function (r) {
      r.addedNodes.forEach(function (n) {
        if (!(n instanceof HTMLLinkElement)) return;
        var path = pathOf(n.href);
        if (path === undefined) return;
        if (/stylesheet/.test(n.rel) && cfg.sheets[path] !== undefined) {
          var style = document.createElement('style');
          style.textContent = cfg.sheets[path];
          n.after(style);
        }
        setTimeout(function () { n.dispatchEvent(new Event('load')); });
      });
    });
  }).observe(document.documentElement, { childList: true, subtree: true });

  var FRAMEWORK = /^(data-reactroot|data-react-|data-v-|_ngcontent|_nghost|ng-version|data-svelte)/;
  var LIMIT = 400 * 1024;
  function storyRoot() {
    var root = document.querySelector('#storybook-root') || document.querySelector('#root');
    if (root && root.children.length) return root;
    var best = null, area = 0;
    Array.prototype.forEach.call(document.body.children, function (el) {
      if (el.tagName === 'SCRIPT') return;
      var r = el.getBoundingClientRect();
      if (r.width * r.height > area) { area = r.width * r.height; best = el; }
    });
    return best || root;
  }
  function clean(root) {
    var copy = root.cloneNode(true);
    copy.querySelectorAll('script').forEach(function (s) { s.remove(); });
    [copy].concat(Array.prototype.slice.call(copy.querySelectorAll('*'))).forEach(function (el) {
      Array.prototype.slice.call(el.attributes).forEach(function (a) {
        if (FRAMEWORK.test(a.name)) el.removeAttribute(a.name);
      });
    });
    return copy.innerHTML.trim();
  }
  function matches(root, selectorText) {
    return selectorText.split(',').some(function (sel) {
      if (/(^|[\s>+~])(:root|html|body)\b/.test(sel)) return false;
      var bare = sel.replace(/::?[a-zA-Z-]+(\([^)]*\))?/g, '').trim() || '*';
      try {
        return root.querySelector(bare) !== null;
      } catch (e) {
        return false;
      }
    });
  }
  function collect(root) {
    var out = [], size = 0, keyframes = [], faces = [], dark = {};
    function walk(rules, into, isDark) {
      Array.prototype.forEach.call(rules, function (rule) {
        if (typeof CSSStyleRule !== 'undefined' && rule instanceof CSSStyleRule) {
          if (isDark || /dark/i.test(rule.selectorText)) {
            for (var i = 0; i < rule.style.length; i++) {
              var name = rule.style[i];
              if (name.indexOf('--') === 0) dark[name] = rule.style.getPropertyValue(name).trim();
            }
          }
          if (matches(root, rule.selectorText)) into.push(rule.cssText);
        } else if (rule.cssRules && (rule.conditionText !== undefined || rule.media)) {
          var inner = [];
          var darkMedia = /prefers-color-scheme:\s*dark/.test(rule.conditionText || '');
          walk(rule.cssRules, inner, isDark || darkMedia);
          if (inner.length) {
            var head = rule.cssText.slice(0, rule.cssText.indexOf('{')).trim();
            into.push(head + '{' + inner.join('') + '}');
          }
        } else if (typeof CSSLayerBlockRule !== 'undefined' && rule instanceof CSSLayerBlockRule) {
          walk(rule.cssRules, into, isDark);
        } else if (typeof CSSKeyframesRule !== 'undefined' && rule instanceof CSSKeyframesRule) {
          keyframes.push(rule);
        } else if (typeof CSSFontFaceRule !== 'undefined' && rule instanceof CSSFontFaceRule) {
          faces.push(rule);
        }
      });
    }
    Array.prototype.forEach.call(document.styleSheets, function (sheet) {
      try {
        walk(sheet.cssRules, out, false);
      } catch (e) {
        /* A sheet the frame cannot read. */
      }
    });
    var kept = [];
    out.forEach(function (text) {
      if (size + text.length > LIMIT) return;
      size += text.length;
      kept.push(text);
    });
    var css = kept.join('\n');
    keyframes.forEach(function (k) {
      if (css.indexOf(k.name) >= 0 && size + k.cssText.length <= LIMIT) {
        kept.push(k.cssText);
        size += k.cssText.length;
      }
    });
    var families = {};
    [root].concat(Array.prototype.slice.call(root.querySelectorAll('*'))).forEach(function (el) {
      getComputedStyle(el).fontFamily.split(',').forEach(function (f) {
        families[f.trim().replace(/^["']|["']$/g, '').toLowerCase()] = true;
      });
    });
    faces.forEach(function (f) {
      var family = f.style.getPropertyValue('font-family').trim().replace(/^["']|["']$/g, '').toLowerCase();
      if (families[family] && size + f.cssText.length <= LIMIT) {
        kept.push(f.cssText);
        size += f.cssText.length;
      }
    });
    css = kept.join('\n');
    var names = {}, queue = [];
    function scan(text) {
      var re = /var\(\s*(--[\w-]+)/g, m;
      while ((m = re.exec(text))) if (!names[m[1]]) { names[m[1]] = true; queue.push(m[1]); }
    }
    scan(css);
    var light = {}, darkUsed = {};
    var rootStyle = getComputedStyle(document.documentElement);
    while (queue.length) {
      var name = queue.shift();
      var value = rootStyle.getPropertyValue(name).trim();
      if (value) { light[name] = value; scan(value); }
      if (dark[name] !== undefined) { darkUsed[name] = dark[name]; scan(dark[name]); }
    }
    return { css: css, light: light, dark: darkUsed };
  }
  addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d !== 'object' || d.type !== 'uo:sb-capture') return;
    var root = storyRoot();
    var reply = { type: 'uo:sb-captured', id: d.id, html: '', css: '', light: {}, dark: {} };
    if (root) {
      var got = collect(root);
      reply.html = clean(root);
      reply.css = got.css;
      reply.light = got.light;
      reply.dark = got.dark;
    }
    parent.postMessage(reply, '*');
  });
})();`;
