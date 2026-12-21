import { cleanPhoneDigits, whatsappUrl } from "../format";

interface ContactLinksProps {
  phone?: string | null;
  email?: string | null;
  name?: string;
  compact?: boolean;
}

export default function ContactLinks({ phone, email, name, compact = false }: ContactLinksProps) {
  const wa = phone ? whatsappUrl(phone, name ? `Hi ${name}, ` : undefined) : null;
  const tel = phone ? `tel:${cleanPhoneDigits(phone)}` : null;
  const mail = email ? `mailto:${email}` : null;

  if (!tel && !wa && !mail) return null;

  return (
    <span className={compact ? "contact-links contact-links-compact" : "contact-links"} onClick={(e) => e.stopPropagation()}>
      {tel && (
        <a href={tel} className="contact-pill" title={`Call ${phone}`}>
          Call
        </a>
      )}
      {wa && (
        <a href={wa} target="_blank" rel="noopener noreferrer" className="contact-pill contact-pill-wa" title={`Message ${phone} on WhatsApp`}>
          WhatsApp
        </a>
      )}
      {mail && (
        <a href={mail} className="contact-pill" title={`Email ${email}`}>
          Email
        </a>
      )}
    </span>
  );
}
