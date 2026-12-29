/**
 * Curated vector avatars for members who do not want to upload a photo.
 * Every avatar is an inline SVG data URL, so it needs no bucket, no upload and
 * no remote image permission.
 */

function avatarSvg(from: string, to: string, glyph: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
    <rect width="96" height="96" fill="url(#g)"/>
    <circle cx="20" cy="18" r="12" fill="#fff" opacity=".16"/>
    <circle cx="82" cy="26" r="7" fill="#fff" opacity=".12"/>
    <path d="M0 72 Q24 64 48 72 T96 72 V96 H0Z" fill="#111144" opacity=".26"/>
    ${glyph}
  </svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const stroke = 'fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"';

/** Hand-drawn doodle base: flat paper colour, marker ink and a few sketch dots. */
function doodleSvg(background: string, accent: string, glyph: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
    <rect width="96" height="96" fill="${background}"/>
    <circle cx="15" cy="17" r="5" fill="#fff" opacity=".38"/>
    <circle cx="82" cy="74" r="8" fill="#fff" opacity=".24"/>
    <path d="M8 84c12-8 24-8 36 0s24 8 36 0 18-6 24-2" fill="none" stroke="#111144" stroke-width="2.4" stroke-linecap="round" opacity=".16"/>
    <path d="M72 18l2 4 4 2-4 2-2 4-2-4-4-2 4-2 2-4Z" fill="${accent}" opacity=".85"/>
    ${glyph}
  </svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const ink = 'fill="none" stroke="#111144" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"';
const inkFill = 'fill="#111144"';

/** Doodle faces, drawn with marker-like strokes; each one is a distinct preset. */
export const DOODLE_AVATARS = [
  {
    id: 'doodle-smile',
    label: 'دودل خندان',
    labelEn: 'Smiling doodle',
    url: doodleSvg(
      '#FFD98A',
      '#F98513',
      `<circle cx="48" cy="52" r="25" fill="#FFE9C9" ${ink}/>
       <path d="M23 47c1-18 12-29 27-29 14 0 24 10 24 27-8-7-16-10-26-10-10 0-18 4-25 12Z" fill="#3B2A1E" stroke="#111144" stroke-width="3"/>
       <circle cx="39" cy="54" r="2.7" ${inkFill}/><circle cx="57" cy="54" r="2.7" ${inkFill}/>
       <path d="M40 64c4 5 12 5 16 0" ${ink}/>
       <path d="M27 61c2 2 5 2 7 0M62 61c2 2 5 2 7 0" fill="none" stroke="#F98513" stroke-width="2.4" stroke-linecap="round"/>`,
    ),
  },
  {
    id: 'doodle-glasses',
    label: 'دودل عینکی',
    labelEn: 'Glasses doodle',
    url: doodleSvg(
      '#BFE8D8',
      '#0F7FC4',
      `<circle cx="48" cy="52" r="24" fill="#F7D6B5" ${ink}/>
       <path d="M25 46c1-18 12-29 26-29 13 0 23 9 24 26-9-5-17-7-25-7-10 0-18 3-25 10Z" fill="#2B1B2F" stroke="#111144" stroke-width="3"/>
       <circle cx="48" cy="21" r="8" fill="#2B1B2F" stroke="#111144" stroke-width="2.5"/>
       <circle cx="38" cy="55" r="8" fill="#fff" fill-opacity=".25" ${ink}/>
       <circle cx="58" cy="55" r="8" fill="#fff" fill-opacity=".25" ${ink}/>
       <path d="M46 55h4M30 53l-5-2M66 53l5-2" ${ink}/>
       <path d="M42 67c4 3 9 3 13 0" ${ink}/>`,
    ),
  },
  {
    id: 'doodle-cap',
    label: 'دودل کلاه‌کپسولی',
    labelEn: 'Cap doodle',
    url: doodleSvg(
      '#9CD3F2',
      '#F98513',
      `<circle cx="46" cy="54" r="23" fill="#F7D6B5" ${ink}/>
       <path d="M22 48c1-17 11-27 25-27 15 0 24 11 25 27Z" fill="#F98513" stroke="#111144" stroke-width="3"/>
       <path d="M64 43h18c4 0 4 6 0 6H62" fill="#F98513" stroke="#111144" stroke-width="3"/>
       <path d="M37 37c6 3 16 3 24 0" fill="none" stroke="#111144" stroke-width="2.4" stroke-linecap="round" opacity=".5"/>
       <circle cx="38" cy="57" r="2.6" ${inkFill}/><circle cx="55" cy="57" r="2.6" ${inkFill}/>
       <path d="M41 67c4 4 9 4 13 0" ${ink}/>`,
    ),
  },
  {
    id: 'doodle-curly',
    label: 'دودل موفرفری',
    labelEn: 'Curly hair doodle',
    url: doodleSvg(
      '#D9C8F5',
      '#7C3AED',
      `<circle cx="27" cy="37" r="11" fill="#6B3F2A" stroke="#111144" stroke-width="3"/>
       <circle cx="42" cy="27" r="12" fill="#6B3F2A" stroke="#111144" stroke-width="3"/>
       <circle cx="58" cy="28" r="11" fill="#6B3F2A" stroke="#111144" stroke-width="3"/>
       <circle cx="70" cy="39" r="10" fill="#6B3F2A" stroke="#111144" stroke-width="3"/>
       <circle cx="48" cy="52" r="22" fill="#C98B63" ${ink}/>
       <circle cx="40" cy="54" r="2.6" ${inkFill}/><circle cx="57" cy="54" r="2.6" ${inkFill}/>
       <path d="M40 65c5 5 12 5 17 0" ${ink}/>
       <path d="M32 61c2 1 3 2 4 4M65 61c-2 1-3 2-4 4" fill="none" stroke="#F98513" stroke-width="2.4" stroke-linecap="round"/>`,
    ),
  },
  {
    id: 'doodle-freckles',
    label: 'دودل کک‌مکی',
    labelEn: 'Freckles doodle',
    url: doodleSvg(
      '#FFB8A8',
      '#111144',
      `<circle cx="48" cy="52" r="25" fill="#FFE0C8" ${ink}/>
       <path d="M23 48c0-18 11-29 26-29 14 0 25 9 26 26-11-7-20-9-29-7-9 2-16 5-23 10Z" fill="#7A3E2B" stroke="#111144" stroke-width="3"/>
       <circle cx="39" cy="54" r="2.6" ${inkFill}/><circle cx="58" cy="54" r="2.6" ${inkFill}/>
       <circle cx="33" cy="61" r="1.3" fill="#B45309"/><circle cx="37" cy="63" r="1.3" fill="#B45309"/><circle cx="60" cy="61" r="1.3" fill="#B45309"/><circle cx="64" cy="63" r="1.3" fill="#B45309"/>
       <path d="M41 66c4 4 10 4 14 0" ${ink}/>`,
    ),
  },
  {
    id: 'doodle-sun',
    label: 'دودل خورشید',
    labelEn: 'Sunny doodle',
    url: doodleSvg(
      '#8FD9D1',
      '#F98513',
      `<circle cx="48" cy="48" r="19" fill="#FFD44D" stroke="#111144" stroke-width="3"/>
       <path d="M48 17V9M48 87v-8M17 48h-8M87 48h-8M26 26l-6-6M76 26l6-6M26 70l-6 6M76 70l6 6" ${ink}/>
       <path d="M39 49c2-3 5-3 7 0M51 49c2-3 5-3 7 0" ${ink}/>
       <path d="M41 58c4 5 11 5 15 0" ${ink}/>
       <circle cx="34" cy="56" r="2.6" fill="#F98513" opacity=".7"/><circle cx="63" cy="56" r="2.6" fill="#F98513" opacity=".7"/>`,
    ),
  },
  {
    id: 'doodle-cat',
    label: 'دودل گربه',
    labelEn: 'Cat doodle',
    url: doodleSvg(
      '#FFE6A8',
      '#F98513',
      `<path d="M26 44 23 24l17 9h16l17-9-3 20c5 7 5 18 0 26-5 8-14 11-22 11s-17-3-22-11c-5-8-5-19 0-26Z" fill="#FFF8EA" stroke="#111144" stroke-width="3"/>
       <path d="M29 32l8 5-6 6ZM67 32l-8 5 6 6Z" fill="#FFB8A8" opacity=".85"/>
       <path d="M39 51c2-3 5-3 7 0M51 51c2-3 5-3 7 0" ${ink}/>
       <path d="M46 59l2 2 2-2M48 61v3M36 63l-8-2M36 67l-8 2M60 63l8-2M60 67l8 2" ${ink}/>`,
    ),
  },
  {
    id: 'doodle-star',
    label: 'دودل ستاره',
    labelEn: 'Star doodle',
    url: doodleSvg(
      '#223382',
      '#FFD44D',
      `<path d="M48 19l8 17 19 3-14 13 4 19-17-9-17 9 4-19L21 39l19-3 8-17Z" fill="#FFD44D" stroke="#111144" stroke-width="3"/>
       <circle cx="42" cy="49" r="2.5" ${inkFill}/><circle cx="54" cy="49" r="2.5" ${inkFill}/>
       <path d="M42 57c4 4 8 4 12 0" ${ink}/>
       <circle cx="36" cy="55" r="2.4" fill="#F98513"/><circle cx="60" cy="55" r="2.4" fill="#F98513"/>`,
    ),
  },
] as const;

const VEHICLE_AVATARS = [
  {
    id: 'coupe',
    label: 'راننده کوپه اسپرت',
    labelEn: 'Sports coupe driver',
    url: avatarSvg(
      '#F98513',
      '#111144',
      `<path d="M18 63h60l-6-12c-3-7-9-10-18-10H44c-8 0-14 4-18 10l-8 12Z" ${stroke}/>
       <circle cx="32" cy="64" r="8" ${stroke}/><circle cx="66" cy="64" r="8" ${stroke}/>
       <circle cx="32" cy="64" r="2.2" fill="#F98513"/><circle cx="66" cy="64" r="2.2" fill="#F98513"/>`,
    ),
  },
  {
    id: 'suv',
    label: 'ماجراجوی شاسی‌بلند',
    labelEn: 'Off-road SUV adventurer',
    url: avatarSvg(
      '#0F7FC4',
      '#111144',
      `<path d="M20 62V48c0-4 3-7 7-7h42c4 0 7 3 7 7v14" ${stroke}/>
       <path d="M24 48h48M36 41v7M58 41v7" ${stroke}/>
       <circle cx="33" cy="63" r="8" ${stroke}/><circle cx="65" cy="63" r="8" ${stroke}/>
       <path d="M12 68h10M75 68h10" ${stroke} opacity=".65"/>`,
    ),
  },
  {
    id: 'scooter',
    label: 'سوار اسکوتر برقی',
    labelEn: 'Electric scooter rider',
    url: avatarSvg(
      '#57C7A3',
      '#123A58',
      `<circle cx="28" cy="65" r="9" ${stroke}/><circle cx="68" cy="65" r="9" ${stroke}/>
       <path d="M28 65h18l9-20h10M53 45h10l7 20h8" ${stroke}/>
       <path d="M48 45h12" ${stroke}/>`,
    ),
  },
  {
    id: 'yacht',
    label: 'کاپیتان یات لوکس',
    labelEn: 'Luxury yacht captain',
    url: avatarSvg(
      '#223382',
      '#0F7FC4',
      `<path d="M18 62h60l-8 12H26l-8-12Z" ${stroke}/>
       <path d="M48 26v36M48 30l22 26H48" ${stroke}/>
       <path d="M12 80c8-4 14-4 22 0s14 4 22 0 14-4 22 0" ${stroke} opacity=".7"/>`,
    ),
  },
  {
    id: 'mechanic',
    label: 'مکانیک کلاسیک',
    labelEn: 'Classic mechanic',
    url: avatarSvg(
      '#5B6478',
      '#111144',
      `<path d="M62 24a14 14 0 0 0-17 18L24 63a7 7 0 1 0 10 10l21-21a14 14 0 0 0 18-17l-10 10-9-2-2-9 10-10Z" ${stroke}/>`,
    ),
  },
  {
    id: 'racer',
    label: 'راننده سایبرپانک',
    labelEn: 'Cyberpunk racer',
    url: avatarSvg(
      '#C026D3',
      '#111144',
      `<path d="M25 57c0-16 9-27 23-27s23 11 23 27v7H25v-7Z" ${stroke}/>
       <path d="M31 55h34l-4 10H35l-4-10Z" fill="#F98513"/>
       <path d="M29 64h38" ${stroke}/>`,
    ),
  },
  {
    id: 'classic',
    label: 'عاشق خودرو کلاسیک',
    labelEn: 'Classic car lover',
    url: avatarSvg(
      '#B45309',
      '#111144',
      `<path d="M18 62h60l-5-10c-4-8-10-11-20-11H45c-9 0-15 4-19 11l-8 10Z" ${stroke}/>
       <path d="M38 41v10M60 41v10" ${stroke}/>
       <circle cx="32" cy="64" r="8" ${stroke}/><circle cx="66" cy="64" r="8" ${stroke}/>`,
    ),
  },
  {
    id: 'island',
    label: 'ساکن جزیره کیش',
    labelEn: 'Kish islander',
    url: avatarSvg(
      '#F98513',
      '#0A6E6E',
      `<path d="M48 76V44" ${stroke}/>
       <path d="M48 48c-10-12-20-10-25-7 9 2 14 6 18 13M48 52c10-12 20-10 25-7-9 2-14 6-18 13M48 44c-4-10-10-13-16-14 5 7 7 12 7 18" ${stroke}/>
       <path d="M18 76h60" ${stroke}/>`,
    ),
  },
] as const;

/** Every avatar offered in `/profile`: vehicle illustrations plus doodle faces. */
export const CURATED_AVATARS = [...DOODLE_AVATARS, ...VEHICLE_AVATARS] as const;

/**
 * Pick one illustrated preset for a brand-new account. Accepts a random source
 * so signup tests can cover the full range deterministically.
 */
export function randomCuratedAvatarUrl(random: () => number = Math.random): string {
  const value = random();
  const normalized = Number.isFinite(value) ? Math.max(0, Math.min(0.999999, value)) : 0;
  const index = Math.floor(normalized * CURATED_AVATARS.length);
  return CURATED_AVATARS[index]?.url ?? CURATED_AVATARS[0]!.url;
}
