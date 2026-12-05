// The client: the objects a script or a page works with (api.d.ts), as thin handles. Each holds
// only what names it (a workbook's ID, a sheet, an address, a table…); each property read and
// method call is one call to the host, `call(method, args)`, its arguments and result JSON. It is
// plain JavaScript (ES2020, no imports), shipped as text (src/generated.ts's CLIENT) and run
// where scripts and pages run: QuickJS in the Worker, a page's frame in the app. Evaluated, it
// defines `globalThis.__usual` (see the end of this file).
//
// Two modes: in a script, `call` gives the value (or throws), except for `workbooks.*` and
// `page.preview`, which the server answers with promises; in a page, every `call` gives a
// promise, and only the Page* part of the API is there.

(function (global) {
  'use strict';

  const REF = Symbol('usual.ref');
  const CX = Symbol('usual.context');
  const KNOWN = Symbol('usual.known');
  const LISTENERS = Symbol('usual.listeners');

  /** `fn` of a value, or of what a promise gives. */
  function then(value, fn) {
    return value !== null && typeof value === 'object' && typeof value.then === 'function'
      ? value.then(fn)
      : fn(value);
  }

  function callOf(handle, method, args) {
    const given = (args || []).slice();
    // What is left out is not sent: JSON would make it null, which some calls take as a value.
    while (given.length > 0 && given[given.length - 1] === undefined) given.pop();
    return handle[CX].call(method, [handle[REF]].concat(given));
  }

  // ─── Unknown members ──────────────────────────────────────────────────────────────────────

  /** What a page has of each kind of handle (api.d.ts's Page* interfaces). */
  const PAGE = {
    Workbook: ['name', 'sheets', 'sheet', 'range', 'doc', 'onChange'],
    Sheet: ['name', 'range', 'usedRange', 'table', 'tables'],
    Range: [
      'address',
      'rowCount',
      'columnCount',
      'values',
      'formulas',
      'text',
      'setValues',
      'clear',
      'cell',
      'row',
      'column',
      'offset',
      'resize',
    ],
    Table: ['name', 'headers', 'rows', 'range', 'dataRange', 'column', 'addRows'],
    Doc: ['name', 'text', 'markdown', 'paragraphs'],
  };

  /** Names other code asks any object for (await, printing, test libraries): never an error. */
  const PASS = new Set([
    'then',
    'toJSON',
    'inspect',
    'nodeType',
    'tagName',
    'asymmetricMatch',
    '$$typeof',
    'length',
    'size',
    'prototype',
  ]);

  /** Names from Office.js, Apps Script and habit, and what this API calls them. */
  const ALIASES = {
    getvalues: 'values',
    getvalue: 'values',
    value: 'values',
    setvalue: 'setValues',
    setformula: 'setValues',
    setformulas: 'setValues',
    getformulas: 'formulas',
    getformula: 'formulas',
    formula: 'formulas',
    getdisplayvalues: 'text',
    getdisplayvalue: 'text',
    displayvalues: 'text',
    gettext: 'text',
    getrange: 'range',
    getrangebyname: 'range',
    getcell: 'cell',
    getusedrange: 'usedRange',
    getdatarange: 'usedRange',
    getlastrow: 'usedRange',
    getlastcolumn: 'usedRange',
    getsheetbyname: 'sheet',
    getsheet: 'sheet',
    getitem: 'sheet',
    getsheets: 'sheets',
    worksheets: 'sheets',
    getactivesheet: 'sheets',
    getname: 'name',
    getaddress: 'address',
    getoffsetrange: 'offset',
    getresizedrange: 'resize',
    getrow: 'row',
    getcolumn: 'column',
    getrowcount: 'rowCount',
    getnumrows: 'rowCount',
    getcolumncount: 'columnCount',
    getnumcolumns: 'columnCount',
    clearcontent: 'clear',
    clearcontents: 'clear',
    clearformat: 'clear',
    clearformats: 'clear',
    insertrow: 'insertRows',
    insertrowsbefore: 'insertRows',
    insertrowsafter: 'insertRows',
    insertrowbefore: 'insertRows',
    insertrowafter: 'insertRows',
    deleterow: 'deleteRows',
    insertcolumn: 'insertColumns',
    insertcolumnsbefore: 'insertColumns',
    insertcolumnsafter: 'insertColumns',
    deletecolumn: 'deleteColumns',
    setbackground: 'setFormat',
    setbackgroundcolor: 'setFormat',
    setfontweight: 'setFormat',
    setfontcolor: 'setFormat',
    setfontsize: 'setFormat',
    setfontfamily: 'setFormat',
    sethorizontalalignment: 'setFormat',
    format: 'setFormat',
    setnumberformats: 'setNumberFormat',
    numberformats: 'setNumberFormat',
    setborder: 'setBorders',
    autofit: 'autofitColumns',
    autoresizecolumns: 'autofitColumns',
    autoresizecolumn: 'autofitColumns',
    setcolumnwidths: 'setColumnWidth',
    setrowheights: 'setRowHeight',
    mergecells: 'merge',
    gettables: 'tables',
    gettable: 'table',
    getcharts: 'charts',
    insertsheet: 'addSheet',
    addworksheet: 'addSheet',
    add: 'addSheet',
    deletesheet: 'delete',
    remove: 'delete',
    setname: 'rename',
    copy: 'duplicate',
    getrows: 'rows',
    addrow: 'addRows',
    appendrow: 'addRows',
    getheaders: 'headers',
    getheaderrowrange: 'range',
    getdatabodyrange: 'dataRange',
    sethtml: 'setHtml',
    gethtml: 'html',
    getcomments: 'comments',
    setnote: 'setNote',
    getnamedranges: 'names',
    describe: 'describe',
    // Documents: Office.js's Word names, and habit.
    getdocument: 'doc',
    document: 'doc',
    adddocument: 'addDoc',
    documents: 'docs',
    body: 'paragraphs',
    getbody: 'paragraphs',
    html: 'markdown',
    content: 'markdown',
    setcontent: 'setMarkdown',
    insertparagraph: ['insertParagraphAfter', 'appendParagraph'],
    addparagraph: ['insertParagraphAfter', 'appendParagraph'],
    appendmarkdown: 'insertMarkdown',
    search: 'find',
    findall: 'find',
    replaceall: 'replace',
    replacetext: 'replace',
    font: ['formatText', 'setFormat'],
    setfont: ['formatText', 'setFormat'],
    setbold: ['formatText', 'setFormat'],
    alignment: 'align',
    setalignment: 'setFormat',
    stylebuiltin: 'style',
    setstylebuiltin: 'setStyle',
  };

  /** The members of a handle: its class's own and its bases', each a property or a method. */
  function membersOf(target, type, page) {
    const out = {};
    let proto = Object.getPrototypeOf(target);
    while (proto && proto !== Handle.prototype && proto !== Object.prototype) {
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (
          name === 'constructor' ||
          name === 'toJSON' ||
          name.slice(0, 2) === '__' ||
          name in out
        ) {
          continue;
        }
        const d = Object.getOwnPropertyDescriptor(proto, name);
        if (!d) continue;
        if (page && PAGE[type] && PAGE[type].indexOf(name) === -1) continue;
        out[name] = d.get || (d.set && !d.value) ? 'property' : 'method';
      }
      proto = Object.getPrototypeOf(proto);
    }
    return out;
  }

  function distance(a, b) {
    const row = [];
    for (let j = 0; j <= b.length; j++) row.push(j);
    for (let i = 1; i <= a.length; i++) {
      let previous = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const was = row[j];
        row[j] = Math.min(was + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
        previous = was;
      }
    }
    return row[b.length];
  }

  function suggestion(members, name) {
    const lower = name.toLowerCase();
    const names = Object.keys(members);
    const byLower = (wanted) => names.find((n) => n.toLowerCase() === wanted);
    const alias = ALIASES[lower];
    const aliases = Array.isArray(alias) ? alias : alias ? [alias] : [];
    for (const a of aliases) if (members[a]) return a;
    const same = byLower(lower);
    if (same) return same;
    const bare = lower.replace(/^(get|set|is)/, '');
    if (bare !== lower) {
      const found = byLower(bare) || byLower(bare + 's') || byLower('set' + bare);
      if (found) return found;
    }
    let best;
    let bestDistance = 3;
    for (const n of names) {
      const d = distance(lower, n.toLowerCase());
      if (d < bestDistance) {
        best = n;
        bestDistance = d;
      }
    }
    return best;
  }

  function said(members, name) {
    return members[name] === 'method' ? name + '(…)' : name + ' (a property)';
  }

  function noMember(type, target, page, prop, setting) {
    const shown = (page ? 'Page' : '') + type;
    if (prop === 'load' || prop === 'sync') {
      return (
        shown +
        ' has no ' +
        prop +
        ': there is nothing to load or sync. Reads are properties, read at once (range.values).'
      );
    }
    const members = membersOf(target, type, page);
    if (page && membersOf(target, type, false)[prop]) {
      if (type === 'Doc') {
        return (
          shown +
          ' has no ' +
          prop +
          ": a page reads a document's text, markdown and paragraphs, and changes no document."
        );
      }
      return (
        shown +
        ' has no ' +
        prop +
        ': a page reads cells and tables, and changes them only with setValues, clear and addRows.'
      );
    }
    const near = suggestion(members, prop);
    const start = shown + ' has no ' + prop + (setting ? ' to set' : '') + '.';
    if (near) return start + ' Did you mean ' + said(members, near) + '?';
    return start + ' It has: ' + Object.keys(members).join(', ') + '.';
  }

  /** A handle as the script sees it: a member it does not have throws, saying what it has. */
  function wrap(type, target) {
    const page = target[CX].page;
    return new Proxy(target, {
      get(t, prop, receiver) {
        if (typeof prop === 'symbol') return Reflect.get(t, prop, receiver);
        if (prop in t) {
          if (
            page &&
            PAGE[type] &&
            prop.slice(0, 2) !== '__' &&
            PAGE[type].indexOf(prop) === -1 &&
            membersOf(t, type, false)[prop]
          ) {
            throw new Error(noMember(type, t, page, prop, false));
          }
          return Reflect.get(t, prop, receiver);
        }
        if (PASS.has(prop) || prop.charAt(0) === '_' || prop.slice(0, 2) === '@@') return undefined;
        throw new Error(noMember(type, t, page, prop, false));
      },
      set(t, prop, value, receiver) {
        if (typeof prop === 'symbol') {
          t[prop] = value;
          return true;
        }
        let proto = Object.getPrototypeOf(t);
        while (proto) {
          const d = Object.getOwnPropertyDescriptor(proto, prop);
          if (d) {
            if (d.set && !(page && PAGE[type] && PAGE[type].indexOf(prop) === -1)) {
              d.set.call(receiver, value);
              return true;
            }
            if (d.get) {
              throw new Error(
                (page ? 'Page' : '') + type + '.' + prop + ' cannot be set: it is read-only.',
              );
            }
            break;
          }
          proto = Object.getPrototypeOf(proto);
        }
        throw new Error(noMember(type, t, page, prop, true));
      },
    });
  }

  // ─── Handles ──────────────────────────────────────────────────────────────────────────────

  class Handle {
    constructor(cx, ref) {
      Object.defineProperty(this, CX, { value: cx });
      Object.defineProperty(this, REF, { value: ref });
    }
    toString() {
      try {
        return '[' + this.constructor.name + ' ' + JSON.stringify(this.toJSON()) + ']';
      } catch {
        return '[' + this.constructor.name + ']';
      }
    }
    [Symbol.for('nodejs.util.inspect.custom')]() {
      return this.toJSON();
    }
  }

  /** What a value read in a script is; a page's promise of it, unchanged. */
  function safely(fn, fallback) {
    try {
      const value = fn();
      return value !== null && typeof value === 'object' && typeof value.then === 'function'
        ? fallback
        : value;
    } catch {
      return fallback;
    }
  }

  function tabHandle(cx, wb, info) {
    if (info.kind === 'page') return wrap('Page', new Page(cx, { wb: wb, tab: info.id }, info));
    if (info.kind === 'doc') return wrap('Doc', new Doc(cx, { wb: wb, tab: info.id }, info));
    return wrap('Sheet', new Sheet(cx, { wb: wb, tab: info.id }, info));
  }

  function checkInt(name, value, min) {
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      (min !== undefined && value < min)
    ) {
      throw new Error(
        name +
          ' is a whole number' +
          (min === undefined ? '' : min === 0 ? ' from 0' : ' from ' + min) +
          '; it was ' +
          JSON.stringify(value) +
          '.',
      );
    }
  }

  class Workbook extends Handle {
    constructor(cx, meta) {
      super(cx, { wb: meta.id });
      Object.defineProperty(this, KNOWN, { value: meta });
      Object.defineProperty(this, LISTENERS, { value: new Set() });
    }
    get id() {
      return this[KNOWN].id;
    }
    get name() {
      if (this[CX].page) return callOf(this, 'workbook.name');
      return this[KNOWN].name;
    }
    get link() {
      return this[KNOWN].link;
    }
    get access() {
      return this[KNOWN].access;
    }
    get tabs() {
      return then(callOf(this, 'workbook.tabs'), (tabs) =>
        tabs.map((info) => tabHandle(this[CX], this[KNOWN].id, info)),
      );
    }
    get sheets() {
      return then(callOf(this, 'workbook.sheets'), (tabs) =>
        tabs.map((info) => tabHandle(this[CX], this[KNOWN].id, info)),
      );
    }
    get pages() {
      return then(callOf(this, 'workbook.pages'), (tabs) =>
        tabs.map((info) => tabHandle(this[CX], this[KNOWN].id, info)),
      );
    }
    get docs() {
      return then(callOf(this, 'workbook.docs'), (tabs) =>
        tabs.map((info) => tabHandle(this[CX], this[KNOWN].id, info)),
      );
    }
    tab(nameOrId) {
      return then(callOf(this, 'workbook.tab', [nameOrId]), (info) =>
        tabHandle(this[CX], this[KNOWN].id, info),
      );
    }
    sheet(nameOrId) {
      if (this[CX].page) {
        return wrap(
          'Sheet',
          new Sheet(
            this[CX],
            { wb: this[KNOWN].id, tab: String(nameOrId) },
            { name: String(nameOrId) },
          ),
        );
      }
      return tabHandle(this[CX], this[KNOWN].id, callOf(this, 'workbook.sheet', [nameOrId]));
    }
    page(nameOrId) {
      return tabHandle(this[CX], this[KNOWN].id, callOf(this, 'workbook.page', [nameOrId]));
    }
    doc(nameOrId) {
      if (this[CX].page) {
        return wrap(
          'Doc',
          new Doc(
            this[CX],
            { wb: this[KNOWN].id, tab: String(nameOrId) },
            { name: String(nameOrId) },
          ),
        );
      }
      return tabHandle(this[CX], this[KNOWN].id, callOf(this, 'workbook.doc', [nameOrId]));
    }
    addSheet(name, options) {
      return then(callOf(this, 'workbook.addSheet', [name, options]), (info) =>
        tabHandle(this[CX], this[KNOWN].id, info),
      );
    }
    addPage(name, options) {
      return then(callOf(this, 'workbook.addPage', [name, options]), (info) =>
        tabHandle(this[CX], this[KNOWN].id, info),
      );
    }
    addDoc(name, options) {
      return then(callOf(this, 'workbook.addDoc', [name, options]), (info) =>
        tabHandle(this[CX], this[KNOWN].id, info),
      );
    }
    range(address) {
      const ref = { wb: this[KNOWN].id, address: String(address) };
      if (!this[CX].page) callOf(this, 'workbook.range', [address]);
      return wrap('Range', new Range(this[CX], ref));
    }
    describe() {
      return callOf(this, 'workbook.describe');
    }
    get names() {
      return then(callOf(this, 'workbook.names'), (names) =>
        names.map((n) =>
          wrap('NamedRange', new NamedRange(this[CX], { wb: this[KNOWN].id, name: n.name })),
        ),
      );
    }
    addName(name, refersTo, options) {
      return then(callOf(this, 'workbook.addName', [name, refersTo, options]), (n) =>
        wrap('NamedRange', new NamedRange(this[CX], { wb: this[KNOWN].id, name: n.name })),
      );
    }
    get allowedSites() {
      return callOf(this, 'workbook.allowedSites');
    }
    allowSite(site) {
      return callOf(this, 'workbook.allowSite', [site]);
    }
    removeSite(site) {
      return callOf(this, 'workbook.removeSite', [site]);
    }
    ops(operations) {
      return callOf(this, 'workbook.ops', [operations]);
    }
    /** Pages: calls `listener` after each change; the transport fires them (`__changed`). */
    onChange(listener) {
      if (typeof listener !== 'function') throw new Error('onChange takes a function.');
      const listeners = this[LISTENERS];
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
    /** Fires the onChange listeners: for the page's transport, when the workbook changed. */
    __changed() {
      for (const listener of Array.from(this[LISTENERS])) listener();
    }
    toJSON() {
      return { id: this[KNOWN].id, name: this[KNOWN].name };
    }
  }

  class Tab extends Handle {
    constructor(cx, ref, known) {
      super(cx, ref);
      Object.defineProperty(this, KNOWN, { value: known || {} });
    }
    get id() {
      return callOf(this, 'tab.id');
    }
    get name() {
      // A page knows its sheet by the name it gave.
      if (this[CX].page && this[KNOWN].name !== undefined) return this[KNOWN].name;
      return callOf(this, 'tab.name');
    }
    get kind() {
      return callOf(this, 'tab.kind');
    }
    get index() {
      return callOf(this, 'tab.index');
    }
    get hidden() {
      return callOf(this, 'tab.hidden');
    }
    get color() {
      return callOf(this, 'tab.color');
    }
    rename(name) {
      return callOf(this, 'tab.rename', [name]);
    }
    duplicate(options) {
      return then(callOf(this, 'tab.duplicate', [options]), (info) =>
        tabHandle(this[CX], this[REF].wb, info),
      );
    }
    delete() {
      return callOf(this, 'tab.delete');
    }
    move(index) {
      return callOf(this, 'tab.move', [index]);
    }
    hide() {
      return callOf(this, 'tab.hide');
    }
    show() {
      return callOf(this, 'tab.show');
    }
    setColor(color) {
      return callOf(this, 'tab.setColor', [color === undefined ? null : color]);
    }
    copyTo(workbook, options) {
      const target = workbook && workbook[REF];
      if (!target || typeof target.wb !== 'string') {
        throw new Error('copyTo takes a workbook opened in this script: copyTo(other, { name }).');
      }
      return then(callOf(this, 'tab.copyTo', [target.wb, options]), (info) =>
        tabHandle(this[CX], target.wb, info),
      );
    }
    get comments() {
      return then(callOf(this, 'tab.comments'), (threads) =>
        threads.map((t) => threadHandle(this, t.id)),
      );
    }
    toJSON() {
      return safely(
        () => {
          const info = callOf(this, 'tab.info');
          return { name: info.name, kind: info.kind };
        },
        { name: this[KNOWN].name !== undefined ? this[KNOWN].name : this[REF].tab },
      );
    }
  }

  function tableHandle(sheet, info) {
    const ref = sheet[REF];
    return wrap(
      'Table',
      new Table(sheet[CX], { wb: ref.wb, sheet: ref.tab, table: info.id }, info),
    );
  }

  /** A range of a table: all of it, its data, or one column's data. */
  function tablePart(table, part, header) {
    const ref = table[REF];
    const range = { wb: ref.wb, sheet: ref.sheet, table: ref.table, part: part };
    if (header !== undefined) range.header = header;
    return wrap('Range', new Range(table[CX], range));
  }

  class Sheet extends Tab {
    range(address) {
      const ref = { wb: this[REF].wb, sheet: this[REF].tab, address: String(address) };
      if (!this[CX].page) callOf(this, 'sheet.range', [address]);
      return wrap('Range', new Range(this[CX], ref));
    }
    get usedRange() {
      return wrap(
        'Range',
        new Range(this[CX], { wb: this[REF].wb, sheet: this[REF].tab, used: true }),
      );
    }
    describe() {
      return callOf(this, 'sheet.describe');
    }
    find(text, options) {
      return then(callOf(this, 'sheet.find', [text, options]), (cells) =>
        cells.map((address) =>
          wrap(
            'Range',
            new Range(this[CX], { wb: this[REF].wb, sheet: this[REF].tab, address: address }),
          ),
        ),
      );
    }
    insertRows(at, count) {
      return callOf(this, 'sheet.insertRows', [at, count]);
    }
    deleteRows(at, count) {
      return callOf(this, 'sheet.deleteRows', [at, count]);
    }
    insertColumns(at, count) {
      return callOf(this, 'sheet.insertColumns', [at, count]);
    }
    deleteColumns(at, count) {
      return callOf(this, 'sheet.deleteColumns', [at, count]);
    }
    hideRows(rows) {
      return callOf(this, 'sheet.hideRows', [rows]);
    }
    showRows(rows) {
      return callOf(this, 'sheet.showRows', [rows]);
    }
    hideColumns(columns) {
      return callOf(this, 'sheet.hideColumns', [columns]);
    }
    showColumns(columns) {
      return callOf(this, 'sheet.showColumns', [columns]);
    }
    freeze(rows, columns) {
      return callOf(this, 'sheet.freeze', [rows, columns]);
    }
    get frozen() {
      return callOf(this, 'sheet.frozen');
    }
    get tables() {
      return then(callOf(this, 'sheet.tables'), (tables) =>
        tables.map((t) => tableHandle(this, t)),
      );
    }
    table(name) {
      if (this[CX].page) {
        return wrap(
          'Table',
          new Table(this[CX], { wb: this[REF].wb, sheet: this[REF].tab, table: String(name) }, {}),
        );
      }
      return tableHandle(this, callOf(this, 'sheet.table', [name]));
    }
    addTable(address, options) {
      return then(callOf(this, 'sheet.addTable', [address, options]), (t) => tableHandle(this, t));
    }
    get charts() {
      return then(callOf(this, 'sheet.charts'), (charts) =>
        charts.map((c) =>
          wrap(
            'Chart',
            new Chart(this[CX], { wb: this[REF].wb, sheet: this[REF].tab, chart: c.id }),
          ),
        ),
      );
    }
    addChart(options) {
      return then(callOf(this, 'sheet.addChart', [options]), (c) =>
        wrap('Chart', new Chart(this[CX], { wb: this[REF].wb, sheet: this[REF].tab, chart: c.id })),
      );
    }
    get conditionalFormats() {
      return then(callOf(this, 'sheet.conditionalFormats'), (rules) =>
        rules.map((r) =>
          wrap(
            'ConditionalFormat',
            new ConditionalFormat(this[CX], { wb: this[REF].wb, sheet: this[REF].tab, rule: r.id }),
          ),
        ),
      );
    }
    addComment(cell, text) {
      return then(callOf(this, 'sheet.addComment', [cell, text]), (t) => threadHandle(this, t.id));
    }
  }

  class Page extends Tab {
    get html() {
      return callOf(this, 'page.html');
    }
    setHtml(html) {
      return callOf(this, 'page.setHtml', [html]);
    }
    editHtml(oldText, newText, options) {
      return callOf(this, 'page.editHtml', [oldText, newText, options]);
    }
    /** A promise: the server makes the link (it keeps the link's key). */
    preview() {
      return callOf(this, 'page.preview');
    }
  }

  // ─── Documents ────────────────────────────────────────────────────────────────────────────

  function paragraphHandle(cx, ref, id) {
    return wrap('Paragraph', new Paragraph(cx, { wb: ref.wb, tab: ref.tab, paragraph: id }));
  }

  function docTableHandle(cx, ref, id) {
    return wrap('DocTable', new DocTable(cx, { wb: ref.wb, tab: ref.tab, docTable: id }));
  }

  function bodyOptions(options) {
    const o = Object.assign({}, options);
    if (o.after !== undefined) o.after = placeOf(o.after);
    if (o.before !== undefined) o.before = placeOf(o.before);
    return o;
  }

  function textRangeHandle(cx, ref, found) {
    return wrap(
      'TextRange',
      new TextRange(cx, {
        wb: ref.wb,
        tab: ref.tab,
        paragraph: found.paragraph,
        from: found.from,
        to: found.to,
        text: found.text,
      }),
    );
  }

  /** A paragraph given as a place: its handle, ID or index. */
  function placeOf(value) {
    if (value !== null && typeof value === 'object' && value[REF] && value[REF].paragraph) {
      return value[REF].paragraph;
    }
    return value;
  }

  class Doc extends Tab {
    get paragraphs() {
      // A page has them as they are read; a script, as paragraphs to change.
      if (this[CX].page) return callOf(this, 'doc.paragraphs');
      return callOf(this, 'doc.paragraphs').map((p) => paragraphHandle(this[CX], this[REF], p.id));
    }
    paragraph(idOrIndex) {
      const found = callOf(this, 'doc.paragraph', [idOrIndex]);
      return paragraphHandle(this[CX], this[REF], found.id);
    }
    get text() {
      return callOf(this, 'doc.text');
    }
    get markdown() {
      return callOf(this, 'doc.markdown');
    }
    get suggesting() {
      return callOf(this, 'doc.suggesting');
    }
    set suggesting(on) {
      callOf(this, 'doc.setSuggesting', [on]);
    }
    get suggestions() {
      return callOf(this, 'doc.suggestions');
    }
    acceptSuggestions(ids) {
      return callOf(this, 'doc.acceptSuggestions', [ids]);
    }
    rejectSuggestions(ids) {
      return callOf(this, 'doc.rejectSuggestions', [ids]);
    }
    setMarkdown(markdown) {
      return callOf(this, 'doc.setMarkdown', [markdown]);
    }
    insertMarkdown(markdown, options) {
      return callOf(this, 'doc.insertMarkdown', [markdown, bodyOptions(options)]).map((p) =>
        paragraphHandle(this[CX], this[REF], p.id),
      );
    }
    get page() {
      return callOf(this, 'doc.page');
    }
    setPage(options) {
      return callOf(this, 'doc.setPage', [options]);
    }
    get header() {
      return callOf(this, 'doc.header');
    }
    setHeader(markdown) {
      return callOf(this, 'doc.setHeader', [markdown]);
    }
    get footer() {
      return callOf(this, 'doc.footer');
    }
    setFooter(markdown) {
      return callOf(this, 'doc.setFooter', [markdown]);
    }
    get tables() {
      return callOf(this, 'doc.tables').map((t) => docTableHandle(this[CX], this[REF], t.id));
    }
    insertSheetTable(address, options) {
      callOf(this, 'doc.insertSheetTable', [address, bodyOptions(options)]);
    }
    insertTable(rows, options) {
      const made = callOf(this, 'doc.insertTable', [rows, bodyOptions(options)]);
      return docTableHandle(this[CX], this[REF], made.id);
    }
    appendParagraph(text, options) {
      const made = callOf(this, 'doc.appendParagraph', [text, options]);
      return paragraphHandle(this[CX], this[REF], made.id);
    }
    find(text, options) {
      return callOf(this, 'doc.find', [text, options]).map((found) =>
        textRangeHandle(this[CX], this[REF], found),
      );
    }
    replace(text, replacement, options) {
      return callOf(this, 'doc.replace', [text, replacement, options]);
    }
    get styles() {
      return callOf(this, 'doc.styles');
    }
    describe() {
      return callOf(this, 'doc.describe');
    }
  }

  class DocTable extends Handle {
    get id() {
      return this[REF].docTable;
    }
    get rows() {
      return callOf(this, 'docTable.rows');
    }
    get style() {
      return callOf(this, 'docTable.style');
    }
    get widths() {
      return callOf(this, 'docTable.widths');
    }
    setCellText(row, column, text) {
      return callOf(this, 'docTable.setCellText', [row, column, text]);
    }
    insertRows(at, count) {
      return callOf(this, 'docTable.insertRows', [at, count]);
    }
    removeRows(at, count) {
      return callOf(this, 'docTable.removeRows', [at, count]);
    }
    insertColumns(at, count) {
      return callOf(this, 'docTable.insertColumns', [at, count]);
    }
    removeColumns(at, count) {
      return callOf(this, 'docTable.removeColumns', [at, count]);
    }
    toJSON() {
      return { id: this[REF].docTable };
    }
  }

  class Paragraph extends Handle {
    get id() {
      return this[REF].paragraph;
    }
    get index() {
      return callOf(this, 'paragraph.index');
    }
    get text() {
      return callOf(this, 'paragraph.text');
    }
    get style() {
      return callOf(this, 'paragraph.style');
    }
    set style(style) {
      this.setStyle(style);
    }
    get list() {
      return callOf(this, 'paragraph.list');
    }
    get label() {
      return callOf(this, 'paragraph.label');
    }
    get runs() {
      return callOf(this, 'paragraph.runs');
    }
    get markdown() {
      return callOf(this, 'paragraph.markdown');
    }
    get align() {
      return callOf(this, 'paragraph.align');
    }
    get indentLeft() {
      return callOf(this, 'paragraph.indentLeft');
    }
    get indentRight() {
      return callOf(this, 'paragraph.indentRight');
    }
    get indentFirst() {
      return callOf(this, 'paragraph.indentFirst');
    }
    get spaceBefore() {
      return callOf(this, 'paragraph.spaceBefore');
    }
    get spaceAfter() {
      return callOf(this, 'paragraph.spaceAfter');
    }
    get lineSpacing() {
      return callOf(this, 'paragraph.lineSpacing');
    }
    setText(text) {
      return callOf(this, 'paragraph.setText', [text]);
    }
    insertText(at, text, marks) {
      return callOf(this, 'paragraph.insertText', [at, text, marks]);
    }
    appendText(text, marks) {
      return callOf(this, 'paragraph.appendText', [text, marks]);
    }
    setStyle(style) {
      return callOf(this, 'paragraph.setStyle', [style]);
    }
    setFormat(settings) {
      return callOf(this, 'paragraph.setFormat', [settings]);
    }
    formatText(from, to, marks) {
      return callOf(this, 'paragraph.formatText', [from, to, marks]);
    }
    setLink(from, to, url) {
      return callOf(this, 'paragraph.setLink', [from, to, url]);
    }
    insertCellValue(at, address) {
      return callOf(this, 'paragraph.insertCellValue', [at, address]);
    }
    insertParagraphAfter(text, options) {
      const made = callOf(this, 'paragraph.insertParagraphAfter', [text, options]);
      return paragraphHandle(this[CX], this[REF], made.id);
    }
    delete() {
      return callOf(this, 'paragraph.delete');
    }
    range(from, to) {
      const found = callOf(this, 'paragraph.range', [from, to]);
      return textRangeHandle(
        this[CX],
        this[REF],
        Object.assign({ paragraph: this[REF].paragraph }, found),
      );
    }
    comment(from, to, text) {
      const made = callOf(this, 'paragraph.comment', [from, to, text]);
      return threadHandle(this, made.id);
    }
    toJSON() {
      return safely(() => callOf(this, 'paragraph.info'), { id: this[REF].paragraph });
    }
  }

  class TextRange extends Handle {
    get paragraph() {
      return paragraphHandle(this[CX], this[REF], this[REF].paragraph);
    }
    get from() {
      return this[REF].from;
    }
    get to() {
      return this[REF].to;
    }
    get text() {
      return callOf(this, 'textRange.text');
    }
    setFormat(marks) {
      return callOf(this, 'textRange.setFormat', [marks]);
    }
    replace(text) {
      return callOf(this, 'textRange.replace', [text]);
    }
    delete() {
      return callOf(this, 'textRange.delete');
    }
    toJSON() {
      const ref = this[REF];
      return { paragraph: ref.paragraph, from: ref.from, to: ref.to, text: ref.text };
    }
  }

  /** A range's reference with one more narrowing step. */
  function narrowed(range, step) {
    const ref = range[REF];
    return wrap(
      'Range',
      new Range(range[CX], Object.assign({}, ref, { steps: (ref.steps || []).concat([step]) })),
    );
  }

  function refText(ref) {
    let base;
    if (ref.used) base = 'usedRange';
    else if (ref.table !== undefined) {
      base =
        'table ' + ref.table + (ref.part === 'column' ? ' column ' + ref.header : ' ' + ref.part);
    } else base = ref.address;
    return (ref.sheet !== undefined && !ref.table ? ref.sheet + '!' : '') + base;
  }

  class Range extends Handle {
    get address() {
      return callOf(this, 'range.address');
    }
    get sheet() {
      return then(callOf(this, 'range.sheet'), (info) => tabHandle(this[CX], this[REF].wb, info));
    }
    get rowCount() {
      return callOf(this, 'range.rowCount');
    }
    get columnCount() {
      return callOf(this, 'range.columnCount');
    }
    get values() {
      return callOf(this, 'range.values');
    }
    set values(values) {
      this.setValues(values);
    }
    get formulas() {
      return callOf(this, 'range.formulas');
    }
    set formulas(values) {
      this.setValues(values);
    }
    get text() {
      return callOf(this, 'range.text');
    }
    get formats() {
      return callOf(this, 'range.formats');
    }
    set numberFormat(format) {
      this.setNumberFormat(format);
    }
    set style(style) {
      this.setStyle(style);
    }
    setValues(values) {
      return callOf(this, 'range.setValues', [values === undefined ? null : values]);
    }
    clear(what) {
      return callOf(this, 'range.clear', [what]);
    }
    cell(row, column) {
      checkInt('row', row, 0);
      checkInt('column', column, 0);
      return narrowed(this, ['cell', row, column]);
    }
    row(offset) {
      checkInt('offset', offset, 0);
      return narrowed(this, ['row', offset]);
    }
    column(offset) {
      checkInt('offset', offset, 0);
      return narrowed(this, ['column', offset]);
    }
    offset(rows, columns) {
      checkInt('rows', rows);
      checkInt('columns', columns === undefined ? 0 : columns);
      return narrowed(this, ['offset', rows, columns === undefined ? 0 : columns]);
    }
    resize(rows, columns) {
      checkInt('rows', rows, 1);
      checkInt('columns', columns, 1);
      return narrowed(this, ['resize', rows, columns]);
    }
    setFormat(format) {
      return callOf(this, 'range.setFormat', [format]);
    }
    setNumberFormat(format) {
      return callOf(this, 'range.setNumberFormat', [format]);
    }
    setStyle(style) {
      return callOf(this, 'range.setStyle', [style]);
    }
    setBorders(where, line) {
      return callOf(this, 'range.setBorders', [where, line]);
    }
    merge(options) {
      return callOf(this, 'range.merge', [options]);
    }
    unmerge() {
      return callOf(this, 'range.unmerge');
    }
    setColumnWidth(width) {
      return callOf(this, 'range.setColumnWidth', [width]);
    }
    setRowHeight(height) {
      return callOf(this, 'range.setRowHeight', [height]);
    }
    autofitColumns() {
      return callOf(this, 'range.autofitColumns');
    }
    addConditionalFormat(rule) {
      return then(callOf(this, 'range.addConditionalFormat', [rule]), (r) =>
        wrap(
          'ConditionalFormat',
          new ConditionalFormat(this[CX], { wb: this[REF].wb, sheet: r.sheet, rule: r.id }),
        ),
      );
    }
    setValidation(rule) {
      return callOf(this, 'range.setValidation', [rule === undefined ? null : rule]);
    }
    setCheckboxes(on) {
      return callOf(this, 'range.setCheckboxes', [on]);
    }
    setNote(text) {
      return callOf(this, 'range.setNote', [text === undefined ? null : text]);
    }
    setLink(url, text) {
      return callOf(this, 'range.setLink', [url === undefined ? null : url, text]);
    }
    sort(by, options) {
      return callOf(this, 'range.sort', [by, options]);
    }
    copyTo(destination, options) {
      return then(callOf(this, 'range.copyTo', [destination, options]), (r) =>
        wrap(
          'Range',
          new Range(this[CX], { wb: this[REF].wb, sheet: r.sheet, address: r.address }),
        ),
      );
    }
    toJSON() {
      return { address: safely(() => this.address, refText(this[REF])) };
    }
  }

  class Table extends Handle {
    constructor(cx, ref, known) {
      super(cx, ref);
      Object.defineProperty(this, KNOWN, { value: known || {} });
    }
    get id() {
      return callOf(this, 'table.id');
    }
    get name() {
      return callOf(this, 'table.name');
    }
    get range() {
      return tablePart(this, 'range');
    }
    get dataRange() {
      return tablePart(this, 'data');
    }
    get headers() {
      return callOf(this, 'table.headers');
    }
    get rows() {
      return callOf(this, 'table.rows');
    }
    column(header) {
      if (!this[CX].page) callOf(this, 'table.column', [header]);
      return tablePart(this, 'column', String(header));
    }
    addRows(rows) {
      return callOf(this, 'table.addRows', [rows]);
    }
    addColumn(header, values) {
      return callOf(this, 'table.addColumn', [header, values === undefined ? null : values]);
    }
    rename(name) {
      return callOf(this, 'table.rename', [name]);
    }
    setStyle(style) {
      return callOf(this, 'table.setStyle', [style]);
    }
    resize(address) {
      return callOf(this, 'table.resize', [address]);
    }
    delete() {
      return callOf(this, 'table.delete');
    }
    toJSON() {
      return safely(() => callOf(this, 'table.info'), { name: this[REF].table });
    }
  }

  class Chart extends Handle {
    get id() {
      return this[REF].chart;
    }
    get type() {
      return callOf(this, 'chart.type');
    }
    get title() {
      return callOf(this, 'chart.title');
    }
    get at() {
      return callOf(this, 'chart.at');
    }
    update(options) {
      return callOf(this, 'chart.update', [options]);
    }
    delete() {
      return callOf(this, 'chart.delete');
    }
    toJSON() {
      return safely(() => callOf(this, 'chart.info'), { id: this[REF].chart });
    }
  }

  class NamedRange extends Handle {
    get name() {
      return this[REF].name;
    }
    get refersTo() {
      return callOf(this, 'namedRange.refersTo');
    }
    get range() {
      return then(callOf(this, 'namedRange.range'), (r) =>
        r === null
          ? null
          : wrap(
              'Range',
              new Range(this[CX], { wb: this[REF].wb, sheet: r.sheet, address: r.address }),
            ),
      );
    }
    delete() {
      return callOf(this, 'namedRange.delete');
    }
    toJSON() {
      return { name: this[REF].name, refersTo: safely(() => this.refersTo, undefined) };
    }
  }

  class ConditionalFormat extends Handle {
    get id() {
      return this[REF].rule;
    }
    get range() {
      return then(callOf(this, 'conditionalFormat.range'), (r) =>
        wrap(
          'Range',
          new Range(this[CX], { wb: this[REF].wb, sheet: r.sheet, address: r.address }),
        ),
      );
    }
    get type() {
      return callOf(this, 'conditionalFormat.type');
    }
    delete() {
      return callOf(this, 'conditionalFormat.delete');
    }
    toJSON() {
      return {
        id: this[REF].rule,
        type: safely(() => this.type, undefined),
        range: safely(() => this.range.address, undefined),
      };
    }
  }

  function threadHandle(handle, id) {
    const { wb, tab } = handle[REF];
    return wrap('Thread', new Thread(handle[CX], { wb, tab, thread: id }));
  }

  class Thread extends Handle {
    get id() {
      return this[REF].thread;
    }
    get at() {
      return callOf(this, 'thread.at');
    }
    get resolved() {
      return callOf(this, 'thread.resolved');
    }
    get messages() {
      return callOf(this, 'thread.messages');
    }
    reply(text) {
      return callOf(this, 'thread.reply', [text]);
    }
    resolve() {
      return callOf(this, 'thread.resolve');
    }
    toJSON() {
      // All of it: a thread is read to answer it, and is small.
      return {
        id: this[REF].thread,
        at: safely(() => this.at, undefined),
        resolved: safely(() => this.resolved, undefined),
        messages: safely(() => this.messages, undefined),
      };
    }
  }

  // ─── What a script and a page are given ───────────────────────────────────────────────────

  class Workbooks extends Handle {
    list(options) {
      return this[CX].call('workbooks.list', [options === undefined ? {} : options]);
    }
    open(idOrLink) {
      return this[CX].call('workbooks.open', [idOrLink]).then((meta) =>
        wrap('Workbook', new Workbook(this[CX], meta)),
      );
    }
    create(options) {
      return this[CX].call('workbooks.create', [options]).then((meta) =>
        wrap('Workbook', new Workbook(this[CX], meta)),
      );
    }
    duplicate(idOrLink, options) {
      return this[CX].call('workbooks.duplicate', [idOrLink, options]).then((meta) =>
        wrap('Workbook', new Workbook(this[CX], meta)),
      );
    }
    toJSON() {
      return 'workbooks';
    }
  }

  global['__usual'] = {
    /**
     * What a script is given: `workbooks` and `help`. `call` gives each call's result at once,
     * except `workbooks.*`'s and `page.preview`'s, which it gives as promises.
     */
    scriptGlobals(call) {
      const cx = { call: call, page: false };
      return {
        workbooks: wrap('Workbooks', new Workbooks(cx, {})),
        help(topic) {
          return call('help', [topic === undefined ? null : topic]);
        },
        feedback(message) {
          return call('feedback', [message]).then(() => undefined);
        },
      };
    },
    /**
     * A page's `workbook`. `call` gives promises. Its transport calls `workbook.__changed()`
     * after each change to the workbook, by anyone, to run the page's onChange listeners.
     */
    pageWorkbook(call, workbookId) {
      const cx = { call: call, page: true };
      return wrap('Workbook', new Workbook(cx, { id: workbookId }));
    },
  };
})(globalThis);
