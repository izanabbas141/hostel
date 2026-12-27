/** The words and pictures of the first website. Words between stars are shown in gold. */
export const SLIDES = [
  { eyebrow: 'Comfort • Security • Community', title: 'Your Home Away From Home', text: 'Premium, comfortable and secure accommodation for boys in Islamabad.' },
  { eyebrow: 'Built for better living', title: 'Comfort Designed For You', text: 'Well-furnished rooms designed for comfortable living and productive study.' },
  { eyebrow: 'Live • Connect • Belong', title: 'A Place That Feels Right', text: 'A welcoming environment for students and professionals.' },
  { eyebrow: 'Space • Privacy • Flexibility', title: 'More Space. More Privacy.', text: 'Explore comfortable flats for residents looking for independent living.' },
  { eyebrow: 'Study • Work • Relax', title: 'Everything In One Place', text: 'A convenient living experience designed around your everyday routine.' },
] as const;
export const ABOUT = '{name} is focused on providing comfortable, secure and convenient accommodation for boys, students and working professionals in Islamabad.';
export const CHECKS = ['Boys hostels and shared rooms', 'Private room options', 'Flats for independent living', 'Study-friendly environment', 'Comfortable common spaces', 'Secure accommodation'];
export const HOSTEL_LIVING = ['Students', 'Shared living', 'Social environment', 'University life'];
export const FLAT_LIVING = ['Privacy', 'Independent living', 'Professionals', 'More space'];
export const WHY = [
  ['Safe Living', 'A security-focused environment designed for residents.'], ['Comfortable Rooms', 'Practical and comfortable accommodation.'], ['Student Friendly', 'Suitable for university students and young professionals.'],
  ['Convenient Location', 'Easy access to important areas of Islamabad.'], ['Flexible Accommodation', 'Hostel rooms and flats for different lifestyles.'], ['Reliable Facilities', 'Essential services designed for convenient living.'],
] as const;

/** Pictures from Unsplash, not of this hostel. They are always marked as samples, and the owner's own photos replace them. */
const files = import.meta.glob<string>('./samples/*.webp', { eager: true, query: '?url', import: 'default' });
export const sampleSet = (name: string) => (name.startsWith('slide') ? [800, 1600] : [640, 1200]).map((w) => ({ w, url: files[`./samples/${name}-${w}.webp`]! }));
export const GALLERY = [['two-bed-flat', 'House and garden'], ['single-room', 'Bright sitting room'], ['lounge', 'Lounge with tall windows'], ['studio-flat', 'Bedroom'], ['slide-5', 'Corridor with glass walls'], ['shared-room', 'Shared sitting room']] as const;
const BY_NAME: Record<string, string> = { 'Single Room': 'single-room', 'Shared Room': 'shared-room', 'Premium Room': 'premium-room', 'Studio Flat': 'studio-flat', '1-Bed Flat': 'one-bed-flat', '2-Bed Flat': 'two-bed-flat' };
export const sampleFor = (kind: 'Hostel' | 'Flat', name: string, i: number) => BY_NAME[name] ?? (kind === 'Hostel' ? ['single-room', 'shared-room', 'premium-room'] : ['studio-flat', 'one-bed-flat', 'two-bed-flat'])[i % 3]!;
