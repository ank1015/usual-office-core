// An extension as another project would write one: a CRM's customers, offered in a document.
// It adds a group to the Insert tab, an item to the text's context menu, and a side panel, and
// counts the workbook's changes while it is shown.

import { useState } from 'react';

import { defineExtension, type ExtensionContext } from '@usual-office/editor';

const CUSTOMERS = ['Ada Lovelace', 'Grace Hopper', 'Katherine Johnson'];

let changes = 0;

function insertCustomer(context: ExtensionContext, name: string) {
  if (!context.insertText(name)) context.toast('Customers go into a document.');
}

function CrmPanel({ context }: { context: ExtensionContext }) {
  const [picked, setPicked] = useState<string>();
  return (
    <div className="acme-crm">
      <p>Insert a customer at the cursor.</p>
      <ul aria-label="Customers">
        {CUSTOMERS.map((name) => (
          <li key={name}>
            <button
              type="button"
              aria-pressed={picked === name}
              onClick={() => {
                setPicked(name);
                insertCustomer(context, name);
              }}
            >
              {name}
            </button>
          </li>
        ))}
      </ul>
      <p aria-label="Changes seen">{changes} changes seen</p>
    </div>
  );
}

export const crm = defineExtension({
  name: 'acme.crm',
  commands: {
    'acme.insertCustomer': {
      label: 'Insert Customer',
      run: (context) => insertCustomer(context, CUSTOMERS[0] ?? ''),
    },
    'acme.openCrm': (context) => context.openPanel('acme.crm'),
  },
  ribbon: [
    {
      tab: 'insert',
      group: 'Acme',
      items: [
        { command: 'acme.insertCustomer', label: 'Customer' },
        { panel: 'acme.crm', label: 'CRM' },
      ],
    },
  ],
  contextMenu: [{ when: 'docs.text', command: 'acme.insertCustomer' }],
  panels: [{ id: 'acme.crm', title: 'CRM', render: (context) => <CrmPanel context={context} /> }],
  on: {
    change: () => {
      changes++;
    },
  },
});
