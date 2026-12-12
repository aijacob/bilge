export function nextCount(n) {
  return n + 1;
}

export function setupCounter(element) {
  let count = 0;
  const render = () => (element.textContent = `count is ${count}`);
  element.addEventListener('click', () => {
    count = nextCount(count);
    render();
  });
  render();
}

// Planted dead export: nothing imports it.
export function resetCounter(element) {
  element.textContent = 'count is 0';
}
