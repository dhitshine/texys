import dejavuSansInline from './DejaVuSans.ttf?inline';

export function loadDejaVuSansBytes(): Uint8Array {
  const commaIdx = dejavuSansInline.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Failed to load bundled DejaVuSans.ttf asset');
  }
  const base64 = dejavuSansInline.slice(commaIdx + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
