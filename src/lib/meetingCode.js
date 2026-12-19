/** Accept a typed code or an invite link, including grouped codes. */
export function parseMeetingCode(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  const link = text.match(/(?:^|\/)\s*(?:join|meeting)\/([a-z0-9]{12}|[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})\/?(?:[?#].*)?$/i);
  const code = (link ? link[1] : text).replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{12}$/.test(code) ? code : '';
}
