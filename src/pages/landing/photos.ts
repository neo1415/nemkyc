/**
 * Landing page photos: free under the Unsplash License (commercial use allowed, no attribution
 * required). Credits are kept in public/images/landing/CREDITS.md. `src` is 1600px wide, `small`
 * 800px; each also has a WebP copy (about half the size), with the JPEG kept as the fallback. `focus` is the CSS object-position used when a photo is cropped to its frame.
 */
export type LandingPhoto = {
  src: string; small: string; webp: string; smallWebp: string;
  alt: string; width: number; height: number; focus?: string;
};

const photo = (name: string, alt: string, width: number, height: number, focus?: string): LandingPhoto => ({
  src: `/images/landing/${name}.jpg`,
  small: `/images/landing/${name}-800.jpg`,
  webp: `/images/landing/${name}.webp`,
  smallWebp: `/images/landing/${name}-800.webp`,
  alt, width, height, focus,
});

export const LANDING_PHOTOS = {
  hero: photo('hero', 'A smiling family of four at home: a father, a mother holding a baby, and their young daughter.', 1600, 1067, 'center 35%'),
  motor: photo('motor', 'Busy Lagos traffic seen from above, with yellow danfo buses and cars.', 1600, 1067),
  home: photo('home', 'A red-roofed family house on a street in Oyo, with a woman walking past.', 1600, 1200),
  business: photo('business', 'A tailor sewing fabric on his machine in his workshop.', 1600, 1067, '70% center'),
  farm: photo('farm', 'A farmer checking his soybean crop in a green field.', 1600, 1068, '35% center'),
  phone: photo('phone', 'A woman at her desk talking on her phone, with a laptop and notebook in front of her.', 1600, 900, '62% center'),
  office: photo('office', 'Three women in an office going through papers and a notebook together.', 1600, 1067),
  support: photo('support', 'A smiling man in a kaftan talking on his phone.', 1600, 2133, 'center 30%'),
} satisfies Record<string, LandingPhoto>;
