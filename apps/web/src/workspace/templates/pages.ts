import type { Workbook } from '@usual-office/core';

type Dashboard = {
  title: string;
  source: string;
  table: string;
  chart: string;
  metrics: string[];
  summarize: string;
};

const spending: Dashboard = {
  title: 'Budget overview',
  source: 'Budget',
  table: 'Spending',
  chart: 'Actual spending by category',
  metrics: ['Planned', 'Actual', 'Remaining'],
  summarize: `
    const planned = sum(rows, 'Planned');
    const actual = sum(rows, 'Actual');
    const categories = Map.groupBy(rows, row => row.Category || 'Uncategorized');
    return {
      metrics: [money(planned), money(actual), money(planned - actual)],
      bars: Array.from(categories, ([name, items]) => [name, sum(items, 'Actual')]),
      format: money
    };`,
};

const project: Dashboard = {
  title: 'Project overview',
  source: 'Tasks',
  table: 'LaunchTasks',
  chart: 'Tasks by status',
  metrics: ['Tasks', 'In progress', 'Done'],
  summarize: `
    const tasks = rows.filter(row => row.Task);
    const groups = Map.groupBy(tasks, row => row.Status || 'Unassigned');
    return {
      metrics: [tasks.length, groups.get('In progress')?.length || 0, groups.get('Done')?.length || 0],
      bars: Array.from(groups, ([status, items]) => [status, items.length]),
      format: String
    };`,
};

const revenue: Dashboard = {
  title: 'Sales dashboard',
  source: 'Sales',
  table: 'RegionalSales',
  chart: 'Revenue by month',
  metrics: ['Net revenue', 'Units shipped', 'Revenue per unit'],
  summarize: `
    const total = sum(rows, 'Revenue');
    const units = sum(rows, 'Units');
    const month = new Intl.DateTimeFormat('en-US', {month: 'short', year: 'numeric', timeZone:'UTC'});
    const groups = Map.groupBy(rows.filter(row => typeof row.Month === 'number'), row => {
      const date = new Date(Date.UTC(1899, 11, 30) + row.Month * 86400000);
      return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    });
    return {
      metrics: [money(total), units.toLocaleString('en-US'), units ? money(total / units) : '—'],
      bars: Array.from(groups).sort(([a],[b]) => a-b).map(([key, items]) => [month.format(key), sum(items, 'Revenue')]),
      format: money
    };`,
};

const objectives: Dashboard = {
  title: 'OKR summary',
  source: 'OKRs',
  table: 'KeyResults',
  chart: 'Average progress by objective',
  metrics: ['Objectives', 'Key results', 'At target'],
  summarize: `
    const results = rows.filter(row => row['Key result']);
    const groups = Map.groupBy(results, row => row.Objective || 'Unassigned');
    return {
      metrics: [groups.size, results.length, results.filter(row => row.Progress >= 1).length],
      bars: Array.from(groups, ([name, items]) => [name, sum(items, 'Progress') / items.length]),
      format: value => Math.round(value * 100) + '%',
      scale: 1
    };`,
};

export const dashboards = { spending, project, revenue, objectives };

export function dashboard(book: Workbook, sheet: string, config: Dashboard) {
  const { title, source, table, chart, metrics, summarize } = config;
  book.apply({
    type: 'setPage',
    sheet,
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>
* { box-sizing: border-box }
body { margin: 0; background: #fafbf9; color: #202924; font: 15px/1.45 Inter, system-ui, sans-serif; font-variant-numeric: tabular-nums }
main { max-width: 920px; margin: auto; padding: clamp(24px, 5vw, 60px) clamp(16px, 4vw, 44px) }
h1 { margin: 0 0 24px; font-size: clamp(26px, 4vw, 38px); letter-spacing: -.04em; font-weight: 600 }
dl { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(150px,100%),1fr)); margin: 0 0 24px; gap: 12px }
dl > div, section { background: white; border: 1px solid #dce3dd; border-radius: 10px }
dl > div { padding: 16px 18px }
dt { color: #53635a; font-size: 13px }
dd { margin: 6px 0 0; font-size: clamp(22px,3vw,30px); font-weight: 600; letter-spacing: -.04em; overflow-wrap: anywhere }
section { padding: clamp(16px,3vw,28px) }
h2 { margin: 0 0 18px; font-size: 18px; font-weight: 600 }
ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 14px }
li { display: grid; grid-template-columns: minmax(95px,1.25fr) minmax(40px,2fr) minmax(65px,auto); align-items:center; gap: 12px }
li span { overflow-wrap: anywhere }
li strong { text-align: right; font-weight: 500 }
progress { appearance: none; border: 0; border-radius: 4px; overflow:hidden; width: 100%; height: 8px; color:#0f7c41; background:#edf1ed }
progress::-webkit-progress-bar { background:#edf1ed }
progress::-webkit-progress-value { background:#0f7c41 }
progress::-moz-progress-bar { background:#0f7c41 }
footer { margin-top: 14px; color: #627067; font-size: 12px }
</style></head><body><main><h1>${title}</h1>
<dl>${metrics.map((label) => `<div><dt>${label}</dt><dd>—</dd></div>`).join('')}</dl>
<section><h2>${chart}</h2><ul></ul><p id="notice" role="status">Loading data…</p></section>
<footer>Source · ${source} sheet</footer></main>
<script>
const currency = new Intl.NumberFormat('en-US',{style:'currency', currency:'USD'});
const money = value => currency.format(value);
const sum = (rows, key) => rows.reduce((total, row) => total + (typeof row[key] === 'number' ? row[key] : 0), 0);
function summarize(rows) { ${summarize} }
function bar(label, value, max, format) {
  const item = document.createElement('li');
  const name = document.createElement('span');
  name.textContent = label;
  const track = document.createElement('progress');
  track.setAttribute('aria-hidden', 'true');
  track.max = max;
  track.value = Math.max(0, value);
  const amount = document.createElement('strong');
  amount.textContent = format(value);
  item.append(name, track, amount);
  return item;
}
let revision = 0;
async function render() {
  const current = ++revision;
  const notice = document.getElementById('notice');
  try {
    const rows = await workbook.sheet('${source}').table('${table}').rows;
    if (current !== revision) return;
    const {metrics, bars, format, scale} = summarize(rows);
    const max = bars.reduce((limit, entry) => Math.max(limit, entry[1]), scale || 1);
    document.querySelectorAll('dd').forEach((cell, index) => { cell.textContent = metrics[index]; });
    document.querySelector('ul').replaceChildren(...bars.map(([label,value]) => bar(label,value,max,format)));
    notice.textContent = bars.length ? '' : 'Add a row to the ${source} sheet to see it here.';
    notice.hidden = bars.length > 0;
  } catch (error) {
    if (current !== revision) return;
    document.querySelectorAll('dd').forEach(cell => { cell.textContent = '—'; });
    document.querySelector('ul').replaceChildren();
    notice.hidden = false;
    notice.textContent = error.message;
  }
}
workbook.onChange(render);
render();
</script></body></html>`,
  });
}
