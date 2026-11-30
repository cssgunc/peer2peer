/** A crisis resource as the Resources API returns it. */
export type EmergencyResource = {
  id: string;
  name: string;
  phone: string | null;
  url: string | null;
};

/** The spec's emergency list (TDD 4.3.1), used when the API has no crisis resources. */
export const FALLBACK_EMERGENCY_RESOURCES: EmergencyResource[] = [
  {
    id: "fallback-caps",
    name: "UNC Counseling and Psychological Services (CAPS)",
    phone: "919-966-3658",
    url: "https://caps.unc.edu",
  },
  {
    id: "fallback-988",
    name: "988 Suicide & Crisis Lifeline",
    phone: "988",
    url: "https://988lifeline.org",
  },
  {
    id: "fallback-ctl",
    name: "Crisis Text Line",
    phone: "741741",
    url: "https://www.crisistextline.org",
  },
  { id: "fallback-911", name: "Emergency Services", phone: "911", url: null },
];

const linkClassName =
  "inline-flex min-h-11 items-center underline underline-offset-4";

function digits(phone: string) {
  return phone.replace(/[^\d+]/g, "");
}

/** Text-only lines (like Crisis Text Line) get an `sms:` link; 988 gets both. */
function links(resource: EmergencyResource) {
  const phone = resource.phone?.trim();
  if (!phone) return [];
  const number = digits(phone);
  const textOnly = /text/i.test(resource.name);
  const result: { href: string; label: string }[] = [];
  if (!textOnly) result.push({ href: `tel:${number}`, label: `Call ${phone}` });
  if (textOnly || number === "988") {
    result.push({ href: `sms:${number}`, label: `Text ${phone}` });
  }
  return result;
}

/**
 * Emergency resources shown before, during the wait, and after a chat, with a one-tap
 * "Connect to 988" that opens the phone's messages app.
 */
export default function EmergencyResources({
  resources,
  heading = "If you need help right now",
}: {
  resources: EmergencyResource[];
  heading?: string;
}) {
  const list = resources.length > 0 ? resources : FALLBACK_EMERGENCY_RESOURCES;
  return (
    <section
      aria-label={heading}
      className="space-y-3 rounded-lg border border-border bg-muted p-4"
    >
      <h3 className="font-semibold">{heading}</h3>
      <a
        href="sms:988"
        className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 font-medium text-primary-foreground"
      >
        Connect to 988
      </a>
      <ul className="space-y-2 text-sm">
        {list.map((resource) => (
          <li key={resource.id}>
            <span className="font-medium">{resource.name}</span>
            <span className="flex flex-wrap gap-x-4">
              {links(resource).map((link) => (
                <a key={link.href} href={link.href} className={linkClassName}>
                  {link.label}
                </a>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
