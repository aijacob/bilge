// Message files are loaded by locale name at runtime.
export async function messages(locale) {
  const mod = await import(`../messages/${locale}.js`);
  return mod.default;
}
