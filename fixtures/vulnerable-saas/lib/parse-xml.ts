import libxml from "libxmljs";

// SEC-32: noent expands external entities, so untrusted XML can read local files.
export function parse(xml: string) {
  return libxml.parseXml(xml, { noent: true });
}
