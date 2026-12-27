/**
 * A clinic with its settings as one row. The logo and message wording are left
 * out because this is read on every request; ask staff.branding() for those.
 */
export const CLINIC = `
  SELECT c.*, s.address, s.phone, s.currency, s.brand_color, s.footer_note, s.country_code, s.onboarding
  FROM clinics c JOIN clinic_settings s ON s.clinic_id = c.id`;
