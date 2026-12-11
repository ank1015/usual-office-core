import { typedLink } from '../../editor/links/linkUrl.ts';

const MAILBOX =
  /^[a-z\d!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z\d!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,}$/i;

function mailAddress(address: string): string | undefined {
  if (!MAILBOX.test(address)) return;
  const [mailbox, host] = address.split('@');
  if (mailbox && host)
    return `mailto:${encodeURIComponent(mailbox).replaceAll('%2B', '+')}@${host}`;
}

/** The only addresses the document may hand to the browser. */
export function externalAddress(address: string): string | undefined {
  if (!/^(https?:\/\/[^/?#]+|mailto:.+)/i.test(address) || /[\s\p{Cc}]/u.test(address)) return;
  const url = URL.parse(address);
  if (url !== null && (url.protocol === 'mailto:' || url.hostname !== '')) return address;
}

export function linkAddress(input: string): string | undefined {
  const address = input.trim();
  if (/^#[^\s\p{Cc}]{1,256}$/u.test(address)) return address;
  const explicit = externalAddress(address) ?? mailAddress(address);
  if (explicit !== undefined) return explicit;
  // Supply a scheme for host names, including a host followed by a numeric port.
  const host = /^[^/:?#]+(?::[0-9]+)?(?:[/?#]|$)/.exec(address);
  if (
    host === null ||
    host[0].includes('@') ||
    (host[0].includes(':') && !/^(?:localhost|[^:]+\.[^:]+):/i.test(host[0]))
  )
    return;
  return externalAddress(`https://${address}`);
}

/** Common bare web addresses are also recognized while typing. */
export function typedAddress(word: string): string | undefined {
  const explicit = externalAddress(word) ?? mailAddress(word);
  if (explicit !== undefined) return explicit;
  return typedLink(word) !== undefined && !word.includes('://') ? linkAddress(word) : undefined;
}
