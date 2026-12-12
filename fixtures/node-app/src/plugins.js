// Plugins are picked by name at runtime, so no static import points at them.
export async function loadPlugin(name) {
  const mod = await import(`./plugins/${name}.js`);
  return mod.default;
}

// kleur is used here but was never added to package.json (planted missing dependency).
export async function colorize(text) {
  const { default: kleur } = await import('kleur');
  return kleur.green(text);
}
