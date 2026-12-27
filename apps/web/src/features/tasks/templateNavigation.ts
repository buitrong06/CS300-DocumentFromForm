export function withTaskTemplate(path: string, templateId: string | number): string {
  const url = new URL(path, "https://docfill.invalid");
  url.searchParams.set("templateId", String(templateId));
  return `${url.pathname}${url.search}${url.hash}`;
}
