// Office Math uses named argument containers; MathML Core uses ordered children.
const OMML = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
const MATHML = 'http://www.w3.org/1998/Math/MathML';

function math(tag: string, ...children: (Element | string)[]) {
  const result = document.createElementNS(MATHML, tag);
  result.append(...children);
  return result;
}

function token(text: string) {
  return math(/^\p{N}+(\.\d+)?$/u.test(text) ? 'mn' : /^\p{L}+$/u.test(text) ? 'mi' : 'mo', text);
}

function convert(node: Element): Element {
  const children = Array.from(node.children);
  const arg = (name: string) => {
    const item = children.find((child) => child.localName === name);
    return item ? convert(item) : math('mrow');
  };
  const property = (name: string, fallback: string) => {
    const item = children.find((child) => child.localName.endsWith('Pr'));
    const value = Array.from(item?.children ?? []).find((child) => child.localName === name);
    return value?.getAttributeNS(node.namespaceURI, 'val') ?? fallback;
  };
  const args = () => children.filter((child) => !child.localName.endsWith('Pr')).map(convert);
  switch (node.localName) {
    case 't':
      return math(
        'mrow',
        ...(node.textContent.match(/\d+(?:\.\d+)?|\p{L}|[^\s]/gu) ?? []).map(token),
      );
    case 'f':
      return math('mfrac', arg('num'), arg('den'));
    case 'rad':
      return children.some((c) => c.localName === 'deg' && c.textContent.trim()) &&
        property('degHide', '0') !== '1'
        ? math('mroot', arg('e'), arg('deg'))
        : math('msqrt', arg('e'));
    case 'sSup':
      return math('msup', arg('e'), arg('sup'));
    case 'sSub':
      return math('msub', arg('e'), arg('sub'));
    case 'sSubSup':
      return math('msubsup', arg('e'), arg('sub'), arg('sup'));
    case 'sPre':
      return math('mmultiscripts', arg('e'), math('mprescripts'), arg('sub'), arg('sup'));
    case 'd': {
      const terms = children
        .filter((c) => c.localName === 'e')
        .flatMap((c, i) => (i ? [math('mo', property('sepChr', '|')), convert(c)] : [convert(c)]));
      return math(
        'mrow',
        math('mo', property('begChr', '(')),
        ...terms,
        math('mo', property('endChr', ')')),
      );
    }
    case 'nary': {
      const op = math('mo', property('chr', '∫'));
      const limits =
        property('limLoc', 'subSup') === 'undOvr'
          ? (['munder', 'mover', 'munderover'] as const)
          : (['msub', 'msup', 'msubsup'] as const);
      const lower = property('subHide', '0') !== '1',
        upper = property('supHide', '0') !== '1';
      const operator =
        lower && upper
          ? math(limits[2], op, arg('sub'), arg('sup'))
          : lower
            ? math(limits[0], op, arg('sub'))
            : upper
              ? math(limits[1], op, arg('sup'))
              : op;
      return math('mrow', operator, arg('e'));
    }
    case 'limLow':
      return math('munder', arg('e'), arg('lim'));
    case 'limUpp':
      return math('mover', arg('e'), arg('lim'));
    case 'acc':
      return math('mover', arg('e'), math('mo', property('chr', '̂')));
    case 'bar':
      return math(property('pos', 'bot') === 'top' ? 'mover' : 'munder', arg('e'), math('mo', '¯'));
    case 'groupChr':
      return math(
        property('pos', 'bot') === 'top' ? 'mover' : 'munder',
        arg('e'),
        math('mo', property('chr', '⏟')),
      );
    case 'm':
      return math('mtable', ...args());
    case 'mr':
      return math('mtr', ...args().map((e) => math('mtd', e)));
    case 'eqArr':
      return math('mtable', ...args().map((e) => math('mtr', math('mtd', e))));
    default:
      return math('mrow', ...args());
  }
}

export function equationMath(omml: string, namespaces?: Record<string, string>) {
  const declarations = Object.entries(namespaces ?? {})
    .map(
      ([prefix, uri]) =>
        ' xmlns' +
        (prefix ? ':' + prefix : '') +
        '="' +
        escape(uri).replaceAll('"', '&quot;') +
        '"',
    )
    .join('');
  const root = new DOMParser().parseFromString(
    '<scope' + declarations + '>' + omml + '</scope>',
    'application/xml',
  ).documentElement.firstElementChild;
  if (!root) return math('math');
  const out = math('math', convert(root));
  out.setAttribute('display', root.localName === 'oMathPara' ? 'block' : 'inline');
  return out;
}

export function linearText(node: Element): string {
  const parts = Array.from(node.children, linearText);
  const [a = '', b = '', c = ''] = parts;
  switch (node.localName) {
    case 'mfrac':
      return '(' + a + ')/(' + b + ')';
    case 'msqrt':
      return '√(' + a + ')';
    case 'msup':
      return a + '^(' + b + ')';
    case 'msub':
      return a + '_(' + b + ')';
    case 'msubsup':
      return a + '_(' + b + ')^(' + c + ')';
    default:
      return parts.length ? parts.join('') : node.textContent;
  }
}

type Expression = { xml: string; group?: string };
const argument = (e: Expression) => e.group ?? e.xml;
const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const run = (s: string): Expression => ({ xml: '<m:r><m:t>' + escape(s) + '</m:t></m:r>' });

/** Parse linear math with adjacency (2a), fractions, parenthesized arguments and scripts. */
export function linearEquation(source: string) {
  const tokens = source.match(/\d+(?:\.\d+)?|[^\s]/gu) ?? [];
  let i = 0;
  function atom(depth: number): Expression {
    const ch = tokens[i++] ?? '';
    if (depth > 80) throw new Error('Equation is nested too deeply.');
    if (ch === '(') {
      const e = expression(0, depth + 1);
      if (tokens[i] !== ')') throw new Error('Close the parenthesis.');
      i++;
      return { xml: '<m:d><m:e>' + e.xml + '</m:e></m:d>', group: e.xml };
    }
    if (ch === '√')
      return {
        xml:
          '<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>' +
          argument(atom(depth + 1)) +
          '</m:e></m:rad>',
      };
    return run(ch);
  }
  function expression(min: number, depth: number): Expression {
    let left = atom(depth);
    while (i < tokens.length && tokens[i] !== ')') {
      const op = tokens[i] ?? '';
      const precedence =
        op === '^' || op === '_'
          ? 5
          : /^[=<>≤≥≠]$/u.test(op)
            ? 1
            : /^[+±−-]$/u.test(op)
              ? 2
              : /^[/×÷·*]$/u.test(op)
                ? 3
                : 4;
      if (precedence < min) break;
      if (precedence !== 4) i++;
      if (!tokens[i] || tokens[i] === ')') throw new Error('Enter the next argument.');
      if (precedence === 5) {
        const first = argument(atom(depth + 1));
        const next = tokens[i];
        if ((op === '_' && next === '^') || (op === '^' && next === '_')) {
          i++;
          const second = argument(atom(depth + 1));
          left = {
            xml:
              '<m:sSubSup><m:e>' +
              left.xml +
              '</m:e><m:sub>' +
              (op === '_' ? first : second) +
              '</m:sub><m:sup>' +
              (op === '^' ? first : second) +
              '</m:sup></m:sSubSup>',
          };
        } else {
          const [tag, arg] = op === '^' ? ['sSup', 'sup'] : ['sSub', 'sub'];
          left = {
            xml:
              '<m:' +
              tag +
              '><m:e>' +
              left.xml +
              '</m:e><m:' +
              arg +
              '>' +
              first +
              '</m:' +
              arg +
              '></m:' +
              tag +
              '>',
          };
        }
      } else {
        const right = expression(precedence + 1, depth + 1);
        left = {
          xml:
            op === '/'
              ? '<m:f><m:num>' +
                argument(left) +
                '</m:num><m:den>' +
                argument(right) +
                '</m:den></m:f>'
              : left.xml + (precedence === 4 ? '' : run(op).xml) + right.xml,
        };
      }
    }
    return left;
  }
  const value = expression(0, 0);
  if (i < tokens.length) throw new Error('Unexpected closing parenthesis.');
  return '<m:oMath xmlns:m="' + OMML + '">' + value.xml + '</m:oMath>';
}
