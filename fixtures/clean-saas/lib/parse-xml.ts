import libxml from "libxmljs";

// Entities are not expanded by default; untrusted XML cannot pull in files or URLs.
export function parse(xml: string) {
  return libxml.parseXml(xml);
}
