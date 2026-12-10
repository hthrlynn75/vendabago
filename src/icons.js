// Preset shop icons — simple inline SVGs in the app's 1970s palette style.
// Sellers pick one at signup; it shows beside their shop name in the header.
// Stroke-based, currentColor so CSS decides the colour. No emoji, no images.

const S = (inner) => `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

const ICONS = [
  { key: 'winnebago', label: 'Camper van', svg: S('<path d="M6 32V18a3 3 0 0 1 3-3h21a3 3 0 0 1 3 3v14"/><path d="M33 21h4.2a3 3 0 0 1 2.4 1.2L43 26v6"/><path d="M4 32h40"/><circle cx="14" cy="35" r="3.4"/><circle cx="35" cy="35" r="3.4"/><path d="M11 20h9v6h-9z"/><path d="M24 20h5v6h-5z"/><path d="M6 27h37"/>') },
  { key: 'goat', label: 'Goat', svg: S('<path d="M14 6c-3 1-5 4-5 8 0 2 .5 3.5 1.5 5"/><path d="M34 6c3 1 5 4 5 8 0 2-.5 3.5-1.5 5"/><path d="M15 14c0-3 4-5 9-5s9 2 9 5l-1.5 12c-.4 3-2 6-3.5 8l-4 6-4-6c-1.5-2-3.1-5-3.5-8z"/><circle cx="19.5" cy="20" r=".6" fill="currentColor"/><circle cx="28.5" cy="20" r=".6" fill="currentColor"/><path d="M21 27h6"/>') },
  { key: 'star', label: 'Star', svg: S('<path d="M24 5l5.6 11.9 13 1.6-9.6 8.9 2.5 12.8L24 33.9l-11.5 6.3L15 27.4 5.4 18.5l13-1.6z"/>') },
  { key: 'sun', label: 'Sun', svg: S('<circle cx="24" cy="24" r="8"/><path d="M24 4v5M24 39v5M4 24h5M39 24h5M10 10l3.5 3.5M34.5 34.5L38 38M38 10l-3.5 3.5M13.5 34.5L10 38"/>') },
  { key: 'moon', label: 'Moon', svg: S('<path d="M36 30.5A15 15 0 1 1 17.5 12 12 12 0 0 0 36 30.5z"/><path d="M37 8l.9 2.4L40.5 11l-2.6.9L37 14.5l-.9-2.6L33.5 11l2.6-.6z"/>') },
  { key: 'flower', label: 'Flower', svg: S('<circle cx="24" cy="24" r="4.5"/><circle cx="24" cy="12" r="5"/><circle cx="34.5" cy="19" r="5"/><circle cx="31" cy="31.5" r="5"/><circle cx="17" cy="31.5" r="5"/><circle cx="13.5" cy="19" r="5"/>') },
  { key: 'leaf', label: 'Leaf', svg: S('<path d="M38 8C24 9 12 15 10 30c-.6 5 1 8 1 8s14 2 21-6c6-7 6-24 6-24z"/><path d="M12 36C18 26 26 18 34 13"/>') },
  { key: 'mushroom', label: 'Mushroom', svg: S('<path d="M6 22a18 10 0 0 1 36 0z"/><path d="M18 22l-1.5 12a4 4 0 0 0 4 4.5h7a4 4 0 0 0 4-4.5L30 22"/><circle cx="18" cy="15" r=".8" fill="currentColor"/><circle cx="28" cy="12.5" r=".8" fill="currentColor"/>') },
  { key: 'rainbow', label: 'Rainbow', svg: S('<path d="M10 36a14 14 0 0 1 28 0"/><path d="M16 36a8 8 0 0 1 16 0"/><path d="M6 36h6M36 36h6"/><path d="M8 36a4 4 0 1 1 1-7.8M40 36a4 4 0 1 0-1-7.8"/>') },
  { key: 'heart', label: 'Heart', svg: S('<path d="M24 41S6 30.5 6 17.8C6 11.5 10.8 7 16.6 7c3 0 5.9 1.7 7.4 4.2C25.5 8.7 28.4 7 31.4 7 37.2 7 42 11.5 42 17.8 42 30.5 24 41 24 41z"/>') },
  { key: 'barn', label: 'Barn', svg: S('<path d="M8 42V20L24 8l16 12v22"/><path d="M8 20h32"/><path d="M18 42V29h12v13"/><path d="M18 29l12 13M30 29L18 42"/>') },
  { key: 'candle', label: 'Candle', svg: S('<path d="M24 4c2.5 3.4 4 5.7 4 8a4 4 0 1 1-8 0c0-2.3 1.5-4.6 4-8z"/><path d="M14 24h20v18H14z"/><path d="M24 20v4M10 42h28"/>') },
  { key: 'soap', label: 'Soap bar', svg: S('<rect x="7" y="18" width="34" height="22" rx="5"/><circle cx="17" cy="11" r="3.4"/><circle cx="27" cy="7.5" r="2.6"/><circle cx="33" cy="12.5" r="2.2"/><path d="M14 29h20"/>') },
  { key: 'mountain', label: 'Mountains', svg: S('<path d="M4 40L17 18l7 10 5-6 15 18z"/><circle cx="36" cy="11" r="3.6"/>') },
  { key: 'feather', label: 'Feather', svg: S('<path d="M38 6C24 8 13 16 10 30c-1 4.5.5 8 .5 8L14 34c8 1 16-3 20-10 4-7 4-18 4-18z"/><path d="M10.5 38C14 28 22 19 32 13"/>') },
  { key: 'acorn', label: 'Acorn', svg: S('<path d="M10 18a14 8 0 0 1 28 0c0 2-1 3-3 3H13c-2 0-3-1-3-3z"/><path d="M13 21c0 9 5 15 11 21 6-6 11-12 11-21"/><path d="M24 10c0-3 2-5 5-6"/>') },
];

const ICON_KEYS = ICONS.map(i => i.key);

function iconSvg(key, cls) {
  const icon = ICONS.find(i => i.key === key) || ICONS[0];
  return cls ? icon.svg.replace('<svg ', `<svg class="${cls}" `) : icon.svg;
}

module.exports = { ICONS, ICON_KEYS, iconSvg };
