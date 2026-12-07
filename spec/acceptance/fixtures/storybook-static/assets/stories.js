// The fixture's stories: each a title, args, arg types and a render to markup.
const variant = {
  name: 'variant',
  options: ['primary', 'secondary', 'ghost'],
  control: { type: 'select' },
};
const label = { name: 'label', type: { name: 'string' }, control: { type: 'text' } };
const button = (args) =>
  `<button type="button" class="sb-button sb-button--${args.variant}">${args.label}</button>`;

export const stories = {
  'example-button--primary': {
    args: { variant: 'primary', label: 'Button' },
    argTypes: { variant, label },
    render: button,
  },
  'example-button--secondary': {
    args: { variant: 'secondary', label: 'Button' },
    argTypes: { variant, label },
    render: button,
  },
  'example-card--default': {
    args: { title: 'Plan' },
    argTypes: { title: { name: 'title', type: { name: 'string' }, control: { type: 'text' } } },
    render: (args) => `<section class="card"><h3>${args.title}</h3></section>`,
  },
};
