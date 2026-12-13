export { normaliseOptions } from '../validate';

export const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta',
  'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'Federal Capital Territory', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano',
  'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau',
  'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
];

/** Suggestions only (the legacy fields were free text, so any value stays valid). */
export const COMMON_COUNTRIES = [
  'Nigeria', 'Ghana', 'Benin', 'Cameroon', 'Togo', 'Niger', 'Chad', "Côte d'Ivoire", 'Senegal', 'Kenya', 'South Africa',
  'Egypt', 'United Kingdom', 'United States', 'Canada', 'United Arab Emirates', 'China', 'India', 'Germany', 'France',
];
