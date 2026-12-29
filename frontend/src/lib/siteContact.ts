/**
 * Public contact details and organisation identity used by the landing page
 * and the public legal pages.
 *
 * Set these in the build environment so a deployment never has to edit source:
 *   VITE_CONTACT_EMAIL, VITE_CONTACT_PHONE, VITE_CONTACT_WHATSAPP,
 *   VITE_DPO_EMAIL, VITE_COMPANY_NAME, VITE_COMPANY_ADDRESS.
 *
 * The email fallback is the public support address used by the deployment
 * documentation. Phone and WhatsApp stay hidden until an operator configures
 * a real number.
 */
function clean(value: string | undefined, fallback = ""): string {
  const trimmed = (value ?? "").trim();
  return trimmed || fallback;
}

const supportEmail = clean(import.meta.env.VITE_CONTACT_EMAIL, "brianbarakakasamba@gmail.com");

export const siteContact = {
  email: supportEmail,
  phone: clean(import.meta.env.VITE_CONTACT_PHONE, "0704416897"),
  whatsapp: clean(import.meta.env.VITE_CONTACT_WHATSAPP),
  dpoEmail: clean(import.meta.env.VITE_DPO_EMAIL, supportEmail),
  companyName: clean(import.meta.env.VITE_COMPANY_NAME, "Termly"),
  companyAddress: clean(import.meta.env.VITE_COMPANY_ADDRESS, "Kenya"),
};

export function whatsappHref(raw: string = siteContact.whatsapp): string {
  const digits = raw.replace(/\D/g, "");
  return digits ? `https://wa.me/${digits}` : "";
}

export function mailtoHref(subject: string, body: string, to: string = siteContact.email): string {
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
