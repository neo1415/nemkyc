import heroImage from '@/hero.jpg';

/**
 * Photos used on the landing page. `src` is the large (1600px) file and `small` the 800px one.
 * Temporary: every slot uses the existing hero image until the checked stock photos are added.
 */
export type LandingPhoto = { src: string; small: string; alt: string; width: number; height: number; focus?: string };

const placeholder = (alt: string): LandingPhoto => ({ src: heroImage, small: heroImage, alt, width: 3500, height: 2333 });

export const LANDING_PHOTOS = {
  hero: placeholder(''),
  motor: placeholder(''),
  home: placeholder(''),
  business: placeholder(''),
  farm: placeholder(''),
  phone: placeholder(''),
  office: placeholder(''),
  support: placeholder(''),
} satisfies Record<string, LandingPhoto>;
