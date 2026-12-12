// Planted dead file from an old design.
export function openModal(text) {
  const el = document.createElement('dialog');
  el.textContent = text;
  document.body.append(el);
  el.showModal();
}
