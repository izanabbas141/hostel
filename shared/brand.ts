/**
 * Starting values for the hostel's name. The live values are the `brand.name`
 * and `brand.short_name` settings, which the owner edits on the Settings page.
 */
export const DEFAULT_BRAND = {
  name: 'VIP Cheema Brand Boys Hostels and Flats',
  shortName: 'VIP Cheema Brand',
} as const;

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Fills the name placeholders in index.html. */
export const fillBrand = (html: string, brand: { name: string; shortName: string }) =>
  html
    .replaceAll('%BRAND_NAME%', () => escapeHtml(brand.name))
    .replaceAll('%BRAND_SHORT%', () => escapeHtml(brand.shortName));
